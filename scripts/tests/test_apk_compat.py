"""Compatibility conclusions must distinguish verified static evidence from missing checks."""
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import check_16kb as c
import audit_android_wheels as wheels


def elf(bits=64, alignment=16384, endian="<", machine=None):
    machine = machine if machine is not None else 183 if bits == 64 else 40
    header, program = (64, 56) if bits == 64 else (52, 32)
    data = bytearray(header + program)
    data[:7] = b"\x7fELF" + bytes((2 if bits == 64 else 1, 1 if endian == "<" else 2, 1))
    struct.pack_into(endian + "HHI", data, 16, 3, machine, 1)
    if bits == 64:
        struct.pack_into(endian + "Q", data, 32, header)
        struct.pack_into(endian + "HHH", data, 52, header, program, 1)
        struct.pack_into(endian + "IIQQQQQQ", data, header, 1, 5, 0, 0, 0, len(data), len(data), alignment)
    else:
        struct.pack_into(endian + "I", data, 28, header)
        struct.pack_into(endian + "HHH", data, 40, header, program, 1)
        struct.pack_into(endian + "IIIIIIII", data, header, 1, 0, 0, 0, len(data), len(data), 5, alignment)
    return bytes(data)


def manifest(value="32", legacy=False):
    value = "" if value is None else "      A: android:pageSizeCompat(0x010106ab)=" + value + "\n"
    return ("E: manifest (line=1)\n"
            "  A: package=\"com.example.test\" (Raw: \"com.example.test\")\n"
            "  A: android:versionCode(0x0101021b)=12\n"
            "  E: uses-sdk (line=2)\n"
            "    A: android:minSdkVersion(0x0101020c)=" + ("(type 0x10)0x1a" if legacy else "26") + "\n"
            "    A: android:targetSdkVersion(0x01010270)=" + ("(type 0x10)0x22" if legacy else "34") + "\n"
            "  E: application (line=3)\n" + value)


def archive(entries):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as zf:
        for path, data in entries.items():
            zf.writestr(path, data)
    return out.getvalue()


class ElfTest(unittest.TestCase):
    def test_32_and_64_bit_headers_and_both_byte_orders(self):
        for bits in (32, 64):
            for order in ("<", ">"):
                with self.subTest(bits=bits, order=order):
                    info = c.elf_info(elf(bits=bits, alignment=4096, endian=order))
                    self.assertEqual(info["elf_class"], bits)
                    self.assertEqual(info["load_alignments"], [4096])
                    self.assertEqual(info["abi"], "arm64-v8a" if bits == 64 else "armeabi-v7a")

    def test_short_and_non_elf_files_are_not_silently_skipped(self):
        for data in (b"", b"not a .so", b"\x7fELF", elf()[:40], elf()[:-1]):
            with self.subTest(size=len(data)), self.assertRaises(ValueError):
                c.elf_info(data)

    def test_invalid_program_offsets_sizes_and_load_ranges(self):
        for offset, fmt, value in ((32, "Q", 9999), (54, "H", 1), (56, "H", 0),
                                   (56, "H", 0xFFFF), (64 + 32, "Q", 9999), (64 + 48, "Q", 12345)):
            data = bytearray(elf())
            struct.pack_into("<" + fmt, data, offset, value)
            with self.subTest(offset=offset, value=value), self.assertRaises(ValueError):
                c.elf_info(data)

    def test_no_load_and_unknown_or_inconsistent_architectures_are_incomplete(self):
        no_load = bytearray(elf())
        struct.pack_into("<I", no_load, 64, 2)
        for data in (no_load, elf(machine=999), elf(bits=32, machine=183), elf(bits=64, machine=40)):
            with self.assertRaises(ValueError):
                c.elf_info(data)


class WheelAuditTest(unittest.TestCase):
    def test_candidate_results_and_hash(self):
        with tempfile.TemporaryDirectory() as folder, contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            root = Path(folder)
            report = root / "audit.json"
            cases = [
                ("arm64_v8a", elf(), 0),
                ("x86_64", elf(machine=62, alignment=4096), 1),
                ("x86_64", elf(), 2),
                ("arm64_v8a", b"invalid ELF", 2),
                ("x86_64.android_26_x86_64", elf(machine=62), 2),
            ]
            for platform, data, code in cases:
                with self.subTest(platform=platform, code=code):
                    wheel = root / f"example-1-cp310-cp310-android_26_{platform}.whl"
                    payload = archive({"pkg/libcheck.so.1": data})
                    wheel.write_bytes(payload)
                    self.assertEqual(wheels.main([str(wheel), "--json", str(report)]), code)
                    evidence = json.loads(report.read_text(encoding="utf-8"))["wheels"][0]
                    if code != 2:
                        self.assertEqual(evidence["sha256"], hashlib.sha256(payload).hexdigest())
                        self.assertEqual(evidence["below_16kb"], ["pkg/libcheck.so.1"] if code else [])
                    else:
                        self.assertTrue(evidence["errors"])


class BaselineWheelCoverageTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.baseline = self.root / "baseline.json"
        self.output = self.root / "output.json"
        self.member = "pkg/libcheck.so.1"

    def write_baseline(self, *, both=True, shared=False, extra=None):
        entries = {"lib/arm64-v8a/libapp.so": elf()}
        if not shared:
            entries["assets/chaquopy/requirements-arm64-v8a.imy"] = archive({self.member: elf(alignment=4096)})
        if both:
            entries["lib/x86_64/libapp.so"] = elf(machine=62)
            name = "common" if shared else "x86_64"
            entries[f"assets/chaquopy/requirements-{name}.imy"] = archive({self.member: elf(machine=62, alignment=4096)})
        entries.update(extra or {})
        apk = self.root / "app.apk"
        apk.write_bytes(archive(entries))
        with (mock.patch.object(c, "_manifest", return_value={"status": "passed", "page_size_compat": "enabled"}),
              mock.patch.object(c, "_zip_alignment", return_value={"status": "passed"})):
            self.baseline.write_text(json.dumps(c.inspect_apk(apk)), encoding="utf-8")

    def wheel(self, platform, machine, *, name="example", member=None, alignment=16384):
        wheel = self.root / f"{name}-1-cp310-cp310-android_26_{platform}.whl"
        wheel.write_bytes(archive({member or self.member: elf(machine=machine, alignment=alignment)}))
        return wheel

    def audit(self, *candidates):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            code = wheels.main([*map(str, candidates), "--baseline-apk-report", str(self.baseline), "--json", str(self.output)])
        return code, json.loads(self.output.read_text(encoding="utf-8"))["baseline_coverage"]

    def test_rejects_single_aligned_wheel_and_accepts_both_exact_matches(self):
        self.write_baseline()
        arm = self.wheel("arm64_v8a", 183)
        code, evidence = self.audit(arm)
        self.assertEqual(code, 1)
        self.assertFalse(evidence["passed"])
        self.assertEqual({g["abi"]: g["status"] for g in evidence["gaps"]}, {"arm64-v8a": "covered", "x86_64": "missing"})
        x86 = self.wheel("x86_64", 62)
        code, evidence = self.audit(arm, x86)
        self.assertEqual(code, 0)
        self.assertTrue(evidence["passed"])
        self.assertEqual(evidence["apk_sha256"], hashlib.sha256((self.root / "app.apk").read_bytes()).hexdigest())

    def test_shared_archive_uses_elf_abi_and_matches_full_path(self):
        self.write_baseline(shared=True)
        x86 = self.wheel("x86_64", 62, member="other/libcheck.so.1")
        arm = self.wheel("arm64_v8a", 183)
        code, evidence = self.audit(arm, x86)
        self.assertEqual(code, 1)
        self.assertEqual([(g["abi"], g["status"]) for g in evidence["gaps"]], [("x86_64", "missing")])
        self.assertEqual(self.audit(self.wheel("x86_64", 62))[0], 0)

    def test_classifies_unaligned_ambiguous_and_non_wheel_gaps(self):
        self.write_baseline(extra={"lib/arm64-v8a/libapp.so": elf(alignment=4096)})
        first = self.wheel("arm64_v8a", 183)
        second = self.wheel("arm64_v8a", 183, name="second")
        x86 = self.wheel("x86_64", 62, alignment=4096)
        code, evidence = self.audit(first, second, x86)
        self.assertEqual(code, 1)
        self.assertEqual({g["status"] for g in evidence["gaps"]}, {"not-wheel-managed", "ambiguous", "still-unaligned"})

    def test_incomplete_baseline_blocks_even_an_aligned_wheel(self):
        wheel = self.wheel("arm64_v8a", 183)
        self.write_baseline(both=False)
        code, evidence = self.audit(wheel)
        self.assertEqual(code, 2)
        self.assertIn("must contain arm64-v8a and x86_64", evidence["error"])
        self.write_baseline()
        broken = json.loads(self.baseline.read_text(encoding="utf-8"))
        broken["below_16kb_libraries"] = []
        self.baseline.write_text(json.dumps(broken), encoding="utf-8")
        self.assertEqual(self.audit(wheel)[0], 2)

    def test_no_report_can_overwrite_the_baseline(self):
        self.write_baseline()
        wheel = self.wheel("arm64_v8a", 183)
        before = self.baseline.read_bytes()
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
            wheels.main([str(wheel), "--baseline-apk-report", str(self.baseline), "--json", str(self.baseline)])
        self.assertEqual(error.exception.code, 2)
        self.assertEqual(self.baseline.read_bytes(), before)


