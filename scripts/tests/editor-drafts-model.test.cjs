const test = require('node:test');
const assert = require('node:assert/strict');
const {EditorModel} = require('../../android/app/src/main/assets/tools/editor-model.js');
const Form = require('../../android/app/src/main/assets/tools/ui-form.js');

function fixture() {
  const files = {
    demo: {'__init__.py': 'print(1)', 'utils.py': 'value = 1\n', 'pkg/a.py': 'a', 'pkg/sub/b.py': 'b', 'library.py': 'sibling'},
    other: {'pkg/a.py': 'other project'},
  };
  const calls = [];
  const api = async (method, url, body) => {
    calls.push({method, url, body});
    const match = /^\/projects\/([^/]+)(\/[^?]*)?(?:\?(.*))?$/.exec(url);
    const project = decodeURIComponent(match[1]), sub = match[2], path = new URLSearchParams(match[3]).get('path');
    if (method === 'GET' && sub === '/file') {
      if (!(path in files[project])) throw new Error('404 missing: ' + path);
      return typeof files[project][path] === 'string' ? {content: files[project][path], encoding: 'utf-8'} : files[project][path];
    }
    if (method === 'PUT' && sub === '/files') {
      files[project][body.path] = body.content;
      return {ok: true};
    }
    if (method === 'DELETE') {
      const children = Object.keys(files[project]).filter(p => p === path || p.startsWith(path + '/'));
      if (!children.length) throw new Error('404 missing: ' + path);
      for (const child of children) delete files[project][child];
      return {ok: true, path};
    }
    if (method === 'POST' && sub === '/move') {
      for (const old of Object.keys(files[project])) {
        const next = EditorModel.movedPath(old, body.from, body.to);
        if (next !== old) { files[project][next] = files[project][old]; delete files[project][old]; }
      }
      return {ok: true};
    }
    throw new Error('Unexpected request: ' + method + ' ' + url);
  };
  const model = new EditorModel(api);
  model.project = 'demo';
  return {model, api, calls, files};
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

function pausePut(f, path) {
  const started = deferred(), released = deferred();
  f.model.api = async (method, url, body) => {
    if (method === 'PUT' && body.path === path) {
      started.resolve();
      await released.promise;
    }
    return f.api(method, url, body);
  };
  return {started: started.promise, release: released.resolve};
}

test('opened is emitted once for the cached document, after it is tracked', async () => {
  const {model} = fixture(), replies = [], events = [];
  assert.equal(model.onDraftEvent, null);
  model.api = () => new Promise(resolve => replies.push(resolve));
  model.onDraftEvent = event => {
    assert.equal(model.documents.get(model.key(event.doc.path, event.doc.project)), event.doc);
    events.push(event);
  };
  const first = model.open('utils.py'), second = model.open('utils.py');
  replies[0]({content: 'device'});
  const doc = await first;
  replies[1]({content: 'stale'});
  assert.equal(await second, doc);
  assert.equal(await model.open('utils.py'), doc);
  assert.deepEqual(events, [{type: 'opened', doc}]);
});

test('a main-file saved event precedes generation, even when generation later fails', async () => {
  const {model, files} = fixture(), order = [];
  model.onDraftEvent = event => {
    order.push(event.type);
    if (event.type === 'saved') {
      assert.equal(event.doc.saved, event.content);
      assert.equal(files.demo[event.doc.path], event.content);
    }
  };
  const doc = await model.open('utils.py');
  model.edit(doc, 'draft');
  model.generateUi = async () => { order.push('generate'); throw new Error('generated output failed'); };
  await assert.rejects(model.save(doc), /generated output failed/);
  assert.deepEqual(order, ['opened', 'edit', 'saved', 'generate']);
  assert.equal(model.dirty(doc), false);
});

test('failed main-file saves keep the draft and emit no saved event', async () => {
  const {model} = fixture(), events = [];
  const doc = await model.open('utils.py');
  model.onDraftEvent = event => events.push(event.type);
  model.edit(doc, 'draft');
  model.api = async () => { throw new Error('disk full'); };
  await assert.rejects(model.save(doc), /disk full/);
  assert.deepEqual(events, ['edit']);
  assert.equal(doc.saved, 'value = 1\n');
  assert.equal(doc.content, 'draft');
});

test('saved identifies the submitted revision while preserving newer input', async () => {
  const f = fixture(), doc = await f.model.open('utils.py'), events = [];
  f.model.onDraftEvent = event => events.push({type: event.type, content: event.content, current: doc.content, saved: doc.saved});
  f.model.edit(doc, 'revision 1');
  const put = pausePut(f, 'utils.py'), saving = f.model.save(doc);
  await put.started;
  f.model.edit(doc, 'revision 2');
  put.release();
  await saving;
  assert.deepEqual(events, [
    {type: 'edit', content: undefined, current: 'revision 1', saved: 'value = 1\n'},
    {type: 'edit', content: undefined, current: 'revision 2', saved: 'value = 1\n'},
    {type: 'saved', content: 'revision 1', current: 'revision 2', saved: 'revision 1'},
  ]);
  assert.equal(f.model.dirty(doc), true);
  assert.equal(f.files.demo['utils.py'], 'revision 1');
});

test('throwing and rejected observers cannot interrupt model operations', async () => {
  const {model, files} = fixture();
  model.onDraftEvent = () => { throw new Error('storage unavailable'); };
  const doc = await model.open('utils.py');
  model.edit(doc, 'first');
  await model.save(doc);
  model.onDraftEvent = () => Promise.reject(new Error('storage transaction failed'));
  model.edit(doc, 'second');
  await model.save(doc);
  model.close(doc);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(files.demo['utils.py'], 'second');
  assert.equal(model.documents.size, 0);
});

test('close reports discard before dropping the document without changing the device', async () => {
  const {model, files} = fixture(), doc = await model.open('utils.py'), events = [];
  model.edit(doc, 'discarded text');
  model.onDraftEvent = event => {
    assert.equal(model.documents.get(model.key(doc.path)), doc);
    events.push(event);
  };
  model.close(doc);
  assert.deepEqual(events, [{type: 'discard', doc}]);
  assert.equal(model.documents.has(model.key(doc.path)), false);
  assert.equal(files.demo['utils.py'], 'value = 1\n');
});

test('remove reports successful or already-missing deletion before dropping the document', async () => {
  for (const missing of [false, true]) {
    const {model, files} = fixture(), doc = await model.open('utils.py'), events = [];
    if (missing) delete files.demo['utils.py'];
    model.onDraftEvent = event => {
      assert.equal(model.documents.get(model.key(doc.path)), doc);
      assert.equal('utils.py' in files.demo, false);
      events.push(event);
    };
    await model.remove(doc);
    assert.deepEqual(events, [{type: 'remove', doc}]);
    assert.equal(model.documents.has(model.key(doc.path)), false);
  }
});

test('failed deletes and moves emit no lifecycle event and retain tracked documents', async () => {
  const {model} = fixture(), doc = await model.open('utils.py'), events = [];
  model.onDraftEvent = event => events.push(event);
  model.api = async () => { throw new Error('device unavailable'); };
  await assert.rejects(model.remove(doc), /device unavailable/);
  await assert.rejects(model.removeFolder('pkg', 'demo', true), /device unavailable/);
  await assert.rejects(model.move('utils.py', 'renamed.py'), /device unavailable/);
  assert.deepEqual(events, []);
  assert.equal(doc.path, 'utils.py');
  assert.equal(model.documents.get(model.key('utils.py')), doc);
});

test('folder deletion reports its successful scope and preserves the API result', async () => {
  const {model, files} = fixture(), events = [];
  model.onDraftEvent = event => {
    assert.equal('pkg/a.py' in files.demo, false);
    assert.equal('pkg/sub/b.py' in files.demo, false);
    events.push(event);
  };
  assert.deepEqual(await model.removeFolder('pkg', 'demo', true), {ok: true, path: 'pkg'});
  assert.deepEqual(events, [{type: 'removeFolder', project: 'demo', path: 'pkg'}]);
  assert.equal(files.other['pkg/a.py'], 'other project');
});

test('move reports old paths after all matching project documents follow the new prefix', async () => {
  const {model} = fixture(), a = await model.open('pkg/a.py'), b = await model.open('pkg/sub/b.py');
  const sibling = await model.open('library.py'), other = await model.open('pkg/a.py', 'other'), events = [];
  model.edit(a, 'unsaved');
  model.onDraftEvent = event => {
    assert.equal(model.documents.get(model.key('renamed/a.py')), a);
    assert.equal(model.documents.get(model.key('renamed/sub/b.py')), b);
    assert.equal(model.documents.has(model.key('pkg/a.py')), false);
    events.push(event);
  };
  assert.equal(await model.move(' pkg/ ', ' renamed/ '), 'renamed');
  assert.deepEqual(events, [{type: 'move', project: 'demo', from: 'pkg', to: 'renamed', documents: [
    {doc: a, oldPath: 'pkg/a.py'}, {doc: b, oldPath: 'pkg/sub/b.py'},
  ]}]);
  assert.equal(a.content, 'unsaved');
  assert.equal(sibling.path, 'library.py');
  assert.equal(other.path, 'pkg/a.py');
  await model.move('renamed', 'renamed');
  assert.equal(events.length, 1);
});

test('replace, symbol rename and undo use the same edit lifecycle as direct input', async () => {
  const {model} = fixture(), doc = await model.open('utils.py'), events = [];
  model.edit(doc, 'value = 2\n');
  model.onDraftEvent = event => events.push({type: event.type, content: doc.content});
  await model.replaceInFiles(['utils.py'], 'value', 'count');
  await model.undoReplace();
  await model.renameInFiles([{path: 'utils.py', line: 1, col: 0}], 'value', 'total');
  await model.undoReplace();
  assert.deepEqual(events, [
    {type: 'edit', content: 'count = 2\n'}, {type: 'edit', content: 'value = 2\n'},
    {type: 'edit', content: 'total = 2\n'}, {type: 'edit', content: 'value = 2\n'},
  ]);
  assert.equal(doc.saved, 'value = 1\n');
});

test('binary edit rejection does not report an edit or saved revision', async () => {
  const {model, files} = fixture(), events = [];
  files.demo['image.png'] = {content: 'iVBOR', encoding: 'base64'};
  const doc = await model.open('image.png');
  model.onDraftEvent = event => events.push(event);
  assert.throws(() => model.edit(doc, 'text'), /二进制/);
  await assert.rejects(model.save(doc), /二进制/);
  assert.deepEqual(events, []);
});

test('generated files notify their written revision and leave initially dirty tabs alone', async () => {
  const {model, files} = fixture(), spec = Form.newSpec('form'), events = [];
  files.demo['res/ui/main.html'] = 'old html';
  files.demo['ui_main.py'] = 'old module';
  const html = await model.open('res/ui/main.html'), py = await model.open('ui_main.py');
  model.edit(py, '# keep my edits');
  model.onDraftEvent = event => events.push(event);
  const result = await model.generateUi('demo', 'res/ui/main.ui.json', Form.serializeSpec(spec));
  assert.deepEqual(result.files, ['res/ui/main.html']);
  assert.equal(html.content, files.demo['res/ui/main.html']);
  assert.equal(html.saved, html.content);
  assert.deepEqual(events, [{type: 'saved', doc: html, content: html.content}]);
  assert.equal(py.content, '# keep my edits');
  assert.equal(files.demo['ui_main.py'], 'old module');
});

test('typing during generated PUT preserves new content and advances its saved baseline', async () => {
  const f = fixture(), spec = Form.newSpec('form'), events = [];
  f.files.demo['res/ui/main.html'] = 'old html';
  const doc = await f.model.open('res/ui/main.html'), put = pausePut(f, doc.path);
  f.model.onDraftEvent = event => events.push({type: event.type, content: event.content, current: doc.content, saved: doc.saved});
  const generating = f.model.generateUi('demo', 'res/ui/main.ui.json', Form.serializeSpec(spec));
  await put.started;
  f.model.edit(doc, '<!-- typed while generating -->');
  put.release();
  await generating;
  const output = f.files.demo[doc.path];
  assert.equal(doc.content, '<!-- typed while generating -->');
  assert.equal(doc.saved, output);
  assert.equal(f.model.dirty(doc), true);
  assert.deepEqual(events, [
    {type: 'edit', content: undefined, current: doc.content, saved: 'old html'},
    {type: 'saved', content: output, current: doc.content, saved: output},
  ]);
});

test('generated PUT cannot mutate or report a document discarded and reopened during the request', async () => {
  const f = fixture(), spec = Form.newSpec('form'), events = [];
  f.files.demo['res/ui/main.html'] = 'old html';
  const doc = await f.model.open('res/ui/main.html'), put = pausePut(f, doc.path);
  const generating = f.model.generateUi('demo', 'res/ui/main.ui.json', Form.serializeSpec(spec));
  await put.started;
  f.model.close(doc);
  const reopened = await f.model.open(doc.path);
  f.model.onDraftEvent = event => events.push(event);
  put.release();
  await generating;
  assert.equal(doc.content, 'old html');
  assert.equal(reopened.content, 'old html');
  assert.notEqual(reopened, doc);
  assert.deepEqual(events, []);
});
