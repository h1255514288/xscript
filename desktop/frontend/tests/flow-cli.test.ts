// @vitest-environment node
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { diagnose } from "../src/flow/diagnostics";
import { compile, parse, type FlowGraph } from "../src/flow/dsl";
import { sourceMap } from "../src/flow/map";
import { builtinSpecs } from "../src/flow/specs";

const frontend = fileURLToPath(new URL("../", import.meta.url));
const cli = resolve(frontend, "dist/cli/xflow.mjs");
const goldenText = readFileSync(new URL("../../schema/golden/daily_signin.xflow", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const goldenPython = readFileSync(new URL("../../schema/golden/daily_signin.py", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const goldenGraph = JSON.parse(readFileSync(new URL("../../schema/examples/daily_signin.xflow.json", import.meta.url), "utf8")) as FlowGraph;
const packageVersion = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
const specs = builtinSpecs();
const goldenLines = {
  "4": "open", "5": "warm", "6": "attempt", "7": "btn", "8": "ok", "9": "tap", "10": "msg",
  "11": "msg(break)", "12": "ok(else)", "13": "retry", "14": "done",
};

interface CheckResult {
  version: 1;
  command: "check";
  file: string;
  ok: boolean;
  diagnostics: Array<{ code: string; severity: "error" | "warning"; message: string; node?: string }>;
}

let folder: string;

function input(name: string, contents: string | FlowGraph): string {
  const path = join(folder, name);
  writeFileSync(path, typeof contents === "string" ? contents : JSON.stringify(contents), "utf8");
  return path;
}

function runBundle(entry: string, ...args: string[]) {
  // Execute the distributable from outside the repository so missing bundled node
  // specs cannot be hidden by source-relative lookups or the test runner's imports.
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd: folder, encoding: "utf8", timeout: 10_000, env: { ...process.env, NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  expect(result.signal).toBeNull();
  return result;
}

function run(...args: string[]) {
  return runBundle(cli, ...args);
}

function checkJson(path: string, ...flags: string[]) {
  const result = run("check", path, "--json", ...flags);
  const body = JSON.parse(result.stdout) as CheckResult;
  expect(body).toMatchObject({ version: 1, command: "check", file: path });
  expect(Array.isArray(body.diagnostics)).toBe(true);
  for (const diagnostic of body.diagnostics) {
    expect(diagnostic).toMatchObject({ code: expect.any(String), severity: expect.stringMatching(/^(error|warning)$/), message: expect.any(String) });
    if (diagnostic.node !== undefined) expect(typeof diagnostic.node).toBe("string");
  }
  return { result, body };
}

beforeAll(async () => {
  await build({ configFile: resolve(frontend, "vite.cli.config.ts"), logLevel: "silent" });
  expect(existsSync(cli)).toBe(true);
}, 60_000);

beforeEach(() => { folder = mkdtempSync(join(tmpdir(), "xflow CLI 中文-")); });
afterEach(() => { if (folder) rmSync(folder, { recursive: true, force: true }); });

describe("packaged xflow CLI", () => {
  it("documents both commands and reports the package version", () => {
    const help = run("--help");
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("check");
    expect(help.stdout).toContain("compile");
    expect(help.stderr).toBe("");
    const version = run("--version");
    expect(version.status).toBe(0);
    expect(version.stdout.trim()).toContain(packageVersion);
    expect(version.stderr).toBe("");
  });

  it("runs a copied standalone bundle without its source tree, node specs or node_modules", () => {
    const standalone = join(folder, "仅 CLI 程序");
    mkdirSync(standalone);
    const copied = join(standalone, "xflow.mjs");
    copyFileSync(cli, copied);
    const path = input("daily.json", goldenGraph);
    const checked = runBundle(copied, "check", path, "--json");
    expect(checked.status).toBe(0);
    expect(JSON.parse(checked.stdout)).toMatchObject({ ok: true, diagnostics: [] });
    const compiled = runBundle(copied, "compile", path);
    expect(compiled.status).toBe(0);
    expect(compiled.stdout).toBe(goldenPython);
    expect(compiled.stderr).toBe("");
    const text = 'flow generated  # xflow 1\non start:\n  toast: system.toast(msg="独立运行", dur=1200)\n';
    const generated = runBundle(copied, "compile", input("generated.xflow", text));
    expect(generated.status).toBe(0);
    expect(generated.stdout).toBe(compile(parse(text), specs).python);
  });

  it.each(["DSL", "JSON"])("checks a valid golden %s file and emits the versioned JSON report", (format) => {
    const path = input(format === "JSON" ? "daily.xflow.json" : "daily.xflow", format === "JSON" ? goldenGraph : goldenText);
    const { result, body } = checkJson(path);
    expect(result.status).toBe(0);
    expect(body).toEqual({ version: 1, command: "check", file: path, ok: true, diagnostics: [] });
    expect(result.stderr).toBe("");
    expect(run("check", path).status).toBe(0);
  });

  it.each(["DSL", "JSON"])("compiles golden %s to pure Python stdout", (format) => {
    const path = input(format === "JSON" ? "daily.json" : "daily.xflow", format === "JSON" ? goldenGraph : goldenText);
    const result = run("compile", path);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(goldenPython);
    expect(result.stderr).toBe("");
  });

  it.each(["-o", "--output"])("writes golden Python with %s and the matching bidirectional source map", (flag) => {
    const path = input("daily.xflow", goldenText);
    const output = join(folder, "编译 输出.py");
    const map = join(folder, "编译 输出.map.json");
    const result = run("compile", path, flag, output, "--map", map);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(readFileSync(output, "utf8")).toBe(goldenPython);
    const mapped = JSON.parse(readFileSync(map, "utf8"));
    expect(mapped).toEqual(sourceMap(compile(goldenGraph, specs), basename(output)));
    expect(mapped.lines).toEqual(goldenLines);
    expect(mapped.nodes.msg).toEqual(["10", "11"]);
  });

  it("can emit a map while keeping Python on stdout", () => {
    const path = input("daily.xflow", goldenText);
    const map = join(folder, "stdout.map.json");
    const result = run("compile", path, "--map", map);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(goldenPython);
    expect(JSON.parse(readFileSync(map, "utf8"))).toEqual(sourceMap(compile(goldenGraph, specs), "main.py"));
  });

  it("enables trace instrumentation and maps the instrumented lines", () => {
    const path = input("daily.json", goldenGraph);
    const output = join(folder, "traced.py");
    const map = join(folder, "traced.map.json");
    const result = run("compile", path, "--trace", "-o", output, "--map", map);
    const expected = compile(goldenGraph, specs, { trace: true });
    expect(result.status).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(expected.python);
    expect(expected.python).toContain("def __xf_trace(");
    expect(expected.python).not.toBe(goldenPython);
    expect(JSON.parse(readFileSync(map, "utf8"))).toEqual(sourceMap(expected, basename(output)));
  });

  it("bundles generated aliases and overlay constraints like the desktop catalog", () => {
    const text = 'flow generated  # xflow 1\non start:\n  toast: system.toast(msg="提示", dur=1200)\n';
    const path = input("generated.xflow", text);
    const result = run("compile", path);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(compile(parse(text), specs).python);
    expect(result.stdout).toContain("system.toast('提示', dur=1200)");
    const invalid = input("overlay.xflow", text.replace("dur=1200", "dur=-1"));
    const { result: checked, body } = checkJson(invalid);
    expect(checked.status).toBe(1);
    expect(body.ok).toBe(false);
    expect(body.diagnostics).toContainEqual(expect.objectContaining({ code: "E202", severity: "error", node: "toast" }));
  });

  it("reports E200 and sends compilation diagnostics to stderr without emitting Python", () => {
    const path = input("typo.xflow", 'flow typo  # xflow 1\non start:\n  btn: node.find(txt="签到")\n');
    const { result, body } = checkJson(path);
    expect(result.status).toBe(1);
    expect(body.ok).toBe(false);
    expect(body.diagnostics).toContainEqual(expect.objectContaining({ code: "E200", severity: "error", node: "btn" }));
    const compiled = run("compile", path);
    expect(compiled.status).toBe(1);
    expect(compiled.stdout).toBe("");
    expect(compiled.stderr).toContain("E200");
    expect(run("check", path).stderr).toContain("E200");
  });

  it.each([
    'flow collision  # xflow 1\ndef class() -> text:\n  return text="first"\ndef class_() -> text:\n  return text="second"\non start:\n  first: call class()\n  second: call class_()\n',
    'flow reserved  # xflow 1\nvar __debug__: int = 1\non start:\n  done: log(message="done")\n',
    'flow duplicate  # xflow 1\ndef greet(a, a):\n  done: log(message="hello")\non start:\n  end\n',
  ])("rejects unsafe generated identifiers with shared E303 before publishing output: %s", (text) => {
    const path = input("identifiers.xflow", text);
    const output = input("previous.py", "PREVIOUS PYTHON\n");
    const { result, body } = checkJson(path);
    expect(result.status).toBe(1);
    expect(body.ok).toBe(false);
    expect(body.diagnostics).toContainEqual(expect.objectContaining({ code: "E303", severity: "error" }));
    const compiled = run("compile", path, "-o", output);
    expect(compiled.status).toBe(1);
    expect(compiled.stdout).toBe("");
    expect(compiled.stderr).toContain("E303");
    expect(readFileSync(output, "utf8")).toBe("PREVIOUS PYTHON\n");
  });

  it("allows warnings by default and rejects them when warnings-as-errors is set", () => {
    const graph = parse('flow warning  # xflow 1\non start:\n  msg: log(message="ok")\n');
    graph.edges.push({ from: "missing.then", to: "also_missing.exec" });
    const path = input("warning.json", graph);
    const normal = checkJson(path);
    expect(normal.result.status).toBe(0);
    expect(normal.body.ok).toBe(true);
    expect(normal.body.diagnostics).toContainEqual(expect.objectContaining({ code: "W300", severity: "warning" }));
    const strict = checkJson(path, "--warnings-as-errors");
    expect(strict.result.status).toBe(1);
    expect(strict.body.ok).toBe(false);
    const compiled = run("compile", path);
    expect(compiled.status).toBe(0);
    expect(compiled.stdout).toBe(compile(graph, specs).python);
    expect(compiled.stderr).toContain("W300");
    const rejected = run("compile", path, "--warnings-as-errors");
    expect(rejected.status).toBe(1);
    expect(rejected.stdout).toBe("");
    expect(rejected.stderr).toContain("W300");
  });

  it("checks compile-only failures even when structural diagnostics contain no error", () => {
    const graph = parse('flow unsupported  # xflow 1\non start:\n  a: log(message="a")\n  guard: try:\n    b: log(message="b")\n  except err:\n    c: log(message="c")\n');
    graph.edges.push({ from: "c.then", to: "a.exec" });
    expect(diagnose(graph, undefined, specs).filter((item) => item.severity === "error")).toEqual([]);
    expect(() => compile(graph, specs)).toThrow("a branch jumps out of it");
    const path = input("unsupported.json", graph);
    const { result, body } = checkJson(path);
    expect(result.status).toBe(1);
    expect(body.ok).toBe(false);
    expect(body.diagnostics).toContainEqual(expect.objectContaining({ severity: "error", message: expect.stringContaining("a branch jumps out of it") }));
    const compiled = run("compile", path);
    expect(compiled.status).toBe(1);
    expect(compiled.stdout).toBe("");
    expect(compiled.stderr).toContain("a branch jumps out of it");
  });

  it.each(["DSL", "JSON"])("accepts UTF-8 BOM and CRLF in a %s input with Chinese and spaces in its path", (format) => {
    const body = format === "JSON" ? JSON.stringify(goldenGraph, null, 2) : goldenText;
    const path = input(format === "JSON" ? "中文 流程.json" : "中文 流程.xflow", "\uFEFF" + body.replace(/\n/g, "\r\n"));
    expect(checkJson(path).result.status).toBe(0);
    const result = run("compile", path);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(goldenPython);
  });

  it.each([
    ["broken.xflow", "not a flow"],
    ["broken.json", '{"xflow":'],
    ["wrong-shape.json", '{"xflow":1,"name":"bad","nodes":null,"edges":[]}'],
  ])("returns exit 1 for invalid input %s and preserves existing output and map", (name, contents) => {
    const path = input(name, contents);
    const output = input("previous.py", "PREVIOUS PYTHON\n");
    const map = input("previous.map.json", "PREVIOUS MAP\n");
    const result = run("compile", path, "-o", output, "--map", map);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.trim()).not.toBe("");
    expect(readFileSync(output, "utf8")).toBe("PREVIOUS PYTHON\n");
    expect(readFileSync(map, "utf8")).toBe("PREVIOUS MAP\n");
    expect(checkJson(path).result.status).toBe(1);
  });

  it.each([
    [], ["unknown"], ["check"], ["compile"], ["check", "input.xflow", "--unknown"],
    ["compile", "input.xflow", "--unknown"], ["compile", "input.xflow", "-o"],
    ["compile", "input.xflow", "--map"], ["check", "input.xflow", "extra.xflow"],
  ].map((args) => ({ args })))("returns exit 2 for invalid arguments $args", ({ args }) => {
    input("input.xflow", goldenText);
    const result = run(...args);
    expect(result.status).toBe(2);
    expect(result.stderr.trim()).not.toBe("");
  });

  it("returns exit 2 for missing input and unwritable output destinations", () => {
    const missing = join(folder, "missing.xflow");
    expect(run("check", missing).status).toBe(2);
    expect(run("compile", missing).status).toBe(2);
    const path = input("valid.xflow", goldenText);
    const output = run("compile", path, "-o", folder);
    expect(output.status).toBe(2);
    expect(output.stderr.trim()).not.toBe("");
    const map = run("compile", path, "--map", folder);
    expect(map.status).toBe(2);
    expect(map.stderr.trim()).not.toBe("");
  });

  it.each(["python", "map"])("returns exit 2 and preserves both files for a read-only %s output", (target) => {
    const path = input("valid.xflow", goldenText);
    const output = input("previous.py", "PREVIOUS PYTHON\n");
    const map = input("previous.map.json", "PREVIOUS MAP\n");
    const protectedPath = target === "python" ? output : map;
    chmodSync(protectedPath, 0o444);
    try {
      const result = run("compile", path, "-o", output, "--map", map);
      expect(result.status).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("Output is read-only");
      expect(readFileSync(output, "utf8")).toBe("PREVIOUS PYTHON\n");
      expect(readFileSync(map, "utf8")).toBe("PREVIOUS MAP\n");
    } finally {
      chmodSync(protectedPath, 0o666);
    }
  });

  it.each(["python=input", "map=input", "python=map"])("rejects colliding paths (%s) before changing files", (collision) => {
    const path = input("valid.xflow", goldenText);
    const output = input("previous.py", "PREVIOUS OUTPUT\n");
    const normalizedInput = join(folder, ".", "valid.xflow");
    const args = collision === "python=input" ? ["-o", normalizedInput]
      : collision === "map=input" ? ["-o", output, "--map", normalizedInput]
      : ["-o", output, "--map", join(folder, ".", "previous.py")];
    const result = run("compile", path, ...args);
    expect(result.status).toBe(2);
    expect(result.stderr.trim()).not.toBe("");
    expect(readFileSync(path, "utf8")).toBe(goldenText);
    expect(readFileSync(output, "utf8")).toBe("PREVIOUS OUTPUT\n");
  });

  it.skipIf(process.platform !== "win32").each([
    ["NewOutput.py", "newoutput.py"],
    ["NewOutput.py", "NewOutput.py."],
    ["NewOutput.py", "NewOutput.py "],
  ])("rejects Windows aliases for new output %s and map %s", (outputName, mapName) => {
    const path = input("valid.xflow", goldenText);
    const output = join(folder, outputName);
    const map = join(folder, mapName);
    const result = run("compile", path, "-o", output, "--map", map);
    expect(result.status).toBe(2);
    expect(result.stderr.trim()).not.toBe("");
    expect(existsSync(output)).toBe(false);
    expect(existsSync(map)).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(goldenText);
  });
});
