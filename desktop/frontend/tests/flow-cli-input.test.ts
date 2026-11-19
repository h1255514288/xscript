import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readFlow } from "../cli/input";
import { diagnose } from "../src/flow/diagnostics";
import { compile, foldGraph, semanticKey, type CodeOrigin, type FlowGraph, type NodeSpec } from "../src/flow/dsl";
import { builtinSpecs } from "../src/flow/specs";

const specs = builtinSpecs();
const goldenText = readFileSync("../schema/golden/daily_signin.xflow", "utf8");
const goldenJson = readFileSync("../schema/examples/daily_signin.xflow.json", "utf8");

function graph(): FlowGraph {
  return {
    xflow: 1,
    name: "hello",
    nodes: [{ id: "start", type: "event.start" }, { id: "msg", type: "debug.log", inputs: { message: "你好" } }],
    edges: [{ from: "start.then", to: "msg.exec" }],
  };
}

function read(value: unknown): FlowGraph {
  return readFlow(JSON.stringify(value), "json", specs);
}

function savedOrigin(): CodeOrigin {
  return {
    nodes: [{ id: "saved", type: "debug.log", inputs: { message: "inside" } }],
    edges: [],
    entry: "saved",
    execOut: [{ from: "saved", pin: "then", codePin: "then" }],
    dataIn: [],
    dataOut: [],
  };
}

