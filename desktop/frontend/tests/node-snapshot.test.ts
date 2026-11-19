import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { querySnapshot, snapshotQueryCode, snapshotWarnings, type NodeSnapshot, type SnapshotFilter } from "../src/node-snapshot";
import type { UiNode } from "../src/ui-tree";
import { pythonCommand } from "./python";

const snapshot = (roots: UiNode[] = []): NodeSnapshot => ({
  format: "xscript-node-snapshot", version: 1, capturedAt: 120,
  source: { deviceId: "usb:test", name: "Test device", status: { accessibility: true } },
  tree: { mode: 0, width: 1080, height: 2400, roots, startedAt: 100, finishedAt: 110 },
  screenshot: { mime: "image/png", base64: "aW1hZ2U=", width: 1080, height: 2400, startedAt: 111, finishedAt: 120 },
});
const filter = (field: SnapshotFilter["field"], value: string | boolean, op: SnapshotFilter["op"] = "exact"): SnapshotFilter => ({ field, op, value });
const roots: UiNode[] = [{ path: "0", type: "android.widget.FrameLayout", children: [
  { path: "0/1", id: "com.test:id/title", text: "Settings", type: "android.widget.TextView" },
  { path: "0/4", id: "com.test:id/title", text: "Set\ntings", desc: "Show [a-z]", type: "android.widget.Button", clickable: true },
  { path: "0/8", id: "raw:id/foo:id/bar", desc: "(?i) literal", type: "custom.widget.Button", clickable: false, children: [
    { path: "0/8/2", text: "lowercase", clickable: true },
  ] },
  { path: "0/9", text: ".*\\[a-z\\].*" },
  {},
] }, { path: "1", text: "Settings" }];
const paths = (nodes: UiNode[]) => nodes.map((node) => node.path);

describe("node snapshot offline query", () => {
  it("ANDs filters in retained tree order and preserves original node identities", () => {
    const saved = snapshot(roots);
    expect(paths(querySnapshot(saved, [filter("type", "Button")]))).toEqual(["0/4", "0/8"]);
    expect(querySnapshot(saved, [filter("id", "title"), filter("clickable", true)])).toEqual([roots[0].children![1]]);
    expect(querySnapshot(saved, [filter("path", "0/4")])[0]).toBe(roots[0].children![1]);
    expect(paths(querySnapshot(saved, [filter("text", "Settings")]))).toEqual(["0/1", "1"]);
  });

  it("accepts exact full and short resource IDs and type names, including the first id delimiter", () => {
    const saved = snapshot(roots);
    expect(paths(querySnapshot(saved, [filter("id", "com.test:id/title")]))).toEqual(["0/1", "0/4"]);
    expect(paths(querySnapshot(saved, [filter("type", "android.widget.Button")]))).toEqual(["0/4"]);
    expect(paths(querySnapshot(saved, [filter("id", "foo:id/bar")]))).toEqual(["0/8"]);
    expect(querySnapshot(saved, [filter("id", "bar")])).toEqual([]);
    expect(querySnapshot(saved, [filter("path", "4")])).toEqual([]);
  });

  it("contains is literal, case sensitive and spans newlines", () => {
    const saved = snapshot(roots);
    expect(paths(querySnapshot(saved, [filter("text", "t\nt", "contains")]))).toEqual(["0/4"]);
    expect(paths(querySnapshot(saved, [filter("desc", "[a-z]", "contains")]))).toEqual(["0/4"]);
    expect(paths(querySnapshot(saved, [filter("desc", "(?i)", "contains")]))).toEqual(["0/8"]);
    expect(querySnapshot(saved, [filter("text", "settings", "contains")])).toEqual([]);
    expect(querySnapshot(saved, [filter("text", "[a-z]", "contains")])).toEqual([]);
  });

  it("uses runtime missing-field defaults without matching an empty raw node", () => {
    const saved = snapshot([{ path: "missing" }, { path: "false", clickable: false }, { path: "true", clickable: true }, {}]);
    expect(paths(querySnapshot(saved, [filter("clickable", false)]))).toEqual(["missing", "false"]);
    expect(paths(querySnapshot(saved, [filter("text", "")]))).toEqual(["missing", "false", "true"]);
    expect(paths(querySnapshot(saved, [filter("clickable", true)]))).toEqual(["true"]);
  });

  it("does not truncate queries to the UI flattening limit or renumber sparse simple-tree paths", () => {
    const nodes = Array.from({ length: 2100 }, (_, i) => ({ path: `0/${i * 3}`, text: "same" }));
    expect(querySnapshot(snapshot(nodes), [filter("text", "same")])).toHaveLength(2100);
    expect(paths(querySnapshot(snapshot(nodes), [filter("path", "0/6297")]))).toEqual(["0/6297"]);
  });

  it("walks deep imported trees without recursive JavaScript calls", () => {
    const root: UiNode = { path: "root" };
    let current = root;
    for (let i = 0; i < 6000; i += 1) { const child = { path: String(i) }; current.children = [child]; current = child; }
    expect(querySnapshot(snapshot([root]), [filter("path", "5999")])).toEqual([current]);
  });

  it("requires a condition for query results while allowing unconditional code for browsing", () => {
    expect(() => querySnapshot(snapshot(roots), [])).toThrow("snapshot-filter-required");
    expect(snapshotQueryCode([])).toContain("matches = node.Selector().find_all()");
    expect(snapshotQueryCode([])).toContain("offline snapshot");
    expect(snapshotQueryCode([], 1)).toContain("node.Selector(1).find_all()");
    expect(() => snapshotQueryCode([], 2 as 0)).toThrow("snapshot-mode-invalid");
  });

  it.each([
    [{ field: "clickable", op: "exact", value: "false" }],
    [{ field: "clickable", op: "exact", value: 1 }],
    [{ field: "clickable", op: "contains", value: true }],
    [{ field: "text", op: "exact", value: false }],
    [{ field: "text", op: "contains", value: "" }],
    [{ field: "text", op: "regex", value: ".*" }],
    [{ field: "__import__('os')", op: "exact", value: "x" }],
    [null],
  ])("rejects malformed or unsupported filters %j", (...invalid) => {
    const filters = invalid as unknown as SnapshotFilter[];
    expect(() => querySnapshot(snapshot(roots), filters)).toThrow();
    expect(() => snapshotQueryCode(filters)).toThrow();
  });
});

