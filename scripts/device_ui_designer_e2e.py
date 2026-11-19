#!/usr/bin/env python3
"""UI designer output on a real emulator/phone: the generated res/ui/<name>.html + ui_<name>.py show a form and
return the filled values.

usage: scripts/device_ui_designer_e2e.py SERIAL DEVICE_URL      e.g. emulator-5554 http://127.0.0.1:19861
(needs `adb forward tcp:19861 tcp:9860`; the app answering there is the one tested, e.g. com.xscript.app.perf).

Generates the files with the designers' shared generator (android/app/src/main/assets/tools/ui-form.js, used by
both the VS Code extension and the Web IDE; needs node), for a form that uses every control kind. Uploads them as project `_ui_e2e`, runs it, fills
the form through uiautomator (text, password, textarea, number, checkbox, select, radio), taps the submit button and
checks the dict the script prints. A second run taps cancel and expects None. A third passes values to show() and
checks the form comes up pre-filled. XS_SHOTS=dir keeps screenshots.
Only creates and deletes its own project; never installs, uninstalls or clears data.
"""
import base64, html, json, os, re, subprocess, sys, time, urllib.request
import xml.etree.ElementTree as ET
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import devauth  # noqa: E402  scripts/devauth.py: pairing code (XSCRIPT_TOKEN or adb), never printed

SERIAL, BASE = sys.argv[1], sys.argv[2].rstrip("/")
ADB = os.path.expanduser("~/Library/Android/sdk/platform-tools/adb")
if not os.path.exists(ADB):
    ADB = "adb"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.environ.get("XS_SHOTS", "")
PROJECT = "_ui_e2e"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
fails, passes = [], []

SPEC = {
    "version": 1, "title": "E2E 设置", "submit": "开始", "cancel": "取消", "width": "90vw", "height": "85vh",
    "fields": [
        {"kind": "label", "id": "note1", "label": "UI designer e2e"},
        {"kind": "text", "id": "name", "label": "Name", "default": "abc"},
        {"kind": "password", "id": "secret", "label": "Secret", "default": ""},
        {"kind": "number", "id": "count", "label": "Count", "default": 3, "min": 0, "max": 99},
        {"kind": "checkbox", "id": "fast", "label": "Fast mode", "default": False},
        {"kind": "select", "id": "mode", "label": "Mode", "options": ["easy", "hard"], "default": "easy"},
        {"kind": "radio", "id": "side", "label": "Side", "options": ["left", "right"], "default": "left"},
        {"kind": "textarea", "id": "memo", "label": "Memo", "default": ""},
    ],
}
MAIN = '''import json
from ui_e2e_form import show
print("UI_E2E start", flush=True)
v = show(%s)
print("UI_E2E_RESULT " + json.dumps(v, ensure_ascii=False, sort_keys=True), flush=True)
'''


def generate():
    js = ("const m = require(process.argv[1]); const s = m.parseSpec(process.argv[2]); const e = m.validateSpec(s);"
          " if (e.length) throw new Error(e.join('; ')); process.stdout.write(JSON.stringify(m.outputs(s, 'e2e_form')));")
    r = subprocess.run(["node", "-e", js, os.path.join(ROOT, "android/app/src/main/assets/tools/ui-form.js"),
                        json.dumps(SPEC)], capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def adb(*a, out=False):
    r = subprocess.run([ADB, "-s", SERIAL, *a], capture_output=True, check=True, timeout=30)
    return r.stdout.decode("utf-8", "replace") if out else None


def api(method, path, body=None):
    req = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers=devauth.headers(BASE, {"Content-Type": "application/json"}))
    with OPENER.open(req, timeout=30) as r:
        return json.load(r)


def check(ok, name, detail=""):
    (passes if ok else fails).append(name)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok or not detail else "  -- " + devauth.mask(detail)[:300]), flush=True)
    return ok


def wait(pred, secs=15, step=0.5):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = pred()
            if v:
                return v
        except Exception:
            pass
        time.sleep(step)
    return None


def shot(name):
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        with open(os.path.join(SHOTS, name + ".png"), "wb") as f:
            f.write(subprocess.run([ADB, "-s", SERIAL, "exec-out", "screencap", "-p"], capture_output=True).stdout)


