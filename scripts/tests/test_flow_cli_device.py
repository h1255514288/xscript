"""Host-only ownership, logging and artifact boundaries of the flow CLI device smoke.

The scripted API records every request and refuses unexpected calls. No device,
ADB command, pairing lookup or network connection is used by these tests.
"""
from __future__ import annotations

import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock
import urllib.error

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import device_flow_cli_e2e as smoke  # noqa: E402


OWN = "_flow_cli_fixture"
PATH = "/projects/" + OWN
PYTHON = "print('fixture')\n"
MAP = {"version": 1, "file": "__init__.py", "lines": {"1": "msg"}, "nodes": {"msg": ["1"]}}
IDLE = {"running": False, "pairing": False}


class ScriptedApi:
    def __init__(self, *steps):
        self.steps = list(steps)
        self.calls = []

    def call(self, method, path, body=None):
        self.calls.append((method, path, body))
        if not self.steps:
            raise AssertionError("unexpected request: %s %s" % (method, path))
        expected_method, expected_path, response = self.steps.pop(0)
        if (method, path) != (expected_method, expected_path):
            raise AssertionError("expected %s %s; got %s %s" % (expected_method, expected_path, method, path))
        if isinstance(response, Exception):
            raise response
        return response

    def redact(self, value):
        return smoke.devauth.mask(value)


def create_steps():
    return [("GET", "/projects", {"projects": ["user_project"]}), ("POST", PATH, {"ok": True})]


def start_steps(*, cursor=40, start=None):
    return [
        ("GET", "/status", IDLE),
        ("PUT", PATH + "/files", {"ok": True}),
        ("GET", PATH + "/file?path=__init__.py", {"content": PYTHON}),
        ("GET", "/logs?since=0", {"next": cursor, "entries": [{"seq": cursor, "line": "previous user log"}]}),
        ("GET", "/status", IDLE),
        ("POST", PATH + "/run", start if start is not None else {"running": True, "project": OWN}),
    ]


