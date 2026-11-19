"""OSS configuration must describe usable HTTP delivery URLs, including environment values."""
from __future__ import annotations

import contextlib
import http.client
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import pgtest
pgtest.install()

from fastapi.testclient import TestClient
from pydantic import ValidationError
from xscript_server import oss
from xscript_server.app import create_app
from xscript_server.audit import set_setting
from xscript_server.config import Config
from xscript_server.models import User
from xscript_server.routes.system import SettingsIn
from xscript_server.security import hash_password


SAVED = {"oss_enabled": True, "oss_endpoint": "https://oss.example.test", "oss_bucket": "valid-bucket",
         "oss_access_key_id": "synthetic-id", "oss_access_key_secret": "synthetic-secret"}


class OssUrlValidationTest(unittest.TestCase):
    def test_url_canonicalization_supports_ip_idna_and_existing_percent_paths(self):
        cases = [
            ("HTTP://LOCALHOST:8765/", True, "http://localhost:8765"),
            ("http://[::1]:8765/", True, "http://[::1]:8765"),
            ("https://münich.example/", True, "https://xn--mnich-kva.example"),
            ("https://faß.de/", True, "https://xn--fa-hia.de"),
            ("https://ς.example/", True, "https://xn--3xa.example"),
            ("https://cdn.example.test/中文/%20/", False, "https://cdn.example.test/%E4%B8%AD%E6%96%87/%20"),
            ("https://cdn.example.test/base%2Fpath", False, "https://cdn.example.test/base%2Fpath"),
        ]
        for value, endpoint, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(oss.normalize_url(value, endpoint=endpoint), expected)

    def test_invalid_urls_are_rejected_without_echoing_input(self):
        values = ["not-a-url", "ftp://cdn.example.test", "https://user:synthetic-password@cdn.example.test",
                  "https://cdn.example.test:invalid", "https://cdn.example.test:", "https://cdn.example.test:0", "https://cdn.example.test:65536",
                  "https://cdn.example.test/?token=synthetic", "https://cdn.example.test/#fragment",
                  "https://cdn.example.test/../private", "https://cdn.example.test/%2e%2e/private",
                  "https://cdn.example.test/%xx", "https://cdn.example.test/a\\b", "https://bad host/path",
                  "https://cdn.example.test/path\nnext", "https://cdn.example.test/path with spaces", "https://999.999.999.999", "https://[not-ipv6]/"]
        for value in values:
            with self.subTest(value=value):
                with self.assertRaises(ValueError) as error:
                    oss.normalize_url(value)
                self.assertNotIn(value, str(error.exception))
                self.assertNotIn("synthetic-password", str(error.exception))

    def test_endpoint_is_root_only_but_cdn_base_can_use_a_subpath(self):
        with self.assertRaises(ValueError):
            SettingsIn(oss_endpoint="https://oss.example.test/api")
        saved = SettingsIn(oss_public_base="https://cdn.example.test/releases/")
        self.assertEqual(saved.oss_public_base, "https://cdn.example.test/releases")

    def test_saved_urls_use_the_same_validation_as_effective_configuration(self):
        for field in ("oss_endpoint", "oss_public_base"):
            for value in ("https://cdn.example.test:invalid", "https://user:synthetic-password@cdn.example.test", "https://cdn.example.test?q=1"):
                with self.subTest(field=field, value=value), self.assertRaises(ValidationError):
                    SettingsIn(**{field: value})

    def test_invalid_environment_configuration_is_not_ready_and_does_not_expose_urls(self):
        for overrides, label in [
            ({"oss_endpoint": "not-a-url"}, "接口地址"),
            ({"oss_public_base": "https://cdn.example.test/releases?token=synthetic-private"}, "CDN / 自定义域名"),
            ({"oss_bucket": "INVALID BUCKET"}, "Bucket"),
        ]:
            with self.subTest(overrides=overrides):
                cfg = oss.from_settings(Config(data_dir=Path("build"), **overrides), SAVED)
                self.assertFalse(cfg.configured)
                self.assertFalse(cfg.active)
                self.assertEqual(cfg.missing, ())
                self.assertIn(label, cfg.status()["invalid"])
                self.assertNotIn("synthetic-private", str(cfg.status()))
                self.assertNotIn("not-a-url", str(cfg.status()))

    def test_unicode_base_path_generates_an_ascii_download_url_without_double_encoding(self):
        cfg = oss.from_settings(Config(data_dir=Path("build")), {**SAVED, "oss_public_base": "https://cdn.example.test/中文/%20"})
        target = oss.url(cfg, "prefix/ch/1-digest.zip")
        self.assertEqual(target, "https://cdn.example.test/%E4%B8%AD%E6%96%87/%20/prefix/ch/1-digest.zip")
        # putrequest encodes the request line before any network connection.
        connection = http.client.HTTPConnection("localhost")
        connection.putrequest("GET", target.split(".test", 1)[1])
        connection.close()


class OssInvalidSettingsApiTest(unittest.TestCase):
    def setUp(self):
        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        folder = self.stack.enter_context(tempfile.TemporaryDirectory())
        self.config = Config(data_dir=Path(folder), pack_script=None)
        self.app = create_app(self.config, start_workers=False)
        self.stack.callback(self.app.state.ctx.db.dispose)
        with self.app.state.ctx.db.session() as session:
            session.add(User(username="admin", password_hash=hash_password("synthetic-config-password"), role="admin"))
            for field, value in SAVED.items():
                set_setting(session, field, value)
            session.commit()
        self.client = self.stack.enter_context(TestClient(self.app))
        self.client.headers["X-XScript-Csrf"] = "1"
        self.assertEqual(self.client.post("/api/auth/login", json={"username": "admin", "password": "synthetic-config-password"}).status_code, 200)

    def test_invalid_environment_uses_local_policy_and_does_not_contact_oss(self):
        self.config.oss_public_base = "https://cdn.example.test:invalid/releases"
        with mock.patch.object(oss, "_bucket", side_effect=AssertionError("invalid config must not access OSS")):
            settings = self.client.get("/api/settings")
            self.assertEqual(settings.status_code, 200)
            self.assertFalse(settings.json()["oss"]["configured"])
            policy = self.client.get("/api/pack/info").json()["hot_update"]
            self.assertEqual(policy["delivery"], "local")
            probe = self.client.post("/api/settings/oss/test")
            self.assertEqual(probe.status_code, 400)
            self.assertNotIn(":invalid/releases", probe.text)

    def test_old_invalid_saved_urls_are_redacted_without_changing_the_database(self):
        unsafe = "https://old-user:synthetic-old-password@cdn.example.test/releases"
        with self.app.state.ctx.db.session() as session:
            set_setting(session, "oss_public_base", unsafe)
            session.commit()
        response = self.client.get("/api/settings")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["oss_public_base"], "")
        self.assertEqual(response.json()["oss"]["public_base"], "")
        self.assertNotIn("synthetic-old-password", response.text)
        self.assertIn("CDN / 自定义域名", response.json()["oss"]["invalid"])
        from xscript_server.audit import get_settings
        with self.app.state.ctx.db.session() as session:
            self.assertEqual(get_settings(session)["oss_public_base"], unsafe)


if __name__ == "__main__":
    unittest.main()
