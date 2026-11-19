"""Observed trace exports: immutable input, partial evidence, redaction and read-only RPC."""
from __future__ import annotations

import asyncio
import copy
import hashlib
import io
import json
from pathlib import Path
import zipfile

import pytest

from xscript_desktop.context import AppContext
from xscript_desktop.services import flow_reports as F
from xscript_desktop.services.device_client import DeviceTarget
from xscript_desktop.services.device_manager import DeviceRecord


DEVICE = "adb:emulator-5554"
PNG = F.PNG_SIGNATURE + b"current screen bytes"


def report(*, build: bool = True, source: str = "device-follow"):
    value = {
        "version": 1, "createdAt": 1794300000000, "flow": "observed_flow", "source": source,
        "trace": "# seq 13\n\x1fXF\tenter\tfail\t0\n",
        "logs": 'Traceback (most recent call last):\n  File "flows/old.py", line 7\nRuntimeError: original failure\n',
        "error": {"node": "fail", "line": 7, "message": "RuntimeError: original failure", "file": "flows/old.py"},
        "logGaps": False, "limits": {"userLogLines": 200, "traceLines": 200},
    }
    if source == "device-follow":
        value["deviceId"] = DEVICE
        if build:
            value["build"] = {
                "deviceId": DEVICE, "project": "old", "deployedAt": 1794299990000,
                "python": "# original deployed code\nraise RuntimeError('original failure')\n",
                "dsl": 'flow old  # xflow 1\non start:\n  fail: code(source="raise RuntimeError()")\n',
                "map": {"version": 1, "file": "flows/old.py", "lines": {"7": "fail"}, "nodes": {"fail": ["7"]}},
            }
    elif source == "pasted-trace":
        value["logs"] = ""
    return value


def unzip(data):
    archive = zipfile.ZipFile(io.BytesIO(data))
    return {name: archive.read(name) for name in archive.namelist()}


def test_bundle_preserves_observed_error_and_actual_build_without_recompiling():
    original = report()
    validated = F.validate_report(original)
    original["build"]["python"] = "CURRENT EDITOR CONTENT MUST NOT REPLACE SNAPSHOT"
    data, names, warnings = F.build_bundle(validated)
    files = unzip(data)
    assert names == ["report.json", "logs.txt", "trace.txt", "build.py", "flow.xflow", "source-map.json", "README.txt"]
    assert warnings == []
    meta = json.loads(files["report.json"])
    assert meta["error"] == validated["error"]
    assert files["build.py"].decode() == validated["build"]["python"]
    assert json.loads(files["source-map.json"]) == validated["build"]["map"]
    assert meta["export"]["originalPythonSha256"] == hashlib.sha256(files["build.py"]).hexdigest()
    assert "not an isolated run" in meta["export"]["scope"]
    assert meta["export"]["deviceEvidence"]["screen"] == "not-requested"
    assert "EXPORT TIME" in files["README.txt"].decode()


def test_missing_build_gaps_and_pasted_trace_are_explicit():
    value = report(source="pasted-trace")
    value["logGaps"] = True
    files = unzip(F.build_bundle(value)[0])
    meta = json.loads(files["report.json"])
    assert not meta["export"]["buildAvailable"]
    assert len(meta["export"]["warnings"]) == 2
    assert "build.py" not in files and "source-map.json" not in files
    assert meta["error"] == value["error"]


def test_text_redaction_keeps_json_valid_and_does_not_alter_screen_pixels():
    value = report()
    value["logs"] += 'token=xsk_example\npassword="hunter2"\nC:\\Users\\tester\\work\n'
    value["error"]["message"] = 'RuntimeError: password="originalsecret"'
    value["build"]["python"] = 'token = "xsk_example"\n# Authorization: Bearer abc.def\n'
    evidence = F.Evidence(requested=True, screen=PNG + b"password=visiblepixels",
                          tree={"roots": [{"text": "token=xsk_treevalue", "path": "C:\\Users\\tester\\tree"}]})
    files = unzip(F.build_bundle(value, evidence, home="C:\\Users\\tester")[0])
    text = "\n".join(data.decode() for name, data in files.items() if name != "screen.png")
    assert "xsk_example" not in text and "hunter2" not in text and "originalsecret" not in text
    assert "abc.def" not in text and "xsk_treevalue" not in text
    assert "C:\\Users\\tester" not in text
    assert files["screen.png"].endswith(b"password=visiblepixels")
    assert "NOT redacted" in files["README.txt"].decode()
    json.loads(files["report.json"])
    json.loads(files["ui-tree.json"])
    json.loads(files["source-map.json"])