class OwnershipTest(unittest.TestCase):
    def assert_requests(self, api, expected):
        self.assertEqual([(method, path) for method, path, _ in api.calls], expected)
        self.assertEqual(api.steps, [])

    def test_existing_project_names_or_details_are_never_overwritten_or_deleted(self):
        for listed in ({"projects": [OWN]}, {"projects": [], "details": [{"name": OWN}]}):
            with self.subTest(listed=listed):
                api = ScriptedApi(("GET", "/projects", listed))
                run = smoke.ProjectRun(api, OWN, 1)
                with self.assertRaisesRegex(RuntimeError, "already exists"):
                    run.create()
                run.cleanup()
                self.assertFalse(run.created)
                self.assert_requests(api, [("GET", "/projects")])

    def test_upload_requires_a_created_fixture_and_no_existing_fixture_run(self):
        for created, started in [(False, False), (True, True)]:
            with self.subTest(created=created, started=started):
                api = ScriptedApi()
                run = smoke.ProjectRun(api, OWN, 1)
                run.created, run.started = created, started
                with self.assertRaisesRegex(RuntimeError, "Only this script"):
                    run.run("plain", PYTHON, "flow fixture", MAP)
                self.assert_requests(api, [])

    def test_create_409_after_listing_does_not_upload_stop_or_delete_the_racing_project(self):
        api = ScriptedApi(("GET", "/projects", {"projects": []}),
                          ("POST", PATH, RuntimeError("POST project returned HTTP 409")))
        run = smoke.ProjectRun(api, OWN, 1)
        with self.assertRaisesRegex(RuntimeError, "409"):
            run.create()
        run.cleanup()
        self.assertFalse(run.created)
        self.assert_requests(api, [("GET", "/projects"), ("POST", PATH)])

    def test_run_409_does_not_gain_ownership_or_stop_another_run(self):
        api = ScriptedApi(*create_steps(), *start_steps(start=RuntimeError("POST run returned HTTP 409")),
                          ("DELETE", PATH, {"ok": True}))
        run = smoke.ProjectRun(api, OWN, 1)
        run.create()
        with self.assertRaisesRegex(RuntimeError, "409"):
            run.run("plain", PYTHON, "flow fixture", MAP)
        self.assertFalse(run.started)
        run.cleanup()
        self.assertFalse(run.created)
        self.assertEqual(api.steps, [])
        self.assertFalse(any(path.endswith("/stop") for _, path, _ in api.calls))
        uploaded = next(body for method, _, body in api.calls if method == "PUT")
        self.assertEqual({item["path"] for item in uploaded["files"]}, {"__init__.py", "fixture.xflow", "fixture.map.json"})
        self.assertEqual(next(item["content"] for item in uploaded["files"] if item["path"] == "__init__.py"), PYTHON)

    def test_busy_before_upload_does_not_modify_files_or_request_a_run(self):
        api = ScriptedApi(*create_steps(), ("GET", "/status", {"running": True, "project": "user_project"}),
                          ("DELETE", PATH, {"ok": True}))
        run = smoke.ProjectRun(api, OWN, 1)
        run.create()
        with self.assertRaisesRegex(RuntimeError, "busy"):
            run.run("plain", PYTHON, "flow fixture", MAP)
        run.cleanup()
        self.assert_requests(api, [("GET", "/projects"), ("POST", PATH), ("GET", "/status"), ("DELETE", PATH)])

    def test_a_run_that_appears_during_upload_is_left_running(self):
        steps = start_steps()
        steps[-2] = ("GET", "/status", {"running": True, "project": "user_project"})
        api = ScriptedApi(*create_steps(), *steps[:-1], ("DELETE", PATH, {"ok": True}))
        run = smoke.ProjectRun(api, OWN, 1)
        run.create()
        with self.assertRaisesRegex(RuntimeError, "busy"):
            run.run("plain", PYTHON, "flow fixture", MAP)
        run.cleanup()
        self.assertFalse(run.started)
        self.assertEqual(api.steps, [])
        self.assertFalse(any(path.endswith(("/run", "/stop")) for _, path, _ in api.calls))

    def test_cleanup_only_stops_a_successfully_started_run_still_owned_by_the_fixture(self):
        for status, should_stop in [
            ({"running": True, "project": OWN}, True),
            ({"running": True, "project": "user_project"}, False),
            ({"running": True, "project": None}, False),
            ({"running": False, "project": OWN}, False),
        ]:
            with self.subTest(status=status):
                steps = [("GET", "/status", status)]
                if should_stop:
                    steps.append(("POST", PATH + "/stop", {"ok": True}))
                    steps.append(("GET", "/status", IDLE))
                steps.append(("DELETE", PATH, {"ok": True}))
                api = ScriptedApi(*steps)
                run = smoke.ProjectRun(api, OWN, 1)
                run.created = run.started = True
                run.cleanup()
                self.assertFalse(run.created)
                self.assertEqual(api.steps, [])
                self.assertEqual(any(path.endswith("/stop") for _, path, _ in api.calls), should_stop)

    def test_failed_status_check_does_not_trigger_a_global_stop_or_hide_cleanup_failure(self):
        api = ScriptedApi(("GET", "/status", RuntimeError("unreachable ABCD-EF12")),
                          ("DELETE", PATH, {"ok": True}))
        run = smoke.ProjectRun(api, OWN, 1)
        run.created = run.started = True
        with self.assertRaisesRegex(RuntimeError, "cleanup failed") as error:
            run.cleanup()
        self.assertNotIn("ABCD-EF12", str(error.exception))
        self.assert_requests(api, [("GET", "/status"), ("DELETE", PATH)])

    def test_cleanup_waiting_after_own_stop_does_not_stop_a_new_user_run(self):
        api = ScriptedApi(("GET", "/status", {"running": True, "project": OWN}),
                          ("POST", PATH + "/stop", {"ok": True}),
                          ("GET", "/status", {"running": True, "project": "user_project"}),
                          ("DELETE", PATH, {"ok": True}))
        run = smoke.ProjectRun(api, OWN, 1)
        run.created = run.started = True
        run.cleanup()
        self.assert_requests(api, [("GET", "/status"), ("POST", PATH + "/stop"),
                                   ("GET", "/status"), ("DELETE", PATH)])
        self.assertFalse(run.created)

    def test_another_project_starting_mid_run_is_never_stopped_in_cleanup(self):
        api = ScriptedApi(*create_steps(), *start_steps(),
                          ("GET", "/logs?since=40", {"next": 40, "entries": []}),
                          ("GET", "/status", {"running": True, "project": "user_project"}),
                          ("GET", "/status", {"running": True, "project": "user_project"}),
                          ("DELETE", PATH, {"ok": True}))
        run = smoke.ProjectRun(api, OWN, 1)
        run.create()
        with self.assertRaisesRegex(RuntimeError, "Another project"):
            run.run("plain", PYTHON, "flow fixture", MAP)
        run.cleanup()
        self.assertEqual(api.steps, [])
        self.assertFalse(any(path.endswith("/stop") for _, path, _ in api.calls))


