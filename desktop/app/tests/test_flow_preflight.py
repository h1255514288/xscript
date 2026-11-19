"""Fresh, read-only status observations without inferred device capabilities."""
from __future__ import annotations

import asyncio
import copy
import json

import pytest

from xscript_desktop.context import AppContext
from xscript_desktop.services import flow_preflight as F
from xscript_desktop.services.device_client import DeviceClient, DeviceError, DeviceTarget
from xscript_desktop.services.device_manager import DeviceRecord

DEVICE = "adb:emulator-5556"


class StatusOnly:
    def __init__(self, status=None, *, error=None, wait=False):
        self.value = {"model": "Test device"} if status is None else status
        self.error = error
        self.wait = wait
        self.calls = []
        self.started = asyncio.Event()
        self.cancelled = False

    async def status(self):
        self.calls.append("status")
        self.started.set()
        try:
            if self.wait:
                await asyncio.Event().wait()
            if self.error is not None:
                raise self.error
            return self.value
        except asyncio.CancelledError:
            self.cancelled = True
            raise

    async def aclose(self):
        pass

    def __getattr__(self, name):
        raise AssertionError("only status() is allowed, attempted: " + name)


def test_preserves_raw_whitelisted_values_and_missing_fields(monkeypatch):
    async def check():
        raw = {"model": "Test", "version": "0.4.0", "sdk": 30, "channel": "root", "run_mode": "root",
               "accessibility": False, "root": True, "capture": True, "capture_via": "root",
               "capture_lost": False, "running": False, "token": "must-not-pass", "overlay": {"visible": True}}
        before = copy.deepcopy(raw)
        client = StatusOnly(raw)
        monkeypatch.setattr(F.time, "time", lambda: 1794300000.125)
        result = await F.check_runtime(DEVICE, client)
        assert result == {"deviceId": DEVICE, "checkedAt": 1794300000125, "state": "online",
                          "status": {key: raw[key] for key in F.STATUS_FIELDS}}
        assert raw == before and client.calls == ["status"]
        old = await F.check_runtime(DEVICE, StatusOnly({"model": "Older device", "version": "0.4.0"}))
        assert old["status"] == {"version": "0.4.0"}
    asyncio.run(check())


@pytest.mark.parametrize("field,value", [("accessibility", "false"), ("root", None), ("capture", 0),
                                           ("capture_lost", []), ("running", {}), ("sdk", True),
                                           ("version", 123), ("channel", "hid"), ("run_mode", False),
                                           ("capture_via", {"unexpected": "type"})])
def test_invalid_types_and_unknown_values_are_not_coerced(field, value):
    async def check():
        raw = {"app_id": "com.xscript.app", field: value}
        result = await F.check_runtime(DEVICE, StatusOnly(raw))
        assert result["status"] == {field: value}
        assert type(result["status"][field]) is type(value)
        if isinstance(value, (dict, list)):
            assert result["status"][field] is not raw[field]
    asyncio.run(check())


def test_identity_only_unpaired_response_is_not_false_capabilities():
    async def check():
        result = await F.check_runtime(DEVICE, StatusOnly({"model": "Protected", "version": "0.6.0",
                                                          "pairing": True, "paired": False}))
        assert result["state"] == "unpaired" and result["status"] == {"version": "0.6.0"}
        assert "error" not in result
    asyncio.run(check())


@pytest.mark.parametrize("status", [{}, [], {"version": "0.6.0", "capture": True}])
def test_unrecognized_status_is_offline_without_passing_fields(status):
    async def check():
        result = await F.check_runtime(DEVICE, StatusOnly(status))
        assert result["state"] == "offline" and result["status"] == {} and "identify" in result["error"]
    asyncio.run(check())


def test_no_client_and_device_errors_are_offline_and_redacted():
    async def check():
        result = await F.check_runtime(DEVICE, None)
        assert result["state"] == "offline" and result["status"] == {} and result["error"]
        for status in (401, 503, None):
            result = await F.check_runtime(DEVICE, StatusOnly(error=DeviceError("token=xsk_secret password=hidden", status=status)))
            assert result["state"] == "offline" and result["status"] == {}
            assert "xsk_secret" not in result["error"] and "hidden" not in result["error"]
    asyncio.run(check())


def test_timeout_cancels_status_read_and_returns_offline(monkeypatch):
    async def check():
        monkeypatch.setattr(F, "STATUS_TIMEOUT", 0.01)
        client = StatusOnly(wait=True)
        result = await F.check_runtime(DEVICE, client)
        assert result["state"] == "offline" and result["status"] == {} and "timed out" in result["error"]
        assert client.cancelled and client.calls == ["status"]
    asyncio.run(check())


def test_cancellation_propagates_and_cancels_status_request():
    async def check():
        client = StatusOnly(wait=True)
        task = asyncio.create_task(F.check_runtime(DEVICE, client))
        await client.started.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert client.cancelled
    asyncio.run(check())


def test_unexpected_programming_errors_are_not_hidden_as_offline():
    async def check():
        with pytest.raises(RuntimeError, match="unexpected"):
            await F.check_runtime(DEVICE, StatusOnly(error=RuntimeError("unexpected")))
    asyncio.run(check())


