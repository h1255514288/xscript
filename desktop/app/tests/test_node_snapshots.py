"""AE-07: bounded portable node snapshots, native path ownership and read-only device capture."""
from __future__ import annotations

import asyncio
import base64
import concurrent.futures
import json
from pathlib import Path
import struct
from types import SimpleNamespace
import zlib

import httpx
import pytest

from xscript_desktop.context import AppContext
from xscript_desktop.services.device_client import DeviceClient, DeviceTarget
from xscript_desktop.services.device_manager import DeviceRecord
from xscript_desktop.services import node_snapshots as N


def chunk(kind, payload):
    return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)


def png(width=2, height=2, *, raw=None, bits=8, color=2, interlace=0, palette=None):
    raw = b"\0\x33\x66\x99\x33\x66\x99" * height if raw is None else raw
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, bits, color, 0, 0, interlace))
            + (chunk(b"PLTE", palette) if palette is not None else b"")
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def snapshot(image=True):
    return {
        "format": N.FORMAT, "version": 1, "capturedAt": 12,
        "source": {"deviceId": "adb:test", "name": "Test", "status": {"model": "test", "capture": True}},
        "tree": {"mode": 1, "width": 720, "height": 1280, "startedAt": 10, "finishedAt": 11,
                 "roots": [{"path": "0/2", "text": "Name", "password": True, "childCount": 5,
                            "rect": {"l": -2, "t": 0, "r": 1000, "b": 0}, "children": [],
                            "vendor": {"items": [1, None, "value"]}}]},
        "screenshot": {"mime": "image/png", "base64": base64.b64encode(png()).decode("ascii"),
                       "width": 2, "height": 2, "startedAt": 11, "finishedAt": 12} if image else None,
    }


def test_round_trip_preserves_original_nodes_and_independent_image_dimensions(tmp_path):
    original = snapshot()
    data = N.encode_snapshot(original)
    dest, size = N.save_snapshot(str(tmp_path / "sample.xscript-nodes.json"), data)
    assert dest.name == "sample.xscript-nodes.json" and size == len(data)
    assert N.load_snapshot(str(dest)) == original
    assert not list(tmp_path.glob("*.tmp"))


def test_only_whitelisted_source_metadata_is_saved():
    original = snapshot(False)
    original["source"].update(token="SECRET", address="private", secret="PRIVATE")
    original["source"]["status"].update(token="SECRET", headers={"Authorization": "Bearer SECRET"},
                                         pairing_code="ABCDEFGH", running="false", root=False, sdk=True)
    cleaned = N.validate_snapshot(original)
    assert set(cleaned["source"]) == {"deviceId", "name", "status"}
    assert cleaned["source"]["status"] == {"model": "test", "capture": True, "root": False}
    assert "SECRET" not in N.encode_snapshot(original).decode()


def test_raw_signed_integer_fields_are_preserved():
    value = snapshot(False)
    value["tree"]["roots"][0].update(drawingOrder=-1, inputType=-1, maxTextLength=-1, windowType=-1)
    assert N.validate_snapshot(value) == value


def test_device_rectangles_may_be_inverted_or_clipped_and_are_preserved():
    value = snapshot(False)
    value["tree"]["roots"][0]["rect"] = {"l": 1538, "t": 290, "r": 720, "b": 400}
    assert N.validate_snapshot(value) == value