describe("CLI flow input", () => {
  it("reads the existing text and JSON golden documents as the same graph, including a BOM", () => {
    const json = readFlow("\uFEFF" + goldenJson, "json", specs);
    const dsl = readFlow("\uFEFF" + goldenText.replace(/\n/g, "\r\n"), "dsl", specs);
    expect(semanticKey(dsl)).toBe(semanticKey(json));
    expect(diagnose(json, undefined, specs).filter((item) => item.severity === "error")).toEqual([]);
  });

  it("registers aliases supplied by the caller before parsing", () => {
    const extra: NodeSpec = { type: "test.cli_input", dsl: { alias: "cli_input" }, inputs: [], outputs: [], exec: { in: ["exec"], out: ["then"] } };
    const custom = new Map(specs).set(extra.type, extra);
    const parsed = readFlow("flow hello  # xflow 1\non start:\n  custom: cli_input()\n", "dsl", custom);
    expect(parsed.nodes.find((node) => node.id === "custom")?.type).toBe(extra.type);
  });

  it("preserves current variables, params, environment names and reserved schema fields", () => {
    const value = {
      ...graph(),
      registry: { builtin: "1.0" },
      variables: [{ name: "tries", type: "int", default: 3, doc: "次数", category: "输入", editable: true }],
      params: [{ name: "label", type: "string", default: null }],
      env: [{ name: "TOKEN", secret: true }],
    };
    Object.assign(value.nodes[1], { v: 1, meta: { comment: "注释", disabled: false } });
    expect(read(value)).toEqual(value);
  });

  it("preserves valid serialized local declarations and compiles their defaults", () => {
    const value = graph();
    value.nodes.push({ id: "helper", type: "flow.def", config: { locals: JSON.stringify([{ name: "count", type: "int", default: 3 }]) } });
    expect(read(value)).toEqual(value);
    expect(compile(read(value), specs).python).toContain("def helper():\n    count = 3\n");
    const dsl = 'flow hello  # xflow 1\ndef helper():\n  local label: string = "[#]"  # local default\non start:\n  end\n';
    expect(compile(readFlow(dsl, "dsl", specs), specs).python).toContain("label = '[#]'");
  });

  it.each([
    ["not JSON", "expected a JSON array of local declarations"],
    ["{}", "expected an array"],
    ["[null]", "expected an object"],
    ['[{"name":"bad name","type":"int"}]', "expected an identifier"],
    ['[{"name":"count","type":"int","default":{}}]', "finite scalar"],
    ['[{"name":"count","type":"float","default":1e400}]', "finite scalar"],
    [true, "expected a string"],
  ])("rejects invalid serialized local declarations instead of dropping or coercing them %#", (locals, message) => {
    const value = graph();
    value.nodes.push({ id: "helper", type: "flow.def", config: { locals } });
    expect(() => read(value)).toThrow("flow.nodes[2].config.locals");
    expect(() => read(value)).toThrow(message);
  });

  it("accepts saved folded subgraphs and safe dynamic code pins", () => {
    const folded = foldGraph(graph(), ["msg"], "code", specs);
    const parsed = read(folded);
    expect(parsed).toEqual(folded);
    expect(() => diagnose(parsed, undefined, specs)).not.toThrow();
    const origin = savedOrigin();
    origin.dataIn.push({ codePin: "saved_message", to: "saved", pin: "message" });
    origin.dataOut.push({ codePin: "saved_result", from: "saved", pin: "result" });
    const value = graph();
    value.nodes[1] = { id: "code", type: "code.python", config: { source: "pass" }, meta: { origin } };
    value.edges[0].to = "code.exec";
    expect(() => diagnose(read(value), undefined, specs)).not.toThrow();
  });

  it("leaves dangling edge and literal type diagnostics to the shared validator", () => {
    const value = graph();
    value.nodes[1].inputs = { message: 42 };
    value.edges.push({ from: "missing.then", to: "msg.exec" });
    const parsed = read(value);
    expect(diagnose(parsed, undefined, specs).map((item) => item.code)).toContain("W300");
  });

  it.each([
    [null, "expected an object"],
    [[], "expected an object"],
    [{ ...graph(), xflow: 2 }, "only xflow version 1"],
    [{ ...graph(), xflow: "1" }, "only xflow version 1"],
    [{ ...graph(), name: "bad-name" }, "flow.name"],
    [{ ...graph(), name: null }, "flow.name"],
    [{ ...graph(), nodes: {} }, "flow.nodes"],
    [{ ...graph(), nodes: [null] }, "flow.nodes[0]"],
    [{ ...graph(), edges: {} }, "flow.edges"],
    [{ ...graph(), edges: [null] }, "flow.edges[0]"],
    [{ ...graph(), viewport: {} }, "viewport: unsupported field"],
    [{ ...graph(), registry: { custom: 1 } }, "flow.registry.custom"],
    [{ ...graph(), registry: [] }, "flow.registry"],
  ])("rejects malformed graph structure %#", (value, message) => {
    expect(() => read(value)).toThrow(String(message));
  });

  it.each([
    [{ id: "bad.id", type: "debug.log" }, "expected an identifier"],
    [{ id: "msg", type: "missing.node" }, "unknown node type: missing.node"],
    [{ id: "msg", type: 5 }, "expected a string"],
    [{ id: "msg", type: "debug.log", x: 0 }, "x: unsupported field"],
    [{ id: "msg", type: "debug.log", v: 0 }, "positive integer"],
    [{ id: "msg", type: "debug.log", v: 1.5 }, "positive integer"],
    [{ id: "msg", type: "debug.log", inputs: [] }, "inputs: expected an object"],
    [{ id: "msg", type: "debug.log", inputs: { message: [] } }, "inputs.message"],
    [{ id: "msg", type: "debug.log", config: { source: {} } }, "config.source"],
    [{ id: "msg", type: "debug.log", meta: null }, "meta: expected an object"],
    [{ id: "msg", type: "debug.log", meta: { comment: 1 } }, "meta.comment"],
    [{ id: "msg", type: "debug.log", meta: { disabled: "false" } }, "meta.disabled"],
    [{ id: "msg", type: "debug.log", meta: { onError: "retry" } }, "onError: unsupported field"],
  ])("rejects unsupported or unsafe node shapes %#", (node, message) => {
    const value = graph();
    value.nodes[1] = node as FlowGraph["nodes"][number];
    expect(() => read(value)).toThrow(message);
  });

  it("rejects duplicate ids in JSON and parsed DSL", () => {
    const value = graph();
    value.nodes.push(value.nodes[1]);
    expect(() => read(value)).toThrow("duplicate node id: msg");
    expect(() => readFlow('flow hello  # xflow 1\non start:\n  msg: log(message="a")\n  msg: log(message="b")\n', "dsl", specs)).toThrow("duplicate node id: msg");
  });

  it.each([
    { nodes: [] },
    { nodes: [{ id: "other", type: "event.start" }] },
    { nodes: [{ id: "start", type: "event.start" }, { id: "other", type: "event.start" }] },
    { nodes: [{ id: "start", type: "debug.log" }] },
  ])("requires one event.start at the compiler's start id %#", ({ nodes }) => {
    expect(() => read({ ...graph(), nodes })).toThrow("exactly one event.start with id=start");
  });

  it.each([
    { from: "start", to: "msg.exec" },
    { from: "start.then", to: "msg.exec.other" },
    { from: 1, to: "msg.exec" },
    { from: "start.then", to: "msg.exec", condition: true },
  ])("rejects malformed pin references and edge behavior %#", (edge) => {
    expect(() => read({ ...graph(), edges: [edge] })).toThrow("flow.edges[0]");
  });

  it.each([
    ["variables", null],
    ["variables", [null]],
    ["variables", [{ name: "bad name", type: "int" }]],
    ["variables", [{ name: "n", type: "" }]],
    ["variables", [{ name: "n", type: "int", default: {} }]],
    ["variables", [{ name: "n", type: "int", doc: 2 }]],
    ["variables", [{ name: "n", type: "int", category: [] }]],
    ["variables", [{ name: "n", type: "int", editable: "true" }]],
    ["variables", [{ name: "n", type: "int", secret: true }]],
    ["params", [{ name: "n", type: "int", default: [] }]],
    ["env", {}],
    ["env", [null]],
    ["env", [{ name: "TOKEN", secret: "yes" }]],
    ["env", [{ name: "TOKEN", value: "must not be accepted" }]],
  ])("validates declarations and rejects unknown behavior in %s %#", (key, value) => {
    expect(() => read({ ...graph(), [String(key)]: value })).toThrow("flow." + key);
  });

  it.each([
    null,
    {},
    { ...savedOrigin(), execOut: null },
    { ...savedOrigin(), execOut: [{}] },
    { ...savedOrigin(), dataIn: [{ codePin: "input", to: "saved", pin: 1 }] },
    { ...savedOrigin(), dataOut: [{ codePin: "output", from: "saved", pin: "result", extra: true }] },
    { ...savedOrigin(), entry: "saved.exec" },
    { ...savedOrigin(), nodes: [{ id: "saved", type: "missing.origin" }] },
    { ...savedOrigin(), nodes: [...savedOrigin().nodes, ...savedOrigin().nodes] },
    { ...savedOrigin(), extra: true },
  ])("rejects malformed saved origins before pin diagnostics can access them %#", (origin) => {
    const value = graph();
    Object.assign(value.nodes[1], { type: "code.python", meta: { origin } });
    expect(() => read(value)).toThrow("flow.nodes[1].meta.origin");
  });

  it("validates origins recursively without requiring a start event inside a saved subgraph", () => {
    const inner = savedOrigin();
    inner.nodes.push(inner.nodes[0]);
    const outer = savedOrigin();
    outer.nodes[0] = { id: "nested", type: "code.python", meta: { origin: inner } };
    const value = graph();
    value.nodes[1] = { id: "code", type: "code.python", meta: { origin: outer } };
    expect(() => read(value)).toThrow("duplicate node id: saved");
    inner.nodes.pop();
    expect(read(value)).toEqual(value);
  });

  it.each([
    'flow hello  # xflow 1\nvar n: int = []\non start:\n',
    'flow hello  # xflow 1\non start:\n  msg: log(message={})\n',
    'flow hello  # xflow 1\non start:\n  code: code(source={})\n',
    'flow hello  # xflow 1\non start:\n  code: code(source=[])\n',
  ])("rejects DSL compound literals before the parser can coerce code fields %#", (dsl) => {
    expect(() => readFlow(dsl, "dsl", specs)).toThrow("scalar literals");
  });

  it("keeps brackets, comments and nesting text inside quoted source strings", () => {
    const source = 'print({"value": [1]}) # ' + "(".repeat(100);
    const dsl = 'flow hello  # xflow 1\non start:\n  code: code(source=' + JSON.stringify(source) + ')  # ' + "(".repeat(100) + "\n";
    expect(readFlow(dsl, "dsl", specs).nodes[1].config?.source).toBe(source);
  });

  it("rejects nonfinite parsed JSON and DSL numeric literals", () => {
    expect(() => readFlow(JSON.stringify(graph()).replace('"你好"', "1e400"), "json", specs)).toThrow("finite scalar");
    expect(() => readFlow('flow hello  # xflow 1\non start:\n  msg: log(message=1e400)\n', "dsl", specs)).toThrow("finite scalar");
    expect(() => readFlow('flow hello  # xflow 1\ndef helper():\n  local count: float = 1e400\non start:\n  end\n', "dsl", specs)).toThrow("finite scalar");
  });

  it("bounds saved-origin and DSL recursion with a readable error", () => {
    let current = savedOrigin();
    for (let index = 0; index < 40; index += 1) current = { ...savedOrigin(), nodes: [{ id: "nested", type: "code.python", meta: { origin: current } }] };
    const value = graph();
    value.nodes[1] = { id: "code", type: "code.python", meta: { origin: current } };
    expect(() => read(value)).toThrow("maximum nesting depth");
    const blocks = Array.from({ length: 70 }, (_, index) => "  ".repeat(index + 1) + "loop" + index + ": while true:").join("\n");
    expect(() => readFlow("flow deep  # xflow 1\non start:\n" + blocks + "\n", "dsl", specs)).toThrow("maximum nesting depth");
    expect(() => readFlow("flow deep  # xflow 1\non start:\n  msg: log(message=" + "str(".repeat(70) + '"x"' + ")".repeat(71) + "\n", "dsl", specs)).toThrow("maximum nesting depth");
  });

  it("ignores indentation on blank DSL lines when bounding nesting", () => {
    const text = "flow hello  # xflow 1\n" + " ".repeat(200) + '\non start:\n  msg: log(message="ok")\n';
    expect(readFlow(text, "dsl", specs).nodes[1].id).toBe("msg");
  });
});