class LogBoundaryTest(unittest.TestCase):
    def test_empty_history_may_start_at_a_nonzero_persistent_device_sequence(self):
        api = ScriptedApi(*start_steps(cursor=0),
                          ("GET", "/logs?since=0", {"next": 59, "entries": [
                              {"seq": 58, "line": smoke.TRACE + "enter\tmsg\t"},
                              {"seq": 59, "line": "xscript: finished " + OWN},
                          ]}),
                          ("GET", "/status", IDLE),
                          ("GET", "/logs?since=59", {"next": 59, "entries": []}))
        run = smoke.ProjectRun(api, OWN, 1)
        run.created = True
        rows = run.run("trace", PYTHON, "flow fixture", MAP)
        self.assertEqual([row["seq"] for row in rows], [58, 59])
        self.assertEqual(smoke.trace_events(rows), [{"kind": "enter", "node": "msg", "text": ""}])
        self.assertEqual(api.steps, [])

    def test_incremental_global_logs_are_not_cleared_and_trace_control_character_survives(self):
        first = {"seq": 41, "line": smoke.TRACE + "enter\tmsg\t\r\n", "stream": "stdout"}
        second = {"seq": 42, "line": smoke.TRACE + "span\tmsg\t  kept  \r\n", "stream": "stdout"}
        terminal = {"seq": 43, "line": "xscript: finished " + OWN + "\n", "stream": "stdout"}
        api = ScriptedApi(*create_steps(), *start_steps(),
                          ("GET", "/logs?since=40", {"next": 43, "entries": [first, second, terminal]}),
                          ("GET", "/status", IDLE),
                          ("GET", "/logs?since=43", {"next": 43, "entries": []}),
                          ("DELETE", PATH, {"ok": True}))
        run = smoke.ProjectRun(api, OWN, 1)
        run.create()
        rows = run.run("trace", PYTHON, "flow fixture", MAP)
        self.assertEqual([row["seq"] for row in rows], [41, 42, 43])
        self.assertTrue(rows[0]["line"].startswith("\x1fXF\t"))
        self.assertTrue(rows[1]["line"].endswith("  kept  "))
        self.assertEqual(smoke.trace_events(rows), [
            {"kind": "enter", "node": "msg", "text": ""},
            {"kind": "span", "node": "msg", "text": "  kept  "},
        ])
        self.assertFalse(run.started)
        self.assertIs(run.logs["trace"], rows)
        run.cleanup()
        self.assertEqual(api.steps, [])
        self.assertFalse(any(method == "DELETE" and path.startswith("/logs") for method, path, _ in api.calls))
        self.assertFalse(any(path.endswith("/stop") for _, path, _ in api.calls))

    def test_reset_or_truncated_global_logs_are_rejected_in_loop_and_final_page(self):
        bad_pages = [
            {"next": 0, "entries": []},
            {"next": 45, "entries": [{"seq": 45, "line": "missing entries"}]},
            {"next": 40, "entries": [{"seq": 40, "line": "duplicate"}]},
        ]
        for final in (False, True):
            for page in bad_pages:
                with self.subTest(final=final, page=page):
                    steps = start_steps()
                    if final:
                        steps.extend([
                            ("GET", "/logs?since=40", {"next": 41, "entries": [{"seq": 41, "line": "xscript: finished " + OWN}]}),
                            ("GET", "/status", IDLE),
                            ("GET", "/logs?since=41", page),
                        ])
                    else:
                        steps.append(("GET", "/logs?since=40", page))
                    api = ScriptedApi(*steps)
                    run = smoke.ProjectRun(api, OWN, 1)
                    run.created = True
                    with self.assertRaisesRegex(RuntimeError, "cursor|sequence|truncated"):
                        run.run("plain", PYTHON, "flow fixture", MAP)
                    self.assertEqual(api.steps, [])


class ArtifactAndCredentialTest(unittest.TestCase):
    def test_artifacts_are_unique_and_restricted_to_ignored_build_directory(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(smoke, "ROOT", Path(tmp)):
            root = Path(tmp)
            self.assertIsNone(smoke.artifact_folder(None))
            for invalid in (root / "docs", root / "build" / ".." / "docs", root / "build-sibling"):
                with self.subTest(path=invalid), self.assertRaisesRegex(RuntimeError, "build directory"):
                    smoke.artifact_folder(str(invalid))
                self.assertFalse(invalid.exists())
            first = smoke.artifact_folder(str(root / "build" / "flow-cli"))
            second = smoke.artifact_folder(str(root / "build" / "flow-cli"))
            self.assertTrue(first.is_dir())
            self.assertTrue(second.is_dir())
            self.assertNotEqual(first, second)
            self.assertIn((root / "build").resolve(), first.parents)

    def test_redaction_removes_the_actual_token_and_pairing_code_variants(self):
        with mock.patch.object(smoke.urllib.request, "install_opener"):
            api = smoke.DeviceApi("http://127.0.0.1:1", None)
        api.secret = "private-token-abc"
        source = "Bearer private-token-abc, ABCD-EF12, ABCDEF12"
        redacted = api.redact(source)
        self.assertNotIn("private-token-abc", redacted)
        self.assertNotIn("ABCD-EF12", redacted)
        self.assertNotIn("ABCDEF12", redacted)

    def test_http_409_error_does_not_read_or_report_a_credential_bearing_response_body(self):
        secret = "private-token-abc"
        with mock.patch.object(smoke.urllib.request, "install_opener"):
            api = smoke.DeviceApi("http://127.0.0.1:1", None)
        body = mock.Mock(wraps=io.BytesIO(secret.encode()))
        error = urllib.error.HTTPError(api.base + PATH, 409, "already exists", {}, body)
        api.opener = mock.Mock()
        api.opener.open.side_effect = error
        with mock.patch.object(smoke.devauth, "headers", return_value={"Authorization": "Bearer " + secret}):
            with self.assertRaisesRegex(RuntimeError, "HTTP 409") as caught:
                api.call("POST", PATH)
        self.assertNotIn(secret, str(caught.exception))
        body.read.assert_not_called()


if __name__ == "__main__":
    unittest.main()