@pytest.mark.parametrize("mutate", [
    lambda s: s.update(format="zip"), lambda s: s.update(version=True), lambda s: s.update(version=2),
    lambda s: s.update(extra="value"), lambda s: s.pop("screenshot"),
    lambda s: s.update(capturedAt=float("nan")), lambda s: s.update(capturedAt=float("inf")),
    lambda s: s.update(capturedAt=-1), lambda s: s.update(capturedAt=True),
    lambda s: s["tree"].update(startedAt=12, finishedAt=11),
    lambda s: s["tree"].update(mode=True), lambda s: s["tree"].update(mode=2),
    lambda s: s["tree"].update(width=0), lambda s: s["tree"].update(height="1"),
    lambda s: s["tree"].update(roots={}), lambda s: s["tree"].update(roots=[None]),
    lambda s: s["tree"]["roots"][0].update(children={}),
    lambda s: s["tree"]["roots"][0].update(text=3),
    lambda s: s["tree"]["roots"][0].update(clickable="false"),
    lambda s: s["tree"]["roots"][0].update(childCount=-1),
    lambda s: s["tree"]["roots"][0].update(vendor=float("inf")),
    lambda s: s["source"].update(deviceId=""), lambda s: s["source"].update(name="bad\0name"),
    lambda s: s["screenshot"].update(mime="image/jpeg"),
    lambda s: s["screenshot"].update(base64="not base64"),
    lambda s: s["screenshot"].update(width=3), lambda s: s["screenshot"].update(width=True),
    lambda s: s["screenshot"].update(startedAt=13),
])
def test_rejects_invalid_snapshot_fields(mutate):
    value = snapshot()
    mutate(value)
    with pytest.raises(N.NodeSnapshotError):
        N.validate_snapshot(value)


def test_tree_depth_count_and_attribute_nesting_are_bounded():
    value = snapshot(False)
    node = value["tree"]["roots"][0]
    for _ in range(N.MAX_TREE_DEPTH):
        child = {"children": []}
        node["children"] = [child]
        node = child
    with pytest.raises(N.NodeSnapshotError, match="depth"):
        N.validate_snapshot(value)
    value = snapshot(False)
    value["tree"]["roots"] = [{}] * (N.MAX_NODES + 1)
    with pytest.raises(N.NodeSnapshotError, match="node limit"):
        N.validate_snapshot(value)
    extra = []
    for _ in range(10):
        extra = [extra]
    value["tree"]["roots"] = [{"vendor": extra}]
    with pytest.raises(N.NodeSnapshotError, match="nesting"):
        N.validate_snapshot(value)


def test_tree_and_overall_json_byte_limits(monkeypatch):
    value = snapshot(False)
    value["tree"]["roots"] = [{"text": "界" * 60000} for _ in range(6)]
    with pytest.raises(N.NodeSnapshotError) as error:
        N.validate_snapshot(value)
    assert error.value.code == "nodeSnapshot.too_large"
    monkeypatch.setattr(N, "MAX_SNAPSHOT_BYTES", 100)
    with pytest.raises(N.NodeSnapshotError) as error:
        N.validate_snapshot(snapshot(False))
    assert error.value.code == "nodeSnapshot.too_large"


@pytest.mark.parametrize("image", [b"not a png", png()[:-1], png() + b"trailing", png()[:-4] + b"bad!",
    png(raw=b"\0"), png(raw=b"\0" * 15), png(raw=b"\x05" + b"\0" * 13),
    png(width=20001), png(width=5000, height=5000), png(bits=3), png(color=1),
    png(bits=1, color=3, raw=b"\0\0\0\0"),
    png(bits=1, color=3, raw=b"\0\0\0\0", palette=b"bad length"),
])
def test_rejects_corrupt_invalid_or_unbounded_png(image):
    with pytest.raises(N.NodeSnapshotError):
        N.png_dimensions(image)


def test_valid_png_palette_packed_bits_and_adam7_and_rgba():
    assert N.png_dimensions(png(bits=1, color=3, raw=b"\0\0\0\0", palette=b"\0\0\0")) == (2, 2)
    assert N.png_dimensions(png(color=6, raw=(b"\0" + b"\0" * 8) * 2)) == (2, 2)
    assert N.png_dimensions(png(width=1, height=1, interlace=1, raw=b"\0\x33\x66\x99")) == (1, 1)


def test_png_rejects_nonconsecutive_idat_and_trailing_zlib_stream():
    header = chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
    raw = zlib.compress(b"\0\x33\x66\x99")
    for chunks in (
        chunk(b"IDAT", raw[:2]) + chunk(b"tEXt", b"x\0y") + chunk(b"IDAT", raw[2:]),
        chunk(b"IDAT", raw + zlib.compress(b"trailing")),
    ):
        with pytest.raises(N.NodeSnapshotError):
            N.png_dimensions(b"\x89PNG\r\n\x1a\n" + header + chunks + chunk(b"IEND", b""))


