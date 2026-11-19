"""Cancelled desktop RPCs must not open a queued file dialog or complete its cancelled future."""
import concurrent.futures

import pytest


@pytest.mark.parametrize("kind", ["save", "open"])
@pytest.mark.parametrize("state", ["cancelled", "completed"])
def test_finished_queued_file_request_does_not_open_a_dialog(monkeypatch, kind, state):
    pytest.importorskip("PySide6.QtWidgets")
    from xscript_desktop import dialogs

    method = "getSaveFileName" if kind == "save" else "getOpenFileName"
    calls = []

    def forbidden(*args):
        calls.append(args)
        return "unused", ""

    monkeypatch.setattr(dialogs.QFileDialog, method, staticmethod(forbidden))
    future = concurrent.futures.Future()
    if state == "cancelled":
        future.cancel()
    else:
        future.set_result("previous result")
    if kind == "save":
        dialogs.FileSaver(None)._show(future, "Save", "report.zip", "Zip (*.zip)")
    else:
        dialogs.FileOpener(None)._show(future, "Open", "", "XScript nodes (*.xscript-nodes.json)")
    assert calls == []
    assert future.cancelled() if state == "cancelled" else future.result() == "previous result"


@pytest.mark.parametrize("kind", ["save", "open"])
@pytest.mark.parametrize("raises", [False, True])
def test_cancellation_while_dialog_is_open_does_not_complete_cancelled_future(monkeypatch, kind, raises):
    pytest.importorskip("PySide6.QtWidgets")
    from xscript_desktop import dialogs

    future = concurrent.futures.Future()

    def cancel_during_choice(*_args):
        future.cancel()
        if raises:
            raise RuntimeError("dialog was closed during cancellation")
        return "unused", ""

    method = "getSaveFileName" if kind == "save" else "getOpenFileName"
    monkeypatch.setattr(dialogs.QFileDialog, method, staticmethod(cancel_during_choice))
    if kind == "save":
        dialogs.FileSaver(None)._show(future, "Save", "report.zip", "Zip (*.zip)")
    else:
        dialogs.FileOpener(None)._show(future, "Open", "", "XScript nodes (*.xscript-nodes.json)")
    assert future.cancelled()
