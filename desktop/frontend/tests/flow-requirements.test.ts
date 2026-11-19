import { describe, expect, it } from "vitest";
import { compile, fillStmt, foldGraph, parse, type FlowGraph, type FlowNode } from "../src/flow/dsl";
import { collectFlowRequirements } from "../src/flow/requirements";
import { SAMPLE_FLOW } from "../src/flow/sample";
import { builtinSpecs } from "../src/flow/specs";

const specs = builtinSpecs();
const req = (graph: FlowGraph) => collectFlowRequirements(graph, specs);
const source = (...lines: string[]) => parse(["flow requirements  # xflow 1", ...lines, ""].join("\n"));
function lineGraph(nodes: FlowNode[]): FlowGraph {
  return { xflow: 1, name: "requirements", nodes: [{ id: "start", type: "event.start" }, ...nodes],
    edges: nodes.map((node, index) => ({ from: (index ? nodes[index - 1].id : "start") + ".then", to: node.id + ".exec" })) };
}

describe("flow execution requirements", () => {
  it("extracts the sample's real selector and input without requiring screenshot for app launch or waiting", () => {
    const graph = parse(SAMPLE_FLOW);
    expect(compile(graph, specs).python).toContain("node.Selector().text");
    expect(req(graph)).toEqual([
      { capability: "input", nodes: ["tap"] },
      { capability: "nodes", nodes: ["btn"] },
    ]);
  });

  it("excludes floating nodes, an uncalled function and arbitrary outgoing data edges", () => {
    const graph = source("def unused():", "  dead_ocr: screen.ocr()", "on start:", '  done: log(message="local")');
    graph.nodes.push({ id: "floating_capture", type: "screen.capture" });
    graph.edges.push({ from: "done.result", to: "floating_capture.exec" });
    const python = compile(graph, specs).python;
    expect(python).toContain("def unused():");
    expect(python).toContain("screen.ocr("); // A function definition is emitted, but its body is never called.
    expect(python).toContain("pc = 'done'");
    expect(python).toContain("print('local')\n        break"); // Unreachable states may still be emitted.
    expect(req(graph)).toEqual([]);
  });

  it("follows called definitions and macros, deduplicates repeated calls and terminates recursive definitions", () => {
    const graph = source(
      "def scan():", '  found: node.find(text="button")', "  again: call scan()",
      "macro press():", '  tap: action.swipe(x1=0, y1=0, x2=1, y2=1)',
      "def unused():", "  dead: screen.capture()", "on start:", "  a: call scan()", "  b: call press()", "  c: call scan()",
    );
    const python = compile(graph, specs).python;
    expect(python).toContain("scan()");
    expect(python).toContain("action.swipe(");
    expect(req(graph)).toEqual([
      { capability: "input", nodes: ["tap"] },
      { capability: "nodes", nodes: ["found"] },
    ]);
  });

  it("bypasses disabled nodes and container bodies using the compiler's continuation pins", () => {
    const graph = source("on start:", "  off a: screen.capture()", "  off retry times=2:", "    hidden: screen.ocr()",
      "  ok:", '    next: log(message="ok")', "  failed:", '    other: log(message="failed")');
    const continuation: FlowNode = { id: "after", type: "node.find", inputs: { text: "after" } };
    graph.nodes.push(continuation);
    const retry = graph.nodes.find((node) => node.type === "flow.retry")!;
    graph.edges.push({ from: retry.id + ".completed", to: "after.exec" });
    const python = compile(graph, specs).python;
    expect(python).not.toContain("screen.capture(");
    expect(python).not.toContain("screen.ocr(");
    expect(req(graph)).toEqual([{ capability: "nodes", nodes: ["after"] }]);
  });

  it("uses the compiler's fixed start id and does not invent entry points from other start-shaped nodes", () => {
    const graph = lineGraph([{ id: "shot", type: "screen.capture" }]);
    graph.nodes[0].id = "another_start";
    graph.edges[0].from = "another_start.then";
    expect(compile(graph, specs).python).toContain("pc = ''");
    expect(req(graph)).toEqual([]);
  });

  it.each(["flow.parallel", "flow.sequence", "flow.match"])("includes dynamic execution pins for %s and ignores other output pins", (type) => {
    const graph: FlowGraph = { xflow: 1, name: "dynamic", nodes: [
      { id: "start", type: "event.start" }, { id: "container", type, config: type === "flow.match" ? { cases: '[0,1,2,3,"_"]', subject: "choice" } : {} },
      { id: "inside", type: "screen.capture" }, { id: "after", type: "node.find", inputs: { text: "after" } },
      { id: "not_exec", type: "screen.ocr" },
    ], edges: [
      { from: "start.then", to: "container.exec" },
      { from: "container." + (type === "flow.parallel" ? "b9" : type === "flow.sequence" ? "s8" : "c4"), to: "inside.exec" },
      { from: "container." + (type === "flow.parallel" ? "joined" : type === "flow.sequence" ? "next" : "completed"), to: "after.exec" },
      { from: "container.result", to: "not_exec.exec" },
    ] };
    expect(compile(graph, specs).python).toContain("screen.capture(");
    expect(req(graph)).toEqual([
      { capability: "capture", nodes: ["inside"] }, { capability: "nodes", nodes: ["after"] },
    ]);
  });

  it("includes both conditional paths and terminates execution/data cycles", () => {
    const graph = source("on start:", "  let condition = eq(a=1, b=2)", "  if condition.result:", "    shot: screen.capture()", "  else:", '    touch: action.input(text="hello")');
    expect(compile(graph, specs).python).toContain("if condition:");
    expect(req(graph)).toEqual([
      { capability: "capture", nodes: ["shot"] }, { capability: "input", nodes: ["touch"] },
    ]);
    const cyclic = lineGraph([{ id: "shot", type: "screen.capture" }, { id: "touch", type: "action.back" }]);
    cyclic.edges.push({ from: "touch.then", to: "shot.exec" });
    expect(req(cyclic)).toEqual([
      { capability: "capture", nodes: ["shot"] }, { capability: "input", nodes: ["touch"] },
    ]);
    const dataCycle = lineGraph([{ id: "note", type: "debug.log" }]);
    dataCycle.nodes.push({ id: "a", type: "math.str" }, { id: "b", type: "math.str" });
    dataCycle.edges.push({ from: "a.result", to: "note.message" }, { from: "b.result", to: "a.value" }, { from: "a.result", to: "b.value" });
    expect(req(dataCycle)).toEqual([]);
  });

  it("does not treat control jump targets as fresh calls of disabled or unreachable containers", () => {
    const graph = source("on start:", "  for index in range(0, 2):", "    break", '  after: log(message="finished")');
    graph.nodes.push({ id: "never", type: "screen.capture" });
    graph.edges.push({ from: "index.result", to: "never.exec" });
    expect(compile(graph, specs).python).toContain("break");
    expect(req(graph)).toEqual([]);
  });
});