def test_png_rejects_reserved_chunk_type_bit():
    image = png()
    with pytest.raises(N.NodeSnapshotError):
        N.png_dimensions(image[:33] + chunk(b"abcd", b"") + image[33:])


def test_png_byte_cap_and_base64_cap(monkeypatch):
    monkeypatch.setattr(N, "MAX_SCREENSHOT_BYTES", 50)
    with pytest.raises(N.NodeSnapshotError) as error:
        N.png_dimensions(png())
    assert error.value.code == "nodeSnapshot.too_large"
    with pytest.raises(N.NodeSnapshotError) as error:
        N.validate_snapshot(snapshot())
    assert error.value.code == "nodeSnapshot.too_large"


@pytest.mark.parametrize("content", [b"", b"[]", b"not json", b"\xff", b'{"format":1,"format":2}',
    b'{"format":"xscript-node-snapshot","version":1,"capturedAt":NaN}', b"[" * 2000 + b"]" * 2000])
def test_open_rejects_bad_files_without_echoing_content(tmp_path, content):
    path = tmp_path / "bad.xscript-nodes.json"
    path.write_bytes(content)
    with pytest.raises(N.NodeSnapshotError):
        N.load_snapshot(str(path))


def test_open_checks_size_before_read_and_bounds_a_racing_read(tmp_path, monkeypatch):
    path = tmp_path / "large.xscript-nodes.json"
    path.write_bytes(b" " * 101)
    monkeypatch.setattr(N, "MAX_SNAPSHOT_BYTES", 100)
    monkeypatch.setattr(Path, "open", lambda *_a, **_k: pytest.fail("oversized file must not be opened"))
    with pytest.raises(N.NodeSnapshotError) as error:
        N.load_snapshot(str(path))
    assert error.value.code == "nodeSnapshot.too_large"


def test_open_bounds_read_when_file_grows_after_stat(tmp_path, monkeypatch):
    path = tmp_path / "growing.xscript-nodes.json"
    path.write_bytes(b" " * 101)
    actual_stat = Path.stat
    monkeypatch.setattr(N, "MAX_SNAPSHOT_BYTES", 100)
    monkeypatch.setattr(Path, "stat", lambda self: SimpleNamespace(st_mode=actual_stat(self).st_mode, st_size=1))
    with pytest.raises(N.NodeSnapshotError) as error:
        N.load_snapshot(str(path))
    assert error.value.code == "nodeSnapshot.too_large"


def test_open_missing_or_directory_and_failed_atomic_save_preserve_original(tmp_path, monkeypatch):
    for path in (tmp_path / "missing", tmp_path):
        with pytest.raises(N.NodeSnapshotError):
            N.load_snapshot(str(path))
    dest = tmp_path / "keep.xscript-nodes.json"
    dest.write_bytes(b"original")
    monkeypatch.setattr(N.os, "replace", lambda *_a: (_ for _ in ()).throw(OSError("token=TOPSECRET")))
    with pytest.raises(N.NodeSnapshotError) as error:
        N.save_snapshot(str(dest), N.encode_snapshot(snapshot(False)))
    assert "TOPSECRET" not in str(error.value)
    assert dest.read_bytes() == b"original" and not list(tmp_path.glob("*.tmp"))


def test_save_never_renames_selection_to_overwrite_unselected_neighbor(tmp_path):
    dest = tmp_path / "chosen"
    neighbor = tmp_path / "chosen.xscript-nodes.json"
    neighbor.write_bytes(b"original")
    with pytest.raises(N.NodeSnapshotError, match="filename"):
        N.save_snapshot(str(dest), N.encode_snapshot(snapshot(False)))
    assert neighbor.read_bytes() == b"original" and not dest.exists()


async def rpc(ctx, method, **params):
    return json.loads(await ctx.dispatcher.handle(json.dumps({"id": 1, "method": method, "params": params})))


