#!/usr/bin/env python3
"""Inspect an APK's static Android and 16 KB compatibility evidence.

    python scripts/check_16kb.py app.apk [--strict] [--json report.json]

Exit 0: native alignment, or embedded Chaquopy libraries require the explicitly enabled
compatibility mode. Exit 1: unsupported by this check or rejected by --strict. Exit 2:
incomplete evidence. None of these results replaces installation and runtime testing.
"""
from __future__ import annotations

import argparse
import glob
import hashlib
import io
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import zipfile
import zlib

SDK = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or os.path.expanduser("~/Library/Android/sdk")
PAGE_SIZE = 16384
ABIS = {3: "x86", 40: "armeabi-v7a", 62: "x86_64", 183: "arm64-v8a"}
LIMITATIONS = [
    "Static APK inspection only; no device installation, native module execution, ROM or background-runtime validation.",
    "Compatibility mode depends on the Android version and device; an enabled manifest flag is not a runtime guarantee.",
]


def _version_key(path: str) -> tuple:
    version = Path(path).parent.name
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(.*)", version)
    if not match:
        return (-1, -1, -1, False, ())
    return (*map(int, match.group(1, 2, 3)), not match[4], tuple(map(int, re.findall(r"\d+", match[4]))))


def tool(name: str) -> str | None:
    executable = name + ".exe" if os.name == "nt" else name
    candidates = glob.glob(os.path.join(SDK, "build-tools", "*", executable))
    return max(candidates, key=_version_key) if candidates else None


def elf_info(data: bytes) -> dict:
    """Validate ELF32/64 program headers before trusting any LOAD alignment."""
    if len(data) < 16 or data[:4] != b"\x7fELF":
        raise ValueError("not an ELF library")
    elf_class, encoding = data[4], data[5]
    if elf_class not in (1, 2) or encoding not in (1, 2) or data[6] != 1:
        raise ValueError("unsupported ELF class, byte order or version")
    endian = "<" if encoding == 1 else ">"
    header_size, entry_size = (52, 32) if elf_class == 1 else (64, 56)
    if len(data) < header_size:
        raise ValueError("truncated ELF header")
    machine = struct.unpack_from(endian + "H", data, 18)[0]
    if elf_class == 1:
        phoff = struct.unpack_from(endian + "I", data, 28)[0]
        ehsize, phentsize, phnum = struct.unpack_from(endian + "HHH", data, 40)
    else:
        phoff = struct.unpack_from(endian + "Q", data, 32)[0]
        ehsize, phentsize, phnum = struct.unpack_from(endian + "HHH", data, 52)
    if ehsize < header_size or ehsize > len(data) or phoff < ehsize:
        raise ValueError("invalid ELF header or program-table offset")
    if not phnum or phnum == 0xFFFF or phentsize < entry_size:
        raise ValueError("missing or unsupported ELF program headers")
    if phoff + phentsize * phnum > len(data):
        raise ValueError("truncated ELF program headers")
    alignments = []
    for index in range(phnum):
        offset = phoff + index * phentsize
        if elf_class == 1:
            kind, file_offset, virtual, _, file_size, memory_size, _, alignment = struct.unpack_from(endian + "IIIIIIII", data, offset)
        else:
            kind, _, file_offset, virtual, _, file_size, memory_size, alignment = struct.unpack_from(endian + "IIQQQQQQ", data, offset)
        if kind != 1:
            continue
        if file_size > memory_size or (file_size and file_offset + file_size > len(data)):
            raise ValueError("invalid ELF LOAD file range")
        if alignment > 1 and (alignment & (alignment - 1) or file_offset % alignment != virtual % alignment):
            raise ValueError("invalid ELF LOAD alignment")
        alignments.append(alignment)
    if not alignments:
        raise ValueError("ELF has no LOAD segments")
    abi = ABIS.get(machine)
    if abi is None or (machine in (3, 40)) != (elf_class == 1):
        raise ValueError("unknown or inconsistent ELF architecture")
    return {"elf_class": 32 if elf_class == 1 else 64, "byte_order": "little" if encoding == 1 else "big",
            "machine": machine, "abi": abi, "alignment": min(alignments), "load_alignments": alignments}


def aligns(data: bytes) -> list[int]:
    """Malformed or unrecognised libraries raise ValueError instead of being skipped."""
    return elf_info(data)["load_alignments"]


def is_so(name: str) -> bool:
    base = name.rsplit("/", 1)[-1]
    return base.endswith(".so") or ".so." in base


def _scan_archive(zf: zipfile.ZipFile, libraries: list[dict], errors: list[str], archive: str | None = None) -> None:
    archive_abi = next((abi for abi in ABIS.values() if archive and archive.endswith("-" + abi + ".imy")), None)
    for entry in zf.infolist():
        if not is_so(entry.filename):
            continue
        path = (archive + "!/" if archive else "") + entry.filename
        parts = entry.filename.split("/")
        packaged_abi = parts[1] if not archive and len(parts) > 2 and parts[0] == "lib" else archive_abi
        library = {"path": path, "source": "chaquopy" if archive else "apk", "archive": archive,
                   "packaged_abi": packaged_abi, "status": "incomplete"}
        try:
            library.update(elf_info(zf.read(entry)))
            if packaged_abi and packaged_abi != library["abi"]:
                raise ValueError("ELF architecture does not match packaged ABI " + packaged_abi)
            library["status"] = "native" if library["alignment"] >= PAGE_SIZE else "below_16kb"
        except (ValueError, OSError, RuntimeError, zipfile.BadZipFile, zlib.error) as exc:
            library["error"] = str(exc)
            errors.append(path + ": " + str(exc))
        libraries.append(library)


