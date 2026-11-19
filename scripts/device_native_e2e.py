#!/usr/bin/env python3
"""Exercise the Python wheels with native code on a device or emulator (16 KB or 4 KB pages).

    adb -s emulator-5554 forward tcp:19860 tcp:9860
    python3 scripts/device_native_e2e.py http://127.0.0.1:19860

numpy (core, linalg + OpenBLAS + libgfortran, fft, random), OpenCV (codecs, filters, template matching,
contours), Pillow (_imaging, _imagingft/FreeType, _imagingmath, _imagingmorph) and the app's own image helpers
(xscript.android.image) and built-in OCR run in one disposable project. OCR uses a synthetic image,
without screen-capture permission. Exit is non-zero if a check fails or cannot be completed.
The Python page size is reported independently of the emulator kernel page size; neither proves
all APK libraries are natively aligned. Timing is informational: host time includes HTTP and log polling.
"""
import argparse
import base64
import json
import os
from pathlib import Path
import time
import urllib.request
from uuid import uuid4

import devauth  # scripts/devauth.py: pairing code (XSCRIPT_TOKEN or adb)

OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

SCRIPT = r'''
import json, os, time, mmap
checks = {}
script_started = time.monotonic()

def check(name, fn):
    t = time.monotonic()
    try:
        r = fn()
        checks[name] = {"ok": r is not False, "ms": int((time.monotonic() - t) * 1000), "detail": None if r in (True, None) else str(r)[:120]}
    except Exception as e:
        checks[name] = {"ok": False, "ms": int((time.monotonic() - t) * 1000), "detail": (type(e).__name__ + ": " + str(e))[:200]}

def emit_result():
    print(RESULT_TAG + json.dumps({"page_size": mmap.PAGESIZE, "checks": checks,
          "script_ms": round((time.monotonic() - script_started) * 1000)}), flush=True)

imports_started = time.monotonic()
try:
    import numpy as np
    import cv2
    from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops, ImageMorph
except Exception as error:
    checks["native library imports"] = {"ok": False, "detail": (type(error).__name__ + ": " + str(error))[:200]}
    emit_result()
    raise
else:
    checks["native library imports"] = {"ok": True, "ms": round((time.monotonic() - imports_started) * 1000)}

def np_core():
    a = np.arange(12, dtype=np.float64).reshape(3, 4)
    assert (a @ a.T).trace() == 506.0
    assert np.sort(np.array([3, 1, 2])).tolist() == [1, 2, 3]
    assert np.isclose(np.sin(np.pi / 6), 0.5)
check("numpy core", np_core)

def np_linalg():
    m = np.array([[4.0, 1.0], [2.0, 3.0]])
    w = np.sort(np.linalg.eigvals(m))
    assert np.allclose(w, [2.0, 5.0]), w
    assert np.allclose(np.linalg.inv(m) @ m, np.eye(2))
    big = np.random.RandomState(1).rand(200, 200)
    assert np.linalg.norm(big @ np.linalg.inv(big) - np.eye(200)) < 1e-6      # OpenBLAS
check("numpy linalg (OpenBLAS + libgfortran)", np_linalg)

def np_fft():
    x = np.sin(2 * np.pi * 5 * np.arange(64) / 64)
    assert int(np.argmax(np.abs(np.fft.rfft(x)))) == 5
check("numpy fft", np_fft)

def np_random():
    g = np.random.default_rng(7)
    assert g.integers(0, 10, 5).shape == (5,)
    assert np.random.RandomState(3).randint(0, 100) == 24
check("numpy random", np_random)

def cv_codec():
    img = np.zeros((40, 60, 3), np.uint8); img[10:30, 20:40] = (0, 200, 255)
    ok, buf = cv2.imencode(".png", img); assert ok
    back = cv2.imdecode(buf, cv2.IMREAD_COLOR); assert (back == img).all()
    ok, jb = cv2.imencode(".jpg", img); assert ok and cv2.imdecode(jb, 1).shape == img.shape
check("cv2 png/jpeg codecs", cv_codec)

def cv_filters():
    img = np.zeros((50, 50), np.uint8); img[20:30, 20:30] = 255
    assert cv2.GaussianBlur(img, (5, 5), 0)[25, 25] > 200
    assert cv2.resize(img, (25, 25)).shape == (25, 25)
    cs, _ = cv2.findContours(img, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    assert len(cs) == 1 and cv2.contourArea(cs[0]) > 60
check("cv2 filters + contours", cv_filters)

def cv_template():
    rng = np.random.RandomState(5)
    scene = rng.randint(0, 255, (120, 160), np.uint8)
    tpl = scene[40:70, 60:100].copy()
    r = cv2.matchTemplate(scene, tpl, cv2.TM_CCOEFF_NORMED)
    _, mx, _, loc = cv2.minMaxLoc(r)
    assert mx > 0.99 and loc == (60, 40), (mx, loc)
check("cv2 matchTemplate", cv_template)

def pil_basic():
    im = Image.new("RGB", (80, 40), "white")
    ImageDraw.Draw(im).rectangle([10, 10, 30, 30], fill=(255, 0, 0))
    assert im.getpixel((20, 20)) == (255, 0, 0)
    assert im.filter(ImageFilter.GaussianBlur(2)).size == (80, 40)
    assert ImageChops.invert(im).getpixel((0, 0)) == (0, 0, 0)
    assert Image.fromarray(np.asarray(im)).tobytes() == im.tobytes()
check("PIL _imaging, filters, numpy interop", pil_basic)

def system_font_path():
    for p in ("/system/fonts/Roboto-Regular.ttf", "/system/fonts/RobotoStatic-Regular.ttf",
              "/system/fonts/DroidSans.ttf", "/system/fonts/NotoSansCJK-Regular.ttc"):
        if os.path.isfile(p):
            return p
    raise RuntimeError("no system font")

def pil_font():
    path = system_font_path()
    f = ImageFont.truetype(path, 28)
    im = Image.new("L", (200, 50), 255)
    ImageDraw.Draw(im).text((5, 5), "Hello 123", font=f, fill=0)
    assert np.asarray(im).min() < 100          # FreeType drew dark pixels
    return os.path.basename(path)
check("PIL _imagingft / FreeType text", pil_font)

def pil_morph():
    im = Image.new("L", (20, 20), 0); im.paste(255, (5, 5, 15, 15))
    op = ImageMorph.MorphOp(op_name="erosion4")
    n, out = op.apply(im)
    assert n > 0
check("PIL _imagingmorph", pil_morph)

def app_image():
    from xscript.android import image as xi
    names = [n for n in dir(xi) if not n.startswith("_")]
    assert names
    return "%d names" % len(names)
check("xscript.android.image imports", app_image)

def built_in_ocr():
    from xscript.android import screen
    im = Image.new("RGB", (600, 160), "white")
    font = ImageFont.truetype(system_font_path(), 58)
    ImageDraw.Draw(im).text((24, 30), "HELLO 123", font=font, fill="black")
    text = " ".join(line.text for line in screen.ocr(image=im, engine="mlkit"))
    assert "HELLO123" in "".join(text.upper().split()), text
check("ML Kit OCR (synthetic image)", built_in_ocr)

emit_result()
'''