def context_with_client(handler):
    ctx = AppContext()
    client = DeviceClient(DeviceTarget(), transport=httpx.MockTransport(handler))
    record = DeviceRecord("adb:test", "adb", DeviceTarget(), state="online", client=client,
                          saved_name="Saved test", status={"cached": True}, error="cached", last_seen=17)
    ctx.devices._devices[record.id] = record
    return ctx, record


def device_handler(request):
    assert request.method == "GET", "capture must never perform a write request"
    if request.url.path == "/status":
        return httpx.Response(200, json={"model": "test", "app_id": "com.xscript.app", "token": "SECRET"})
    if request.url.path == "/ui-tree":
        return httpx.Response(200, json={"mode": int(request.url.params["mode"]), "width": 720, "height": 1280,
                                        "roots": snapshot(False)["tree"]["roots"]})
    if request.url.path == "/screen":
        assert request.url.params["format"] == "png"
        return httpx.Response(200, content=png(), headers={"content-type": "image/png"})
    pytest.fail("unexpected device request: " + request.url.path)


def test_capture_reads_only_status_tree_optional_png_and_never_mutates_record():
    async def scenario():
        calls = []
        def handle(request):
            calls.append((request.method, request.url.path))
            return device_handler(request)
        ctx, record = context_with_client(handle)
        before = record.to_dict()
        try:
            for include in (True, False):
                result = await rpc(ctx, "nodeSnapshot.capture", id=record.id, includeScreenshot=include)
                assert result["ok"], result
                value = result["result"]
                assert value["tree"]["mode"] == 1
                assert bool(value["screenshot"]) is include
                assert value["source"]["name"] == "Saved test"
                assert "SECRET" not in json.dumps(value)
            assert calls == [("GET", "/status"), ("GET", "/ui-tree"), ("GET", "/screen"),
                             ("GET", "/status"), ("GET", "/ui-tree")]
            assert record.to_dict() == before
        finally:
            await ctx.shutdown()
    asyncio.run(scenario())


@pytest.mark.parametrize("screen_result", ["http", "invalid", "mime", "large"])
def test_capture_keeps_tree_when_optional_screenshot_fails(screen_result, monkeypatch):
    async def scenario():
        def handle(request):
            if request.url.path == "/screen":
                if screen_result == "http":
                    return httpx.Response(503, json={"error": "token=TOPSECRET capture unavailable"})
                if screen_result == "invalid":
                    return httpx.Response(200, content=b"bad", headers={"content-type": "image/png"})
                if screen_result == "mime":
                    return httpx.Response(200, content=png(), headers={"content-type": "text/html"})
                return httpx.Response(200, content=b"x" * (N.MAX_SCREENSHOT_BYTES + 1), headers={"content-type": "image/png"})
            return device_handler(request)
        ctx, record = context_with_client(handle)
        try:
            result = await rpc(ctx, "nodeSnapshot.capture", id=record.id)
            assert result["ok"], result
            assert result["result"]["tree"]["roots"] and result["result"]["screenshot"] is None
            assert result["result"]["screenshotError"] and "TOPSECRET" not in json.dumps(result)
        finally:
            await ctx.shutdown()
    asyncio.run(scenario())


@pytest.mark.parametrize("params", [{"mode": 2}, {"mode": True}, {"mode": "1"}, {"includeScreenshot": "false"}])
def test_capture_rejects_invalid_params_before_any_device_request(params):
    async def scenario():
        ctx, record = context_with_client(lambda _r: pytest.fail("invalid input must not read device"))
        try:
            assert not (await rpc(ctx, "nodeSnapshot.capture", id=record.id, **params))["ok"]
        finally:
            await ctx.shutdown()
    asyncio.run(scenario())


