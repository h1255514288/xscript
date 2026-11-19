/* Native IndexedDB transactions. No phone or mock vision results; write abort is explicitly injected below. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const cdp = require('./cdp.cjs');
const CHROME = cdp.find();
const moduleSource = fs.readFileSync(path.resolve(__dirname, '../../android/app/src/main/assets/tools/vision-assets.js'));

test('vision asset library uses native IndexedDB atomically', { skip: !CHROME, timeout: 180000 + cdp.LAUNCH_BUDGET_MS }, async t => {
  const server = http.createServer((req, res) => {
    if (req.url === '/vision-assets.js') { res.setHeader('Content-Type', 'application/javascript; charset=utf-8'); res.end(moduleSource); }
    else { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><meta charset="utf-8"><title>Asset library test</title><script src="/vision-assets.js"></script>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await cdp.launch(CHROME);
    const base = 'http://127.0.0.1:' + server.address().port;
    await browser.goto(base);
    const prepare = () => browser.eval(async () => {
      window.library = await XS_VISION_ASSETS.openLibrary();
      window.makeAsset = (id = 'basic', pngBytes = 33, imageCount = 1) => {
        const header = new Uint8Array(pngBytes);
        header.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,100,0,0,0,80,8,6]);
        let binary = '';
        for (let i = 0; i < header.length; i += 32768) binary += String.fromCharCode(...header.subarray(i, i + 32768));
        const png = 'data:image/png;base64,' + btoa(binary);
        return { format: 'xscript-vision-asset', version: 1, id, name: id, createdAt: 1000, updatedAt: 1000,
          plugin: 'FindColors', codeStyle: 'xscript', source: { image: 'source', label: '', capturedAt: null }, selection: null,
          config: { slots: Array(9).fill(null), rect: null, diff: 0.98, ori: 2, space: 0, all: false },
          images: Array.from({ length: imageCount }, (_, i) => ({ key: i ? 'extra-' + i : 'source', width: 100, height: 80, png })) };
      };
      window.clearAssets = async () => { for (const asset of await library.list()) await library.remove(asset.id); };
    });
    await prepare();

    await t.test('add/get/list clone their values; duplicate IDs preserve existing data', async () => {
      assert.deepEqual(await browser.eval(async () => {
        const original = makeAsset('first');
        const added = await library.add(original); original.name = 'mutated caller'; added.config.space = 400;
        const loaded = await library.get('first'); const persisted = loaded.name;
        loaded.name = 'mutated result';
        const list = await library.list(); list[0].images[0].width = 2;
        let duplicate = '';
        try { await library.add({ ...makeAsset('first'), name: 'replacement' }); } catch (error) { duplicate = error.message; }
        const final = await library.get('first');
        return [persisted, final.name, final.config.space, final.images[0].width, duplicate, await library.get('missing')];
      }), ['first', 'first', 0, 100, '资产 ID 已存在，请另存为新资产', null]);
    });

    await t.test('reload reopens committed assets and remove reports whether an item existed', async () => {
      await browser.goto(base); await prepare();
      assert.deepEqual(await browser.eval(async () => {
        const value = await library.get('first');
        const removed = await library.remove('first');
        return [value.name, removed, await library.remove('first'), await library.get('first'), (await library.list()).length];
      }), ['first', true, false, null, 0]);
    });

    await t.test('concurrent duplicate inserts commit exactly one record', async () => {
      assert.deepEqual(await browser.eval(async () => {
        const secondConnection = await XS_VISION_ASSETS.openLibrary();
        const outcomes = await Promise.allSettled([library.add(makeAsset('same')), secondConnection.add(makeAsset('same'))]);
        const result = [outcomes.filter(item => item.status === 'fulfilled').length,
          outcomes.filter(item => item.status === 'rejected').map(item => item.reason.message), (await library.list()).length];
        await clearAssets(); return result;
      }), [1, ['资产 ID 已存在，请另存为新资产'], 1]);
    });

    await t.test('concurrent writes across library connections cannot exceed 50 records', async () => {
      assert.deepEqual(await browser.eval(async () => {
        const other = await XS_VISION_ASSETS.openLibrary();
        const outcomes = await Promise.allSettled(Array.from({ length: 52 }, (_, i) => (i % 2 ? library : other).add(makeAsset('count-' + i))));
        const records = await library.list();
        const result = [outcomes.filter(item => item.status === 'fulfilled').length,
          outcomes.filter(item => item.status === 'rejected').map(item => item.reason.message), records.length];
        await clearAssets(); return result;
      }), [50, ['资产库最多保存 50 个资产，请导出并删除旧资产', '资产库最多保存 50 个资产，请导出并删除旧资产'], 50]);
    });

    await t.test('a simulated quota error after native add aborts the entire transaction', async () => {
      assert.deepEqual(await browser.eval(async () => {
        await library.add(makeAsset('before-abort'));
        const original = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function (...args) {
          const request = original.apply(this, args);
          const transaction = this.transaction;
          queueMicrotask(() => { try { transaction.abort(); } catch {} });
          throw new DOMException('injected quota failure after scheduling add', 'QuotaExceededError');
        };
        let error = '';
        try { await library.add(makeAsset('aborted')); } catch (failure) { error = failure.message; }
        finally { IDBObjectStore.prototype.add = original; }
        const result = [error, (await library.list()).map(asset => asset.id), await library.get('aborted')];
        await clearAssets(); return result;
      }), ['浏览器资产库空间不足，请导出并删除旧资产后重试', ['before-abort'], null]);
    });

    await t.test('concurrent large writes cannot exceed the 64 MiB UTF-8 budget', async () => {
      const observed = await browser.eval(async () => {
        // Header-only fixtures exercise the pure library; they do not claim successful PNG decode or vision matching.
        const large = makeAsset('large', XS_VISION_ASSETS.LIMITS.pngBytes, 3);
        for (let i = 0; i < 6; i += 1) await library.add({ ...large, id: 'large-' + i });
        const other = await XS_VISION_ASSETS.openLibrary();
        const outcomes = await Promise.allSettled([library.add({ ...large, id: 'large-6' }), other.add({ ...large, id: 'large-7' })]);
        const records = await library.list();
        const used = records.reduce((sum, item) => sum + new TextEncoder().encode(JSON.stringify(item)).byteLength, 0);
        const result = [outcomes.filter(item => item.status === 'fulfilled').length,
          outcomes.filter(item => item.status === 'rejected').map(item => item.reason.message), records.length,
          used <= XS_VISION_ASSETS.LIMITS.libraryBytes, used + new TextEncoder().encode(JSON.stringify(large)).byteLength > XS_VISION_ASSETS.LIMITS.libraryBytes];
        await clearAssets(); return result;
      });
      assert.deepEqual(observed, [1, ['资产库超过 64 MiB，请导出并删除旧资产'], 7, true, true]);
    });
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
