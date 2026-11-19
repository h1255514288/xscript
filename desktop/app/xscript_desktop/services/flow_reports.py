"""Export a device observation, pasted trace or local editor preview.

A device report observes the global log, not an isolated run archive. A build is
the last successful launch from this editor. No settings or credentials are read.
"""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import math
import os
import re
import tempfile
import time
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .diagnostics import redact

MAX_REPORT_BYTES = 2 * 1024 * 1024
MAX_LOG_BYTES = 256 * 1024
MAX_SOURCE_BYTES = 512 * 1024
MAX_TREE_BYTES = 1_500_000
MAX_IMAGE_BYTES = 8 * 1024 * 1024
EVIDENCE_TIMEOUT = 5.0
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_LINE = re.compile(r"^[1-9][0-9]{0,8}$")


def _object(value: Any, at: str, allowed: set[str]) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError(at + " must be an object")
    if set(value) - allowed:
        raise ValueError(at + " contains unsupported fields")
    return value


def _text(value: Any, at: str, limit: int, *, nonempty: bool = False) -> str:
    if not isinstance(value, str) or "\0" in value:
        raise ValueError(at + " must be a string without NUL characters")
    if nonempty and not value.strip():
        raise ValueError(at + " must not be empty")
    try:
        size = len(value.encode("utf-8"))
    except UnicodeError as e:
        raise ValueError(at + " must contain valid Unicode") from e
    if size > limit:
        raise ValueError(at + " exceeds %d bytes" % limit)
    return value


def _number(value: Any, at: str, *, integer: bool = False, minimum: int = 0) -> None:
    try:
        finite = not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)
    except OverflowError:
        finite = False
    if not finite:
        raise ValueError(at + " must be a finite number")
    if value < minimum or integer and int(value) != value:
        raise ValueError(at + " must be %s >= %d" % ("an integer" if integer else "a number", minimum))


def _json(value: Any) -> str:
    try:
        return json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2)
    except (TypeError, ValueError, RecursionError) as e:
        raise ValueError("report must contain finite JSON data with bounded nesting") from e


def _depth(value: Any) -> None:
    pending = [(value, 0)]
    while pending:
        item, depth = pending.pop()
        if not isinstance(item, (dict, list)):
            continue
        if depth > 64:
            raise ValueError("report nesting exceeds 64 levels")
        children = item.values() if isinstance(item, dict) else item
        pending.extend((child, depth + 1) for child in children)


def _map(value: Any) -> None:
    row = _object(value, "build.map", {"version", "file", "lines", "nodes"})
    if type(row.get("version")) is not int or row["version"] != 1:
        raise ValueError("build.map.version must be 1")
    _text(row.get("file"), "build.map.file", 1024, nonempty=True)
    lines, nodes = row.get("lines"), row.get("nodes")
    if not isinstance(lines, dict) or not isinstance(nodes, dict):
        raise ValueError("build.map.lines and nodes must be objects")
    for line, mark in lines.items():
        if not isinstance(line, str) or not _LINE.fullmatch(line):
            raise ValueError("build.map.lines keys must be positive line numbers")
        _text(mark, "build.map.lines value", 512, nonempty=True)
    for node, refs in nodes.items():
        _text(node, "build.map.nodes key", 256, nonempty=True)
        if not isinstance(refs, list) or any(not isinstance(ref, str) or not _LINE.fullmatch(ref) for ref in refs):
            raise ValueError("build.map.nodes values must be arrays of positive line numbers")


