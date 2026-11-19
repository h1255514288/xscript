"""Exercise NSIS install and signed-feed updates on a disposable GitHub-hosted Windows runner.

The rehearsal uses a separate test app ID, synthetic profile, loopback feed, and a
throwaway Ed25519 key. It neither signs a Windows executable nor publishes anything.
"""
from __future__ import annotations

import base64
import functools
import http.server
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit
from urllib.request import build_opener, ProxyHandler

from electron_update_e2e import ELECTRON, run, sha256

REHEARSAL_ID = 'com.xscript.desktop.updaterehearsal'
SMOKE = ELECTRON / 'scripts/smoke.cjs'
PROFILE_FIXTURE = {
    'xs.update.auto': '0',
    'xscript.flow.draft.v1': json.dumps({'text': '# rehearsal draft', 'valid': '', 'layout': {
        'xflowLayout': 1, 'viewport': {'x': 16, 'y': 32, 'zoom': 1}, 'nodes': {},
    }}),
}


def write_feed(feed, installer, version, signing_key, *, bad_digest=False):
    manifest = json.dumps({
        'schema': 1, 'product': 'xscript-desktop', 'version': version,
        'published': '2026-11-19T00:00:00Z', 'notes': {'en': 'Windows NSIS rehearsal'},
        'assets': {'windows-x64': {'name': installer.name, 'size': installer.stat().st_size,
                                  'sha256': '0' * 64 if bad_digest else sha256(installer)}},
    }).encode('utf-8')
    (feed / 'desktop-update.json').write_bytes(manifest)
    (feed / 'desktop-update.json.sig').write_bytes(base64.b64encode(signing_key.sign(manifest)))


def wait_for_startup(receipt, version, timeout=180, process=None):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            status = json.loads(receipt.read_text(encoding='utf-8'))
        except (FileNotFoundError, json.JSONDecodeError):
            status = {}
        if status.get('version') == version and type(status.get('pid')) is int and status['pid'] > 1:
            return status['pid']
        if process is not None and process.poll() is not None:
            raise RuntimeError(f'Electron stopped before startup (exit {process.returncode})')
        time.sleep(0.2)
    raise RuntimeError(f'No Electron startup receipt for {version}')