def test_capture_unknown_no_client_unpaired_and_unavailable_tree():
    async def scenario():
        calls = []
        def handle(request):
            calls.append(request.url.path)
            if request.url.path == "/status":
                return httpx.Response(200, json={"model": "test", "pairing": True, "paired": False})
            pytest.fail("unpaired status must stop capture")
        ctx, record = context_with_client(handle)
        try:
            assert (await rpc(ctx, "nodeSnapshot.capture", id="missing"))["error"]["code"] == "device.not_found"
            client = record.client
            record.client = None
            assert (await rpc(ctx, "nodeSnapshot.capture", id=record.id))["error"]["code"] == "device.offline"
            record.client = client
            assert (await rpc(ctx, "nodeSnapshot.capture", id=record.id))["error"]["code"] == "device.unpaired"
            assert calls == ["/status"]
        finally:
            await ctx.shutdown()
    asyncio.run(scenario())


def test_mode_zero_and_empty_roots_are_valid():
    async def scenario():
        def handle(request):
            if request.url.path == "/ui-tree":
                assert request.url.params["mode"] == "0"
                return httpx.Response(200, json={"mode": 0, "width": 1, "height": 1, "roots": []})
            return device_handler(request)
        ctx, record = context_with_client(handle)
        try:
            result = await rpc(ctx, "nodeSnapshot.capture", id=record.id, mode=0, includeScreenshot=False)
            assert result["ok"] and result["result"]["tree"]["roots"] == []
        finally:
            await ctx.shutdown()
    asyncio.run(scenario())


@pytest.mark.parametrize("tree", [{"error": "root_unavailable", "roots": []}, {"roots": []},
                                  {"mode": 0, "width": 1, "height": 1, "roots": []}])
def test_unavailable_invalid_tree_does_not_request_screenshot(tree):
    async def scenario():
        def handle(request):
            if request.url.path == "/ui-tree":
                return httpx.Response(200, json=tree)
            assert request.url.path == "/status"
            return device_handler(request)
        ctx, record = context_with_client(handle)
        try:
            assert not (await rpc(ctx, "nodeSnapshot.capture", id=record.id))["ok"]
        finally:
            await ctx.shutdown()
    asyncio.run(scenario())


def test_timeout_and_cancellation_do_not_trigger_retries_or_swallow_cancel(monkeypatch):
    async def scenario():
        started = asyncio.Event()
        async def wait():
            started.set()
            await asyncio.Event().wait()
        rec = SimpleNamespace(client=SimpleNamespace(status=wait), id="test", saved_name="")
        monkeypatch.setattr(N, "READ_TIMEOUT", 0.01)
        with pytest.raises(N.NodeSnapshotError) as error:
            await N.capture_snapshot(rec)
        assert error.value.code == "device.timeout"
        monkeypatch.setattr(N, "READ_TIMEOUT", 30)
        started.clear()
        task = asyncio.create_task(N.capture_snapshot(rec))
        await started.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(scenario())


@pytest.mark.parametrize("phase", ["tree", "screen"])
def test_tree_and_screenshot_timeouts_have_separate_failure_behavior(phase, monkeypatch):
    async def scenario():
        calls = []
        async def status():
            calls.append("status")
            return {"model": "test"}
        async def tree(_mode):
            calls.append("tree")
            if phase == "tree":
                await asyncio.Event().wait()
            return {"width": 1, "height": 1, "roots": []}
        async def screen(*_a):
            calls.append("screen")
            await asyncio.Event().wait()
        rec = SimpleNamespace(id="test", saved_name="", client=SimpleNamespace(status=status, ui_tree=tree, screen=screen))
        monkeypatch.setattr(N, "READ_TIMEOUT", 0.01)
        if phase == "tree":
            with pytest.raises(N.NodeSnapshotError) as error:
                await N.capture_snapshot(rec)
            assert error.value.code == "device.timeout" and calls == ["status", "tree"]
        else:
            result = await N.capture_snapshot(rec)
            assert result["screenshot"] is None and "timed out" in result["screenshotError"]
            assert calls == ["status", "tree", "screen"]
    asyncio.run(scenario())


def test_screenshot_cancellation_propagates_without_returning_partial_success():
    async def scenario():
        started = asyncio.Event()
        async def status():
            return {"model": "test"}
        async def tree(_mode):
            return {"width": 1, "height": 1, "roots": []}
        async def screen(*_a):
            started.set()
            await asyncio.Event().wait()
        rec = SimpleNamespace(id="test", saved_name="", client=SimpleNamespace(status=status, ui_tree=tree, screen=screen))
        task = asyncio.create_task(N.capture_snapshot(rec))
        await started.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(scenario())


