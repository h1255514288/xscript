"""Host-side Android native probe behavior, without a device or network."""
import base64
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import device_native_e2e as native


class Device:
    def __init__(self, result=None, busy=False, collision=False):
        self.calls = []
        self.result = result
        self.busy = busy
        self.collision = collision
        self.project = None

    def __call__(self, method, path, body=None):
        self.calls.append((method, path))
        if path == "/status":
            return {"running": self.busy}
        if method == "POST" and not path.endswith("/run"):
            if self.collision:
                raise HTTPError(path, 409, "Conflict", None, None)
            self.project = path.rsplit("/", 1)[1]
            return {"ok": True, "project": self.project}
        if method == "PUT":
            source = base64.b64decode(body["files"][0]["content"]).decode()
            compile(source, "__init__.py", "exec")
            assert source.startswith(f"RESULT_TAG = 'NATIVE_RESULT {self.project} '\n")
            return {"ok": True}
        if path == "/logs?since=0":
            return {"next": 5}
        if path == "/logs?since=5":
            return {"next": 7, "entries": [
                {"line": "NATIVE_RESULT some_old_project {}"},
                {"line": f"NATIVE_RESULT {self.project} {json.dumps(self.result)}"},
            ]}
        if path.endswith("/run"):
            return {"running": True, "project": self.project}
        if method == "DELETE" and path == f"/projects/{self.project}":
            return {"ok": True}
        raise AssertionError((method, path))


class NativeProbeTest(unittest.TestCase):
    def test_result_correlated_and_only_owned_project_deleted(self):
        result = {"page_size": 16384, "checks": {"cv2": {"ok": True}}}
        device = Device(result)
        measured = native.probe(device)
        self.assertGreaterEqual(measured.pop("host_run_to_log_ms"), 0)
        self.assertEqual(measured, result)
        self.assertRegex(device.project, r"^_native_e2e_[0-9a-f]{12}$")
        self.assertEqual([path for method, path in device.calls if method == "DELETE"],
                         [f"/projects/{device.project}"])

    def test_busy_device_rejected_without_writes(self):
        device = Device(busy=True)
        with self.assertRaisesRegex(RuntimeError, "already running"):
            native.probe(device)
        self.assertEqual(device.calls, [("GET", "/status")])

    def test_wrong_app_id_rejected_without_writes(self):
        device = Device()
        with self.assertRaisesRegex(RuntimeError, "expected app ID"):
            native.probe(device, expected_app="com.xscript.app.nativeproof")
        self.assertEqual(device.calls, [("GET", "/status")])

    def test_create_conflict_does_not_delete_or_modify_existing_project(self):
        device = Device(collision=True)
        with self.assertRaises(HTTPError):
            native.probe(device)
        self.assertEqual([method for method, _ in device.calls], ["GET", "POST"])

    def test_missing_or_malformed_result_fails_and_cleans_up(self):
        for timeout, message in [(0, "no result"), (10, "invalid native probe")]:
            with self.subTest(timeout=timeout):
                device = Device({"page_size": 16384, "checks": {}})
                with self.assertRaisesRegex(RuntimeError, message):
                    native.probe(device, timeout=timeout)
                self.assertEqual(device.calls[-1], ("DELETE", f"/projects/{device.project}"))

    def test_cli_failure_writes_redacted_report_with_python_page_size(self):
        result = {"page_size": 4096, "checks": {"OCR": {"ok": False, "detail": "AB2C-9XYZ"}}}
        with tempfile.TemporaryDirectory() as folder, patch.object(native, "probe", return_value=result):
            report = Path(folder) / "runtime.json"
            out = io.StringIO()
            with redirect_stdout(out):
                self.assertEqual(native.main(["--json", str(report)]), 1)
            evidence = json.loads(report.read_text(encoding="utf-8"))
            self.assertEqual(evidence, {"passed": False, "page_size": 4096,
                                        "checks": {"OCR": {"ok": False, "detail": "****-****"}}})
            self.assertNotIn("AB2C-9XYZ", out.getvalue())

    def test_cli_page_size_mismatch_fails_even_when_all_native_checks_pass(self):
        result = {"page_size": 4096, "checks": {"OCR": {"ok": True, "ms": 3}},
                  "script_ms": 9, "host_run_to_log_ms": 28}
        with tempfile.TemporaryDirectory() as folder, patch.object(native, "probe", return_value=result):
            report = Path(folder) / "runtime.json"
            with redirect_stdout(io.StringIO()):
                self.assertEqual(native.main(["--expect-page-size", "16384", "--json", str(report)]), 1)
                failed = json.loads(report.read_text(encoding="utf-8"))
                self.assertEqual(native.main(["--expect-page-size", "4096", "--json", str(report)]), 0)
            self.assertIn("Expected Python page size 16384", failed["error"])
            evidence = json.loads(report.read_text(encoding="utf-8"))
            self.assertTrue(evidence["passed"])
            self.assertEqual((evidence["script_ms"], evidence["host_run_to_log_ms"]), (9, 28))


if __name__ == "__main__":
    unittest.main()
