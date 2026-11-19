"""Concurrent hot-update checks and OSS prewarming share a complete bundle cache."""

import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

from xscript_server import scripts
from xscript_server.config import Config


class BundleTest(unittest.TestCase):
    def test_concurrent_builders_publish_the_same_complete_archive_and_digest(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(data_dir=Path(tmp))
            version = scripts.version_dir(cfg, 1, 1)
            version.mkdir(parents=True)
            with zipfile.ZipFile(version / "source.zip", "w") as archive:
                archive.writestr("__init__.py", "print('hello')\n")
                archive.writestr("res/data.txt", "payload")
            barrier = threading.Barrier(4)

            def request(_):
                barrier.wait(timeout=10)
                return scripts.bundle(cfg, 1, 1, False)

            with mock.patch.object(scripts, "_zip_dir", wraps=scripts._zip_dir) as build, ThreadPoolExecutor(4) as pool:
                results = list(pool.map(request, range(4)))
            self.assertEqual(build.call_count, 1)
            self.assertTrue(all(result == results[0] for result in results))
            path, digest, size = results[0]
            self.assertEqual(digest, scripts.sha256_file(path))
            self.assertEqual(size, path.stat().st_size)
            with zipfile.ZipFile(path) as archive:
                self.assertIsNone(archive.testzip())
                self.assertEqual(archive.read("res/data.txt"), b"payload")
            self.assertFalse(list(version.glob(".bundle-*")))
            # A cached read must not build or momentarily truncate its digest.
            with mock.patch.object(scripts, "_zip_dir", side_effect=AssertionError("rebuilt")):
                self.assertEqual(scripts.bundle(cfg, 1, 1, False), results[0])

    def test_failed_build_leaves_no_cache_or_temporary_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(data_dir=Path(tmp))
            version = scripts.version_dir(cfg, 1, 1)
            version.mkdir(parents=True)
            with zipfile.ZipFile(version / "source.zip", "w") as archive:
                archive.writestr("__init__.py", "pass\n")
            with mock.patch.object(scripts, "_zip_dir", side_effect=OSError("disk full")):
                with self.assertRaisesRegex(OSError, "disk full"):
                    scripts.bundle(cfg, 1, 1, False)
            self.assertEqual(sorted(p.name for p in version.iterdir()), [".bundle.zip.lock", "source.zip"])
            # A failed builder releases the OS lock and the same request can retry.
            path, digest, _ = scripts.bundle(cfg, 1, 1, False)
            self.assertEqual(digest, scripts.sha256_file(path))

    @unittest.skipUnless(os.name == "nt", "Windows byte-range lock initialization")
    def test_windows_empty_file_openers_do_not_write_under_an_existing_lock(self):
        import msvcrt

        with tempfile.TemporaryDirectory() as tmp:
            lock_path = Path(tmp) / "empty.lock"
            attempted, acquired = threading.Event(), threading.Event()
            native_locking = msvcrt.locking

            def observe_locking(*args):
                attempted.set()
                return native_locking(*args)

            def wait_for_lock():
                with scripts._bundle_lock(lock_path):
                    acquired.set()

            with open(lock_path, "a+b") as owner, ThreadPoolExecutor(1) as pool:
                # Windows permits byte-range locks beyond EOF. A later opener must
                # wait without trying to initialize that already locked byte.
                native_locking(owner.fileno(), msvcrt.LK_NBLCK, 1)
                try:
                    with mock.patch.object(msvcrt, "locking", side_effect=observe_locking):
                        waiter = pool.submit(wait_for_lock)
                        deadline = time.monotonic() + 10
                        while not attempted.wait(0.01):
                            if waiter.done():
                                waiter.result()  # Surface initialization writes rejected by the owner's lock.
                            self.assertLess(time.monotonic(), deadline, "waiter never tried the held lock")
                        self.assertFalse(acquired.is_set())
                finally:
                    native_locking(owner.fileno(), msvcrt.LK_UNLCK, 1)
                waiter.result(timeout=10)
            self.assertTrue(acquired.is_set())
            self.assertEqual(lock_path.stat().st_size, 0)

    def start_python(self, code, *args):
        env = dict(os.environ)
        env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
        process = subprocess.Popen([sys.executable, "-u", "-c", code, *map(str, args)], env=env,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

        def cleanup():
            if process.poll() is None:
                process.kill()
            process.communicate(timeout=10)

        self.addCleanup(cleanup)
        return process

    def test_processes_share_one_publication_and_crashed_owner_releases_lock(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(data_dir=Path(tmp))
            version = scripts.version_dir(cfg, 1, 1)
            version.mkdir(parents=True)
            with zipfile.ZipFile(version / "source.zip", "w") as archive:
                archive.writestr("__init__.py", "pass\n")
            lock_path = version / ".bundle.zip.lock"
            owner = self.start_python(
                "import sys,time\nfrom pathlib import Path\nfrom xscript_server.scripts import _bundle_lock\n"
                "with _bundle_lock(Path(sys.argv[1])):\n Path(sys.argv[2]).touch()\n time.sleep(60)\n",
                lock_path, Path(tmp) / "owner-ready",
            )

            def wait_ready(process, marker):
                deadline = time.monotonic() + 10
                while not marker.exists():
                    self.assertIsNone(process.poll(), "process exited before taking part in the lock test")
                    self.assertLess(time.monotonic(), deadline, "process did not become ready")
                    time.sleep(0.02)

            wait_ready(owner, Path(tmp) / "owner-ready")
            worker_code = (
                "import sys\nfrom pathlib import Path\nfrom xscript_server import scripts\n"
                "from xscript_server.config import Config\n"
                "original=scripts._zip_dir\n"
                "def build(root,dest):\n"
                " with open(Path(sys.argv[1])/'build-count','a') as f: f.write('built\\n')\n"
                " original(root,dest)\n"
                "scripts._zip_dir=build\n"
                "Path(sys.argv[2]).touch()\n"
                "path,digest,size=scripts.bundle(Config(data_dir=Path(sys.argv[1])),1,1,False)\n"
                "assert digest==scripts.sha256_file(path)\nprint('done',flush=True)\n"
            )
            markers = [Path(tmp) / ("worker-%d-ready" % n) for n in range(2)]
            workers = [self.start_python(worker_code, tmp, marker) for marker in markers]
            for process, marker in zip(workers, markers):
                wait_ready(process, marker)
                self.assertIsNone(process.poll())
            self.assertFalse((version / "bundle.zip").exists())
            owner.kill()
            owner.communicate(timeout=10)
            for process in workers:
                stdout, stderr = process.communicate(timeout=20)
                self.assertEqual(process.returncode, 0, stderr)
                self.assertIn("done", stdout)
            self.assertEqual((Path(tmp) / "build-count").read_text(), "built\n")


if __name__ == "__main__":
    unittest.main()