async def rpc(ctx, params, request_id=1):
    return json.loads(await ctx.dispatcher.handle(json.dumps({"id": request_id, "method": "flow.checkRuntime", "params": params})))


def forbid_side_effects(ctx):
    def forbidden(*args, **kwargs):
        raise AssertionError("preflight must not pair, read settings/credentials, persist or emit")
    ctx.devices.refresh = forbidden
    ctx.devices._pair_up = forbidden
    ctx.devices._note_online = forbidden
    ctx.secrets.reveal = forbidden
    ctx.secrets.set = forbidden
    ctx.store.get_setting = forbidden
    ctx.store.aexec = forbidden
    ctx.dispatcher.set_event_sink(forbidden)


def test_rpc_reads_fresh_status_even_if_cached_record_is_offline_without_mutation():
    async def check():
        ctx = AppContext()
        client = StatusOnly({"model": "Test", "channel": "accessibility", "running": False})
        record = DeviceRecord(id=DEVICE, transport="adb", target=DeviceTarget(), client=client,
                              state="offline", status={"channel": "none", "running": True}, last_seen=10)
        ctx.devices._devices[DEVICE] = record
        before = {key: copy.deepcopy(value) for key, value in vars(record).items() if key != "client"}
        try:
            forbid_side_effects(ctx)
            result = (await rpc(ctx, {"id": DEVICE}))["result"]
            assert result["state"] == "online" and result["status"] == {"channel": "accessibility", "running": False}
            assert client.calls == ["status"]
            assert {key: value for key, value in vars(record).items() if key != "client"} == before
        finally:
            await ctx.shutdown()
    asyncio.run(check())


def test_rpc_unknown_device_or_no_client_is_offline():
    async def check():
        ctx = AppContext()
        ctx.devices._devices[DEVICE] = DeviceRecord(id=DEVICE, transport="adb", target=DeviceTarget(), state="online")
        try:
            forbid_side_effects(ctx)
            for identifier in (DEVICE, "not-connected"):
                result = (await rpc(ctx, {"id": identifier}))["result"]
                assert result["deviceId"] == identifier and result["state"] == "offline" and result["status"] == {}
        finally:
            await ctx.shutdown()
    asyncio.run(check())


def test_rpc_unpaired_response_does_not_pair_or_replace_cached_record():
    async def check():
        ctx = AppContext()
        client = StatusOnly({"model": "Protected", "pairing": True, "paired": False, "version": "0.6.0"})
        cached = {"channel": "root"}
        record = DeviceRecord(id=DEVICE, transport="adb", target=DeviceTarget(), client=client,
                              state="online", status=cached, last_seen=7)
        ctx.devices._devices[DEVICE] = record
        try:
            forbid_side_effects(ctx)
            result = (await rpc(ctx, {"id": DEVICE}))["result"]
            assert result["state"] == "unpaired" and result["status"] == {"version": "0.6.0"}
            assert record.state == "online" and record.status is cached and record.last_seen == 7
            assert client.calls == ["status"]
        finally:
            await ctx.shutdown()
    asyncio.run(check())


@pytest.mark.parametrize("params", [{}, {"id": None}, {"id": 1}])
def test_rpc_validates_identifier_before_device_access(params):
    async def check():
        ctx = AppContext()
        def forbidden(*args):
            raise AssertionError("invalid parameters must not contact a device")
        ctx.devices.get = forbidden
        try:
            result = await rpc(ctx, params)
            assert result["error"]["code"] == "rpc.bad_params"
        finally:
            await ctx.shutdown()
    asyncio.run(check())


def test_rpc_cancellation_stays_cancelled_not_an_offline_success():
    async def check():
        ctx = AppContext()
        client = StatusOnly(wait=True)
        ctx.devices._devices[DEVICE] = DeviceRecord(id=DEVICE, transport="adb", target=DeviceTarget(), client=client)
        try:
            request = asyncio.create_task(rpc(ctx, {"id": DEVICE}, 17))
            await client.started.wait()
            await ctx.dispatcher.handle(json.dumps({"method": "cancel", "params": {"id": 17}}))
            result = await request
            assert result["error"]["code"] == "rpc.cancelled" and "result" not in result
            assert client.cancelled
        finally:
            await ctx.shutdown()
    asyncio.run(check())


def test_actual_http_client_uses_only_get_status_without_credentials():
    import httpx
    async def check():
        requests = []
        def respond(request):
            requests.append(request)
            return httpx.Response(200, json={"device_id": "test", "channel": "none", "capture_via": ""})
        client = DeviceClient(DeviceTarget(), transport=httpx.MockTransport(respond))
        try:
            result = await F.check_runtime(DEVICE, client)
            assert result["state"] == "online" and result["status"] == {"channel": "none", "capture_via": ""}
            assert len(requests) == 1 and requests[0].method == "GET" and requests[0].url.path == "/status"
            assert "authorization" not in requests[0].headers and not requests[0].content
        finally:
            await client.aclose()
    asyncio.run(check())
