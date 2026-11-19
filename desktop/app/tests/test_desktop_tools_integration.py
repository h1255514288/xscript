"""Built React + real Qt bridge: preflight, reports and offline snapshots in one window.

Only native file selection is replaced. The dialog queue, RPCs, device HTTP and
file contents use the production implementations against a loopback mock.
"""
from __future__ import annotations

import json
import zipfile

import pytest

pytest.importorskip("PySide6.QtWebEngineWidgets")

from PySide6.QtCore import QThread
from PySide6.QtWidgets import QApplication, QFileDialog

from xscript_desktop.dialogs import FileOpener, FileSaver
from xscript_desktop.services.device_client import DeviceClient

from .harness import build_shell, close_shell, have_build

pytestmark = [pytest.mark.qt, pytest.mark.skipif(not have_build(), reason="frontend not built")]


def _tab(sh, qtbot, name):
    target = json.dumps(name)
    sh.wait_js(qtbot, "(() => { const tab = [...document.querySelectorAll('[role=tab]')].find(x => x.textContent.trim() === %s); if (!tab) return false; tab.click(); return true; })()" % target)


def test_preflight_report_and_snapshot_share_real_shell(qtbot, mock_device, monkeypatch, tmp_path):
    sh = build_shell()
    report_path = tmp_path / "integration.zip"
    snapshot_path = tmp_path / "integration.xscript-nodes.json"
    save_choices = iter([str(report_path), "", str(snapshot_path)])
    dialogs = []
    requests = []
    close_prompts = []

    def select_save(_parent, title, _name, filt):
        assert QThread.currentThread() == QApplication.instance().thread()
        dialogs.append(("save", title, filt))
        return next(save_choices), filt

    def select_open(_parent, title, _directory, filt):
        assert QThread.currentThread() == QApplication.instance().thread()
        dialogs.append(("open", title, filt))
        return str(snapshot_path), filt

    async def observe(request):
        requests.append((request.method, request.url.path))

    def client(target):
        result = DeviceClient(target)
        result._http.event_hooks["request"].append(observe)
        return result

    def reject_close(lang):
        close_prompts.append(lang)
        return False

    monkeypatch.setattr(QFileDialog, "getSaveFileName", select_save)
    monkeypatch.setattr(QFileDialog, "getOpenFileName", select_open)
    sh.ctx.devices._factory = client
    saver, opener = FileSaver(sh.win), FileOpener(sh.win)
    sh.ctx.save_file, sh.ctx.open_file = saver.save, opener.open
    sh.win._unsaved = lambda: (sh.ctx.unsaved, sh.ctx.ui_lang)
    monkeypatch.setattr(sh.win, "confirm_discard", reject_close)
    try:
        sh.wait_url(qtbot)
        sh.wait_text(qtbot, "节点快照", timeout=20000)
        rec = sh.run_async(sh.ctx.devices.connect_address(f"127.0.0.1:{mock_device}"))
        sh.click(qtbot, "流程")
        sh.wait_js(qtbot, "! [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '检查运行条件')?.disabled")
        requests.clear()
        sh.click(qtbot, "检查运行条件")
        sh.wait_js(qtbot, "document.querySelector('.flow-preflight [data-check][data-state]')")
        assert ("GET", "/status") in requests
        assert all(method == "GET" and path == "/status" for method, path in requests), requests

        # The mock accepts uploaded Python but does not execute automation actions.
        sh.click(qtbot, "在设备上运行")
        sh.wait_js(qtbot, "document.body.innerText.includes('已在设备上运行工程') || [...document.querySelectorAll('button')].some(b => b.textContent.trim() === '按当前条件继续运行')")
        if "已在设备上运行工程" not in sh.text(qtbot):
            sh.click(qtbot, "按当前条件继续运行")
        sh.wait_text(qtbot, "已在设备上运行工程", timeout=15000)
        _tab(sh, qtbot, "轨迹")
        sh.wait_text(qtbot, "settings_search", timeout=15000)
        sh.click(qtbot, "导出追踪报告…")
        qtbot.waitUntil(report_path.is_file, timeout=10000)
        sh.wait_text(qtbot, "追踪报告已保存")
        with zipfile.ZipFile(report_path) as archive:
            report = json.loads(archive.read("report.json"))
            assert report["source"] == "device-follow"
            assert report["deviceId"] == rec.id
            assert report["build"]["deviceId"] == rec.id
            assert archive.read("build.py").decode() == report["build"]["python"]
            assert json.loads(archive.read("source-map.json")) == report["build"]["map"]
            assert "settings_search" in archive.read("logs.txt").decode()
        sh.click(qtbot, "停止设备运行")

        sh.click(qtbot, "节点快照")
        sh.click(qtbot, "采集节点快照")
        sh.wait_text(qtbot, "离线快照")
        qtbot.waitUntil(lambda: sh.ctx.unsaved, timeout=8000)
        assert any(path == "/ui-tree" for _, path in requests)
        assert any(path == "/screen" for _, path in requests)
        sh.click(qtbot, "流程")
        assert sh.ctx.unsaved, "leaving the snapshot page must not discard its dirty state"
        sh.click(qtbot, "节点快照")
        sh.wait_text(qtbot, "离线快照")
        sh.click(qtbot, "保存快照")  # first snapshot save is cancelled
        sh.wait_text(qtbot, "已取消，当前快照保留。")
        assert sh.ctx.unsaved and not snapshot_path.exists()
        assert sh.win.close() is False
        assert close_prompts == ["zh"] and sh.win.isVisible()
        sh.click(qtbot, "保存快照")
        qtbot.waitUntil(snapshot_path.is_file, timeout=10000)
        qtbot.waitUntil(lambda: not sh.ctx.unsaved, timeout=8000)
        saved = json.loads(snapshot_path.read_text(encoding="utf-8"))
        assert saved["source"]["deviceId"] == rec.id
        assert saved["tree"]["roots"] and saved["screenshot"]["base64"]

        # No current device or HTTP client remains: reopen, query and code generation are local.
        sh.run_async(sh.ctx.devices.disconnect(rec.id))
        sh.click(qtbot, "清空快照")
        sh.wait_text(qtbot, "还没有节点快照")
        before_offline = list(requests)
        sh.click(qtbot, "打开快照")
        sh.wait_text(qtbot, "已打开 " + str(snapshot_path))
        assert not sh.ctx.unsaved
        sh.click(qtbot, "添加条件")
        sh.type_into(qtbot, "匹配值 1", "登录")
        sh.click(qtbot, "查询快照")
        sh.wait_text(qtbot, "匹配 1 个节点")
        query = sh.js(qtbot, "document.querySelector('[aria-label=组合查询代码]').value")
        assert r'node.Selector(1).text("\u767b\u5f55").find_all()' in query
        sh.wait_js(qtbot, "(() => { const node = document.querySelector('.node-snapshots [role=treeitem]'); if (!node) return false; node.click(); return true; })()")
        node_code = sh.js(qtbot, "document.querySelector('[aria-label=所选节点代码]').value")
        assert "node.Selector(mode=1)" in node_code and ".find(timeout=5)" in node_code
        assert requests == before_offline, "offline tools must not send device HTTP requests"
        assert [kind for kind, _, _ in dialogs] == ["save", "save", "save", "open"]
    finally:
        sh.win._unsaved = None
        close_shell(sh)
