const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function runSmoke(executable, entry, args = []) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'xscript-electron-smoke-'));
  try {
    const result = spawnSync(executable, [entry, '--smoke', ...args], {
      windowsHide: true,
      stdio: 'inherit',
      env: { ...process.env, XSCRIPT_SMOKE_PROFILE: profile },
    });
    if (result.error) throw result.error;
    if (result.signal) throw new Error(`Electron smoke exited with signal ${result.signal}`);
    return result.status ?? 1;
  } finally {
    // Wait until Chromium has released its files before deleting the profile on Windows.
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

if (require.main === module) {
  try {
    process.exitCode = runSmoke(require('electron'), path.resolve(__dirname, '..'), process.argv.slice(2));
  } catch (error) {
    console.error('Electron smoke failed:', error.message);
    process.exitCode = 1;
  }
}

module.exports = { runSmoke };