def check_profile(args, env, profile, version, *, seed=False):
    """Write/read the actual settings and draft localStorage in a fresh test profile.

    CDP is enabled only for this dedicated launch, on an ephemeral loopback port.
    The updater and its relaunched app are never started with debugging enabled.
    """
    from websockets.exceptions import ConnectionClosed
    from websockets.sync.client import connect

    receipt, port_file = profile / 'electron-startup.json', profile / 'DevToolsActivePort'
    receipt.unlink(missing_ok=True)
    port_file.unlink(missing_ok=True)
    process = subprocess.Popen([*args, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'],
                               env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        wait_for_startup(receipt, version, timeout=30, process=process)
        port = int(port_file.read_text(encoding='utf-8').splitlines()[0])
        opener = build_opener(ProxyHandler({}))
        with opener.open(f'http://127.0.0.1:{port}/json/list', timeout=5) as response:
            targets = json.load(response)
        page = next(t for t in targets if t.get('type') == 'page' and t.get('url') == 'xsapp://app/index.html')
        path = urlsplit(page['webSocketDebuggerUrl']).path
        with connect(f'ws://127.0.0.1:{port}{path}', open_timeout=5, close_timeout=3, proxy=None) as client:
            fixture = json.dumps(PROFILE_FIXTURE)
            set_values = 'entries.forEach(([key, value]) => localStorage.setItem(key, value));' if seed else ''
            js = (f'(() => {{ const entries = Object.entries({fixture}); {set_values}'
                  'return Object.fromEntries(entries.map(([key]) => [key, localStorage.getItem(key)])); })()')
            client.send(json.dumps({'id': 1, 'method': 'Runtime.evaluate', 'params': {'expression': js, 'returnByValue': True}}))
            reply = json.loads(client.recv(timeout=10))
            if reply.get('result', {}).get('result', {}).get('value') != PROFILE_FIXTURE:
                raise RuntimeError('Electron did not preserve the isolated update preference and flow draft')
            try:
                client.send(json.dumps({'id': 2, 'method': 'Page.close'}))
            except ConnectionClosed:
                pass
            # A clean close flushes Chromium's localStorage before the next launch.
            if process.wait(timeout=30) != 0:
                raise RuntimeError('Electron did not close the test profile cleanly')
    finally:
        if process.poll() is None:
            stop(process.pid)
            process.wait(timeout=20)


def setup(artifact, install_dir):
    # NSIS /D= is the final, unquoted argument even when the path contains spaces.
    cmd = subprocess.list2cmdline([str(artifact)]) + f' /S /D={install_dir}'
    subprocess.run(cmd, executable=str(artifact), check=True, timeout=180)
    if not (install_dir / 'XScript.exe').is_file():
        raise RuntimeError('NSIS did not install to the isolated directory')


def stop(pid):
    subprocess.run(['taskkill', '/PID', str(pid), '/FI', 'IMAGENAME eq XScript.exe', '/T', '/F'],
                   capture_output=True, timeout=20)


def assert_rejected(feed, installer, version, signer, args, env, profile, requested, mode):
    bad_digest = mode == 'integrity'
    message = 'does not match the signed manifest' if bad_digest else 'signature does not match'
    executable = Path(args[0])
    old_hash = sha256(executable)
    write_feed(feed, installer, version, signer, bad_digest=bad_digest)
    requested.clear()
    result = subprocess.run([*args, '--update-now'], env=env, capture_output=True, timeout=300)
    raw = (result.stdout + result.stderr).decode('utf-8', errors='replace')
    updates = profile / 'updates'
    if (result.returncode != 1 or message not in raw or sha256(executable) != old_hash
            or ('/' + installer.name in requested) != bad_digest or (updates / 'apply-update.cmd').exists()
            or (updates / installer.name).exists() or list(updates.glob('*.part'))):
        raise RuntimeError(f'{mode} rejection did not preserve the installed version:\n{raw}')
    print(f'PASS: signed update {mode} rejection', flush=True)


def main():
    if sys.platform != 'win32' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted' or os.environ.get('GITHUB_ACTIONS') != 'true':
        raise SystemExit('NSIS rehearsal requires a disposable GitHub-hosted Windows runner')
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    key = Ed25519PrivateKey.generate()
    public = base64.b64encode(key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)).decode()
    config = ELECTRON / 'sidecar-build/update-keys.json'
    old_config = config.read_bytes()  # release job already built the Windows sidecar
    version = json.loads((ELECTRON / 'package.json').read_text(encoding='utf-8'))['version']
    major, minor, patch = map(int, version.split('.'))
    newer = f'{major}.{minor}.{patch + 1}'
    with tempfile.TemporaryDirectory(prefix='xscript-nsis-') as tmp:
        root = Path(tmp)
        install = root / 'install with spaces'
        profile = root / 'isolated profile'
        profile.mkdir()
        receipt = profile / 'electron-startup.json'
        executable = install / 'XScript.exe'
        artifacts = []
        try:
            config.write_text(json.dumps({'keys': [public]}), encoding='utf-8')
            for tag in (version, newer):
                out = root / tag
                run(['node', ELECTRON / 'node_modules/electron-builder/cli.js', '--win', 'nsis', '--x64',
                     '--publish', 'never', f'-c.directories.output={out}', f'-c.extraMetadata.version={tag}',
                     f'-c.appId={REHEARSAL_ID}', '-c.nsis.createDesktopShortcut=false',
                     '-c.nsis.createStartMenuShortcut=false'], cwd=ELECTRON, timeout=600)
                artifacts.append(out / f'xscript-desktop-v{tag}-windows-x64-setup.exe')
        finally:
            config.write_bytes(old_config)

        setup(artifacts[0], install)
        run(['node', SMOKE, '--packaged', executable], timeout=100)
        feed = artifacts[1].parent
        requested = []

        class Handler(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_GET(self):
                requested.append(self.path)
                super().do_GET()

        with http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(feed))) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            env = {**os.environ, 'XSCRIPT_UPDATE_FEED': f'http://127.0.0.1:{server.server_port}/desktop-update.json',
                   'NO_PROXY': '127.0.0.1,localhost', 'no_proxy': '127.0.0.1,localhost'}
            args = [str(executable), '--data-dir', str(profile)]
            try:
                check_profile(args, env, profile, version, seed=True)
                assert_rejected(feed, artifacts[1], newer, Ed25519PrivateKey.generate(), args, env,
                                profile, requested, 'signature')
                assert_rejected(feed, artifacts[1], newer, key, args, env, profile, requested, 'integrity')

                receipt.unlink(missing_ok=True)
                write_feed(feed, artifacts[1], newer, key)
                result = subprocess.run([*args, '--update-now'], env=env, capture_output=True, timeout=300)
                if result.returncode:
                    raise RuntimeError((result.stdout + result.stderr).decode('utf-8', errors='replace'))
                try:
                    stop(wait_for_startup(receipt, newer))
                except RuntimeError as exc:
                    log = profile / 'updates/update-helper.log'
                    raise RuntimeError(f'{exc}\n{log.read_text(errors="replace") if log.exists() else "No helper log"}') from exc
                run(['node', SMOKE, '--packaged', executable], timeout=100)
                check_profile(args, env, profile, newer)
                print(f'PASS: signed feed upgraded {version} → {newer} and relaunched', flush=True)

                # Windows recovery is manual: install the previous known-good installer, not a signed downgrade feed.
                receipt.unlink(missing_ok=True)
                setup(artifacts[0], install)
                check_profile(args, env, profile, version)
                run(['node', SMOKE, '--packaged', executable], timeout=100)
                print(f'PASS: previous NSIS ({version}) installed and launched against the same profile', flush=True)
            finally:
                server.shutdown()


if __name__ == '__main__':
    main()