class ManifestTest(unittest.TestCase):
    def test_actual_aapt_and_aapt2_enum_formats(self):
        for value in ("32", "0x20", "(type 0x10)0x20", '"enabled"', "true", "(type 0x12)0xffffffff"):
            with self.subTest(value=value):
                result = c.parse_manifest_dump(manifest(value, legacy=True))
                self.assertEqual(result["page_size_compat"], "enabled")
                self.assertEqual((result["min_sdk"], result["target_sdk"]), (26, 34))

    def test_disabled_missing_and_unknown_are_distinct(self):
        for value, expected in (("64", "disabled"), ("(type 0x10)0x40", "disabled"),
                                ('"disabled"', "disabled"), ("false", "disabled"), ("0", "disabled"),
                                (None, "missing"), ("17", "unknown")):
            with self.subTest(value=value):
                self.assertEqual(c.parse_manifest_dump(manifest(value))["page_size_compat"], expected)

    def test_attribute_on_an_activity_does_not_enable_application_compatibility(self):
        output = manifest(None) + "    E: activity (line=4)\n      A: android:pageSizeCompat(0x010106ab)=32\n"
        self.assertEqual(c.parse_manifest_dump(output)["page_size_compat"], "missing")

    def test_sdk_defaults_follow_android_rules_and_bad_dump_is_rejected(self):
        result = c.parse_manifest_dump('E: manifest\n  A: package="com.test"\n  E: application\n')
        self.assertEqual((result["min_sdk"], result["target_sdk"]), (1, 1))
        for output in ("", "invalid APK", "E: manifest\n  A: package=\n", 'E: manifest\n  A: package="com.test"\n',
                       manifest().replace("=26", "=0")):
            with self.assertRaises(ValueError):
                c.parse_manifest_dump(output)


class ReportTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.apk = self.root / "test.apk"

    def make_apk(self, extra=None, embedded=None):
        entries = {"AndroidManifest.xml": b"binary xml placeholder", "lib/arm64-v8a/libtest.so": elf()}
        entries.update(extra or {})
        if embedded is not None:
            entries["assets/chaquopy/requirements-arm64-v8a.imy"] = archive(embedded)
        self.apk.write_bytes(archive(entries))

    def inspect(self, compat="32", strict=False, zip_code=0):
        def run(args):
            return subprocess.CompletedProcess(args, zip_code if args[0] == "zipalign" else 0,
                                               "" if args[0] == "zipalign" else manifest(compat), "")
        with mock.patch.object(c, "tool", side_effect=lambda name: name), mock.patch.object(c, "_run_tool", side_effect=run):
            return c.inspect_apk(self.apk, strict)

    def test_native_result_contains_apk_identity_and_actual_abis(self):
        self.make_apk()
        result = self.inspect(compat=None)
        self.assertEqual(result["status"], "native")
        self.assertTrue(result["policy_passed"])
        self.assertEqual(result["apk"]["sha256"], hashlib.sha256(self.apk.read_bytes()).hexdigest())
        self.assertEqual(result["abis"], ["arm64-v8a"])
        self.assertEqual(result["apk_lib_abis"], ["arm64-v8a"])
        self.assertTrue(result["limitations"])

    def test_embedded_4kb_library_requires_explicit_compat_and_strict_rejects_it(self):
        self.make_apk(embedded={"cv2/cv2.so": elf(alignment=4096)})
        normal = self.inspect()
        self.assertEqual(normal["status"], "compat")
        self.assertTrue(normal["policy_passed"])
        self.assertEqual(normal["libraries"][1]["source"], "chaquopy")
        self.assertEqual(normal["libraries"][1]["packaged_abi"], "arm64-v8a")
        self.assertEqual(len(normal["below_16kb_libraries"]), 1)
        strict = self.inspect(strict=True)
        self.assertEqual(strict["status"], "compat")
        self.assertFalse(strict["policy_passed"])
        for compat in (None, "false", "64"):
            with self.subTest(compat=compat):
                self.assertEqual(self.inspect(compat)["status"], "unsupported")

    def test_top_level_4kb_library_is_rejected_even_with_compat_enabled(self):
        self.make_apk(extra={"lib/arm64-v8a/libtest.so": elf(alignment=4096)})
        result = self.inspect()
        self.assertEqual(result["status"], "unsupported")
        self.assertFalse(result["policy_passed"])

    def test_corrupt_embedded_archive_or_unknown_so_makes_report_incomplete(self):
        for extra in ({"lib/arm64-v8a/libunknown.so": b"unknown binary"},
                      {"assets/chaquopy/requirements-arm64-v8a.imy": b"corrupt zip"}):
            with self.subTest(extra=next(iter(extra))):
                self.make_apk(extra=extra)
                result = self.inspect()
                self.assertEqual(result["status"], "incomplete")
                self.assertTrue(result["incomplete_reasons"])

    def test_abi_directory_mismatch_and_unknown_manifest_enum_are_incomplete(self):
        self.make_apk(extra={"lib/x86_64/libwrong.so": elf()})
        self.assertEqual(self.inspect()["status"], "incomplete")
        self.make_apk()
        self.assertEqual(self.inspect(compat="123")["status"], "incomplete")

    def test_missing_tool_and_failed_tool_never_produce_a_pass(self):
        self.make_apk()
        with mock.patch.object(c, "tool", return_value=None):
            result = c.inspect_apk(self.apk)
        self.assertEqual(result["status"], "incomplete")
        self.assertFalse(result["policy_passed"])
        self.assertEqual(self.inspect(zip_code=1)["status"], "unsupported")
        with mock.patch.object(c, "tool", return_value="tool"), mock.patch.object(c, "_run_tool", side_effect=OSError("cannot execute")):
            self.assertEqual(c.inspect_apk(self.apk)["status"], "incomplete")

    def test_numeric_build_tool_order_prefers_release_over_preview(self):
        executable = "aapt2.exe" if os.name == "nt" else "aapt2"
        for version in ("9.0.0", "10.0.0", "10.0.0-rc2", "10.0.0-rc10"):
            file = self.root / "build-tools" / version / executable
            file.parent.mkdir(parents=True)
            file.touch()
        with mock.patch.object(c, "SDK", str(self.root)):
            self.assertEqual(Path(c.tool("aapt2")).parent.name, "10.0.0")

    def test_cli_writes_json_and_exit_codes_reflect_static_policy(self):
        self.make_apk(embedded={"cv2/cv2.so": elf(alignment=4096)})
        output = self.root / "reports" / "compat.json"
        for strict, expected in ((False, 0), (True, 1)):
            report = self.inspect(strict=strict)
            with mock.patch.object(c, "inspect_apk", return_value=report), contextlib.redirect_stdout(io.StringIO()):
                args = [str(self.apk), "--json", str(output)] + (["--strict"] if strict else [])
                self.assertEqual(c.main(args), expected)
            self.assertEqual(json.loads(output.read_text(encoding="utf-8"))["policy_passed"], not strict)

    def test_cli_subprocess_missing_tools_is_incomplete_and_still_exports_report(self):
        self.make_apk()
        output = self.root / "report.json"
        env = dict(os.environ, ANDROID_HOME=str(self.root / "no-sdk"))
        result = subprocess.run([sys.executable, c.__file__, str(self.apk), "--json", str(output)],
                                env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        report = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(report["status"], "incomplete")
        self.assertIn("CHECK INCOMPLETE", result.stdout)
        self.assertNotIn("16 KB READY", result.stdout)

    def test_missing_or_invalid_apk_has_an_incomplete_report(self):
        for content in (None, b"not a ZIP"):
            if content is not None:
                self.apk.write_bytes(content)
            result = c.inspect_apk(self.apk)
            self.assertEqual(result["status"], "incomplete")
            self.assertFalse(result["policy_passed"])


if __name__ == "__main__":
    unittest.main()
