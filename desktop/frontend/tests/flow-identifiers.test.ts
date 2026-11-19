import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { diagnose } from "../src/flow/diagnostics";
import { compile, parse, type FlowGraph } from "../src/flow/dsl";
import { builtinSpecs } from "../src/flow/specs";
import { runFlowPython } from "./py-run";
import { pythonCommand } from "./python";

const specs = builtinSpecs();
const text = (...lines: string[]) => [...lines, ""].join("\n");
const errors = (graph: FlowGraph) => diagnose(graph, undefined, specs).filter((row) => row.code === "E303");
const header = "flow names  # xflow 1";

function pythonCompile(source: string) {
  const result = spawnSync(pythonCommand, ["-c", 'import sys; compile(sys.stdin.read(), "flow.py", "exec")'], {
    input: source, encoding: "utf8", timeout: 10000,
  });
  if (result.error) throw result.error;
  return result;
}

describe("shared compiler identifier diagnostics", () => {
  it("keeps nonbinding labels even when their mapped names collide or spell __debug__", () => {
    const graph = parse(text(header, "on start:",
      '  class: log(message="first")', '  class_: log(message="second")', '  __debug__: log(message="third")',
    ));
    expect(errors(graph)).toEqual([]);
    expect(diagnose(graph).filter((row) => row.code === "E303")).toEqual([]);
    const result = compile(graph, specs);
    expect(result.python).not.toContain("class_ =");
    expect(result.python).not.toContain("__debug__ =");
    expect(runFlowPython(result.python)).toEqual(["first", "second", "third"]);
  });

  it("keeps labels separate from actual bindings and skips disabled bindings", () => {
    const graph = parse(text(header, "var class: int = 1", "on start:",
      '  class_: log(message="ok")', '  off __debug__: node.find(text="ignored")',
    ));
    expect(errors(graph)).toEqual([]);
    expect(runFlowPython(compile(graph, specs).python)).toEqual(["ok"]);
  });

  it("does not reserve labels of side-effect calls, macros, or code nodes without outputs", () => {
    const graph = parse(text(header, "var foo: int = 7", "macro class():", '  inside: log(message="macro")',
      "def class_():", "on start:", '  app: app.open(package="demo")', '  off app_: wait(ms=1)',
      '  foo: code(source="pass")', "  use: call class()", '  msg: log(message="done")',
    ));
    expect(errors(graph)).toEqual([]);
    expect(runFlowPython(compile(graph, specs).python)).toEqual(["open demo", "macro", "done"]);
  });

  it("rejects a generated code helper overwriting a declared flow variable", () => {
    const graph = parse(text(header, "var _code_foo: int = 7", "on start:",
      '  let keep = get(name="_code_foo")', '  foo: code(source="pass")', "  msg: log(message=keep.value)",
    ));
    const python = compile(graph, specs).python;
    // Unguarded compilation replaces 7 with the helper function. Shared diagnosis
    // must reject this before either the canvas or CLI publishes generated code.
    expect(python).toContain("_code_foo = 7\ndef _code_foo():");
    const output = runFlowPython(python);
    expect(output).toHaveLength(1);
    expect(output[0]).toMatch(/^<function _code_foo at /);
    expect(errors(graph)).toContainEqual(expect.objectContaining({
      node: "foo", message: expect.stringContaining("_code_foo 与编译器生成的代码辅助函数冲突"),
    }));
  });

  it("checks code helpers against node results and function parameters in the same scope", () => {
    const graph = parse(text(header, "on start:", '  _code_foo: node.find(text="ok")', '  foo: code(source="pass")'));
    expect(errors(graph)).toContainEqual(expect.objectContaining({ node: "foo" }));
    const parameters = parse(text(header, "def first(_code_foo):", '  foo: code(source="pass")', "on start:"));
    expect(errors(parameters)).toContainEqual(expect.objectContaining({ node: "first" }));
  });

  it("allows a code helper and a same-named binding in independent function scopes", () => {
    const graph = parse(text(header, "var _code_foo: int = 7", "def first():", '  foo: code(source="pass")',
      "on start:", "  use: call first()", '  let keep = get(name="_code_foo")', "  msg: log(message=keep.value)",
    ));
    expect(errors(graph)).toEqual([]);
    expect(runFlowPython(compile(graph, specs).python)).toEqual(["7"]);
  });

  it("checks helpers for folded code nodes too", () => {
    const graph = parse(text(header, "var _code_foo: int = 7", "on start:", '  foo: code(source="pass")'));
    graph.nodes.find((node) => node.id === "foo")!.meta = {
      origin: { nodes: [], edges: [], entry: null, execOut: [], dataIn: [], dataOut: [] },
    };
    expect(errors(graph)).toContainEqual(expect.objectContaining({ node: "foo" }));
  });

  it("ignores helpers and code-function parameters for a disabled code node", () => {
    const graph = parse(text(header, "var _code_foo: int = 7", "on start:",
      '  off foo: code(inPins="__debug__:int", source="pass")', '  msg: log(message="ok")',
    ));
    expect(errors(graph)).toEqual([]);
    expect(runFlowPython(compile(graph, specs).python)).toEqual(["ok"]);
  });

  it("rejects distinct function ids that the compiler lowers to one Python name", () => {
    const graph = parse(text(header,
      "def class() -> text:", '  return text="first"',
      "def class_() -> text:", '  return text="second"',
      "on start:", "  first: call class()", "  second: call class_()",
      "  a: log(message=first)", "  b: log(message=second)",
    ));
    // This is the actual loss of behaviour in the unguarded reference compiler.
    expect(runFlowPython(compile(graph, specs).python)).toEqual(["second", "second"]);
    expect(errors(graph)).toContainEqual(expect.objectContaining({
      node: "class_", severity: "error", message: expect.stringContaining("class 和 class_ 都编译为 class_"),
    }));
  });

  it("checks mapped node ids and top-level declarations in their shared scope", () => {
    const graph = parse(text(header, "var class: int = 1", "on start:", '  class_: node.find(text="ok")'));
    expect(errors(graph)).toContainEqual(expect.objectContaining({ node: "class_" }));
    for (const key of ["variables", "env", "params"] as const) {
      const value = parse(text(header, "on start:"));
      value.variables = [{ name: "class", type: "int", default: 1 }];
      if (key === "env") value.env = [{ name: "class_" }];
      else value[key] = [...(value[key] ?? []), { name: "class_", type: "int", default: 2 }];
      expect(errors(value).some((row) => row.message.includes("class 和 class_"))).toBe(true);
    }
    expect(diagnose(graph).some((row) => row.code === "E303")).toBe(true);
  });

  it.each([
    text(header, "var __debug__: int = 1", "on start:"),
    text(header, "param __debug__: int = 1", "on start:"),
    text(header, "env __debug__", "on start:"),
    text(header, "def __debug__():", "on start:"),
    text(header, "def greet(__debug__):", "on start:"),
    text(header, "def greet():", "  local __debug__: int = 1", "on start:"),
    text(header, "on start:", '  __debug__: node.find(text="ok")'),
    text(header, "on start:", '  code: code(inPins="__debug__:int", source="pass")'),
  ])("rejects generated __debug__ bindings without parsing code bodies %#", (source) => {
    const graph = parse(source);
    const result = pythonCompile(compile(graph, specs).python);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("__debug__");
    expect(errors(graph).some((row) => row.message.includes("__debug__"))).toBe(true);
  });

  it.each(["a,a", "class,class_", "a,,b", ",", "a-b", "a=1", "*"])("rejects ambiguous or invalid function parameters: %s", (params) => {
    const graph = parse(text(header, "def greet():", "on start:"));
    graph.nodes.find((node) => node.id === "greet")!.config = { params };
    expect(errors(graph)).toContainEqual(expect.objectContaining({ node: "greet", severity: "error" }));
  });

  it("proves duplicate parameters cannot be compiled by Python", () => {
    const graph = parse(text(header, "def greet(a,a):", "on start:"));
    const result = pythonCompile(compile(graph, specs).python);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("duplicate argument");
    expect(errors(graph)[0].message).toContain("重复的形参 a");
  });

  it("validates scalar JSON parameter configs for functions and macros", () => {
    for (const type of ["flow.def", "flow.macro"]) {
      const graph: FlowGraph = {
        xflow: 1, name: "names", edges: [],
        nodes: [{ id: "start", type: "event.start" }, { id: "greet", type, config: { params: 123 } }],
      };
      expect(errors(graph)).toContainEqual(expect.objectContaining({ node: "greet" }));
    }
  });

  it("rejects duplicated or mapped code-node input parameters", () => {
    for (const pins of ["name:int,name:int", "class:int,class_:int"]) {
      const graph = parse(text(header, "on start:", `  code: code(inPins=${JSON.stringify(pins)}, source="pass")`));
      expect(pythonCompile(compile(graph, specs).python).status).not.toBe(0);
      expect(errors(graph)).toContainEqual(expect.objectContaining({ node: "code" }));
    }
  });

  it.each(["", "  ", "name", "class, count"])("keeps supported empty and distinct parameter lists: %s", (params) => {
    const graph = parse(text(header, `def greet(${params}):`, "on start:"));
    expect(errors(graph)).toEqual([]);
    expect(pythonCompile(compile(graph, specs).python).status).toBe(0);
  });

  it("allows mapped names in independent function scopes", () => {
    const graph = parse(text(header,
      "def first(class):", "  local count: int = 1", '  class_value: node.find(text="a")',
      "def second(class_):", "  local count: int = 2", '  class_value_: node.find(text="b")',
      "on start:", '  msg: log(message="ok")',
    ));
    expect(errors(graph)).toEqual([]);
  });

  it("detects local mapped collisions but allows local shadows with the same spelling", () => {
    const graph = parse(text(header, "def first(class):", "  local class_: int = 1", "on start:"));
    expect(errors(graph)).toContainEqual(expect.objectContaining({ node: "first" }));
    const shadow = parse(text(header, "var count: int = 0", "def first(count):", "  local count: int = 1", "on start:"));
    expect(errors(shadow)).toEqual([]);
  });

  it("finds body-node collisions inside one function while keeping separate bodies independent", () => {
    const graph = parse(text(header,
      "def first():", '  class: node.find(text="a")',
      "def second():", '  class_: node.find(text="b")', "on start:",
    ));
    expect(errors(graph)).toEqual([]);
    const colliding = parse(text(header,
      "def first():", '  class: node.find(text="a")', '  class_: node.find(text="b")', "on start:",
    ));
    expect(errors(colliding)).toContainEqual(expect.objectContaining({ node: "class_" }));
  });

  it("checks macro-body bindings in the caller scope", () => {
    const graph = parse(text(header,
      "macro inline():", '  class: node.find(text="a")',
      "on start:", "  use: call inline()", '  class_: node.find(text="b")',
    ));
    expect(errors(graph)).toContainEqual(expect.objectContaining({ node: "class_" }));
  });
});
