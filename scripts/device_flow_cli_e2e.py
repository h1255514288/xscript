#!/usr/bin/env python3
"""Compile flows with the real CLI and run them on an idle XScript device.

    npm --prefix desktop/frontend run build:cli
    adb -s emulator-5554 forward tcp:0 tcp:9860
    python scripts/device_flow_cli_e2e.py http://127.0.0.1:PORT --serial emulator-5554

The supplied URL must already reach the device. This script only reads the current
UI, never clicks, creates one UUID-named project with create-only POST, and deletes
that project in finally. Existing projects, other runs and the global log are kept.
Pairing uses scripts/devauth.py (XSCRIPT_TOKEN or the USB-only pairing socket).
No Qt, httpx or optional device Python packages are required.
"""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Any
import urllib.error
import urllib.parse
import urllib.request
import uuid

import devauth

ROOT = Path(__file__).resolve().parents[1]
TRACE = "\x1fXF\t"
BEGIN = "FLOWCLI_BEGIN"
FOUND = "FLOWCLI_FOUND"
MISSING = "FLOWCLI_MISSING"
SIZE = "FLOWCLI_SIZE "
FAILURE = "flow-cli-expected-failure"


def require(condition: Any, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


class DeviceApi:
    def __init__(self, base: str, serial: str | None):
        parsed = urllib.parse.urlsplit(base)
        require(parsed.scheme in ("http", "https") and parsed.hostname, "DEVICE_URL must be an HTTP(S) device origin")
        require(not parsed.username and not parsed.password and parsed.path in ("", "/")
                and not parsed.query and not parsed.fragment, "DEVICE_URL must contain only the device origin")
        self.base = base.rstrip("/")
        self.serial = serial
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        # devauth's initial public /status lookup must also bypass desktop proxies.
        urllib.request.install_opener(self.opener)
        self.secret = ""

    def redact(self, value: object) -> str:
        text = str(value)
        if self.secret:
            text = text.replace(self.secret, "****-****")
            text = text.replace(self.secret.replace("-", "").upper(), "****-****")
        return devauth.mask(text)

    def call(self, method: str, path: str, body: dict | None = None) -> dict:
        headers = devauth.headers(self.base, {"Content-Type": "application/json"}, serial=self.serial)
        self.secret = headers.get("Authorization", "").removeprefix("Bearer ")
        request = urllib.request.Request(self.base + path, method=method, headers=headers,
                                         data=None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8"))
        try:
            with self.opener.open(request, timeout=15) as response:
                result = json.load(response)
        except urllib.error.HTTPError as error:
            error.close()
            raise RuntimeError("%s %s returned HTTP %d" % (method, path, error.code)) from None
        except (OSError, ValueError) as error:
            raise RuntimeError(self.redact("%s %s failed: %s" % (method, path, error))) from None
        require(isinstance(result, dict), "%s %s returned a non-object response" % (method, path))
        return result


def require_idle(api: DeviceApi) -> dict:
    status = api.call("GET", "/status")
    require(not status.get("pairing") or status.get("paired") is True, "Device pairing failed; supply XSCRIPT_TOKEN or --serial")
    require(status.get("running") is False, "Device is busy; existing runs are left alone")
    return status


def visible_anchor(tree: dict) -> dict:
    """Choose an observed, unique short label from the largest application root."""
    roots = tree.get("roots")
    require(isinstance(roots, list) and roots, "UI tree is empty; open an application with visible text")
    all_nodes = []
    stack = [(root, 0) for root in roots]
    while stack:
        node, depth = stack.pop()
        require(isinstance(node, dict) and depth < 128, "Malformed or excessively deep UI tree")
        all_nodes.append(node)
        children = node.get("children", [])
        require(isinstance(children, list), "Malformed UI-tree children")
        stack.extend((child, depth + 1) for child in children)
        require(len(all_nodes) + len(stack) <= 20000, "UI tree is too large")

    def area(node: dict) -> int:
        rect = node.get("rect") or {}
        return max(0, int(rect.get("r", 0)) - int(rect.get("l", 0))) * max(0, int(rect.get("b", 0)) - int(rect.get("t", 0)))

    app_roots = [root for root in roots if root.get("package") and root.get("package") != "com.android.systemui"
                 and "inputmethod" not in root["package"].lower() and area(root) > 0]
    require(app_roots, "UI tree has no identifiable application root")
    package = max(app_roots, key=area)["package"]
    counts = Counter(node.get("text") for node in all_nodes if isinstance(node.get("text"), str))
    candidates = []
    for node in all_nodes:
        text = node.get("text")
        if not isinstance(text, str) or not 1 <= len(text) <= 32 or text != text.strip() or counts[text] != 1:
            continue
        if node.get("package") != package or node.get("visible") is False or node.get("enabled") is False:
            continue
        if node.get("editable") or node.get("password") or area(node) <= 0:
            continue
        if not any(char.isalpha() for char in text) or any(char in text for char in "\r\n\t@:/\\"):
            continue
        if devauth.mask(text) != text or re.search(r"(?i)token|password|secret|配对码|密码", text):
            continue
        if re.search(r"(?i):id/clock$|(?:TextClock|Chronometer)$", str(node.get("id", "")) + " " + str(node.get("type", ""))):
            continue
        candidates.append(node)
    require(candidates, "No unique visible short label is available; open a stable application page and retry")
    chosen = min(candidates, key=lambda node: (len(node["text"]), node["text"]))
    return {"package": package, "text": chosen["text"], "path": chosen.get("path", ""), "mode": 0, "matches": 1}


def flow_fixtures(anchor: dict, width: int, height: int) -> tuple[str, str]:
    size_source = "\n".join([
        "import json",
        "from xscript.android import screen",
        "actual = list(screen.size())",
        "assert actual == %r, ('screen.size differs from status', actual)" % [width, height],
        "print(%r + json.dumps(actual), flush=True)" % SIZE,
    ])
    success = "\n".join([
        "flow flow_cli_smoke  # xflow 1",
        "on start:",
        "  size: code(source=" + json.dumps(size_source, ensure_ascii=False) + ")",
        "  begin: log(message=" + json.dumps(BEGIN) + ")",
        "  for step in range(0, 3):",
        "    tick: log(message=add(a=step.index, b=1))",
        "  probe: node.find(text=" + json.dumps(anchor["text"], ensure_ascii=False) + ", timeout=2)",
        "  condition: if probe.found:",
        "    hit: log(message=" + json.dumps(FOUND) + ")",
        "  else:",
        "    missing: log(message=" + json.dumps(MISSING) + ")",
        "",
    ])
    failure = "\n".join([
        "flow flow_cli_failure  # xflow 1",
        "on start:",
        "  failure: code(source=" + json.dumps("raise RuntimeError(" + repr(FAILURE) + ")") + ")",
        "",
    ])
    return success, failure


def cli_call(node: str, cli: Path, *args: str) -> str:
    result = subprocess.run([node, str(cli), *args], capture_output=True, text=True, encoding="utf-8", timeout=30)
    require(result.returncode == 0, "CLI %s failed (%d): %s" % (args[0], result.returncode, devauth.mask(result.stderr[-3000:])))
    return result.stdout


def compile_fixture(node: str, cli: Path, source: Path, target: Path, trace: bool) -> tuple[str, dict]:
    checked = json.loads(cli_call(node, cli, "check", str(source), "--json"))
    require(checked.get("ok") is True and not checked.get("diagnostics"), "CLI fixture check did not pass cleanly")
    target.mkdir(parents=True, exist_ok=True)
    output = target / "__init__.py"
    mapping = target / "flow.map.json"
    args = ["compile", str(source), "-o", str(output), "--map", str(mapping)]
    if trace:
        args.append("--trace")
    cli_call(node, cli, *args)
    python = output.read_text(encoding="utf-8")
    source_map = json.loads(mapping.read_text(encoding="utf-8"))
    require(source_map.get("version") == 1 and source_map.get("file") == "__init__.py", "CLI produced an invalid source map")
    require(bool(source_map.get("lines")) and isinstance(source_map.get("nodes"), dict), "CLI produced an empty source map")
    require(("def __xf_trace(" in python) == trace, "CLI trace flag did not match the generated source")
    compile(python, str(output), "exec")
    return python, source_map


class ProjectRun:
    def __init__(self, api: DeviceApi, project: str, timeout: float):
        self.api, self.project, self.timeout = api, project, timeout
        self.path = "/projects/" + urllib.parse.quote(project, safe="")
        self.created = False
        self.started = False
        self.logs: dict[str, list[dict]] = {}

    def create(self) -> None:
        listed = self.api.call("GET", "/projects")
        names = set(listed.get("projects") or [])
        names.update(item.get("name") for item in listed.get("details", []) if isinstance(item, dict))
        require(self.project not in names, "Temporary project name already exists; refusing to overwrite")
        created = self.api.call("POST", self.path)
        require(created.get("ok") is True, "Temporary project creation failed")
        self.created = True

    def run(self, label: str, python: str, source: str, source_map: dict, expected_error: bool = False) -> list[dict]:
        require(self.created and not self.started, "Only this script's idle temporary project may be uploaded")
        require_idle(self.api)
        uploaded = self.api.call("PUT", self.path + "/files", {"files": [
            {"path": "__init__.py", "content": python},
            {"path": "fixture.xflow", "content": source},
            {"path": "fixture.map.json", "content": json.dumps(source_map)},
        ]})
        require(uploaded.get("ok") is True, "Fixture upload failed")
        readback = self.api.call("GET", self.path + "/file?path=__init__.py")
        require(readback.get("content") == python, "Device entry differs from CLI output")
        cursor = int(self.api.call("GET", "/logs?since=0")["next"])
        # Never replace or stop a run that appeared while uploading.
        require(self.api.call("GET", "/status").get("running") is False, "Device became busy while uploading; leaving that run alone")
        started = self.api.call("POST", self.path + "/run")
        require(started.get("running") is True and started.get("project") == self.project, "Device did not start the temporary project")
        self.started = True
        rows: list[dict] = []
        self.logs[label] = rows
        deadline = time.monotonic() + self.timeout
        while time.monotonic() < deadline:
            cursor = self._read_logs(cursor, rows)
            status = self.api.call("GET", "/status")
            if status.get("running") is True and status.get("project") not in (None, self.project):
                raise RuntimeError("Another project started during verification; leaving that run alone")
            lines = [row["line"] for row in rows]
            terminal = any(line.startswith("RuntimeError: " + FAILURE) for line in lines) if expected_error else "xscript: finished " + self.project in lines
            if status.get("running") is False and terminal:
                # The runner flushes logs before marking the process idle. One last
                # incremental page still catches asynchronously delivered stderr.
                self._read_logs(cursor, rows)
                self.started = False
                return rows
            time.sleep(0.25)
        raise RuntimeError("Timed out waiting for the temporary %s run and idle status" % label)

    def _read_logs(self, cursor: int, rows: list[dict]) -> int:
        page = self.api.call("GET", "/logs?since=%d" % cursor)
        next_cursor = int(page["next"])
        require(next_cursor >= cursor, "Device log cursor reset during the run; global logs were changed")
        for entry in page.get("entries", []):
            seq = int(entry["seq"])
            require(seq > cursor, "Device log sequence is not incremental")
            # Clear logs empties the ring without resetting its sequence counter.
            # An initially empty log reports next=0, so its first new sequence
            # establishes the baseline; subsequent rows must remain contiguous.
            require(cursor == 0 and not rows or seq == cursor + 1, "Device log entries were truncated during the run")
            cursor = seq
            rows.append({"seq": seq, "stream": entry.get("stream", ""), "line": str(entry["line"]).rstrip("\r\n")})
        require(next_cursor == cursor, "Device log cursor advanced without the corresponding entries")
        return cursor

    def cleanup(self) -> None:
        if not self.created:
            return
        errors = []
        if self.started:
            try:
                status = self.api.call("GET", "/status")
                # /stop is global despite its project-shaped route. Never use it
                # unless this successful start still owns the current run.
                if status.get("running") is True and status.get("project") == self.project:
                    self.api.call("POST", self.path + "/stop")
                    deadline = time.monotonic() + min(self.timeout, 10)
                    while time.monotonic() < deadline:
                        status = self.api.call("GET", "/status")
                        if status.get("running") is False or status.get("project") not in (None, self.project):
                            break
                        time.sleep(0.1)
                    else:
                        raise RuntimeError("Timed out waiting for the temporary project to stop")
            except Exception as error:
                errors.append("stop check: " + self.api.redact(error))
        try:
            # DELETE only stops a run whose current project equals this exact name.
            deleted = self.api.call("DELETE", self.path)
            require(deleted.get("ok") is True, "Temporary project was not deleted")
            self.created = False
        except Exception as error:
            errors.append("delete: " + self.api.redact(error))
        require(not errors, "Temporary project cleanup failed: " + "; ".join(errors))
        self.created = False


def trace_events(rows: list[dict]) -> list[dict]:
    events = []
    for row in rows:
        line = row["line"]
        if line.startswith(TRACE):
            parts = line.split("\t", 3)
            require(len(parts) == 4 and parts[1] in ("enter", "span", "loop"), "Malformed device trace event")
            events.append({"kind": parts[1], "node": parts[2], "text": parts[3]})
    return events


def check_success(rows: list[dict], source_map: dict, trace: bool, width: int, height: int) -> dict:
    lines = [row["line"] for row in rows]
    require(BEGIN in lines and FOUND in lines and MISSING not in lines, "Read-only node.find did not find the observed UI label")
    sizes = [json.loads(line[len(SIZE):]) for line in lines if line.startswith(SIZE)]
    require(sizes == [[width, height]], "Device screen.size() did not match /status dimensions")
    require([line for line in lines if line in ("1", "2", "3")] == ["1", "2", "3"], "Loop/math output was not 1, 2, 3")
    require(not any("Traceback (most recent call last):" in line for line in lines), "Successful flow produced a traceback")
    events = trace_events(rows)
    if trace:
        spans = {event["node"] for event in events if event["kind"] == "span"}
        require({"size", "begin", "tick", "probe", "hit"}.issubset(spans), "Device did not emit the expected node trace events")
        require(sum(event["node"] == "tick" and event["kind"] == "span" for event in events) == 3, "Expected three traced loop iterations")
        require(all(event["node"] in source_map["nodes"] for event in events), "Trace node is missing from the CLI source map")
    else:
        require(not events, "Plain compile unexpectedly emitted trace events")
    return {"ok": True, "screen_size": sizes[0], "loop_values": [1, 2, 3], "selector_found": True,
            "trace_events": len(events), "trace_nodes": sorted({event["node"] for event in events})}


def check_failure(rows: list[dict], source_map: dict) -> dict:
    log = "\n".join(row["line"] for row in rows)
    require("RuntimeError: " + FAILURE in log, "Expected device RuntimeError was not reported")
    block = log.rsplit("Traceback (most recent call last):", 1)[-1]
    frames = [(path, int(line)) for path, line in re.findall(r'File "([^"]+)", line (\d+)', block)]
    require(frames and frames[-1][0].replace("\\", "/").endswith("/__init__.py"), "Last traceback frame is not the uploaded entry")
    line = frames[-1][1]
    mark = source_map["lines"].get(str(line), "")
    require(mark.split("(")[0] == "failure", "Traceback line does not map to the failure node")
    events = trace_events(rows)
    require(any(event["node"] == "failure" and event["kind"] == "enter" for event in events), "Failure node had no enter trace")
    require(not any(event["node"] == "failure" and event["kind"] == "span" for event in events), "Failure node incorrectly traced success")
    return {"ok": True, "expected_error": "RuntimeError", "node": "failure", "line": line, "map_mark": mark}


def artifact_folder(value: str | None) -> Path | None:
    if value is None:
        return None
    folder = Path(value).expanduser().resolve()
    build = (ROOT / "build").resolve()
    require(folder == build or build in folder.parents, "--artifacts must be inside this checkout's build directory")
    folder = folder / (datetime.now(timezone.utc).strftime("flow-cli-%Y%m%dT%H%M%SZ-") + uuid.uuid4().hex[:8])
    folder.mkdir(parents=True, exist_ok=False)
    return folder


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("device_url", help="existing device HTTP origin; no forwarding or app launch is performed")
    parser.add_argument("--serial", help="ADB serial used only by devauth's USB pairing lookup")
    parser.add_argument("--node", default="node", help="Node executable (default: node from PATH)")
    parser.add_argument("--cli", type=Path, default=ROOT / "desktop/frontend/dist/cli/xflow.mjs", help="built xflow.mjs bundle")
    parser.add_argument("--artifacts", help="save redacted fixture, compiled Python, maps, logs and report under this checkout's build directory")
    parser.add_argument("--timeout", type=float, default=45, help="deadline in seconds per device run (default: 45)")
    args = parser.parse_args(argv)
    require(1 <= args.timeout <= 300, "--timeout must be between 1 and 300 seconds")
    node = shutil.which(args.node)
    require(node, "Node was not found; pass --node with its executable path")
    cli = args.cli.expanduser().resolve()
    require(cli.is_file(), "CLI bundle is missing; run npm --prefix desktop/frontend run build:cli")
    artifacts = artifact_folder(args.artifacts)
    report: dict = {"ok": False, "checks": {}}
    api = DeviceApi(args.device_url, args.serial)
    run = ProjectRun(api, "_flow_cli_" + uuid.uuid4().hex, args.timeout)
    try:
        bundle = cli.read_bytes()
        report["cli_sha256"] = hashlib.sha256(bundle).hexdigest()
        report["cli_bytes"] = len(bundle)
        report["cli_version"] = cli_call(node, cli, "--version").strip()
        status = require_idle(api)
        require(status.get("channel") in ("accessibility", "root"), "Enable accessibility or root before running the read-only selector smoke")
        width, height = int(status.get("width", 0)), int(status.get("height", 0))
        require(width > 0 and height > 0, "/status returned invalid display dimensions")
        report["device"] = {key: status.get(key) for key in ("app_id", "model", "sdk", "version", "channel", "capture")}
        report["device"]["size"] = [width, height]
        anchor = visible_anchor(api.call("GET", "/ui-tree?mode=0"))
        report["anchor"] = anchor
        success, failure = flow_fixtures(anchor, width, height)
        with tempfile.TemporaryDirectory(prefix="xscript-flow-cli-") as temporary:
            work = artifacts or Path(temporary)
            source = work / "success.xflow"
            source.write_text(success, encoding="utf-8")
            failed_source = work / "failure.xflow"
            failed_source.write_text(failure, encoding="utf-8")
            builds = {
                "plain": compile_fixture(node, cli, source, work / "plain", False),
                "trace": compile_fixture(node, cli, source, work / "trace", True),
                "failure": compile_fixture(node, cli, failed_source, work / "failure", True),
            }
            run.create()
            for label in ("plain", "trace", "failure"):
                python, source_map = builds[label]
                rows = run.run(label, python, failure if label == "failure" else success, source_map, label == "failure")
                report["checks"][label] = check_failure(rows, source_map) if label == "failure" else check_success(rows, source_map, label == "trace", width, height)
        report["ok"] = True
    except Exception as error:
        report["error"] = api.redact(error)
    finally:
        try:
            run.cleanup()
            report["cleanup"] = {"ok": True, "temporary_project_deleted": not run.created}
        except Exception as error:
            report["ok"] = False
            report["cleanup"] = {"ok": False, "error": api.redact(error)}
        if artifacts:
            (artifacts / "logs.json").write_text(api.redact(json.dumps(run.logs, ensure_ascii=False, indent=2)) + "\n", encoding="utf-8")
            (artifacts / "report.json").write_text(api.redact(json.dumps(report, ensure_ascii=False, indent=2)) + "\n", encoding="utf-8")
            report["artifacts"] = str(artifacts)
    print(api.redact(json.dumps(report, ensure_ascii=False, indent=2)))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print("flow CLI device smoke: " + devauth.mask(error), file=sys.stderr)
        raise SystemExit(1)
