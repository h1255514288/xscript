const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runSmoke, smokeArgs } = require('../scripts/smoke.cjs');

for (const exitCode of [0, 7]) {
  test(`smoke preserves child exit ${exitCode} and removes only its temporary profile`, t => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'xscript-smoke-test-'));
    t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
    const entry = path.join(fixture, 'fixture.cjs');
    fs.writeFileSync(entry, `
      const assert = require('node:assert/strict');
      const fs = require('node:fs');
      const path = require('node:path');
      assert.deepEqual(process.argv.slice(2), ['--smoke', '--forwarded-option']);
      const profile = process.env.XSCRIPT_SMOKE_PROFILE;
      assert.ok(path.isAbsolute(profile));
      fs.writeFileSync(path.join(profile, 'chromium-cache'), 'test');
      fs.writeFileSync(path.join(__dirname, 'profile.txt'), profile);
      process.exitCode = ${exitCode};
    `);
    assert.equal(runSmoke(process.execPath, entry, ['--forwarded-option']), exitCode);
    const profile = fs.readFileSync(path.join(fixture, 'profile.txt'), 'utf8');
    assert.equal(fs.existsSync(profile), false);
    assert.equal(fs.existsSync(entry), true);
  });
}

test('packaged smoke does not pass a source entry point', () => {
  assert.deepEqual(smokeArgs(null, ['--forwarded-option']), ['--smoke', '--forwarded-option']);
  assert.deepEqual(smokeArgs('entry', []), ['entry', '--smoke']);
});
