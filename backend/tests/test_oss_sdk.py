"""Exercise the pinned OSS SDK against a local HTTP object store, without cloud access."""
from __future__ import annotations

import hashlib
import http.server
import importlib.util
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock
from urllib.parse import unquote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from xscript_server import oss
from xscript_server.config import Config


@unittest.skipUnless(importlib.util.find_spec("oss2"), "declared OSS SDK is not installed")
class OssSdkTest(unittest.TestCase):
    def setUp(self):
        self.objects = {}
        self.methods = []
        self.raw_paths = []
        objects, methods, raw_paths = self.objects, self.methods, self.raw_paths

        class ObjectStore(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass  # Signed requests contain synthetic credentials; do not log URLs.

            def key(self):
                raw_path = urlsplit(self.path).path
                raw_paths.append(raw_path)
                path = unquote(raw_path)
                # A synthetic CDN maps its Unicode path prefix to the OSS origin.
                if self.command == "GET" and path.startswith("/cdn/中文/ /"):
                    path = path.removeprefix("/cdn/中文/ ")
                return path

            def reply(self, status, body=b"", headers=None):
                self.send_response(status)
                self.send_header("Content-Length", str(len(body)))
                for key, value in (headers or {}).items():
                    self.send_header(key, value)
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)

            def do_PUT(self):
                key = self.key()
                payload = self.rfile.read(int(self.headers["Content-Length"]))
                methods.append(("PUT", key))
                objects[key] = payload
                self.reply(200, headers={"ETag": '"%s"' % hashlib.md5(payload).hexdigest()})

            def do_HEAD(self):
                methods.append(("HEAD", self.key()))
                self.reply(200 if self.key() in objects else 404)

            def do_GET(self):
                key = self.key()
                methods.append(("GET", key))
                self.reply(200 if key in objects else 404, objects.get(key, b""))

            def do_DELETE(self):
                methods.append(("DELETE", self.key()))
                objects.pop(self.key(), None)
                self.reply(204)

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), ObjectStore)
        self.server.daemon_threads = True
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.close)
        self.env = mock.patch.dict(os.environ, {"NO_PROXY": "127.0.0.1,localhost", "no_proxy": "127.0.0.1,localhost"})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.cfg = oss.from_settings(Config(data_dir=Path(tempfile.gettempdir())), {
            "oss_enabled": True, "oss_endpoint": "http://127.0.0.1:%d" % self.server.server_port,
            "oss_bucket": "synthetic-bucket", "oss_access_key_id": "synthetic-sdk-id",
            "oss_access_key_secret": "synthetic-sdk-secret", "oss_prefix": "updates/sdk",
        })

    def close(self):
        # Close SDK pools before stopping keep-alive HTTP handlers on Windows.
        for bucket in list(oss._buckets.values()):
            bucket.session.session.close()
        oss._buckets.clear()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    def test_real_sdk_probe_reads_signed_delivery_url_and_removes_object(self):
        result = oss.probe(self.cfg)
        self.assertEqual(result["checks"], {"write": True, "read": True, "cleanup": True})
        self.assertEqual(self.objects, {})
        self.assertEqual([method for method, _ in self.methods], ["PUT", "GET", "DELETE"])
        self.assertEqual(len({key for _, key in self.methods}), 1)

    def test_real_sdk_upload_reuses_immutable_object_and_signs_a_download(self):
        from urllib.request import urlopen
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "bundle.zip"
            path.write_bytes(b"synthetic hot-update ZIP bytes")
            key = oss.bundle_key(self.cfg, "ch_sdk", 7, hashlib.sha256(path.read_bytes()).hexdigest())
            first = oss.publish(self.cfg, path, key)
            second = oss.publish(self.cfg, path, key)
            self.assertIn("Signature=", first)
            with urlopen(second, timeout=2) as response:
                self.assertEqual(response.read(), path.read_bytes())
            self.assertEqual([method for method, _ in self.methods].count("PUT"), 1)
            self.assertEqual([method for method, _ in self.methods].count("HEAD"), 2)

    def test_cdn_probe_uses_unicode_and_encoded_base_path_without_double_encoding(self):
        cfg = oss.from_settings(Config(data_dir=Path(tempfile.gettempdir())), {
            "oss_enabled": True, "oss_endpoint": self.cfg.endpoint, "oss_bucket": self.cfg.bucket,
            "oss_access_key_id": self.cfg.access_key, "oss_access_key_secret": self.cfg.access_secret,
            "oss_prefix": self.cfg.prefix,
            "oss_public_base": "http://127.0.0.1:%d/cdn/中文/%%20/synthetic-bucket" % self.server.server_port,
        })
        result = oss.probe(cfg)
        self.assertEqual(result["delivery"], "cdn")
        self.assertEqual(result["checks"], {"write": True, "read": True, "cleanup": True})
        self.assertEqual(self.objects, {})
        self.assertTrue(any(path.startswith("/cdn/%E4%B8%AD%E6%96%87/%20/") for path in self.raw_paths))
        self.assertFalse(any("%2520" in path for path in self.raw_paths))


if __name__ == "__main__":
    unittest.main()