def _value(raw: str) -> str | int:
    raw = re.sub(r"^\(type\s+0x[\da-fA-F]+\)", "", raw.strip()).strip()
    quoted = re.match(r'"(?:\\.|[^"\\])*"', raw)
    if quoted:
        return json.loads(quoted[0])
    token = raw.split()[0] if raw else ""
    if re.fullmatch(r"(?:0x[\da-fA-F]+|\d+)", token):
        return int(token, 16 if token.startswith("0x") else 10)
    return token


def parse_manifest_dump(output: str) -> dict:
    """Read attributes in their element scopes from aapt or aapt2 xmltree output."""
    scopes: list[tuple[int, str]] = []
    attributes: dict[str, dict] = {}
    elements = set()
    for line in output.splitlines():
        element = re.match(r"^(\s*)E:\s+([\w-]+)\b", line)
        if element:
            indent, tag = len(element[1]), element[2]
            while scopes and scopes[-1][0] >= indent:
                scopes.pop()
            scopes.append((indent, tag))
            elements.add(tag)
            continue
        attribute = re.match(r"^\s*A:\s+(.+?)=(.*)$", line)
        if not attribute or not scopes:
            continue
        name = re.search(r"([\w-]+)(?:\(0x[\da-fA-F]+\))?$", attribute[1])
        if name:
            attributes.setdefault(scopes[-1][1], {})[name[1]] = _value(attribute[2])
    root, sdk, application = (attributes.get(tag, {}) for tag in ("manifest", "uses-sdk", "application"))
    if not {"manifest", "application"}.issubset(elements) or not isinstance(root.get("package"), str) or not root["package"]:
        raise ValueError("manifest dump has no readable manifest/package/application")
    min_sdk = sdk.get("minSdkVersion", 1)
    target_sdk = sdk.get("targetSdkVersion", min_sdk)
    if any(not isinstance(value, (int, str)) or value == "" or isinstance(value, int) and value < 1
           for value in (min_sdk, target_sdk)):
        raise ValueError("invalid manifest SDK version")
    raw = application.get("pageSizeCompat")
    # SDK attrs_manifest.xml: MANIFEST_OVERRIDE_ENABLED=32, MANIFEST_OVERRIDE_DISABLED=64.
    if raw in (32, "enabled", "true", 0xFFFFFFFF):
        compat = "enabled"
    elif raw in (64, "disabled", "false", 0):
        compat = "disabled"
    elif raw is None:
        compat = "missing"
    else:
        compat = "unknown"
    return {"package": root["package"], "version_code": root.get("versionCode"), "version_name": root.get("versionName"),
            "min_sdk": min_sdk, "target_sdk": target_sdk, "page_size_compat": compat, "page_size_compat_raw": raw}


def _run_tool(args: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)


def _manifest(apk: str) -> dict:
    failures = []
    for name in ("aapt2", "aapt"):
        executable = tool(name)
        if not executable:
            continue
        args = ([executable, "dump", "xmltree", "--file", "AndroidManifest.xml", apk] if name == "aapt2" else
                [executable, "dump", "xmltree", apk, "AndroidManifest.xml"])
        try:
            result = _run_tool(args)
            if result.returncode:
                raise ValueError("xmltree exited " + str(result.returncode))
            manifest = parse_manifest_dump(result.stdout)
            return {"status": "passed", "tool": executable, **manifest}
        except (OSError, subprocess.SubprocessError, ValueError) as exc:
            failures.append(name + ": " + str(exc))
    return {"status": "incomplete", "error": "; ".join(failures) or "aapt2/aapt not found in SDK build-tools"}


def _zip_alignment(apk: str) -> dict:
    executable = tool("zipalign")
    if not executable:
        return {"status": "incomplete", "error": "zipalign not found in SDK build-tools"}
    try:
        result = _run_tool([executable, "-c", "-P", "16", "4", apk])
        return {"status": "passed" if result.returncode == 0 else "failed", "tool": executable,
                "exit_code": result.returncode, "detail": (result.stdout + result.stderr).strip()[-2000:]}
    except (OSError, subprocess.SubprocessError) as exc:
        return {"status": "incomplete", "tool": executable, "error": str(exc)}