def test_save_validates_before_dialog_cancel_does_not_write_and_ignores_page_path(tmp_path, monkeypatch):
    async def scenario():
        ctx = AppContext()
        seen = []
        async def chooser(*args):
            seen.append(args)
            return None
        ctx.save_file = chooser
        try:
            assert not (await rpc(ctx, "nodeSnapshot.save", snapshot={}))["ok"]
            assert seen == []
            result = await rpc(ctx, "nodeSnapshot.save", snapshot=snapshot(False), path=str(tmp_path / "page.json"))
            assert result["result"] == {"saved": False}
            assert seen[0][1].endswith(N.EXTENSION) and "*.xscript-nodes.json" in seen[0][2]
            assert not list(tmp_path.iterdir())
            async def chosen(*_args):
                return str(tmp_path / "chosen.xscript-nodes.json")
            ctx.save_file = chosen
            result = await rpc(ctx, "nodeSnapshot.save", snapshot=snapshot(False), path=str(tmp_path / "page.json"))
            assert result["result"]["saved"] is True
            assert N.load_snapshot(result["result"]["path"]) == snapshot(False)
            assert not (tmp_path / "page.json").exists()
        finally:
            await ctx.shutdown()
    asyncio.run(scenario())


def test_open_cancel_does_not_read_then_shell_chosen_file_is_validated(tmp_path, monkeypatch):
    async def scenario():
        ctx = AppContext()
        chosen = tmp_path / "chosen.xscript-nodes.json"
        chosen.write_bytes(N.encode_snapshot(snapshot(False)))
        async def cancel(*_a):
            return None
        ctx.open_file = cancel
        try:
            actual = N.load_snapshot
            monkeypatch.setattr(N, "load_snapshot", lambda *_a: pytest.fail("cancel must not read"))
            assert (await rpc(ctx, "nodeSnapshot.open", path=str(chosen)))["result"] == {"opened": False}
            monkeypatch.setattr(N, "load_snapshot", actual)
            async def pick(*_a):
                return str(chosen)
            ctx.open_file = pick
            result = await rpc(ctx, "nodeSnapshot.open", path=str(tmp_path / "page.json"))
            assert result["result"] == {"opened": True, "snapshot": snapshot(False), "path": str(chosen)}
            chosen.write_bytes(b"bad file token=TOPSECRET")
            result = await rpc(ctx, "nodeSnapshot.open")
            assert result["error"]["code"] == "nodeSnapshot.invalid" and "TOPSECRET" not in json.dumps(result)
        finally:
            await ctx.shutdown()
    asyncio.run(scenario())


def test_headless_save_open_report_unavailable():
    async def scenario():
        ctx = AppContext()
        try:
            assert (await rpc(ctx, "nodeSnapshot.open"))["error"]["code"] == "app.unavailable"
            assert (await rpc(ctx, "nodeSnapshot.save", snapshot=snapshot(False)))["error"]["code"] == "app.unavailable"
        finally:
            await ctx.shutdown()
    asyncio.run(scenario())


def test_native_file_opener_returns_shell_selection_and_cancel(monkeypatch):
    pytest.importorskip("PySide6.QtWidgets")
    from xscript_desktop import dialogs
    seen = []
    def choose(parent, title, directory, filt):
        seen.append((title, directory, filt))
        return ("C:/chosen.xscript-nodes.json" if title == "open" else "", "")
    monkeypatch.setattr(dialogs.QFileDialog, "getOpenFileName", staticmethod(choose))
    opener = dialogs.FileOpener(None)
    for title, expected in (("open", "C:/chosen.xscript-nodes.json"), ("cancel", None)):
        future = concurrent.futures.Future()
        opener._show(future, title, "", "nodes")
        assert future.result() == expected
    assert seen == [("open", "", "nodes"), ("cancel", "", "nodes")]