@pytest.mark.parametrize("mutate", [
    lambda r: r.update(version=True),
    lambda r: r.update(createdAt=float("nan")),
    lambda r: r.update(createdAt=-1),
    lambda r: r.update(source="unknown"),
    lambda r: r.pop("deviceId"),
    lambda r: r.update(logs=[]),
    lambda r: r.update(trace="bad\0text"),
    lambda r: r.update(logGaps="false"),
    lambda r: r.update(limits={"userLogLines": True, "traceLines": 200}),
    lambda r: r.update(error={"node": "fail", "line": 0, "message": "bad"}),
    lambda r: r.update(error={"node": "fail", "line": 7.5, "message": "bad"}),
    lambda r: r.update(error={"node": "fail", "line": 7, "message": "bad", "password": "unsupported"}),
    lambda r: r["build"].update(deviceId="adb:another-device"),
    lambda r: r["build"].update(map={"version": 1, "file": "x", "lines": [], "nodes": {}}),
    lambda r: r["build"]["map"].update(lines={"0": "invalid"}),
    lambda r: r["build"]["map"].update(nodes={"fail": [7]}),
    lambda r: r.update(build=None),
    lambda r: r.update(token="unexpected"),
    lambda r: r.update(logs="x" * (F.MAX_LOG_BYTES + 1)),
    lambda r: r["build"].update(python="x" * (F.MAX_SOURCE_BYTES + 1)),
])
def test_rejects_invalid_payloads(mutate):
    value = report()
    mutate(value)
    with pytest.raises(ValueError):
        F.validate_report(value)


@pytest.mark.parametrize("source", ["pasted-trace", "editor-preview"])
def test_rejects_non_device_source_claiming_deployed_build_or_device(source):
    value = report()
    value["source"] = source
    with pytest.raises(ValueError, match=source):
        F.validate_report(value)


def test_pasted_trace_cannot_claim_device_or_preview_logs():
    value = report(source="pasted-trace")
    value["logs"] = "unverified device output"
    with pytest.raises(ValueError, match="pasted-trace"):
        F.validate_report(value)


@pytest.mark.parametrize("source,description,scope", [
    ("pasted-trace", "user supplied this trace", "user-pasted trace"),
    ("editor-preview", "local editor preview", "local editor preview"),
])
def test_non_device_bundles_describe_actual_source_and_preserve_preview_logs(source, description, scope):
    value = report(source=source)
    files = unzip(F.build_bundle(value)[0])
    meta = json.loads(files["report.json"])
    assert meta["source"] == source and meta["export"]["scope"].startswith(scope)
    assert meta["export"]["buildScope"] == "unavailable for this report source"
    assert files["logs.txt"].decode() == value["logs"]
    assert description in files["README.txt"].decode()
    assert "currently observed global log" not in files["README.txt"].decode()
    assert "deviceId" not in meta and "build" not in meta
    assert "build.py" not in files and "source-map.json" not in files


def test_bounds_total_payload_and_nested_json():
    value = report()
    value["trace"] = "x" * F.MAX_LOG_BYTES
    value["logs"] = "x" * F.MAX_LOG_BYTES
    value["build"]["python"] = "x" * F.MAX_SOURCE_BYTES
    value["build"]["dsl"] = "x" * F.MAX_SOURCE_BYTES
    value["build"]["map"]["lines"] = {str(i + 1): "n" * 500 for i in range(1200)}
    with pytest.raises(ValueError, match="report exceeds"):
        F.validate_report(value)
    deep = value = report()
    for _ in range(70):
        deep["error"] = {}
        deep = deep["error"]
    with pytest.raises(ValueError, match="nesting"):
        F.validate_report(value)


