"""OSS settings and delivery; no cloud account or network access required."""

from __future__ import annotations

import sys
import tempfile
import io
import os
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from urllib.parse import unquote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from xscript_server.config import Config
from xscript_server import oss


class OssTest(unittest.TestCase):
    def setUp(self):
        self.config = Config(data_dir=Path(tempfile.gettempdir()) / "xs-oss-test")
        self.settings = {
            "oss_enabled": True,
            "oss_endpoint": "https://oss-cn-hangzhou.aliyuncs.com/",
            "oss_bucket": "xscript-bundles",
            "oss_access_key_id": "test-access-id",
            "oss_access_key_secret": "test-access-secret",
            "oss_prefix": "scripts/updates",
        }

    def test_configuration_reports_missing_fields_without_secrets(self):
        cfg = oss.from_settings(self.config, self.settings)
        self.assertTrue(cfg.active)
        self.assertEqual(cfg.endpoint, "https://oss-cn-hangzhou.aliyuncs.com")
        self.assertTrue(cfg.status()["secret_set"])
        self.assertNotIn("test-access-secret", str(cfg.status()))
        self.assertEqual(oss.bundle_key(cfg, "ch_123", 9, "a" * 64),
                         "scripts/updates/ch_123/9-aaaaaaaaaaaa.zip")
        missing = oss.from_settings(self.config, {"oss_enabled": True})
        self.assertFalse(missing.active)
        self.assertIn("AccessKey Secret", missing.missing)

    def test_environment_configuration_overrides_saved_settings(self):
        cfg = Config(data_dir=self.config.data_dir, oss_enabled=True,
                     oss_endpoint="https://env-oss.example.com", oss_bucket="env-bucket",
                     oss_access_key="env-id", oss_access_secret="env-secret",
                     oss_prefix="env-prefix", oss_url_expire=120)
        result = oss.from_settings(cfg, {**self.settings, "oss_url_expire": 7200})
        self.assertEqual((result.endpoint, result.bucket, result.access_key, result.access_secret,
                          result.prefix, result.url_expire),
                         ("https://env-oss.example.com", "env-bucket", "env-id", "env-secret", "env-prefix", 120))
        self.assertEqual(oss.from_settings(self.config, {**self.settings, "oss_url_expire": 7200}).url_expire, 7200)

    def test_prefix_rejects_parent_segments(self):
        with self.assertRaisesRegex(ValueError, "不能包含"):
            oss.normalize_prefix("scripts/../private")
        self.assertEqual(oss.normalize_prefix("/scripts//updates/"), "scripts/updates")

    def test_private_urls_are_signed_and_existing_bundles_are_reused(self):
        cfg = oss.from_settings(self.config, self.settings)
        bucket = mock.Mock()
        bucket.object_exists.return_value = False
        bucket.sign_url.return_value = "https://bucket.example.com/bundle?signature=test"
        with mock.patch.object(oss, "_bucket", return_value=bucket):
            self.assertEqual(oss.publish(cfg, Path("bundle.zip"), "bundle"), bucket.sign_url.return_value)
            bucket.put_object_from_file.assert_called_once()
            bucket.sign_url.assert_called_with("GET", "bundle", 3600, slash_safe=True)
            bucket.object_exists.return_value = True
            oss.publish(cfg, Path("bundle.zip"), "bundle")
            self.assertEqual(bucket.put_object_from_file.call_count, 1)

    def test_cdn_urls_escape_object_names_and_upload_failures_propagate(self):
        cfg = oss.from_settings(self.config, {**self.settings, "oss_public_base": "https://cdn.example.com/"})
        self.assertEqual(oss.url(cfg, "scripts/中文 #.zip"), "https://cdn.example.com/scripts/%E4%B8%AD%E6%96%87%20%23.zip")
        bucket = mock.Mock()
        bucket.object_exists.return_value = False
        bucket.put_object_from_file.side_effect = OSError("offline")
        with mock.patch.object(oss, "_bucket", return_value=bucket):
            with self.assertRaisesRegex(OSError, "offline"):
                oss.publish(cfg, Path("bundle.zip"), "bundle")

    def test_probe_removes_the_unique_object_even_if_signing_fails(self):
        cfg = oss.from_settings(self.config, self.settings)
        bucket = mock.Mock()
        bucket.sign_url.side_effect = OSError("sign failed")
        with mock.patch.object(oss, "_bucket", return_value=bucket):
            with self.assertRaisesRegex(oss.OssError, "下载读取或内容校验失败") as error:
                oss.probe(cfg)
        self.assertNotIn("sign failed", str(error.exception))
        bucket.put_object.assert_called_once()
        name = bucket.put_object.call_args.args[0]
        self.assertTrue(name.startswith("scripts/updates/.probe-"))
        bucket.delete_object.assert_called_once_with(name)

    def test_explicit_disabled_environment_overrides_saved_enabled(self):
        with mock.patch.dict(os.environ, {"XSCRIPT_OSS_ENABLED": "false"}):
            config = Config.load(self.config.data_dir)
        cfg = oss.from_settings(config, self.settings)
        self.assertFalse(cfg.enabled)
        self.assertIn("oss_enabled", cfg.status()["source_overrides"])
        with mock.patch.dict(os.environ, {}, clear=True):
            unset = Config.load(self.config.data_dir)
        self.assertIsNone(unset.oss_enabled)
        self.assertTrue(oss.from_settings(unset, self.settings).enabled)

    def test_status_reports_effective_sources_without_credential_values(self):
        config = Config(data_dir=self.config.data_dir, oss_access_key="env-id", oss_access_secret="env-secret",
                        oss_endpoint="https://env-oss.example.com", oss_enabled=True, oss_url_expire=120)
        cfg = oss.from_settings(config, self.settings)
        state = cfg.status()
        self.assertEqual(set(state["source_overrides"]), {"oss_access_key_id", "oss_access_key_secret",
                                                        "oss_endpoint", "oss_enabled", "oss_url_expire"})
        self.assertEqual(state["delivery"], "oss")
        self.assertEqual(state["connect_timeout"], 10)
        self.assertNotIn("env-secret", str(state))
        self.assertNotIn("env-id", str(state))
        self.assertNotIn("env-secret", repr(cfg))
        self.assertNotIn("env-id", repr(cfg))

    def test_invalid_environment_prefix_does_not_break_status(self):
        config = Config(data_dir=self.config.data_dir, oss_prefix="../wrong")
        cfg = oss.from_settings(config, self.settings)
        self.assertFalse(cfg.configured)
        self.assertIn("对象前缀（不能包含 ..）", cfg.status()["invalid"])

    def test_bucket_clients_use_a_timeout_and_cache_is_bounded(self):
        fake = SimpleNamespace(Auth=mock.Mock(), Bucket=mock.Mock())
        with mock.patch.dict(sys.modules, {"oss2": fake}):
            oss._buckets.clear()
            try:
                for i in range(oss.MAX_BUCKET_CLIENTS + 2):
                    cfg = oss.from_settings(self.config, {**self.settings, "oss_bucket": "bucket-%s" % i})
                    oss._bucket(cfg)
                self.assertEqual(len(oss._buckets), oss.MAX_BUCKET_CLIENTS)
                self.assertEqual(fake.Bucket.call_args.kwargs, {"connect_timeout": 10})
                oss._bucket(cfg)
                self.assertEqual(fake.Bucket.call_count, oss.MAX_BUCKET_CLIENTS + 2)
            finally:
                oss._buckets.clear()

    def test_concurrent_publish_uploads_one_complete_object(self):
        cfg = oss.from_settings(self.config, self.settings)
        bucket = mock.Mock()
        bucket.object_exists.side_effect = lambda name: uploaded.is_set()
        uploaded = threading.Event()
        upload_started = threading.Event()
        finish_upload = threading.Event()
        second_started = threading.Event()
        def put(*args, **kwargs):
            upload_started.set()
            if not finish_upload.wait(timeout=5):
                raise AssertionError("test did not release the in-progress upload")
            uploaded.set()
        bucket.put_object_from_file.side_effect = put
        bucket.sign_url.side_effect = lambda *a, **kw: "https://bucket.example.com/fresh"
        def publish(second=False):
            if second:
                second_started.set()
            return oss.publish(cfg, Path("bundle.zip"), "immutable-bundle.zip")
        with mock.patch.object(oss, "_bucket", return_value=bucket), ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(publish)
            try:
                self.assertTrue(upload_started.wait(timeout=5))
                second = pool.submit(publish, True)
                self.assertTrue(second_started.wait(timeout=5))
                # No URL may escape while the first complete-object upload is
                # held. Releasing it lets the second caller reuse that object.
                with self.assertRaises(FutureTimeout):
                    second.result(timeout=0.05)
            finally:
                finish_upload.set()
            results = [first.result(timeout=5), second.result(timeout=5)]
        self.assertEqual(results, ["https://bucket.example.com/fresh"] * 2)
        bucket.put_object_from_file.assert_called_once()
        self.assertEqual(bucket.sign_url.call_count, 2)

    def test_manifest_reuses_ready_objects_without_waiting_for_an_upload(self):
        cfg = oss.from_settings(self.config, self.settings)
        key = "warm-only-test.zip"
        started, release = threading.Event(), threading.Event()

        def upload(*args):
            started.set()
            if not release.wait(timeout=5):
                raise AssertionError("test did not release the prewarm job")

        self.assertIsNone(oss.ready_url(cfg, key))
        self.assertTrue(oss.needs_warm(cfg, key))
        with (mock.patch.object(oss, "publish", side_effect=upload) as publish,
              mock.patch.object(oss, "url", return_value="https://bucket.example.com/fresh") as sign,
              ThreadPoolExecutor(max_workers=1) as pool):
            pending = pool.submit(oss.prepare, cfg, Path("bundle.zip"), key)
            try:
                self.assertTrue(started.wait(timeout=5))
                self.assertIsNone(oss.ready_url(cfg, key))
                self.assertFalse(oss.needs_warm(cfg, key))
                oss.prepare(cfg, Path("bundle.zip"), key)  # A duplicate never waits on cloud I/O.
                publish.assert_called_once()
                sign.assert_not_called()
            finally:
                release.set()
            pending.result(timeout=5)
            self.assertEqual(oss.ready_url(cfg, key), "https://bucket.example.com/fresh")
            sign.assert_called_once_with(cfg, key)
            self.assertFalse(oss.needs_warm(cfg, key))

    def test_probe_reads_selected_url_and_removes_each_unique_object(self):
        for public_base in ("", "https://cdn.example.com"):
            with self.subTest(public_base=public_base):
                cfg = oss.from_settings(self.config, {**self.settings, "oss_public_base": public_base})
                data = {}
                bucket = mock.Mock()
                bucket.put_object.side_effect = lambda key, payload, **kw: data.update({key: payload})
                bucket.sign_url.side_effect = lambda method, key, expiry, **kw: "https://bucket.example.com/" + key + "?signature=private"
                bucket.delete_object.side_effect = lambda key: data.pop(key)
                def read(request, timeout):
                    self.assertEqual(timeout, 10)
                    self.assertEqual(urlsplit(request.full_url).netloc, "cdn.example.com" if public_base else "bucket.example.com")
                    return io.BytesIO(data[unquote(urlsplit(request.full_url).path).lstrip("/")])
                with mock.patch.object(oss, "_bucket", return_value=bucket), mock.patch.object(oss, "urlopen", side_effect=read):
                    first, second = oss.probe(cfg), oss.probe(cfg)
                self.assertEqual(first["checks"], {"write": True, "read": True, "cleanup": True})
                self.assertEqual(first["delivery"], "cdn" if public_base else "oss")
                self.assertNotIn("signature", str(first))
                self.assertNotIn("url", first)
                self.assertEqual(data, {})
                keys = [call.args[0] for call in bucket.put_object.call_args_list]
                self.assertNotEqual(keys[0], keys[1])

    def test_probe_rejects_wrong_readback_and_still_cleans_up(self):
        cfg = oss.from_settings(self.config, self.settings)
        bucket = mock.Mock()
        bucket.sign_url.return_value = "https://bucket.example.com/test?signature=private"
        with mock.patch.object(oss, "_bucket", return_value=bucket), mock.patch.object(oss, "urlopen", return_value=io.BytesIO(b"wrong")):
            with self.assertRaisesRegex(oss.OssError, "内容校验失败"):
                oss.probe(cfg)
        bucket.delete_object.assert_called_once()

    def test_concurrent_probes_do_not_overwrite_or_remove_each_others_payloads(self):
        cfg = oss.from_settings(self.config, self.settings)
        data = {}
        uploaded = threading.Barrier(4)
        bucket = mock.Mock()
        def put(key, payload, **kwargs):
            data[key] = payload
            uploaded.wait(timeout=5)
        bucket.put_object.side_effect = put
        bucket.sign_url.side_effect = lambda method, key, expiry, **kw: "https://bucket.example.com/" + key
        bucket.delete_object.side_effect = lambda key: data.pop(key)
        def read(request, timeout):
            return io.BytesIO(data[urlsplit(request.full_url).path.lstrip("/")])
        with mock.patch.object(oss, "_bucket", return_value=bucket), mock.patch.object(oss, "urlopen", side_effect=read):
            with ThreadPoolExecutor(max_workers=4) as pool:
                results = list(pool.map(lambda _: oss.probe(cfg), range(4)))
        self.assertTrue(all(result["checks"] == {"write": True, "read": True, "cleanup": True} for result in results))
        self.assertEqual(data, {})
        self.assertEqual(len({call.args[0] for call in bucket.put_object.call_args_list}), 4)

    def test_probe_reports_cleanup_failure_without_logging_sdk_exception(self):
        cfg = oss.from_settings(self.config, self.settings)
        bucket = mock.Mock()
        bucket.sign_url.return_value = "https://bucket.example.com/test"
        bucket.delete_object.side_effect = OSError("Authorization: test-secret")
        with mock.patch.object(oss, "_bucket", return_value=bucket), mock.patch.object(oss, "urlopen", side_effect=lambda *a, **kw: io.BytesIO(bucket.put_object.call_args.args[1])):
            with self.assertLogs(oss.log, level="WARNING") as logs:
                result = oss.probe(cfg)
        self.assertEqual(result["checks"], {"write": True, "read": True, "cleanup": False})
        self.assertIn("DeleteObject", result["warning"])
        self.assertNotIn("test-secret", str(logs.output))

    def test_probe_upload_failure_does_not_echo_raw_sdk_error(self):
        cfg = oss.from_settings(self.config, self.settings)
        bucket = mock.Mock()
        bucket.put_object.side_effect = OSError("AccessKey test-secret; signed-url?signature=private")
        with mock.patch.object(oss, "_bucket", return_value=bucket):
            with self.assertRaisesRegex(oss.OssError, "写入失败") as error:
                oss.probe(cfg)
        self.assertNotIn("test-secret", str(error.exception))
        self.assertNotIn("signature", str(error.exception))
        bucket.delete_object.assert_called_once()
