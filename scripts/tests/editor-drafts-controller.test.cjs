const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {EditorModel} = require('../../android/app/src/main/assets/tools/editor-model.js');
const Drafts = require('../../android/app/src/main/assets/tools/editor-drafts.js');

const SOURCE = fs.readFileSync(path.join(__dirname, '../../android/app/src/main/assets/tools/editor-drafts-ui.js'), 'utf8');
const IDENTITY = {device_id: 'device-1', app_id: 'xscript.app'};
const SCOPE = JSON.stringify(['http://device.test', IDENTITY.device_id, IDENTITY.app_id]);
const settle = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

// Only the DOM surface mount uses; recovery scheduling still runs against the real EditorModel.
function fakeDocument() {
  const doc = {activeElement: null};
  class Element {
    constructor() { this.children = []; this.nodes = new Map(); this.dataset = {}; this.hidden = false; this.disabled = false; this.value = ''; this.textContent = ''; this.inert = false; this.classList = {toggle() {}}; }
    appendChild(node) { this.children.push(node); return node; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    querySelector(selector) { if (!this.nodes.has(selector)) this.nodes.set(selector, new Element()); return this.nodes.get(selector); }
    querySelectorAll() { return []; }
    addEventListener() {}
    getClientRects() { return [{}]; }
    focus() { doc.activeElement = this; }
  }
  const ids = new Map();
  doc.body = new Element();
  doc.createElement = () => new Element();
  doc.getElementById = id => { if (!ids.has(id)) ids.set(id, new Element()); return ids.get(id); };
  doc.querySelector = () => null;
  doc.querySelectorAll = () => [];
  doc.addEventListener = () => {};
  return doc;
}

async function harness() {
  const document = fakeDocument(), values = new Map(), calls = [], timers = new Map();
  let clock = 0, current, nextPut = null, remoteText = 'device A', confirm = async () => true;
  const db = {
    async list(scope, project, file) { return [...values.values()].filter(value => value.scope === scope && value.project === project && (file === undefined || value.path === file)).map(value => structuredClone(value)); },
    async get(id) { return values.has(id) ? structuredClone(values.get(id)) : null; },
    async put(value) {
      const pending = nextPut; nextPut = null;
      if (pending) { pending.started.resolve(); await pending.released.promise; }
      values.set(value.id, structuredClone(value));
    },
    async remove(id) { return values.delete(id); },
  };
  const api = async (method, url, body) => {
    calls.push({method, url, body});
    if (method === 'GET' && url === '/status') return {...IDENTITY};
    if (method === 'GET' && url.includes('/file?')) return {content: remoteText, encoding: 'utf-8'};
    if (method === 'PUT') { remoteText = body.content; return {ok: true}; }
    return {ok: true};
  };
  const model = new EditorModel(api); model.project = 'demo';
  current = await model.open('utils.py');
  const window = {EditorDrafts: {...Drafts, openStore: async () => db}, addEventListener() {}};
  vm.runInNewContext(SOURCE, {window, document, location: {origin: 'http://device.test'}, URL, Blob,
    XS: {confirm: (...args) => confirm(...args)},
    setTimeout: fn => { const id = ++clock; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id),
  });
  const ui = window.EditorDraftsUI.mount({model, getCurrent: () => current, show: doc => {current = doc;}, isPending: () => false});
  ui.observeStatus(IDENTITY);
  await settle();
  return {model, api, ui, db, document, values, calls, doc: current,
    setCurrent: value => {current = value;}, setRemote: value => {remoteText = value;},
    setConfirm: fn => {confirm = fn;},
    pauseNextPut() { const started = deferred(), released = deferred(); nextPut = {started, released}; return {started: started.promise, release: released.resolve}; },
    seed(content, base = 'device A', writer = 'old-page') {
      const value = {version: 1, scope: SCOPE, project: 'demo', path: 'utils.py', writer, content, base, updatedAt: Date.now(), reason: 'editing'};
      value.id = Drafts.key(value.scope, value.project, value.path, writer);
      values.set(value.id, value); return value;
    },
  };
}

async function openPreview(h) {
  h.document.getElementById('drafts').onclick();
  await settle();
  const overlay = h.document.body.children[0], list = overlay.querySelector('[data-part="list"]');
  const preview = list.children[0].children.find(node => node.textContent === '预览恢复');
  await preview.onclick();
  return overlay;
}

test('controller saves the newest dirty revision when an earlier IndexedDB put is in progress', async () => {
  const h = await harness(), pending = h.pauseNextPut();
  h.model.edit(h.doc, 'revision 1');
  const first = h.ui.flush();
  await pending.started;
  h.model.edit(h.doc, 'revision 2');
  pending.release();
  await first;
  await h.ui.flush();
  const records = await h.db.list(SCOPE, 'demo', 'utils.py');
  assert.equal(records.length, 1);
  assert.equal(records[0].content, 'revision 2');
  assert.equal(records[0].base, 'device A');
});

test('discard removes the current page draft after an already-started IndexedDB put', async () => {
  const h = await harness(), pending = h.pauseNextPut();
  h.model.edit(h.doc, 'discard me');
  const writing = h.ui.flush();
  await pending.started;
  h.model.close(h.doc); h.setCurrent(null);
  pending.release();
  await writing;
  await h.ui.flush();
  assert.equal((await h.db.list(SCOPE, 'demo', 'utils.py')).length, 0);
});

test('a late saved event cannot resurrect text discarded while the device PUT was pending', async () => {
  const h = await harness(), started = deferred(), released = deferred();
  h.model.api = async (method, url, body) => {
    if (method === 'PUT') { started.resolve(); await released.promise; }
    return h.api(method, url, body);
  };
  h.model.edit(h.doc, 'submitted revision');
  const saving = h.model.save(h.doc);
  await started.promise;
  h.model.edit(h.doc, 'discarded newer revision');
  h.model.close(h.doc); h.setCurrent(null);
  await h.ui.flush();
  released.resolve();
  await saving;
  await h.ui.flush();
  assert.equal((await h.db.list(SCOPE, 'demo', 'utils.py')).length, 0);
});

test('saving an older revision keeps the newer draft against the submitted baseline', async () => {
  const h = await harness(), started = deferred(), released = deferred();
  h.model.api = async (method, url, body) => {
    if (method === 'PUT') { started.resolve(); await released.promise; }
    return h.api(method, url, body);
  };
  h.model.edit(h.doc, 'submitted revision');
  const saving = h.model.save(h.doc);
  await started.promise;
  h.model.edit(h.doc, 'newer revision');
  released.resolve();
  await saving;
  await h.ui.flush();
  const records = await h.db.list(SCOPE, 'demo', 'utils.py');
  assert.equal(records.length, 1);
  assert.equal(records[0].content, 'newer revision');
  assert.equal(records[0].base, 'submitted revision');
});

test('discard clears only the current page writer and preserves older-page history', async () => {
  const h = await harness(), historical = h.seed('old recovery text');
  h.model.edit(h.doc, 'current page text');
  await h.ui.flush();
  assert.equal((await h.db.list(SCOPE, 'demo', 'utils.py')).length, 2);
  h.model.close(h.doc); h.setCurrent(null);
  await h.ui.flush();
  assert.deepEqual(await h.db.list(SCOPE, 'demo', 'utils.py'), [historical]);
});

test('rename backs up the new path and leaves old-path recovery history for manual cleanup', async () => {
  const h = await harness();
  h.model.edit(h.doc, 'unsaved rename');
  await h.ui.flush();
  const [old] = await h.db.list(SCOPE, 'demo', 'utils.py');
  await h.model.move('utils.py', 'renamed.py');
  await h.ui.flush();
  const records = await h.db.list(SCOPE, 'demo');
  assert.deepEqual(records.map(value => value.path).sort(), ['renamed.py', 'utils.py']);
  assert.deepEqual(await h.db.get(old.id), old);
  h.model.close(h.doc); h.setCurrent(null);
  await h.ui.flush();
  assert.deepEqual(await h.db.list(SCOPE, 'demo'), [old]);
});

test('restore uses the freshly verified remote baseline even when the open cache is clean and stale', async () => {
  const h = await harness();
  h.seed('device A');
  h.setRemote('device B');
  const overlay = await openPreview(h);
  await overlay.querySelector('[data-a="restore"]').onclick();
  assert.equal(h.doc.content, 'device A');
  assert.equal(h.doc.saved, 'device B');
  assert.equal(h.model.dirty(h.doc), true);
  assert.equal(h.calls.some(call => call.method !== 'GET'), false);
  const records = await h.db.list(SCOPE, 'demo', 'utils.py');
  assert.equal(records.some(record => record.reason === 'before-restore' && record.content === 'device A' && record.base === 'device A'), true);
});

test('cancelled restore leaves the current editor and local records unchanged', async () => {
  const h = await harness(), historical = h.seed('recovery content');
  const overlay = await openPreview(h);
  h.setConfirm(async () => false);
  await overlay.querySelector('[data-a="restore"]').onclick();
  assert.equal(h.doc.content, 'device A');
  assert.deepEqual(await h.db.list(SCOPE, 'demo'), [historical]);
  assert.equal(h.calls.some(call => call.method !== 'GET'), false);
});

test('typing during restore confirmation cancels the restore and keeps the new draft', async () => {
  const h = await harness(), historical = h.seed('recovery content');
  const overlay = await openPreview(h);
  h.setConfirm(async () => { h.model.edit(h.doc, 'typed during confirmation'); return true; });
  await overlay.querySelector('[data-a="restore"]').onclick();
  await h.ui.flush();
  assert.equal(h.doc.content, 'typed during confirmation');
  assert.match(overlay.querySelector('[data-part="error"]').textContent, /确认期间文档已变化/);
  const records = await h.db.list(SCOPE, 'demo');
  assert.equal(records.some(value => value.reason === 'before-restore'), false);
  assert.deepEqual(await h.db.get(historical.id), historical);
  assert.equal(records.some(value => value.content === 'typed during confirmation'), true);
});

test('failed before-restore protection leaves current text untouched', async () => {
  const h = await harness(), historical = h.seed('recovery content');
  const overlay = await openPreview(h), put = h.db.put;
  h.db.put = async value => { if (value.reason === 'before-restore') throw new Error('quota exceeded'); return put(value); };
  await overlay.querySelector('[data-a="restore"]').onclick();
  assert.equal(h.doc.content, 'device A');
  assert.equal(h.doc.saved, 'device A');
  assert.match(overlay.querySelector('[data-part="error"]').textContent, /quota exceeded/);
  assert.deepEqual(await h.db.list(SCOPE, 'demo'), [historical]);
});

test('restore rechecks the live device identity and stops when the endpoint changes devices', async () => {
  const h = await harness(), historical = h.seed('recovery content');
  const overlay = await openPreview(h);
  h.model.api = (method, url, body) => method === 'GET' && url === '/status' ?
    Promise.resolve({device_id: 'another-device', app_id: IDENTITY.app_id}) : h.api(method, url, body);
  await overlay.querySelector('[data-a="restore"]').onclick();
  assert.equal(h.doc.content, 'device A');
  assert.match(overlay.querySelector('[data-part="error"]').textContent, /设备身份变化/);
  assert.deepEqual(await h.db.list(SCOPE, 'demo'), [historical]);
});

test('losing a known device identity pauses old-scope backups and restores until the page is refreshed', async () => {
  for (const unknown of [{device_id: '', app_id: IDENTITY.app_id}, {app_id: IDENTITY.app_id}]) {
    const h = await harness();
    h.seed('historical recovery text');
    const overlay = await openPreview(h);
    h.model.edit(h.doc, 'previous device draft');
    await h.ui.flush();
    const records = await h.db.list(SCOPE, 'demo');
    h.model.edit(h.doc, 'pending text when identity vanished');
    h.ui.observeStatus(unknown);
    await h.ui.flush();
    assert.deepEqual(await h.db.list(SCOPE, 'demo'), records);
    assert.match(h.document.getElementById('draft-status').textContent, /身份.*(?:未知|变化|丢失)|(?:未知|变化|丢失).*身份/);
    assert.match(h.document.getElementById('draft-status').textContent, /暂停.*刷新/);
    h.ui.observeStatus(IDENTITY);
    h.model.edit(h.doc, 'still paused after the device reports an identity again');
    await h.ui.flush();
    assert.deepEqual(await h.db.list(SCOPE, 'demo'), records);
    await overlay.querySelector('[data-a="restore"]').onclick();
    assert.equal(h.doc.content, 'still paused after the device reports an identity again');
    assert.match(overlay.querySelector('[data-part="error"]').textContent, /变化|身份|刷新/);
    assert.deepEqual(await h.db.list(SCOPE, 'demo'), records);
    assert.equal(h.calls.some(call => call.method !== 'GET'), false);
  }
});