class ReadOnlyDevice:
    def __init__(self, *, bad_screen=False, slow_screen=False, bad_tree=False):
        self.calls = []
        self.bad_screen, self.slow_screen, self.bad_tree = bad_screen, slow_screen, bad_tree

    async def screen(self, fmt, quality, maximum):
        self.calls.append(("screen", fmt, quality, maximum))
        if self.slow_screen:
            await asyncio.sleep(5)
        if self.bad_screen:
            raise RuntimeError("capture unavailable: token=xsk_hidden")
        return PNG, "image/png"

    async def ui_tree(self, mode):
        self.calls.append(("ui_tree", mode))
        if self.bad_tree:
            raise RuntimeError("accessibility unavailable")
        return {"mode": mode, "roots": []}

    async def aclose(self):
        pass


def test_optional_evidence_failures_are_independent_and_keep_original_error():
    async def check():
        device = ReadOnlyDevice(bad_screen=True)
        evidence = await F.collect_evidence(device)
        assert evidence.statuses == {"screen": "unavailable", "uiTree": "included"}
        files = unzip(F.build_bundle(report(), evidence)[0])
        meta = json.loads(files["report.json"])
        assert meta["error"]["message"] == "RuntimeError: original failure"
        assert "xsk_hidden" not in meta["export"]["warnings"][0]
        assert "ui-tree.json" in files and "screen.png" not in files
        assert evidence.finished_at >= evidence.started_at
        device = ReadOnlyDevice(bad_tree=True)
        evidence = await F.collect_evidence(device)
        assert evidence.statuses == {"screen": "included", "uiTree": "unavailable"}
    asyncio.run(check())


def test_optional_screen_timeout_does_not_drop_tree_or_block_export():
    async def check():
        evidence = await F.collect_evidence(ReadOnlyDevice(slow_screen=True), timeout=0.02)
        assert evidence.tree == {"mode": 0, "roots": []}
        assert evidence.screen is None and "timed out" in evidence.warnings[0]
    asyncio.run(check())


def test_optional_malformed_and_oversized_evidence_is_omitted(monkeypatch):
    async def check():
        monkeypatch.setattr(F, "MAX_IMAGE_BYTES", 10)
        monkeypatch.setattr(F, "MAX_TREE_BYTES", 10)
        evidence = await F.collect_evidence(ReadOnlyDevice())
        assert evidence.screen is None and evidence.tree is None and len(evidence.warnings) == 2
    asyncio.run(check())


def test_atomic_save_keeps_old_file_when_replacement_fails(tmp_path, monkeypatch):
    destination = tmp_path / "previous.zip"
    destination.write_bytes(b"previous data")
    def fail(*args):
        raise OSError("replacement denied")
    monkeypatch.setattr(F.os, "replace", fail)
    with pytest.raises(OSError, match="denied"):
        F.save_bundle(destination, b"new data")
    assert destination.read_bytes() == b"previous data"
    assert list(tmp_path.iterdir()) == [destination]


async def rpc(ctx, **params):
    return json.loads(await ctx.dispatcher.handle(json.dumps({"id": 1, "method": "flow.exportReport", "params": params})))


def attach(ctx, device, *, channel="accessibility"):
    ctx.devices._devices[DEVICE] = DeviceRecord(id=DEVICE, transport="adb", target=DeviceTarget("127.0.0.1", 9860),
                                               state="online", client=device, status={"channel": channel})


def test_rpc_cancel_happens_before_device_access_and_no_save_dialog_is_explicit(tmp_path):
    async def check():
        ctx = AppContext()
        try:
            assert (await rpc(ctx, report=report()))["error"]["code"] == "app.unavailable"
            asked = []
            async def cancel(*args):
                asked.append(args)
                return None
            ctx.save_file = cancel
            def forbidden(*args):
                raise AssertionError("device/credential/settings access is forbidden")
            ctx.devices.get = forbidden
            ctx.secrets.reveal = forbidden
            ctx.store.get_setting = forbidden
            result = await rpc(ctx, report=report(), deviceId=DEVICE, includeDeviceEvidence=True)
            assert result["result"] == {"saved": False}
            assert asked[0][1].startswith("xscript-flow-report-") and asked[0][2] == "Zip (*.zip)"
        finally:
            await ctx.shutdown()
    asyncio.run(check())