def _conclude(report: dict, strict: bool) -> dict:
    problems = report["problems"]
    incomplete = report["incomplete_reasons"]
    libraries = report["libraries"]
    bad = [library for library in libraries if library["status"] == "below_16kb"]
    report["below_16kb_libraries"] = [library["path"] for library in bad]
    report["abis"] = sorted({library["abi"] for library in libraries if "abi" in library})
    report["apk_lib_abis"] = sorted({library["packaged_abi"] for library in libraries
                                     if library["source"] == "apk" and library.get("packaged_abi")})
    if report["zip_alignment"]["status"] == "failed":
        problems.append("APK zip alignment failed")
    elif report["zip_alignment"]["status"] == "incomplete":
        incomplete.append(report["zip_alignment"]["error"])
    if report["manifest"]["status"] == "incomplete":
        incomplete.append(report["manifest"]["error"])
    else:
        compat = report["manifest"]["page_size_compat"]
        if compat == "unknown":
            incomplete.append("unknown manifest pageSizeCompat value")
        if bad and compat in ("disabled", "missing"):
            problems.append("libraries below 16 KB without explicitly enabled pageSizeCompat")
    own = [library["path"] for library in bad if library["source"] == "apk"]
    if own:
        problems.append("APK libraries outside Chaquopy archives below 16 KB: " + ", ".join(own))
    report["status"] = "incomplete" if incomplete else "unsupported" if problems else "compat" if bad else "native"
    report["strict"] = strict
    report["policy_passed"] = report["status"] in ("native", "compat") and not (strict and bad)
    report["policy_reasons"] = ["--strict rejects libraries below 16 KB"] if strict and bad else []
    return report


def inspect_apk(apk: str | Path, strict: bool = False) -> dict:
    apk = str(Path(apk).resolve())
    report = {"schema_version": 1, "apk": {"path": apk}, "manifest": {"status": "incomplete", "error": "manifest not inspected"},
              "zip_alignment": {"status": "incomplete", "error": "zip alignment not inspected"}, "libraries": [],
              "problems": [], "incomplete_reasons": [], "limitations": list(LIMITATIONS)}
    try:
        with open(apk, "rb") as handle:
            digest = hashlib.sha256()
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
        report["apk"].update(size_bytes=Path(apk).stat().st_size, sha256=digest.hexdigest())
        with zipfile.ZipFile(apk) as zf:
            _scan_archive(zf, report["libraries"], report["incomplete_reasons"])
            for name in zf.namelist():
                if name.startswith("assets/chaquopy/") and name.endswith(".imy"):
                    try:
                        with zipfile.ZipFile(io.BytesIO(zf.read(name))) as inner:
                            _scan_archive(inner, report["libraries"], report["incomplete_reasons"], name)
                    except (OSError, RuntimeError, zipfile.BadZipFile, zlib.error) as exc:
                        report["incomplete_reasons"].append(name + ": " + str(exc))
    except (OSError, RuntimeError, zipfile.BadZipFile, zlib.error) as exc:
        report["incomplete_reasons"].append("Cannot inspect APK: " + str(exc))
        return _conclude(report, strict)
    report["manifest"] = _manifest(apk)
    report["zip_alignment"] = _zip_alignment(apk)
    return _conclude(report, strict)


def print_report(report: dict) -> None:
    print("APK:", report["apk"]["path"])
    if "sha256" in report["apk"]:
        print("SHA-256:", report["apk"]["sha256"])
    manifest = report["manifest"]
    if manifest["status"] == "passed":
        print("Manifest: minSdk=%s targetSdk=%s pageSizeCompat=%s (raw=%r)" % (
            manifest["min_sdk"], manifest["target_sdk"], manifest["page_size_compat"], manifest["page_size_compat_raw"]))
    print("Actual ELF ABIs:", ", ".join(report["abis"]) or "none detected")
    print("ZIP alignment:", report["zip_alignment"]["status"])
    print("ELF LOAD alignment: %d libraries, %d below 16 KB" % (len(report["libraries"]), len(report["below_16kb_libraries"])))
    for library in report["libraries"]:
        if library["status"] == "below_16kb":
            print("  %d  %s" % (library["alignment"], library["path"]))
    labels = {"native": "NATIVE 16 KB ALIGNMENT", "compat": "COMPATIBILITY MODE REQUIRED",
              "unsupported": "NOT SUPPORTED BY STATIC CHECK", "incomplete": "CHECK INCOMPLETE"}
    print("STATIC RESULT:", labels[report["status"]])
    for reason in report["problems"] + report["incomplete_reasons"] + report["policy_reasons"]:
        print("  " + reason)
    print("Policy:", "PASS" if report["policy_passed"] else "FAIL")
    print("Device installation and runtime testing remain required.")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", help="APK to inspect")
    parser.add_argument("--strict", action="store_true", help="reject compatibility-mode dependencies")
    parser.add_argument("--json", dest="json_path", help="write the complete machine-readable report")
    args = parser.parse_args(argv)
    report = inspect_apk(args.apk, args.strict)
    print_report(report)
    if args.json_path:
        path = Path(args.json_path)
        if path.resolve() == Path(args.apk).resolve():
            print("Cannot overwrite the inspected APK with its JSON report", file=sys.stderr)
            return 2
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        except OSError as exc:
            print("Cannot write JSON report: " + str(exc), file=sys.stderr)
            return 2
    return 2 if report["status"] == "incomplete" else 0 if report["policy_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
