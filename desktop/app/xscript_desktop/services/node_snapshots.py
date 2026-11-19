"""Bounded, portable node snapshots. Device reads and shell-owned JSON files only."""
from __future__ import annotations

import asyncio
import base64
import binascii
import json
import math
import os
from pathlib import Path
import stat
import struct
import tempfile
import time
from typing import Any
import zlib

from .device_client import DeviceError, is_xscript_status, needs_pairing
from .diagnostics import redact

FORMAT = "xscript-node-snapshot"
VERSION = 1
EXTENSION = ".xscript-nodes.json"
MAX_TREE_BYTES = 1024 * 1024
MAX_SCREENSHOT_BYTES = 1024 * 1024
MAX_SNAPSHOT_BYTES = 3 * 1024 * 1024
MAX_TREE_DEPTH = 64
MAX_NODES = 10_000
MAX_DIMENSION = 20_000
MAX_IMAGE_PIXELS = 16_000_000
READ_TIMEOUT = 5.0
_STATUS_TYPES = {
    **dict.fromkeys(("model", "release", "channel", "run_mode", "version", "app_id", "capture_via"), str),
    **dict.fromkeys(("sdk", "width", "height"), int),
    **dict.fromkeys(("capture", "capture_lost", "accessibility", "root", "running"), bool),
}
_NODE_STRINGS = {"path", "id", "text", "desc", "type", "package", "classPath", "hint"}
_NODE_BOOLS = {"clickable", "editable", "enabled", "visible", "longClickable", "checkable", "checked",
               "focusable", "focused", "scrollable", "selected", "dismissable", "password"}
_NODE_INTS = {"depth", "childCount", "drawingOrder", "inputType", "maxTextLength", "windowType"}


class NodeSnapshotError(Exception):
    def __init__(self, message: str, code: str = "nodeSnapshot.invalid") -> None:
        super().__init__(message)
        self.code = code


def _invalid(message: str) -> None:
    raise NodeSnapshotError(message)


def _json_bytes(value: Any, limit: int) -> bytes:
    try:
        data = json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
    except (TypeError, ValueError, RecursionError, UnicodeError) as e:
        raise NodeSnapshotError("Snapshot must contain finite, valid JSON values") from e
    if len(data) > limit:
        raise NodeSnapshotError("Node snapshot exceeds the size limit", "nodeSnapshot.too_large")
    return data


def _text(value: Any, label: str, maximum: int = 4096) -> str:
    if not isinstance(value, str) or len(value) > maximum or "\0" in value:
        _invalid("Invalid " + label)
    try:
        value.encode("utf-8")
    except UnicodeError as e:
        raise NodeSnapshotError("Invalid " + label) from e
    return value


def _integer(value: Any, label: str, minimum: int = 0, maximum: int = MAX_DIMENSION) -> int:
    if type(value) is not int or not minimum <= value <= maximum:
        _invalid("Invalid " + label)
    return value


def _timestamp(value: Any) -> int | float:
    if type(value) not in (int, float) or not 0 < value <= 2**53 - 1 or not math.isfinite(value):
        _invalid("Invalid snapshot timestamp")
    return value


def _timing(value: dict[str, Any]) -> None:
    if _timestamp(value.get("startedAt")) > _timestamp(value.get("finishedAt")):
        _invalid("Snapshot capture timestamps are reversed")


def _extra_json(value: Any) -> None:
    """Keep compatible raw attributes, but bound their nesting before any JSON encoder sees them."""
    pending = [(value, 0)]
    count = 0
    while pending:
        item, depth = pending.pop()
        count += 1
        if depth > 8 or count > 100_000:
            _invalid("Node attribute nesting is too large")
        if item is None or type(item) is bool:
            continue
        if isinstance(item, str):
            _text(item, "node attribute", 65_536)
        elif type(item) in (int, float):
            if abs(item) > 2**53 - 1 or not math.isfinite(item):
                _invalid("Invalid numeric node attribute")
        elif isinstance(item, list):
            pending.extend((child, depth + 1) for child in item)
        elif isinstance(item, dict):
            for key, child in item.items():
                _text(key, "node attribute key", 256)
                pending.append((child, depth + 1))
        else:
            _invalid("Invalid node attribute")


