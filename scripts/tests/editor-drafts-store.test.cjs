/* Native IndexedDB checks for editor drafts. Permission/quota failures below are explicitly injected. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const cdp = require('./cdp.cjs');
const CHROME = cdp.find();
const modulePath = path.resolve(__dirname, '../../android/app/src/main/assets/tools/editor-drafts.js');

test('editor draft store commits through native IndexedDB', {skip: !CHROME, timeout: 180000 + cdp.LAUNCH_BUDGET_MS}, async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/editor-drafts.js') {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.end(fs.readFileSync(modulePath));
    } else {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><meta charset="utf-8"><title>Editor draft store test</title><script src="/editor-drafts.js"></script>');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await cdp.launch(CHROME);
    const base = 'http://127.0.0.1:' + server.address().port;
    const prepare = () => browser.eval(() => {
      window.draftScope = JSON.stringify([location.origin, 'native-device', 'com.xscript.app']);
      window.draftConnections = [];
      window.draftNames = new Set();
      window.makeDraft = (options = {}) => {
        const scope = options.scope ?? draftScope, project = options.project ?? 'demo';
        const path = options.path ?? 'main.py', writer = options.writer ?? 'writer-a';
        return {version: 1, id: EditorDrafts.key(scope, project, path, writer), scope, project, path, writer,
          content: options.content ?? 'print("本地草稿 😀")\n', base: options.base ?? '',
          updatedAt: options.updatedAt ?? 1000, reason: options.reason ?? 'editing'};
      };
      window.openDrafts = async label => {
        const name = 'xscript-editor-drafts-native-' + label;
        draftNames.add(name);
        const store = await EditorDrafts.openStore({name});
        draftConnections.push(store);
        return store;
      };
      window.disposeDrafts = async () => {
        for (const store of draftConnections) store.close();
        draftConnections.length = 0;
        for (const name of draftNames) await new Promise((resolve, reject) => {
          const request = indexedDB.deleteDatabase(name);
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
          request.onblocked = () => reject(new Error('test database still has an open connection: ' + name));
        });
        draftNames.clear();
      };
    });
    await browser.goto(base);
    await prepare();
    const check = (name, body) => t.test(name, async () => {
      try { await body(); }
      finally { await browser.eval(() => disposeDrafts()); }
    });

    await check('put/get/list clone complete records and filters isolate devices, projects and paths', async () => {
      const result = await browser.eval(async () => {
        const store = await openDrafts('clones');
        const original = makeDraft({content: '\n中文 😀 "quoted"\u0000\n'});
        const expected = {...original};
        const pending = store.put(original);
        original.content = 'changed caller';
        const committed = await pending;
        const returned = {...committed};
        committed.content = 'changed put result';
        const loaded = await store.get(expected.id);
        loaded.base = 'changed get result';
        await store.put(makeDraft({writer: 'writer-b', content: '', base: ''}));
        await store.put(makeDraft({project: 'other'}));
        await store.put(makeDraft({path: 'nested/helper.py'}));
        await store.put(makeDraft({scope: JSON.stringify([location.origin, 'another-device', 'com.xscript.app'])}));
        const listed = await store.list(draftScope, 'demo', 'main.py');
        listed[0].content = 'changed list result';
        return {expected, returned, persisted: await store.get(expected.id), missing: await store.get(makeDraft({writer: 'missing'}).id),
          counts: [(await store.list(draftScope)).length, (await store.list(draftScope, 'demo')).length,
            (await store.list(draftScope, 'demo', 'main.py')).length],
          clean: (await store.get(makeDraft({writer: 'writer-b'}).id)).content};
      });
      assert.deepEqual(result.returned, result.expected);
      assert.deepEqual(result.persisted, result.expected);
      assert.equal(result.missing, null);
      assert.deepEqual(result.counts, [4, 3, 2]);
      assert.equal(result.clean, '');
    });

    await check('a page reload reads committed drafts and removal reports whether a record existed', async () => {
      await browser.eval(async () => {
        const store = await openDrafts('reload');
        await store.put(makeDraft({content: 'survives navigation', reason: 'before-restore'}));
      });
      await browser.goto(base);
      await prepare();
      assert.deepEqual(await browser.eval(async () => {
        const store = await openDrafts('reload'), id = makeDraft().id;
        const record = await store.get(id);
        return [record.content, record.reason, await store.remove(id), await store.remove(id), await store.get(id),
          (await store.list(draftScope)).length];
      }), ['survives navigation', 'before-restore', true, false, null, 0]);
    });

    await check('two connections can replace one writer without creating duplicate drafts', async () => {
      assert.deepEqual(await browser.eval(async () => {
        const first = await openDrafts('same-writer'), second = await openDrafts('same-writer');
        const outcomes = await Promise.allSettled([
          first.put(makeDraft({content: 'first revision'})), second.put(makeDraft({content: 'second revision', updatedAt: 2000})),
        ]);
        const records = await first.list(draftScope);
        return [outcomes.filter(item => item.status === 'fulfilled').length, records.length,
          ['first revision', 'second revision'].includes(records[0].content)];
      }), [2, 1, true]);
    });

    await check('competing connections cannot exceed the record budget; a full store still allows replacement', async () => {
      const observed = await browser.eval(async () => {
        const first = await openDrafts('count'), second = await openDrafts('count');
        const limit = EditorDrafts.LIMITS.MAX_RECORDS;
        for (let i = 0; i < limit - 1; i++) await first.put(makeDraft({path: 'file-' + i + '.py'}));
        const outcomes = await Promise.allSettled([
          first.put(makeDraft({path: 'last-a.py'})), second.put(makeDraft({path: 'last-b.py'})),
        ]);
        await first.put(makeDraft({path: 'file-0.py', content: 'replacement while full'}));
        return {limit, committed: outcomes.filter(item => item.status === 'fulfilled').length,
          errors: outcomes.filter(item => item.status === 'rejected').map(item => item.reason.message),
          count: (await first.list(draftScope)).length, replacement: (await first.get(makeDraft({path: 'file-0.py'}).id)).content};
      });
      assert.equal(observed.committed, 1);
      assert.equal(observed.count, observed.limit);
      assert.equal(observed.errors.length, 1);
      assert.match(observed.errors[0], /[\u4e00-\u9fff]/);
      assert.equal(observed.replacement, 'replacement while full');
    });

    await check('competing large writes cannot exceed the total UTF-8 budget and replacement releases old bytes', async () => {
      const observed = await browser.eval(async () => {
        const first = await openDrafts('bytes'), second = await openDrafts('bytes');
        const content = '中'.repeat(Math.floor((EditorDrafts.LIMITS.MAX_TEXT_BYTES - 8192) / 3));
        const sample = makeDraft({content}), bytes = record => new TextEncoder().encode(JSON.stringify(record)).byteLength;
        let used = 0, count = 0;
        while (used + bytes(makeDraft({path: 'large-' + count + '.py', content})) * 2 <= EditorDrafts.LIMITS.MAX_BYTES) {
          const record = makeDraft({path: 'large-' + count + '.py', content});
          await first.put(record); used += bytes(record); count++;
        }
        const a = makeDraft({path: 'last-a.py', content}), b = makeDraft({path: 'last-b.py', content});
        const outcomes = await Promise.allSettled([first.put(a), second.put(b)]);
        const records = await first.list(draftScope), actual = records.reduce((sum, record) => sum + bytes(record), 0);
        const failed = outcomes[0].status === 'rejected' ? a : b;
        // Abort after a real drafts.put request succeeds. Both text and its size metadata must roll back.
        const originalPut = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          const request = originalPut.apply(this, args);
          if (this.name === 'drafts') {
            const transaction = this.transaction;
            request.addEventListener('success', () => transaction.abort(), {once: true});
          }
          return request;
        };
        let aborted = false;
        try { await first.put(makeDraft({path: 'large-0.py', content: ''})); }
        catch (_) { aborted = true; }
        finally { IDBObjectStore.prototype.put = originalPut; }
        let stillFull = false;
        try { await second.put(failed); } catch (_) { stillFull = true; }
        const afterAbort = await first.list(draftScope);
        await first.put(makeDraft({path: 'large-0.py', content: ''}));
        await second.put(failed);
        const final = await first.list(draftScope);
        return {committed: outcomes.filter(item => item.status === 'fulfilled').length,
          errors: outcomes.filter(item => item.status === 'rejected').map(item => item.reason.message),
          bounded: actual <= EditorDrafts.LIMITS.MAX_BYTES, noRoomForAnother: actual + bytes(sample) > EditorDrafts.LIMITS.MAX_BYTES,
          aborted, stillFull, unchangedBudget: afterAbort.reduce((sum, record) => sum + bytes(record), 0) === actual,
          finalBounded: final.reduce((sum, record) => sum + bytes(record), 0) <= EditorDrafts.LIMITS.MAX_BYTES,
          retried: !!(await first.get(failed.id)), shortened: (await first.get(makeDraft({path: 'large-0.py'}).id)).content};
      });
      assert.equal(observed.committed, 1);
      assert.equal(observed.errors.length, 1);
      assert.match(observed.errors[0], /[\u4e00-\u9fff]/);
      assert.equal(observed.bounded, true);
      assert.equal(observed.noRoomForAnother, true);
      assert.equal(observed.aborted, true);
      assert.equal(observed.stillFull, true);
      assert.equal(observed.unchangedBudget, true);
      assert.equal(observed.finalBounded, true);
      assert.equal(observed.retried, true);
      assert.equal(observed.shortened, '');
    });

    await check('oversized text and an injected quota abort preserve the previous committed draft', async () => {
      const observed = await browser.eval(async () => {
        const store = await openDrafts('abort'), old = makeDraft({content: 'keep this draft', base: 'saved version'});
        await store.put(old);
        let tooLarge = '';
        try { await store.put(makeDraft({content: 'x'.repeat(EditorDrafts.LIMITS.MAX_TEXT_BYTES), base: 'x'})); }
        catch (error) { tooLarge = error.message; }
        const originals = {put: IDBObjectStore.prototype.put, add: IDBObjectStore.prototype.add};
        for (const method of ['put', 'add']) IDBObjectStore.prototype[method] = function (...args) {
          const request = originals[method].apply(this, args), transaction = this.transaction;
          queueMicrotask(() => { try { transaction.abort(); } catch {} });
          throw new DOMException('injected quota failure after scheduling write', 'QuotaExceededError');
        };
        let quota = '';
        try { await store.put(makeDraft({content: 'must not commit', updatedAt: 2000})); }
        catch (error) { quota = error.message; }
        finally { for (const method of ['put', 'add']) IDBObjectStore.prototype[method] = originals[method]; }
        return {tooLarge, quota, record: await store.get(old.id), old, count: (await store.list(draftScope)).length};
      });
      assert.match(observed.tooLarge, /[\u4e00-\u9fff]/);
      assert.match(observed.quota, /[\u4e00-\u9fff]/);
      assert.deepEqual(observed.record, observed.old);
      assert.equal(observed.count, 1);
    });

    await check('an injected open denial reports failure without changing existing records', async () => {
      const observed = await browser.eval(async () => {
        const store = await openDrafts('denied'), original = makeDraft({content: 'existing backup'});
        await store.put(original);
        let denied = '';
        try { await EditorDrafts.openStore({name: 'xscript-editor-drafts-native-denied', indexedDB: {
          open() { throw new DOMException('injected storage permission denial', 'SecurityError'); },
        }}); }
        catch (error) { denied = error.message; }
        return {denied, original, persisted: await store.get(original.id)};
      });
      assert.match(observed.denied, /[\u4e00-\u9fff]/);
      assert.deepEqual(observed.persisted, observed.original);
    });

    await check('versionchange closes the old connection so another client can upgrade', async () => {
      const observed = await browser.eval(async () => {
        const store = await openDrafts('upgrade'), name = 'xscript-editor-drafts-native-upgrade';
        await store.put(makeDraft({content: 'retained across database upgrade'}));
        const version = await new Promise((resolve, reject) => {
          const request = indexedDB.open(name);
          request.onsuccess = () => { const db = request.result; resolve(db.version); db.close(); };
          request.onerror = () => reject(request.error);
        });
        await new Promise((resolve, reject) => {
          const request = indexedDB.open(name, version + 1), timer = setTimeout(() => reject(new Error('upgrade blocked by old draft connection')), 5000);
          request.onsuccess = () => { clearTimeout(timer); request.result.close(); resolve(); };
          request.onerror = () => { clearTimeout(timer); reject(request.error); };
        });
        let closed = '';
        try { await store.list(draftScope); } catch (error) { closed = error.message; }
        store.close();
        return {upgraded: true, closed};
      });
      assert.equal(observed.upgraded, true);
      assert.match(observed.closed, /[\u4e00-\u9fff]/);
    });

    await check('a blocked native upgrade rejects and closes a connection that succeeds later', async () => {
      assert.deepEqual(await browser.eval(async () => {
        const name = 'xscript-editor-drafts-native-blocked';
        draftNames.add(name);
        const holder = await new Promise((resolve, reject) => {
          const request = indexedDB.open(name, 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        let error = '';
        try {
          await Promise.race([
            EditorDrafts.openStore({name, indexedDB: {open(dbName) { return indexedDB.open(dbName, 2); }}}),
            new Promise((_, reject) => setTimeout(() => reject(new Error('blocked open did not reject')), 5000)),
          ]);
        } catch (failure) { error = failure.message; }
        finally { holder.close(); }
        // The blocked request may now succeed. Deletion only completes if its late connection is closed.
        await new Promise((resolve, reject) => {
          const request = indexedDB.deleteDatabase(name), timer = setTimeout(() => reject(new Error('late open leaked a database connection')), 5000);
          request.onsuccess = () => { clearTimeout(timer); resolve(); };
          request.onerror = () => { clearTimeout(timer); reject(request.error); };
        });
        draftNames.delete(name);
        return [/[\u4e00-\u9fff]/.test(error), true];
      }), [true, true]);
    });
    assert.deepEqual(browser.errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