// Import the real pure tree and Selector code, but replace only find_all's device lookup with Pipeline.run.
// No Android/Java bridge or device operations are available in this subprocess.
const HARNESS = String.raw`
import ast, importlib.util, json, pathlib, sys, types
request = json.load(sys.stdin)
runtime = pathlib.Path(sys.argv[1])
for name in ("xscript", "xscript.android", "xscript.runtime", "xscript.runtime.bridge"):
    sys.modules[name] = types.ModuleType(name)
sys.modules["xscript.runtime.bridge"].bridge = None
def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module
tree = load("xscript.android.tree", runtime / "tree.py")
node = load("xscript.android.node", runtime / "node.py")
sys.modules["xscript.android"].node = node
roots = request["roots"]
def find_all(self):
    assert not self._actions
    return [n.raw for n in self._pipe.run(roots)]
node.Selector.find_all = find_all
out = []
for case in request["cases"]:
    pipeline = tree.Pipeline()
    for f in case["filters"]:
        pipeline.add_filter(f["field"], f["op"], f["value"])
    parsed = ast.parse(case["code"])
    assert len(parsed.body) == 2
    assert isinstance(parsed.body[0], ast.ImportFrom)
    assert isinstance(parsed.body[1], ast.Assign)
    namespace = {}
    exec(compile(parsed, "snapshot-query.py", "exec"), namespace)
    out.append({"runtime": [n.raw.get("path") for n in pipeline.run(roots)], "generated": [n.get("path") for n in namespace["matches"]]})
print(json.dumps(out, ensure_ascii=True))
`;

describe("snapshot query parity with real pure Python runtime", () => {
  it("keeps offline results and generated Selector code equivalent for every supported field and operator", () => {
    const hostile = `"'); raise RuntimeError('injected') #\\\n\r\t\0\b\f\v\u001b\u2028\u2029😀\ud800`;
    const control = Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).join("");
    const allRoots = [...roots, { path: "special", text: hostile, desc: control, id: "pkg:id/😀", type: "pkg.中文" }];
    const cases: SnapshotFilter[][] = [
      [filter("id", "title")], [filter("id", "foo:id/bar")], [filter("id", "bar")],
      [filter("type", "Button")], [filter("type", "android.widget.Button")],
      [filter("text", "")], [filter("desc", "")], [filter("path", "")],
      [filter("clickable", true)], [filter("clickable", false)],
      [filter("text", "t\nt", "contains")], [filter("desc", "[a-z]", "contains")],
      [filter("id", "test:id/", "contains")], [filter("type", "widget.", "contains")],
      [filter("path", "/8/", "contains")], [filter("text", "[a-z]", "contains")],
      [filter("type", "Button"), filter("clickable", false)],
      [filter("text", hostile)], [filter("text", hostile, "contains")],
      [filter("desc", control)], [filter("desc", "\0\u0001", "contains")],
      [filter("id", "😀")], [filter("type", "中文")],
      [filter("type", "(?i)", "contains")], [filter("path", "\ud800", "contains")],
    ];
    const fullCases = [
      ...cases.map((filters) => ({ filters, mode: 0 as const })),
      ...cases.map((filters) => ({ filters, mode: 1 as const })),
    ];
    const codes = fullCases.map(({ filters, mode }) => snapshotQueryCode(filters, mode));
    expect(codes.every((code) => /^[\x00-\x7f]*$/.test(code))).toBe(true);
    expect(codes.every((code) => !code.includes(".regex("))).toBe(true);
    const output = execFileSync(pythonCommand, ["-c", HARNESS, resolve("../../android/python-runtime/xscript/android")], {
      input: JSON.stringify({ roots: allRoots, cases: fullCases.map(({ filters }, i) => ({ filters, code: codes[i] })) }), encoding: "utf8", timeout: 10000,
    });
    const observed = JSON.parse(output) as Array<{ runtime: Array<string | null>; generated: Array<string | null> }>;
    expect(observed).toHaveLength(fullCases.length);
    fullCases.forEach(({ filters }, i) => {
      const expected = paths(querySnapshot(snapshot(allRoots), filters)).map((path) => path ?? null);
      expect(observed[i].runtime, JSON.stringify(filters)).toEqual(expected);
      expect(observed[i].generated, codes[i]).toEqual(expected);
    });
  });
});

describe("node snapshot caveat codes", () => {
  it("reports simple pruning and independent captures even when their dimensions agree", () => {
    expect(snapshotWarnings(snapshot())).toEqual(["simple-tree", "separate-captures"]);
  });

  it("reports missing screenshots without claiming a usable combined capture", () => {
    const saved = snapshot(); saved.screenshot = null; saved.screenshotError = "capture unavailable";
    expect(snapshotWarnings(saved)).toEqual(["simple-tree", "screenshot-missing"]);
  });

  it("reports size changes and preserves the full-tree distinction", () => {
    const saved = snapshot(); saved.tree.mode = 1; saved.screenshot!.width = 2400; saved.screenshot!.height = 1080;
    expect(snapshotWarnings(saved)).toEqual(["separate-captures", "size-mismatch"]);
  });
});
