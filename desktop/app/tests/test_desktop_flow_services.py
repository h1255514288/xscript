"""The integrated desktop services share an AppContext without changing device state or owning each other's files."""
import asyncio
import json
import zipfile

import httpx

from xscript_desktop.context import AppContext
from xscript_desktop.services.device_client import DeviceClient, DeviceTarget
from xscript_desktop.services.device_manager import DeviceRecord
from xscript_desktop.services import node_snapshots

from .test_flow_reports import report
from .test_node_snapshots import png, snapshot


def test_combined_preflight_snapshot_and_report_use_same_context_without_device_mutation(tmp_path):
    async def scenario():
        requests = []

        def device(request):
            requests.append((request.method, request.url.path))
            assert request.method == "GET", "desktop observation must not write to the device"
            if request.url.path == "/status":
                return httpx.Response(200, json={"model": "Integrated test", "version": "0.6.0", "channel": "accessibility",
                                                "capture": True, "running": False})
            if request.url.path == "/ui-tree":
                return httpx.Response(200, json={"mode": int(request.url.params["mode"]), "width": 2, "height": 2,
                                                "roots": [{"path": "0", "text": "Frozen test node", "children": []}]})
            if request.url.path == "/screen":
                return httpx.Response(200, content=png(), headers={"content-type": "image/png"})
            raise AssertionError("unexpected device request: " + request.url.path)

        ctx = AppContext()
        client = DeviceClient(DeviceTarget(), transport=httpx.MockTransport(device))
        record = DeviceRecord(id="adb:integration", transport="adb", target=DeviceTarget(), client=client,
                              state="online", status={"channel": "root", "running": True}, last_seen=7)
        ctx.devices._devices[record.id] = record
        before = record.to_dict()
        snapshot_path = tmp_path / "observed.xscript-nodes.json"
        report_path = tmp_path / "observed.zip"
        selections = []

        async def choose_save(_title, _name, filt):
            path = report_path if filt == "Zip (*.zip)" else snapshot_path
            selections.append(path)
            return str(path)

        async def choose_open(_title, _name, _filt):
            return str(snapshot_path)

        async def rpc(method, **params):
            response = json.loads(await ctx.dispatcher.handle(json.dumps({"id": 1, "method": method, "params": params})))
            assert response["ok"], response
            return response["result"]

        ctx.save_file, ctx.open_file = choose_save, choose_open
        try:
            methods = (await rpc("app.hello", pingOk=True))["methods"]
            assert {"flow.checkRuntime", "flow.exportReport", "nodeSnapshot.capture", "nodeSnapshot.save", "nodeSnapshot.open"} <= set(methods)
            check = await rpc("flow.checkRuntime", id=record.id)
            assert check["state"] == "online" and check["status"]["running"] is False
            captured = await rpc("nodeSnapshot.capture", id=record.id)
            assert captured["tree"]["roots"][0]["text"] == "Frozen test node"
            assert (await rpc("nodeSnapshot.save", snapshot=captured))["path"] == str(snapshot_path)
            saved_snapshot = snapshot_path.read_bytes()
            value = {"version": 1, "createdAt": 1794300000000, "flow": "combined", "source": "device-follow",
                     "deviceId": record.id, "trace": "", "logs": "RuntimeError: first failure\n",
                     "error": {"node": "failed", "line": 7, "message": "RuntimeError: first failure"},
                     "logGaps": False, "limits": {"userLogLines": 200, "traceLines": 200}}
            result = await rpc("flow.exportReport", report=value, deviceId=record.id, includeDeviceEvidence=True)
            assert result["saved"]
            assert result["warnings"] == ["No deployed build snapshot is available; source/map files are omitted."]
            with zipfile.ZipFile(report_path) as archive:
                assert json.loads(archive.read("report.json"))["error"] == value["error"]
                assert {"screen.png", "ui-tree.json"} <= set(archive.namelist())
            assert snapshot_path.read_bytes() == saved_snapshot
            assert selections == [snapshot_path, report_path]
            assert record.to_dict() == before, "observation must not mutate cached capabilities or running state"
            before_open = list(requests)
            record.client = None
            reopened = await rpc("nodeSnapshot.open")
            assert reopened["snapshot"] == captured
            assert requests == before_open, "offline reopening must not contact the device"
        finally:
            record.client = client
            await ctx.shutdown()

    asyncio.run(scenario())


def test_cancelling_report_evidence_releases_reads_without_disabling_preflight_or_snapshot_open(tmp_path):
    async def scenario():
        class WaitingEvidence:
            def __init__(self):
                self.started = {name: asyncio.Event() for name in ("screen", "tree")}
                self.cancelled = set()

            async def _wait(self, name):
                self.started[name].set()
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    self.cancelled.add(name)
                    raise

            async def screen(self, *_args):
                return await self._wait("screen")

            async def ui_tree(self, *_args):
                return await self._wait("tree")

            async def status(self):
                return {"model": "Integrated test", "channel": "accessibility", "running": False}

            async def aclose(self):
                pass

        ctx = AppContext()
        client = WaitingEvidence()
        value = report(build=False)
        record = DeviceRecord(id=value["deviceId"], transport="adb", target=DeviceTarget(), client=client,
                              state="online", status={"channel": "accessibility"})
        ctx.devices._devices[record.id] = record
        destination = tmp_path / "keep.zip"
        destination.write_bytes(b"original report")
        frozen = snapshot(False)
        snapshot_path, _ = node_snapshots.save_snapshot(str(tmp_path / "saved.xscript-nodes.json"),
                                                       node_snapshots.encode_snapshot(frozen))

        async def save(*_args):
            return str(destination)

        async def open_file(*_args):
            return str(snapshot_path)

        async def request(rid, method, **params):
            return json.loads(await ctx.dispatcher.handle(json.dumps({"id": rid, "method": method, "params": params})))

        ctx.save_file, ctx.open_file = save, open_file
        try:
            exporting = asyncio.create_task(request(17, "flow.exportReport", report=value,
                                                    deviceId=record.id, includeDeviceEvidence=True))
            await asyncio.gather(*(event.wait() for event in client.started.values()))
            await ctx.dispatcher.handle(json.dumps({"method": "cancel", "params": {"id": 17}}))
            cancelled = await exporting
            assert cancelled["error"]["code"] == "rpc.cancelled" and "result" not in cancelled
            assert client.cancelled == {"screen", "tree"}
            assert destination.read_bytes() == b"original report"
            assert not list(tmp_path.glob("*.tmp"))
            assert (await request(18, "flow.checkRuntime", id=record.id))["result"]["state"] == "online"
            assert (await request(19, "nodeSnapshot.open"))["result"]["snapshot"] == frozen
            assert not ctx.dispatcher._tasks
        finally:
            await ctx.shutdown()

    asyncio.run(scenario())
