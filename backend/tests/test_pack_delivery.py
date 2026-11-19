"""Packing exposes delivery policy without cloud requests, credentials or new task options."""
from __future__ import annotations

import contextlib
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
from xscript_server import oss
from xscript_server.app import create_app
from xscript_server.config import Config
from xscript_server.models import User
from xscript_server.security import hash_password


class PackDeliveryTest(unittest.TestCase):
    def setUp(self):
        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        folder = self.stack.enter_context(tempfile.TemporaryDirectory())
        self.config = Config.load(folder)
        self.config.oss_enabled = None
        self.config.oss_endpoint = self.config.oss_bucket = self.config.oss_access_key = self.config.oss_access_secret = ""
        self.config.oss_prefix = self.config.oss_public_base = ""
        app = create_app(self.config, start_workers=False)
        self.stack.callback(app.state.ctx.db.dispose)
        with app.state.ctx.db.session() as session:
            session.add(User(username="admin", password_hash=hash_password("test-pack-policy-password"), role="admin"))
            session.commit()
        self.client = self.stack.enter_context(TestClient(app))
        self.client.headers["X-XScript-Csrf"] = "1"
        login = self.client.post("/api/auth/login", json={"username": "admin", "password": "test-pack-policy-password"})
        self.assertEqual(login.status_code, 200, login.text)
        self.bucket = self.stack.enter_context(mock.patch.object(oss, "_bucket", side_effect=AssertionError("info must not contact OSS")))

    def save(self, **values):
        response = self.client.put("/api/settings", json=values)
        self.assertEqual(response.status_code, 200, response.text)

    def policy(self):
        response = self.client.get("/api/pack/info")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("test-cloud-secret", response.text)
        self.assertNotIn("test-cloud-access", response.text)
        self.assertNotIn("private-bucket", response.text)
        self.bucket.assert_not_called()
        return response.json()["hot_update"]

    def test_disabled_and_incomplete_storage_use_local_delivery(self):
        self.assertEqual(self.policy()["delivery"], "local")
        self.save(oss_enabled=True)
        self.assertEqual(self.policy(), {"delivery": "local", "oss_enabled": True, "oss_configured": False, "fallback": "local"})

    def test_oss_cdn_and_explicit_environment_disable_are_policies_not_connection_tests(self):
        self.save(oss_enabled=True, oss_endpoint="https://oss.example.test", oss_bucket="private-bucket",
                  oss_access_key_id="test-cloud-access", oss_access_key_secret="test-cloud-secret")
        self.assertEqual(self.policy(), {"delivery": "oss", "oss_enabled": True, "oss_configured": True, "fallback": "local"})
        self.save(oss_public_base="https://cdn.example.test")
        self.assertEqual(self.policy()["delivery"], "cdn")
        self.config.oss_enabled = False
        self.assertEqual(self.policy(), {"delivery": "local", "oss_enabled": False, "oss_configured": True, "fallback": "local"})


if __name__ == "__main__":
    unittest.main()