def _roots(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        _invalid("Tree roots must be an array")
    if len(value) > MAX_NODES:
        _invalid("Node tree exceeds the node limit")
    pending = [(node, 1) for node in value]
    count = 0
    while pending:
        node, depth = pending.pop()
        count += 1
        if depth > MAX_TREE_DEPTH or count > MAX_NODES:
            _invalid("Node tree exceeds the depth or node limit")
        if not isinstance(node, dict):
            _invalid("Every tree node must be an object")
        for key, item in node.items():
            _text(key, "node attribute key", 256)
            if key == "children":
                if not isinstance(item, list):
                    _invalid("Node children must be an array")
                if len(item) + len(pending) + count > MAX_NODES:
                    _invalid("Node tree exceeds the node limit")
                pending.extend((child, depth + 1) for child in item)
            elif key in _NODE_STRINGS:
                _text(item, "node " + key, 65_536)
            elif key in _NODE_BOOLS:
                if type(item) is not bool:
                    _invalid("Invalid node " + key)
            elif key in _NODE_INTS:
                _integer(item, "node " + key, 0 if key in ("depth", "childCount") else -2**31, 2**31 - 1)
            elif key == "rect":
                if not isinstance(item, dict) or set(item) != {"l", "t", "r", "b"}:
                    _invalid("Invalid node rectangle")
                for number in item.values():
                    _integer(number, "node rectangle", -2**31, 2**31 - 1)
            else:
                _extra_json(item)
    return value


def _source(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict) or not isinstance(value.get("status"), dict):
        _invalid("Invalid snapshot source")
    device_id = _text(value.get("deviceId"), "source device id")
    if not device_id:
        _invalid("Source device id is required")
    status = {}
    for key, kind in _STATUS_TYPES.items():
        item = value["status"].get(key)
        if type(item) is kind:
            if kind is str:
                _text(item, "source status", 4096)
            elif kind is int:
                _integer(item, "source status", 0, 2**31 - 1)
            status[key] = item
    return {"deviceId": device_id, "name": _text(value.get("name"), "source name"), "status": status}


def png_dimensions(data: bytes) -> tuple[int, int]:
    """Validate all chunk CRCs and the complete bounded zlib scanline stream, including Adam7."""
    if not isinstance(data, bytes) or len(data) > MAX_SCREENSHOT_BYTES:
        raise NodeSnapshotError("Screenshot exceeds the size limit", "nodeSnapshot.too_large")
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        _invalid("Screenshot is not a PNG")
    offset, width, height = 8, 0, 0
    color = bits = interlace = 0
    compressed = bytearray()
    seen_header = seen_palette = seen_data = ended_data = ended = False
    while offset < len(data):
        if len(data) - offset < 12:
            _invalid("Truncated PNG chunk")
        length = struct.unpack_from(">I", data, offset)[0]
        kind = data[offset + 4:offset + 8]
        if (length > len(data) - offset - 12 or not all(65 <= n <= 90 or 97 <= n <= 122 for n in kind)
                or kind[2] & 32):
            _invalid("Invalid PNG chunk")
        payload = data[offset + 8:offset + 8 + length]
        crc = struct.unpack_from(">I", data, offset + 8 + length)[0]
        if zlib.crc32(kind + payload) & 0xFFFFFFFF != crc:
            _invalid("Corrupt PNG chunk")
        offset += 12 + length
        if not seen_header and kind != b"IHDR":
            _invalid("PNG header is missing")
        if kind == b"IHDR":
            if seen_header or length != 13:
                _invalid("Invalid PNG header")
            width, height, bits, color, compression, filtering, interlace = struct.unpack(">IIBBBBB", payload)
            _integer(width, "PNG width", 1)
            _integer(height, "PNG height", 1)
            if width * height > MAX_IMAGE_PIXELS:
                _invalid("PNG pixel count exceeds the limit")
            valid_bits = {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8), 4: (8, 16), 6: (8, 16)}
            if bits not in valid_bits.get(color, ()) or compression != 0 or filtering != 0 or interlace not in (0, 1):
                _invalid("Invalid PNG image format")
            seen_header = True
        elif kind == b"PLTE":
            if seen_palette or seen_data or not length or length % 3 or length > 768 or color in (0, 4):
                _invalid("Invalid PNG palette")
            if color == 3 and length // 3 > 2**bits:
                _invalid("Invalid PNG palette size")
            seen_palette = True
        elif kind == b"IDAT":
            if ended_data or (color == 3 and not seen_palette):
                _invalid("Invalid PNG image chunks")
            seen_data = True
            compressed.extend(payload)
        elif kind == b"IEND":
            if length or not seen_data or offset != len(data):
                _invalid("Invalid PNG ending")
            ended = True
            break
        elif kind[0] & 32 == 0:
            _invalid("Unsupported critical PNG chunk")
        if seen_data and kind != b"IDAT":
            ended_data = True
    if not ended:
        _invalid("PNG ending is missing")
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color]
    passes = ((0, 0, 1, 1),) if not interlace else (
        (0, 0, 8, 8), (4, 0, 8, 8), (0, 4, 4, 8), (2, 0, 4, 4),
        (0, 2, 2, 4), (1, 0, 2, 2), (0, 1, 1, 2))
    rows = []
    for x, y, dx, dy in passes:
        w, h = max(0, (width - x + dx - 1) // dx), max(0, (height - y + dy - 1) // dy)
        if w and h:
            rows.extend([1 + (w * channels * bits + 7) // 8] * h)
    row, consumed = 0, 0
    decoder = zlib.decompressobj()
    pending = bytes(compressed)
    try:
        while pending:
            block = decoder.decompress(pending, 65_536)
            pending = decoder.unconsumed_tail
            index = 0
            while index < len(block):
                if row >= len(rows):
                    _invalid("PNG contains excess image data")
                if consumed == 0 and block[index] > 4:
                    _invalid("Invalid PNG scanline filter")
                take = min(rows[row] - consumed, len(block) - index)
                consumed += take
                index += take
                if consumed == rows[row]:
                    row += 1
                    consumed = 0
        if not decoder.eof or decoder.unused_data or row != len(rows) or consumed:
            _invalid("Truncated or trailing PNG image data")
    except zlib.error as e:
        raise NodeSnapshotError("Corrupt PNG image data") from e
    # Qt is already a desktop dependency. Its decoder catches unsupported/corrupt pixel formats;
    # the strict checks above are still needed because libpng tolerates some bad CRCs/trailing bytes.
    from PySide6.QtCore import QByteArray, QBuffer, QIODevice
    from PySide6.QtGui import QImageReader

    buffer = QBuffer()
    buffer.setData(QByteArray(data))
    buffer.open(QIODevice.OpenModeFlag.ReadOnly)
    reader = QImageReader(buffer, b"png")
    image = reader.read()
    if image.isNull() or (image.width(), image.height()) != (width, height):
        _invalid("PNG image could not be decoded")
    return width, height


def validate_snapshot(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict) or value.get("format") != FORMAT or type(value.get("version")) is not int or value["version"] != VERSION:
        _invalid("Unsupported node snapshot format or version")
    allowed = {"format", "version", "capturedAt", "source", "tree", "screenshot", "screenshotError"}
    if set(value) - allowed or allowed - {"screenshotError"} - set(value):
        _invalid("Unexpected node snapshot fields")
    tree = value.get("tree")
    if not isinstance(tree, dict) or set(tree) != {"mode", "width", "height", "roots", "startedAt", "finishedAt"}:
        _invalid("Invalid snapshot tree fields")
    _integer(tree["mode"], "tree mode", 0, 1)
    _integer(tree["width"], "tree width", 1)
    _integer(tree["height"], "tree height", 1)
    _timing(tree)
    _roots(tree["roots"])
    _json_bytes(tree, MAX_TREE_BYTES)
    result = {"format": FORMAT, "version": VERSION, "capturedAt": _timestamp(value.get("capturedAt")),
              "source": _source(value.get("source")), "tree": tree, "screenshot": None}
    screenshot = value.get("screenshot")
    if screenshot is not None:
        if not isinstance(screenshot, dict) or set(screenshot) != {"mime", "base64", "width", "height", "startedAt", "finishedAt"}:
            _invalid("Invalid screenshot fields")
        if screenshot["mime"] != "image/png":
            _invalid("Screenshot MIME must be image/png")
        _timing(screenshot)
        encoded = screenshot["base64"]
        if not isinstance(encoded, str) or len(encoded) > 4 * ((MAX_SCREENSHOT_BYTES + 2) // 3):
            raise NodeSnapshotError("Screenshot exceeds the size limit", "nodeSnapshot.too_large")
        try:
            data = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error) as e:
            raise NodeSnapshotError("Invalid screenshot base64") from e
        width, height = png_dimensions(data)
        if (type(screenshot["width"]) is not int or type(screenshot["height"]) is not int
                or (screenshot["width"], screenshot["height"]) != (width, height)):
            _invalid("Screenshot dimensions do not match its PNG")
        result["screenshot"] = screenshot
    if "screenshotError" in value:
        result["screenshotError"] = redact(_text(value["screenshotError"], "screenshot error"))
    _json_bytes(result, MAX_SNAPSHOT_BYTES)
    return result


def encode_snapshot(value: Any) -> bytes:
    return _json_bytes(validate_snapshot(value), MAX_SNAPSHOT_BYTES)


def _now() -> int:
    return int(time.time() * 1000)


def _read_error(error: Exception) -> NodeSnapshotError:
    if isinstance(error, NodeSnapshotError):
        return error
    if isinstance(error, (TimeoutError, asyncio.TimeoutError)):
        return NodeSnapshotError("Device snapshot read timed out", "device.timeout")
    return NodeSnapshotError(redact(str(error))[:4096] or "Device snapshot read failed",
                             error.code if isinstance(error, DeviceError) else "device.protocol")


async def capture_snapshot(record: Any, mode: int = 1, include_screenshot: bool = True) -> dict[str, Any]:
    _integer(mode, "tree mode", 0, 1)
    if type(include_screenshot) is not bool:
        _invalid("includeScreenshot must be a boolean")
    if record.client is None:
        raise NodeSnapshotError("No connected device client is available", "device.offline")
    client = record.client
    try:
        status = await asyncio.wait_for(client.status(), READ_TIMEOUT)
        if not isinstance(status, dict) or not is_xscript_status(status):
            raise NodeSnapshotError("Device did not report an XScript status", "device.protocol")
        if needs_pairing(status):
            raise NodeSnapshotError("Device requires pairing before a snapshot can be read", "device.unpaired")
        started = _now()
        raw = await asyncio.wait_for(client.ui_tree(mode), READ_TIMEOUT)
        finished = max(started, _now())
        if not isinstance(raw, dict) or raw.get("error"):
            raise NodeSnapshotError("Device did not return an available node tree", "device.protocol")
        if "mode" in raw and (type(raw["mode"]) is not int or raw["mode"] != mode):
            raise NodeSnapshotError("Device returned a different tree mode", "device.protocol")
        tree = {"mode": mode, "width": raw.get("width"), "height": raw.get("height"), "roots": raw.get("roots"),
                "startedAt": started, "finishedAt": finished}
        snapshot = {"format": FORMAT, "version": VERSION, "capturedAt": finished,
                    "source": {"deviceId": record.id, "name": record.saved_name, "status": status},
                    "tree": tree, "screenshot": None}
        # Reject an invalid/oversized tree before requesting an optional screenshot.
        snapshot = validate_snapshot(snapshot)
        if include_screenshot:
            try:
                started = _now()
                data, mime = await asyncio.wait_for(client.screen("png", 95, None), READ_TIMEOUT)
                finished = max(started, _now())
                if not isinstance(mime, str) or mime.split(";", 1)[0].strip().lower() != "image/png":
                    _invalid("Device did not return image/png")
                width, height = await asyncio.to_thread(png_dimensions, data)
                snapshot["screenshot"] = {"mime": "image/png", "base64": base64.b64encode(data).decode("ascii"),
                                          "width": width, "height": height, "startedAt": started, "finishedAt": finished}
            except Exception as e:
                snapshot["screenshotError"] = str(_read_error(e))
        snapshot["capturedAt"] = max(snapshot["capturedAt"], _now())
        return validate_snapshot(snapshot)
    except Exception as e:
        if isinstance(e, NodeSnapshotError):
            raise
        raise _read_error(e) from e


def save_snapshot(path: str, data: bytes) -> tuple[Path, int]:
    """Atomic replacement in the chosen directory; never create a directory or follow a destination symlink."""
    dest = Path(path)
    if not dest.name.lower().endswith(EXTENSION):
        _invalid("Choose a filename ending in " + EXTENSION)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", prefix=".xscript-nodes-", suffix=".tmp", dir=dest.parent, delete=False) as f:
            temporary = Path(f.name)
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temporary, dest)
        return dest, len(data)
    except OSError as e:
        raise NodeSnapshotError("Could not save node snapshot: " + redact(str(e)), "nodeSnapshot.io") from e
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def load_snapshot(path: str) -> dict[str, Any]:
    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                _invalid("Duplicate fields in node snapshot JSON")
            result[key] = value
        return result

    try:
        chosen = Path(path)
        info = chosen.stat()
        if not stat.S_ISREG(info.st_mode):
            _invalid("Node snapshot must be a regular JSON file")
        if info.st_size > MAX_SNAPSHOT_BYTES:
            raise NodeSnapshotError("Node snapshot exceeds the size limit", "nodeSnapshot.too_large")
        with chosen.open("rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                _invalid("Node snapshot must be a regular JSON file")
            data = f.read(MAX_SNAPSHOT_BYTES + 1)
        if len(data) > MAX_SNAPSHOT_BYTES:
            raise NodeSnapshotError("Node snapshot exceeds the size limit", "nodeSnapshot.too_large")
        value = json.loads(data.decode("utf-8"), object_pairs_hook=unique_object)
        return validate_snapshot(value)
    except OSError as e:
        raise NodeSnapshotError("Could not open node snapshot: " + redact(str(e)), "nodeSnapshot.io") from e
    except (ValueError, RecursionError, UnicodeError) as e:
        raise NodeSnapshotError("Invalid node snapshot JSON") from e