def api(base, method, path, body=None):
    req = urllib.request.Request(
        base + path, method=method, data=None if body is None else json.dumps(body).encode(),
        headers=devauth.headers(base, {"Content-Type": "application/json"}),
    )
    with OPENER.open(req, timeout=15) as response:
        return json.load(response)


def read_result(call, since, tag, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        logs = call("GET", f"/logs?since={since}")
        for entry in logs.get("entries", []):
            line = entry["line"]
            if line.startswith(tag):
                return json.loads(line[len(tag):])
        since = logs["next"]
        time.sleep(1)
    raise RuntimeError("probe produced no result (see the device's run log)")


def require_idle(call):
    if call("GET", "/status").get("running"):
        raise RuntimeError("another project is already running; stop it or use a disposable emulator")


def probe(call, timeout=120, *, expected_app=None):
    # Correlate the log entry and clean up only a project we successfully created.
    name = "_native_e2e_" + uuid4().hex[:12]
    path = "/projects/" + name
    tag = f"NATIVE_RESULT {name} "
    if expected_app is not None and call("GET", "/status").get("app_id") != expected_app:
        raise RuntimeError("the connected HTTP service did not report the expected app ID")
    require_idle(call)
    created = call("POST", path, {})
    if created.get("ok") is not True or created.get("project") != name:
        raise RuntimeError("device did not confirm creation of the probe project")
    try:
        source = (f"RESULT_TAG = {tag!r}\n" + SCRIPT).encode()
        uploaded = call("PUT", path + "/files", {"files": [
            {"path": "__init__.py", "encoding": "base64", "content": base64.b64encode(source).decode()},
        ]})
        if uploaded.get("ok") is not True:
            raise RuntimeError("device did not confirm upload of the probe project")
        since = call("GET", "/logs?since=0")["next"]
        require_idle(call)
        launched_at = time.monotonic()
        started = call("POST", path + "/run", {})
        if started.get("running") is not True or started.get("project") != name:
            raise RuntimeError("device did not confirm startup of the probe project")
        result = read_result(call, since, tag, timeout)
        checks = result.get("checks") if isinstance(result, dict) else None
        if not isinstance(checks, dict) or not checks or not all(
            isinstance(item, dict) and type(item.get("ok")) is bool for item in checks.values()
        ) or result.get("page_size") not in (4096, 16384):
            raise RuntimeError("device returned invalid native probe results")
        result["host_run_to_log_ms"] = round((time.monotonic() - launched_at) * 1000)
        return result
    finally:
        if call("DELETE", path).get("ok") is not True:
            raise RuntimeError("device did not confirm removal of the probe project")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", default="http://127.0.0.1:9860")
    parser.add_argument("--json", type=Path, help="save machine-readable checks (also on failure)")
    parser.add_argument("--expect-page-size", type=int, choices=(4096, 16384),
                        help="fail if the Python runtime reports a different page size")
    parser.add_argument("--expect-app-id", help="refuse to create a project in another installed app")
    args = parser.parse_args(argv)
    base = args.url.rstrip("/")
    os.environ.setdefault("no_proxy", "127.0.0.1,localhost")
    report = {"passed": False}
    try:
        result = probe(lambda *params: api(base, *params), expected_app=args.expect_app_id)
        checks = {name: {**item, "detail": devauth.mask(item.get("detail") or "")}
                  for name, item in result["checks"].items()}
        report.update(page_size=result["page_size"], checks=checks, passed=all(item["ok"] for item in checks.values()))
        for metric in ("script_ms", "host_run_to_log_ms"):
            value = result.get(metric)
            if type(value) is int and value >= 0:
                report[metric] = value
                print(f"{metric}: {value}")
        if args.expect_page_size is not None and report["page_size"] != args.expect_page_size:
            report.update(passed=False, error=f"Expected Python page size {args.expect_page_size}, got {report['page_size']}")
            print("FAIL:", report["error"])
        print(f"Page size reported by Python: {report['page_size']} bytes")
        for name, item in checks.items():
            print(f"{'PASS' if item['ok'] else 'FAIL'} {name}: {item['detail']}")
    except (OSError, ValueError, RuntimeError, KeyError) as error:
        report["error"] = devauth.mask(str(error))
        print("FAIL:", report["error"])
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