def validate_report(value: Any) -> dict[str, Any]:
    """Validate and copy the v1 payload before showing a dialog or touching a device."""
    row = _object(value, "report", {"version", "createdAt", "flow", "source", "deviceId", "trace", "logs", "error", "logGaps", "limits", "build"})
    _depth(row)
    encoded = _json(row)
    if len(encoded.encode("utf-8")) > MAX_REPORT_BYTES:
        raise ValueError("report exceeds %d bytes" % MAX_REPORT_BYTES)
    if type(row.get("version")) is not int or row["version"] != 1:
        raise ValueError("report.version must be 1")
    _number(row.get("createdAt"), "report.createdAt")
    _text(row.get("flow"), "report.flow", 256, nonempty=True)
    if row.get("source") not in ("device-follow", "pasted-trace", "editor-preview"):
        raise ValueError("report.source must be device-follow, pasted-trace or editor-preview")
    if row["source"] == "device-follow":
        _text(row.get("deviceId"), "report.deviceId", 256, nonempty=True)
    elif "deviceId" in row or "build" in row:
        raise ValueError(row["source"] + " must not claim a device or deployed build")
    _text(row.get("trace"), "report.trace", MAX_LOG_BYTES)
    _text(row.get("logs"), "report.logs", MAX_LOG_BYTES)
    if row["source"] == "pasted-trace" and row["logs"]:
        raise ValueError("pasted-trace must not claim device or preview logs")
    if type(row.get("logGaps")) is not bool:
        raise ValueError("report.logGaps must be a boolean")
    limits = _object(row.get("limits"), "report.limits", {"userLogLines", "traceLines"})
    if any(type(limits.get(k)) is not int or limits[k] != 200 for k in ("userLogLines", "traceLines")):
        raise ValueError("report.limits must declare 200 user log lines and 200 trace lines")
    if "error" not in row:
        raise ValueError("report.error is required (null when no mapped error is available)")
    if row["error"] is not None:
        error = _object(row["error"], "report.error", {"node", "line", "message", "file"})
        _text(error.get("node"), "report.error.node", 256, nonempty=True)
        _number(error.get("line"), "report.error.line", integer=True, minimum=1)
        _text(error.get("message"), "report.error.message", 16 * 1024)
        if "file" in error:
            _text(error["file"], "report.error.file", 1024)
    if "build" in row:
        build = _object(row["build"], "report.build", {"deviceId", "project", "deployedAt", "python", "dsl", "map"})
        _text(build.get("deviceId"), "report.build.deviceId", 256, nonempty=True)
        if build["deviceId"] != row["deviceId"]:
            raise ValueError("build device must match the observed log device")
        _text(build.get("project"), "report.build.project", 256, nonempty=True)
        _number(build.get("deployedAt"), "report.build.deployedAt")
        _text(build.get("python"), "report.build.python", MAX_SOURCE_BYTES)
        _text(build.get("dsl"), "report.build.dsl", MAX_SOURCE_BYTES)
        _map(build.get("map"))
    return json.loads(encoded)


@dataclass
class Evidence:
    requested: bool = False
    started_at: int | None = None
    finished_at: int | None = None
    screen: bytes | None = None
    tree: dict[str, Any] | None = None
    statuses: dict[str, str] = field(default_factory=lambda: {"screen": "not-requested", "uiTree": "not-requested"})
    warnings: list[str] = field(default_factory=list)

    def manifest(self) -> dict[str, Any]:
        return {"requested": self.requested, "startedAt": self.started_at, "finishedAt": self.finished_at,
                "timing": "export-time, not failure-time", **self.statuses}


async def collect_evidence(client: Any, mode: int = 0, *, unavailable: str = "", timeout: float = EVIDENCE_TIMEOUT) -> Evidence:
    """Read current screen/tree independently; a failure must not replace the original report error."""
    evidence = Evidence(requested=True, started_at=int(time.time() * 1000))
    if client is None:
        evidence.statuses = {"screen": "unavailable", "uiTree": "unavailable"}
        evidence.warnings.append("Current device evidence unavailable: " + unavailable)
    else:
        async def screen() -> None:
            data, _mime = await client.screen("png", 95, None)
            if not isinstance(data, bytes) or not data.startswith(PNG_SIGNATURE):
                raise ValueError("device did not return a PNG")
            if len(data) > MAX_IMAGE_BYTES:
                raise ValueError("PNG exceeds %d bytes" % MAX_IMAGE_BYTES)
            evidence.screen = data

        async def tree() -> None:
            data = await client.ui_tree(mode)
            if not isinstance(data, dict):
                raise ValueError("device did not return a UI tree object")
            _depth(data)
            if len(_json(data).encode("utf-8")) > MAX_TREE_BYTES:
                raise ValueError("UI tree exceeds %d bytes" % MAX_TREE_BYTES)
            evidence.tree = data

        async def attempt(name: str, action: Any) -> None:
            try:
                await asyncio.wait_for(action(), timeout=timeout)
                evidence.statuses[name] = "included"
            except Exception as e:
                evidence.statuses[name] = "unavailable"
                reason = "timed out" if isinstance(e, asyncio.TimeoutError) else str(e) or type(e).__name__
                evidence.warnings.append("Current %s unavailable: %s" % (name, redact(reason)))

        await asyncio.gather(attempt("screen", screen), attempt("uiTree", tree))
    evidence.finished_at = int(time.time() * 1000)
    return evidence