def nodes():
    x = ""
    for _ in range(3):
        adb("shell", "uiautomator", "dump", "--windows", "/sdcard/ui-e2e.xml")
        x = adb("shell", "cat", "/sdcard/ui-e2e.xml", out=True)
        if "<node" in x:
            break
    tree = ET.fromstring(x)
    # Read the actual form WebView, excluding the app underneath and the soft keyboard.
    webviews = [n for n in tree.iter("node") if n.get("class") == "android.webkit.WebView" and
                any(c.get("resource-id") == "xs_form" for c in n.iter("node"))]
    source = list(webviews[-1].iter("node")) if webviews else list(tree.iter("node"))
    res = []
    for n in source:
        try:
            g = lambda k: n.get(k, "")  # noqa: E731
            b = list(map(int, re.fullmatch(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", g("bounds")).groups()))
            res.append({"text": g("text"), "desc": g("content-desc"), "cls": g("class"), "res": g("resource-id"),
                        "checked": g("checked") == "true", "selected": g("selected") == "true",
                        "scrollable": g("scrollable") == "true", "enabled": g("enabled") != "false",
                        "at": ((b[0] + b[2]) // 2, (b[1] + b[3]) // 2), "b": b})
        except AttributeError:
            continue
    return res


def find(ns, pred):
    return next((n for n in ns if pred(n)), None)


def tap(n):
    if n is None:
        raise AssertionError("the requested visible control was not found")
    adb("shell", "input", "tap", str(n["at"][0]), str(n["at"][1]))
    time.sleep(0.6)


def logs_text():
    return "".join(entry.get("line", "") for entry in api("GET", "/logs").get("entries", []))


def result_after(mark):
    t = logs_text()
    i = t.rfind(mark)
    if i < 0:
        return None
    m = re.search(r"UI_E2E_RESULT (null|\{[^\n]*\})", t[i:])
    return m and m.group(1)


def hide_keyboard():
    state = adb("shell", "dumpsys", "input_method", out=True)
    if "mInputShown=true" in state or "mIsInputViewShown=true" in state:
        adb("shell", "input", "keyevent", "KEYCODE_BACK")
        time.sleep(0.4)


def reveal(select, max_swipes=10):
    """Find a visible control, scrolling only inside the observed form WebView bounds."""
    hide_keyboard()
    for direction in (1, -1):
        previous = None
        for _ in range(max_swipes + 1):
            ns = nodes()
            target = select(ns)
            if target and target["enabled"] and target["b"][2] > target["b"][0] and target["b"][3] - target["b"][1] >= 16:
                return target
            web = find(ns, lambda n: n["cls"] == "android.webkit.WebView" and n["scrollable"])
            if web is None:
                return None
            signature = [(n["res"], n["text"], n["b"]) for n in ns]
            if signature == previous:
                break
            previous = signature
            left, top, right, bottom = web["b"]
            x = right - max(8, (right - left) // 25)
            low, high = top + (bottom - top) * 4 // 5, top + (bottom - top) // 5
            start, end = (low, high) if direction == 1 else (high, low)
            adb("shell", "input", "swipe", str(x), str(start), str(x), str(end), "350")
            time.sleep(0.4)
    return None


def need_control(select, name):
    target = reveal(select)
    if not check(target is not None, name):
        shot("ui-e2e-missing-control")
        raise AssertionError(name)
    return target


def type_into(n, text):
    tap(n)
    adb("shell", "input", "keyevent", "KEYCODE_MOVE_END")
    for _ in range(12):
        adb("shell", "input", "keyevent", "KEYCODE_DEL")
    adb("shell", "input", "text", text)
    time.sleep(0.4)
    hide_keyboard()


def run(values_literal):
    mark = "run-%d" % time.time_ns()
    source = (MAIN % values_literal).replace("UI_E2E start", "UI_E2E start " + mark)
    api("PUT", "/projects/%s/files" % PROJECT, {"files": [
        {"path": "__init__.py", "encoding": "base64", "content": base64.b64encode(source.encode()).decode()}]})
    devauth.wait_idle(BASE)
    api("POST", "/projects/%s/run" % PROJECT, {})
    return mark


def form_up():
    ns = nodes()
    # Small screens cannot expose the title and the bottom action buttons at once.
    return ns if find(ns, lambda n: n["res"] == "xs_form") and find(ns, lambda n: n["cls"] == "android.webkit.WebView") else None


def field(ns, label, cls="EditText"):
    """The input that follows its <label> in the accessibility tree."""
    key = next(("f_" + f["id"] for f in SPEC["fields"] if f["label"] == label), None)
    by_id = find(ns, lambda n: n["res"] == key and cls in n["cls"])
    if by_id is not None:
        return by_id
    idx = next((i for i, n in enumerate(ns) if n["text"] == label), None)
    if idx is None:
        return None
    return next((n for n in ns[idx + 1:] if cls in n["cls"]), None)


def main():
    files = generate()
    if not check(set(files) == {"res/ui/e2e_form.html", "ui_e2e_form.py"}, "generator wrote the html and the module", list(files)):
        raise AssertionError("unexpected generator outputs")
    adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    app_id = api("GET", "/status").get("app_id", "")
    launch = adb("shell", "cmd", "package", "resolve-activity", "--brief", "-a", "android.intent.action.MAIN",
                 "-c", "android.intent.category.LAUNCHER", app_id, out=True).strip().splitlines()
    if not launch or not re.fullmatch(r"[\w.]+/[\w.]+", launch[-1]):
        raise AssertionError("the tested app has no resolvable launcher activity")
    adb("shell", "am", "start", "-n", launch[-1])
    time.sleep(1.5)
    names = [p["name"] if isinstance(p, dict) else p for p in api("GET", "/projects").get("projects", [])]
    if PROJECT in names:
        raise AssertionError("test project already exists; refusing to replace it")
    api("POST", "/projects/" + PROJECT, {})
    try:
        api("PUT", "/projects/%s/files" % PROJECT, {"files": [
            {"path": p, "encoding": "base64", "content": base64.b64encode(c.encode()).decode()} for p, c in files.items()]})

        # 1) fill every control and submit
        mark = run("None")
        ns = wait(form_up, 25)
        if not check(ns is not None, "show() opened the form window"):
            shot("ui-e2e-noform")
            print(devauth.mask(logs_text()[-1500:]))
            raise AssertionError("show() did not expose the form")
        shot("ui-e2e-form")
        check(find(ns, lambda n: n["text"] == "UI designer e2e") is not None, "label text rendered")
        name = field(ns, "Name")
        check(name is not None and name["text"] == "abc", "text field shows its default", name and name["text"])
        type_into(need_control(lambda ns: field(ns, "Name"), "text field is reachable"), "xyz")
        type_into(need_control(lambda ns: field(ns, "Secret"), "password field is reachable"), "s3cret")
        type_into(need_control(lambda ns: field(ns, "Count"), "number field is reachable"), "42")
        type_into(need_control(lambda ns: field(ns, "Memo"), "textarea is reachable"), "hello")
        cb = reveal(lambda ns: field(ns, "Fast mode", "CheckBox"))
        if check(cb is not None, "checkbox present"):
            tap(cb)
        right_node = reveal(lambda ns: find(ns, lambda n: "RadioButton" in n["cls"] and n["text"] == "right"))
        ns = nodes()
        right = find(ns, lambda n: "RadioButton" in n["cls"] and n["text"] in ("right", "")) and \
            [n for n in ns if "RadioButton" in n["cls"]]
        if check(bool(right) and len(right) == 2, "two radio buttons", right):
            tap(right_node)
        # The generator renders a select field as an in-page option list: a native <select> cannot open its
        # pop-up in the overlay window ui.Window uses (tapping only focused it).
        opt = reveal(lambda ns: find(ns, lambda n: n["text"] == "hard"))
        if check(opt is not None, "select shows its options inline"):
            tap(opt)
        shot("ui-e2e-filled")
        ok_btn = need_control(lambda ns: find(ns, lambda n: n["text"] == "开始" and "Button" in n["cls"]), "submit button is reachable")
        tap(ok_btn)
        got = wait(lambda: result_after(mark), 15)
        want = {"count": 42, "fast": True, "memo": "hello", "mode": "hard", "name": "xyz", "secret": "s3cret", "side": "right"}
        check(got and json.loads(got) == want, "submit returns every value with its type", got)
        check(wait(lambda: not form_up(), 8, 1) is not None, "the window closes after submit")

        # 2) cancel returns None
        api("POST", "/projects/%s/stop" % PROJECT, {})
        time.sleep(1)
        mark = run("None")
        ns = wait(form_up, 25)
        if check(ns is not None, "form opens again"):
            tap(need_control(lambda ns: find(ns, lambda n: n["res"] == "xs_cancel" and n["text"] == "取消"), "cancel button is reachable"))
            got = wait(lambda: result_after(mark), 15)
            check(got == "null", "cancel returns None", got)

        # 3) show(values) pre-fills, and submitting unchanged keeps them
        api("POST", "/projects/%s/stop" % PROJECT, {})
        time.sleep(1)
        mark = run('{"name": "preset", "count": 7, "fast": True, "side": "right", "mode": "hard"}')
        ns = wait(form_up, 25)
        if check(ns is not None, "form opens with values"):
            n = reveal(lambda ns: field(ns, "Name"))
            check(n and n["text"] == "preset", "show(values) pre-fills text", n and n["text"])
            c = need_control(lambda ns: field(ns, "Count"), "pre-filled number field is reachable")
            # Some WebViews expose only the number input's label, not its value. Verify the
            # exact pre-filled 7 through the unchanged submit below; do not accept the label as a value.
            shot("ui-e2e-prefilled")
            tap(need_control(lambda ns: find(ns, lambda n: n["text"] == "开始" and "Button" in n["cls"]), "pre-filled submit button is reachable"))
            got = wait(lambda: result_after(mark), 15)
            v = json.loads(got) if got else {}
            check(v.get("count") == 7, "show(values) pre-fills number", got)
            check(v.get("name") == "preset" and v.get("count") == 7 and v.get("fast") is True and v.get("side") == "right"
                  and v.get("mode") == "hard", "unchanged submit returns the pre-filled values", got)
    finally:
        api("POST", "/projects/%s/stop" % PROJECT, {})  # 200 even when idle: an error here is real, let it show
        time.sleep(1)
        api("DELETE", "/projects/" + PROJECT)
    print("\n%d passed, %d failed%s" % (len(passes), len(fails), (": " + ", ".join(fails)) if fails else ""))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