describe("capability rules and parameter uncertainty", () => {
  it("distinguishes a supplied image from a screen capture using literal/wire/default compiler precedence", () => {
    const graph = lineGraph([
      { id: "live", type: "screen.ocr", inputs: { engine: "mlkit" } },
      { id: "file", type: "screen.ocr", inputs: { image: "res/snapshot.png", engine: "mlkit" } },
      { id: "explicit_null", type: "screen.ocr", inputs: { image: null, engine: "mlkit" } },
    ]);
    graph.nodes.push({ id: "path", type: "data.get", inputs: { name: "image_path" } });
    graph.edges.push({ from: "path.value", to: "file.image" }, { from: "path.value", to: "explicit_null.image" });
    const spec = specs.get("screen.ocr")!;
    const defaults = Object.fromEntries(spec.inputs.filter((pin) => pin.default !== undefined).map((pin) => [pin.name, pin.default!]));
    expect(fillStmt(spec.py!.stmt, graph.nodes.find((node) => node.id === "file")!, graph, defaults, specs)).toContain("image='res/snapshot.png'");
    expect(fillStmt(spec.py!.stmt, graph.nodes.find((node) => node.id === "explicit_null")!, graph, defaults, specs)).toContain("image=None");
    expect(req(graph)).toEqual([
      { capability: "capture", nodes: ["explicit_null", "live"] },
      { capability: "ocr", nodes: ["explicit_null", "file", "live"] },
    ]);
  });

  it("marks a wired image and inherited or dynamic OCR engine unknown rather than inventing screenshot or model readiness", () => {
    const graph = source("param image_path: string = \"res/default.png\"", "on start:", '  let path = get(name="image_path")', "  text: screen.ocr(image=path)");
    expect(compile(graph, specs).python).toContain("image=image_path");
    expect(req(graph)).toEqual([
      { capability: "dependencies", nodes: ["text"], reason: "dynamic-image" },
      { capability: "dependencies", nodes: ["text"], reason: "ocr-engine" },
      { capability: "ocr", nodes: ["text"] },
    ]);
  });

  it("keeps a subflow image argument unknown instead of using the callee pin's missing default as None", () => {
    const graph = source("def read_picture(picture):", '  text: screen.ocr(image=picture, engine="mlkit")', "on start:", '  c: call read_picture(picture="res/example.png")');
    expect(compile(graph, specs).python).toContain("image=picture");
    expect(req(graph)).toEqual([
      { capability: "dependencies", nodes: ["text"], reason: "dynamic-image" }, { capability: "ocr", nodes: ["text"] },
    ]);
  });

  it("walks incoming pure dependencies without running a non-executed data source", () => {
    const graph = source("on start:", '  note: log(message=concat(a="value=", b=str(value=1)))');
    expect(compile(graph, specs).python).toContain("str(1)");
    expect(req(graph)).toEqual([]);
    graph.nodes.push({ id: "unrun_capture", type: "screen.capture" });
    const literal = graph.nodes.find((node) => node.type === "math.str")!;
    delete literal.inputs!.value;
    graph.edges.push({ from: "unrun_capture.result", to: literal.id + ".value" });
    expect(fillStmt(specs.get("math.str")!.py!.stmt, literal, graph, {}, specs)).toBe("str(unrun_capture)");
    expect(req(graph)).toEqual([{ capability: "dependencies", nodes: ["unrun_capture"], reason: "unexecuted-source" }]);
  });

  it("does not require capture for status, file/array utilities, selector construction or existing tree data", () => {
    const graph = lineGraph([
      { id: "size", type: "screen.size" }, { id: "state", type: "screen.capture_status" },
      { id: "read", type: "screen.imread", inputs: { path: "res/snapshot.png" } },
      { id: "select", type: "node.Selector.text", inputs: { value: "button" } },
      { id: "tree", type: "tree.walk", inputs: { roots: null } },
      { id: "template", type: "image.match_template", inputs: { source: null, part: "res/icon.png", offset: null } },
      { id: "models", type: "models.installed" }, { id: "off_cache", type: "screen.cache", inputs: { enabled: false } },
    ]);
    expect(req(graph)).toEqual([]);
  });

  it("checks cache enablement and distinguishes array input from image=None", () => {
    const graph = lineGraph([
      { id: "cache", type: "screen.cache" }, { id: "off", type: "image.set_cache", inputs: { enabled: false } },
      { id: "converted", type: "image.to_bgr", inputs: { image: "res/photo.png" } },
      { id: "live", type: "image.to_bgr", inputs: { image: null } }, { id: "dynamic", type: "image.set_cache" },
    ]);
    expect(req(graph)).toEqual([
      { capability: "capture", nodes: ["cache", "live"] }, { capability: "dependencies", nodes: ["dynamic"], reason: "dynamic-cache" },
    ]);
  });

  it("reports model and root-key dependencies without treating hardware, arbitrary Python or unknown APIs as verified", () => {
    const graph = lineGraph([
      { id: "detect", type: "screen.detect", inputs: { model: "res/model.onnx", image: "res/input.png" } },
      { id: "raw_key", type: "action.Key.code", inputs: { keycode: 4 } },
      { id: "hid", type: "action.Hid.click" }, { id: "extension", type: "new_runtime.run" },
      { id: "code", type: "code.python", config: { source: "screen.capture()" } },
    ]);
    expect(req(graph)).toEqual([
      { capability: "code", nodes: ["code"] },
      { capability: "dependencies", nodes: ["detect"], reason: "model-runtime" },
      { capability: "dependencies", nodes: ["raw_key"], reason: "root-key" },
      { capability: "dependencies", nodes: ["extension", "hid"], reason: "unverified-node" },
      { capability: "input", nodes: ["raw_key"] },
    ]);
  });

  it("keeps unknown nodes unknown even when their namespace resembles a known pure or tree API", () => {
    const graph = lineGraph([
      { id: "math", type: "math.device_call" }, { id: "tree", type: "tree.future_capture" },
      { id: "xpath", type: "xpath.remote_query" }, { id: "known_name", type: "action.back" },
    ]);
    const customSpecs = new Map(specs);
    customSpecs.delete("action.back");
    customSpecs.set("math.device_call", { ...specs.get("math.str")!, type: "math.device_call" });
    expect(collectFlowRequirements(graph, customSpecs)).toEqual([
      { capability: "dependencies", nodes: ["known_name", "math", "tree", "xpath"], reason: "unverified-node" },
    ]);
  });

  it("does not trust folded origin after the executable Python changes", () => {
    const graph = source("on start:", "  shot: screen.capture()");
    const folded = foldGraph(graph, ["shot"], "code", specs);
    const code = folded.nodes.find((node) => node.id === "code")!;
    code.config!.source = "print('the origin is stale')";
    expect(compile(folded, specs).python).toContain("the origin is stale");
    expect(req(folded)).toEqual([{ capability: "code", nodes: ["code"] }]);
  });
});