def _redacted(value: Any, home: str | None) -> Any:
    if isinstance(value, str):
        return redact(value, home)
    if isinstance(value, list):
        return [_redacted(item, home) for item in value]
    if isinstance(value, dict):
        return {key: _redacted(item, home) for key, item in value.items()}
    return value


def build_bundle(report: dict[str, Any], evidence: Evidence | None = None, *, home: str | None = None) -> tuple[bytes, list[str], list[str]]:
    report = validate_report(report)
    evidence = evidence or Evidence()
    warnings = list(evidence.warnings)
    if "build" not in report:
        warnings.insert(0, "No deployed build snapshot is available; source/map files are omitted.")
    if report["logGaps"]:
        warnings.append("Observed logs contain gaps or known truncation; this report is incomplete.")
    warnings = [redact(warning, home) for warning in warnings]
    scope = {
        "device-follow": "observed-global-log, not an isolated run archive",
        "pasted-trace": "user-pasted trace, not verified device logs",
        "editor-preview": "local editor preview, not device logs",
    }[report["source"]]
    metadata = {**report, "export": {
        "buildAvailable": "build" in report,
        "scope": scope,
        "buildScope": ("last successful editor launch on this device; log lines may belong to other runs"
                       if report["source"] == "device-follow" else "unavailable for this report source"),
        "warnings": warnings, "deviceEvidence": evidence.manifest(),
    }}
    files: dict[str, str | bytes] = {
        "report.json": _json(_redacted(metadata, home)) + "\n",
        "logs.txt": redact(report["logs"], home),
        "trace.txt": redact(report["trace"], home),
    }
    if "build" in report:
        build = report["build"]
        metadata["export"]["originalPythonSha256"] = hashlib.sha256(build["python"].encode("utf-8")).hexdigest()
        files["report.json"] = _json(_redacted(metadata, home)) + "\n"
        files["build.py"] = redact(build["python"], home)
        files["flow.xflow"] = redact(build["dsl"], home)
        files["source-map.json"] = _json(_redacted(build["map"], home)) + "\n"
    if evidence.screen is not None:
        files["screen.png"] = evidence.screen
    if evidence.tree is not None:
        files["ui-tree.json"] = _json(_redacted(evidence.tree, home)) + "\n"
    source_description = {
        "device-follow": (
            "Source: device-follow. This is the currently observed global log, not a guaranteed single-run archive.\n"
            "本报告来源为设备全局日志观察，不保证只对应单次运行。\n"
        ),
        "pasted-trace": (
            "Source: pasted-trace. The user supplied this trace; it is not verified device log evidence.\n"
            "本报告来源为用户粘贴的追踪文本，未验证为设备日志。\n"
        ),
        "editor-preview": (
            "Source: editor-preview. Trace and logs came from a local editor preview, not a device run.\n"
            "本报告来源为编辑器本地预演，追踪与日志不代表设备运行。\n"
        ),
    }[report["source"]]
    files["README.txt"] = (
        "XScript observed flow trace report (version 1). Nothing is uploaded.\n"
        + source_description +
        "Build files, when present, are the last successful editor launch on the observed device;\n"
        "they do not prove that every log line came from that build. They are never recompiled at export.\n"
        "Only the retained 200 user log entries and 200 trace text lines are available; 200 lines may contain fewer events.\n"
        "Known gaps/truncation are marked in report.json. Missing build/evidence is listed in export.warnings.\n"
        "Optional screen/UI tree are taken at EXPORT TIME, not at the time of failure.\n"
        "The original mapped error is retained separately from optional collection failures.\n"
        "Common secret patterns in text are redacted (***). Screen pixels are NOT redacted; review before sharing.\n"
        "Arbitrary personal data in UI text or code is not guaranteed to be removed. No credential store is read.\n"
        "The Python SHA256 describes the original snapshot, before text redaction; exported code may differ.\n"
        "截图与控件树取自导出时刻，并非失败瞬间。\n"
        "构建是该设备上编辑器最后一次成功启动的快照；文本脱敏可能改动代码，图片未脱敏，分享前请自行检查。\n"
    )
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return stream.getvalue(), list(files), warnings


def save_bundle(path: Path, data: bytes) -> None:
    """Replace only after a complete ZIP is written beside the chosen destination."""
    temporary: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(prefix=".xscript-report-", suffix=".tmp", dir=path.parent, delete=False) as f:
            temporary = Path(f.name)
            f.write(data)
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
