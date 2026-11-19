const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { Backend } = require('../backend.cjs');

test('unavailable interpreter rejects RPC and does not wait for an exit event', { timeout: 2000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xscript-backend-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const backend = new Backend(path.join(dir, 'missing-python'), []);
  const [failure] = await once(backend, 'failure');
  assert.equal(failure.code, 'ENOENT');
  await assert.rejects(backend.request('state'), /Python service unavailable/);
  await backend.stop();
});

test('a terminated interpreter does not wait for another exit event', { timeout: 2000 }, async () => {
  const backend = new Backend(process.execPath, ['-e', 'process.stdin.resume()']);
  const failed = once(backend, 'failure');
  assert.equal(backend.child.kill(), true);
  await failed;
  await backend.stop();
});
