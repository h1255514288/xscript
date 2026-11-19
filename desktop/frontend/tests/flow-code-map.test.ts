// @vitest-environment node
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { compile, foldGraph, parse, type FlowGraph } from "../src/flow/dsl";
import { blame, sourceMap } from "../src/flow/map";
import { builtinSpecs } from "../src/flow/specs";
import { readTrace } from "../src/flow/trace";
import { pythonCommand } from "./python";

const specs = builtinSpecs();
const runner = `import sys, types
android = types.ModuleType("xscript.android")
android.action = android.node = android.system = None
sys.modules["xscript"] = types.ModuleType("xscript")
sys.modules["xscript.android"] = android
exec(compile(sys.stdin.read(), "main.py", "exec"))
`;

function run(python: string) {
  const result = spawnSync(pythonCommand, ["-c", runner], {
    input: python, encoding: "utf8", timeout: 10_000, env: { ...process.env, PYTHONUTF8: "1" },
  });
  if (result.error) throw result.error;
  expect(result.signal).toBeNull();
  return result;
}

function handwritten(source: string): FlowGraph {
  return parse('flow code_map  # xflow 1\non start:\n  fragment: code(source=' + JSON.stringify(source) + ')\n');
}

describe("code node runtime maps and trace", () => {
  it.each([false, true])("maps the deepest traceback frame of handwritten code (trace=%s)", (trace) => {
    const result = compile(handwritten('print("before")\nraise RuntimeError("code-map-failure")'), specs, { trace });
    const executed = run(result.python);
    expect(executed.status).toBe(1);
    const fault = blame(executed.stderr, sourceMap(result));
    expect(fault).toMatchObject({ node: "fragment", message: "RuntimeError: code-map-failure" });
    expect(result.python.split("\n")[fault!.line - 1]).toContain('raise RuntimeError("code-map-failure")');
    if (trace) expect(readTrace(executed.stdout).events).toEqual([{ kind: "enter", node: "fragment", text: "" }]);
    else expect(executed.stdout.trim()).toBe("before");
  });

  it.each([false, true])("maps code retaining a folded origin (trace=%s)", (trace) => {
    const graph = parse('flow folded  # xflow 1\non start:\n  first: log(message="before")\n');
    const folded = foldGraph(graph, ["first"], "fragment", specs);
    folded.nodes.find((node) => node.id === "fragment")!.config!.source = 'raise ValueError("folded-map-failure")';
    const result = compile(folded, specs, { trace });
    const executed = run(result.python);
    expect(executed.status).toBe(1);
    expect(blame(executed.stderr, sourceMap(result))).toMatchObject({ node: "fragment", message: "ValueError: folded-map-failure" });
    if (trace) expect(readTrace(executed.stdout).events).toEqual([{ kind: "enter", node: "fragment", text: "" }]);
  });

  it("traces a code node's returned value and keeps user stdout", () => {
    const graph = parse('flow returned  # xflow 1\non start:\n  fragment: code(outPins="value:int", source="value = 42\\nprint(\\\"user-output\\\")")\n  done: log(message=fragment.value)\n');
    const result = compile(graph, specs, { trace: true });
    const executed = run(result.python);
    expect(executed.status).toBe(0);
    const read = readTrace(executed.stdout);
    expect(read.events).toContainEqual({ kind: "enter", node: "fragment", text: "" });
    expect(read.events).toContainEqual({ kind: "span", node: "fragment", text: "42" });
    expect(read.user).toEqual(["user-output", "42"]);
  });

  it("traces and maps a code node when a join requires the state machine", () => {
    const graph = handwritten('print("in-code")');
    graph.nodes.push({ id: "done", type: "debug.log", inputs: { message: "done" } }, { id: "other", type: "debug.log" });
    graph.edges.push({ from: "fragment.then", to: "done.exec" }, { from: "other.then", to: "done.exec" });
    const result = compile(graph, specs, { trace: true });
    expect(result.python).toContain("while True:");
    const executed = run(result.python);
    expect(executed.status).toBe(0);
    const read = readTrace(executed.stdout);
    expect(read.user).toEqual(["in-code", "done"]);
    expect(read.events).toContainEqual({ kind: "span", node: "fragment", text: "" });
    const sourceLine = result.python.split("\n").findIndex((line) => line.includes('print("in-code")')) + 1;
    expect(sourceMap(result).lines[String(sourceLine)]).toBe("fragment");
  });
});
