"""Published updates keep a verified local path when optional object storage fails."""

from __future__ import annotations

import hashlib
import io
import sys
import tempfile
import unittest
import zipfile
from dataclasses import replace
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import pgtest  # noqa: E402

pgtest.install()

from fastapi.testclient import TestClient  # noqa: E402
from xscript_server import licensing, oss, update_storage  # noqa: E402
from xscript_server.app import create_app  # noqa: E402
from xscript_server.config import Config  # noqa: E402
from xscript_server.db import Database  # noqa: E402
from xscript_server.models import User  # noqa: E402
from xscript_server.routes import ai, scripts  # noqa: E402
from xscript_server.security import hash_password  # noqa: E402


def project_zip() -> bytes:
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr("__init__.py", "print('local update')\n")
    return output.getvalue()


class HotUpdateDeliveryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.cfg = Config.load(self.tmp.name)
        self.cfg.ensure_dirs()
        database = Database(self.cfg.db_url)
        try:
            database.create_all()
            with database.session() as session:
                session.add(User(username="admin", password_hash=hash_password("test-update-pass"), role="admin"))
                session.commit()
        finally:
            database.dispose()
        app = create_app(self.cfg)
        self.addCleanup(app.state.ctx.db.dispose)
        self.client = TestClient(app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.client.headers["X-XScript-Csrf"] = "1"
        response = self.client.post("/api/auth/login", json={"username": "admin", "password": "test-update-pass"})
        self.assertEqual(response.status_code, 200, response.text)
        self.script = self.client.post("/api/scripts", json={"name": "Delivery", "project_name": "demo"}).json()

    def upload(self, publish=True):
        response = self.client.post("/api/scripts/%d/versions" % self.script["id"],
                                    data={"publish": str(publish).lower()},
                                    files={"file": ("project.zip", project_zip(), "application/zip")})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def update(self, code=0):
        return self.client.get("/pub/update", params={"channel": self.script["channel"], "code": code})

    def enable_oss(self):
        response = self.client.put("/api/settings", json={
            "oss_enabled": True, "oss_endpoint": "https://oss.example.test", "oss_bucket": "test-bucket",
            "oss_access_key_id": "synthetic-id", "oss_access_key_secret": "synthetic-secret",
        })
        self.assertEqual(response.status_code, 200, response.text)

    def test_signed_manifest_has_usable_local_fallback_and_is_never_cached(self):
        version = self.upload()
        self.enable_oss()
        signed_url = "https://cdn.example.test/update.zip?signature=synthetic"
        with (
            mock.patch.object(oss, "publish", return_value=signed_url) as publish,
            mock.patch.object(oss, "url", return_value=signed_url),
        ):
            cold = self.update()
            response = self.update()
        self.assertEqual(cold.json()["url"], cold.json()["fallback_url"])
        publish.assert_called_once()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")
        data = response.json()
        expected = "/pub/bundle/%s/%d.zip" % (self.script["channel"], version["version_code"])
        self.assertEqual(data["fallback_url"], expected)
        self.assertTrue(data["url"].startswith("https://cdn.example.test/"))
        key = self.client.get("/api/cards/public-key").json()["public_key"]
        manifest = licensing.verify(key, data["manifest"])
        local = self.client.get(data["fallback_url"])
        self.assertEqual(local.status_code, 200)
        self.assertEqual(len(local.content), manifest["size"])
        self.assertEqual(hashlib.sha256(local.content).hexdigest(), manifest["sha256"])
        same = self.update(version["version_code"])
        self.assertEqual(same.json(), {"update": False})
        self.assertEqual(same.headers["cache-control"], "no-store")

    def test_object_url_is_generated_fresh_for_every_manifest(self):
        self.upload()
        self.enable_oss()
        with mock.patch.object(oss, "publish") as publish, mock.patch.object(oss, "url", side_effect=[
            "https://cdn.example.test/first", "https://cdn.example.test/second",
        ]) as sign:
            self.update()  # Cold worker serves from origin while preparing the object.
            first, second = self.update().json(), self.update().json()
        publish.assert_called_once()
        self.assertEqual(sign.call_count, 2)
        self.assertNotEqual(first["url"], second["url"])
        self.assertEqual(first["fallback_url"], second["fallback_url"])

    def test_upload_and_explicit_publish_both_schedule_prewarm_only_after_success(self):
        with mock.patch.object(scripts, "warm_oss") as warm:
            draft = self.upload(False)
            warm.assert_not_called()
            published = self.upload(True)
            self.assertEqual(warm.call_args.args[1:], (self.script["id"], published["id"]))
            self.assertEqual(warm.call_count, 1)
            response = self.client.post("/api/scripts/%d/publish" % self.script["id"], json={"version_id": draft["id"]})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(warm.call_count, 2)
            response = self.client.post("/api/scripts/%d/versions" % self.script["id"], data={"publish": "true"},
                                        files={"file": ("bad.zip", b"not an archive", "application/zip")})
            self.assertEqual(response.status_code, 400)
            self.assertEqual(warm.call_count, 2)

    def test_ai_saved_published_version_prewarms_without_calling_a_model(self):
        with mock.patch.object(ai, "warm_oss") as warm:
            response = self.client.post("/api/ai/save", json={"script_id": self.script["id"], "code": "print('saved')\n", "publish": True})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(warm.call_args.args[1:], (self.script["id"], response.json()["id"]))

    def test_oss_configuration_failure_cannot_break_publishing_or_local_delivery(self):
        secret = "synthetic-secret?Signature=must-not-be-logged"
        with mock.patch.object(oss, "from_settings", side_effect=ValueError(secret)), \
                self.assertLogs(scripts.log, level="WARNING") as logs:
            self.upload()
            response = self.update()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["url"], response.json()["fallback_url"])
        self.assertNotIn(secret, " ".join(logs.output))
        self.assertNotIn("Traceback", " ".join(logs.output))

    def test_oss_upload_error_falls_back_without_logging_sdk_credentials(self):
        self.upload()
        self.enable_oss()
        with mock.patch.object(oss, "publish", side_effect=OSError("synthetic-secret?Signature=private")) as publish, \
                self.assertLogs(scripts.log, level="WARNING") as logs:
            response = self.update()
            repeated = self.update()
        publish.assert_called_once()  # An outage does not trigger a retry on every manifest poll.
        self.assertEqual(repeated.json()["url"], repeated.json()["fallback_url"])
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["url"], response.json()["fallback_url"])
        self.assertNotIn("synthetic-secret", " ".join(logs.output))

    def test_private_oss_and_cos_redirect_and_explicit_origin_share_signed_payload(self):
        version = self.upload()
        context = self.client.app.state.ctx
        original = context.config
        for provider, region, endpoint in (("oss", "cn-hangzhou", "https://oss.example.test"),
                                           ("cos", "ap-guangzhou", "")):
            with self.subTest(provider=provider):
                context.config = replace(original, update_storage=update_storage.UpdateStorage(
                    provider=provider, region=region, endpoint=endpoint, bucket="test-bucket",
                    access_key="synthetic-id", secret_key="synthetic-secret",
                ))
                try:
                    public_key = self.client.get("/api/cards/public-key").json()["public_key"]
                    signed_url = "https://objects.example.test/test.zip?signature=synthetic"
                    with mock.patch.object(update_storage, f"_{provider}_url", return_value=signed_url) as sign:
                        data = self.update().json()
                        manifest = licensing.verify(public_key, data["manifest"])
                        self.assertEqual(manifest["version_code"], version["version_code"])
                        self.assertEqual(data["fallback_url"], data["url"] + "?source=true")
                        sign.assert_not_called()  # Manifest polling never waits for private cloud I/O.
                        primary = self.client.get(data["url"], follow_redirects=False)
                        self.assertEqual(primary.status_code, 302)
                        self.assertEqual(primary.headers["location"], signed_url)
                        self.assertEqual(primary.headers["cache-control"], "no-store")
                        sign.assert_called_once()
                        self.assertEqual(sign.call_args.args[2], context.config.update_storage.object_key(manifest["sha256"]))
                        origin = self.client.get(data["fallback_url"])
                        sign.assert_called_once()  # Explicit retry must not go to the failed cloud again.
                    with mock.patch.object(update_storage, f"_{provider}_url", side_effect=OSError("synthetic-secret")), \
                            self.assertLogs(scripts.log, level="WARNING") as logs:
                        unavailable = self.client.get(data["url"], follow_redirects=False)
                    self.assertNotIn("synthetic-secret", " ".join(logs.output))
                    for response in (origin, unavailable):
                        self.assertEqual(response.status_code, 200)
                        self.assertEqual(response.headers["cache-control"], "no-store")
                        self.assertEqual(len(response.content), manifest["size"])
                        self.assertEqual(hashlib.sha256(response.content).hexdigest(), manifest["sha256"])
                finally:
                    context.config = original

    def test_obsolete_prewarm_skips_unpublished_or_replaced_version(self):
        version = self.upload(False)
        # Background prewarming must not upload a version which was unpublished in the meantime.
        with mock.patch.object(oss, "from_settings") as config:
            scripts.warm_oss(self.client.app.state.ctx, self.script["id"], version["id"])
        config.assert_not_called()