def test_rpc_default_export_uses_no_device_credentials_or_project_files(tmp_path):
    async def check():
        ctx = AppContext()
        try:
            async def choose(*args):
                return str(tmp_path / "export.zip")
            ctx.save_file = choose
            def forbidden(*args):
                raise AssertionError("device/credential/settings access is forbidden")
            ctx.devices.get = forbidden
            ctx.secrets.reveal = forbidden
            ctx.store.get_setting = forbidden
            result = (await rpc(ctx, report=report()))["result"]
            assert result["saved"] and result["path"].endswith("export.zip")
            assert result["bytes"] == Path(result["path"]).stat().st_size
            assert result["files"] == list(unzip(Path(result["path"]).read_bytes()))
            assert result["warnings"] == []
        finally:
            await ctx.shutdown()
    asyncio.run(check())


@pytest.mark.parametrize("name", ["chosen", "chosen.txt"])
def test_rpc_preserves_chosen_path_without_overwriting_neighboring_zip(tmp_path, name):
    async def check():
        chosen = tmp_path / name
        neighbor = tmp_path / "chosen.zip"
        neighbor.write_bytes(b"existing neighboring archive")
        ctx = AppContext()
        try:
            async def choose(title, suggested, filters):
                assert suggested.endswith(".zip") and filters == "Zip (*.zip)"
                return str(chosen)
            ctx.save_file = choose
            result = (await rpc(ctx, report=report()))["result"]
            assert result["saved"] and result["path"] == str(chosen)
            assert zipfile.is_zipfile(chosen)
            assert json.loads(unzip(chosen.read_bytes())["report.json"])["error"] == report()["error"]
            assert neighbor.read_bytes() == b"existing neighboring archive"
            assert set(tmp_path.iterdir()) == {chosen, neighbor}
        finally:
            await ctx.shutdown()
    asyncio.run(check())


def test_rpc_evidence_uses_observed_device_channel_and_reports_partial_failure(tmp_path):
    async def check():
        ctx = AppContext()
        device = ReadOnlyDevice(bad_screen=True)
        attach(ctx, device, channel="root")
        try:
            async def choose(*args):
                return str(tmp_path / "root-report.zip")
            ctx.save_file = choose
            result = (await rpc(ctx, report=report(), deviceId=DEVICE, includeDeviceEvidence=True))["result"]
            assert result["saved"] and len(result["warnings"]) == 1
            assert device.calls == [("screen", "png", 95, None), ("ui_tree", 1)]
            files = unzip(Path(result["path"]).read_bytes())
            assert json.loads(files["report.json"])["error"] == report()["error"]
            assert "ui-tree.json" in files and "screen.png" not in files
        finally:
            await ctx.shutdown()
    asyncio.run(check())


def test_rpc_rejects_another_device_before_dialog_and_does_not_mutate_report(tmp_path):
    async def check():
        ctx = AppContext()
        try:
            async def forbidden(*args):
                raise AssertionError("must validate before opening save dialog")
            ctx.save_file = forbidden
            value = report()
            before = copy.deepcopy(value)
            bad = await rpc(ctx, report=value, deviceId="adb:another-device", includeDeviceEvidence=True)
            assert bad["error"]["code"] == "rpc.bad_params"
            assert value == before
            bad = await rpc(ctx, report=report(source="pasted-trace"), deviceId=DEVICE, includeDeviceEvidence=True)
            assert bad["error"]["code"] == "rpc.bad_params"
        finally:
            await ctx.shutdown()
    asyncio.run(check())


def test_rpc_offline_evidence_still_exports_and_save_error_is_separate(tmp_path, monkeypatch):
    async def check():
        ctx = AppContext()
        try:
            async def choose(*args):
                return str(tmp_path / "offline.zip")
            ctx.save_file = choose
            result = (await rpc(ctx, report=report(), deviceId=DEVICE, includeDeviceEvidence=True))["result"]
            assert result["saved"] and "unavailable" in result["warnings"][0]
            def fail(*args):
                raise OSError("permission denied")
            monkeypatch.setattr(F, "save_bundle", fail)
            error = (await rpc(ctx, report=report()))["error"]
            assert error["code"] == "flow.export_failed" and "permission denied" in error["message"]
        finally:
            await ctx.shutdown()
    asyncio.run(check())
