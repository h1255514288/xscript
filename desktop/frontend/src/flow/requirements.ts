import type { FlowGraph, FlowNode, NodeSpec } from "./dsl";

export type FlowCapability = "input" | "nodes" | "capture" | "ocr" | "dependencies" | "code";

/** Requirements are observations about possible execution, never a claim of device readiness. */
export interface FlowRequirement {
  capability: FlowCapability;
  nodes: string[];
  reason?: string;
}

const INPUT = new Set([
  "action.click", "action.long_click", "action.swipe", "action.gesture", "action.path", "action.input",
  "action.back", "action.home", "action.recents", "action.Touch.down", "action.Touch.move", "action.Touch.up",
  "action.Key.back", "action.Key.home", "action.Key.recents", "action.Key.notifications", "action.Key.quick_settings",
  "action.Key.lock_screen", "action.Key.screenshot", "action.Key.power_dialog", "action.Key.code",
  "node.Node.click", "node.Node.long_click", "node.Node.set_text", "node.Node.scroll", "yolo.Detection.click",
]);
const NODES = new Set([
  "node.find", "node.dump", "node.Selector.find", "node.Selector.find_all", "node.Selector.exists",
  "node.Selector.wait_gone", "node.Node.find", "node.Node.find_all", "node.Node.set_text", "node.Node.scroll",
]);
const CAPTURE = new Set([
  "screen.capture", "screen.capture_cv", "screen.capture_bitmap", "screen.capture_pil", "image.capture_bgr", "image.capture_rgba",
  "screen.wait_image", "screen.wait_enabled", "screen.ocr_wait", "screen.ocr_click", "screen.ai_click", "ai.wait", "ai.click",
]);
const IMAGE = new Set([
  "screen.get_color", "screen.compare_colors", "screen.find_colors", "screen.find_all_colors", "screen.count_color",
  "screen.find_color_blobs", "screen.dominant_colors", "screen.find_image", "screen.find_all_images", "screen.image_state",
  "screen.ocr", "screen.ocr_find", "screen.ocr_find_all", "screen.detect", "screen.ai_find", "screen.ai_find_all", "screen.ai_ask",
  "image.get_pixel", "image.compare_colors", "image.find_colors", "image.count_color", "image.find_color_blobs",
  "image.dominant_colors", "image.find_templates", "image.ocr", "image.to_bgr",
  "paddle.ocr", "paddle.ocr_find", "paddle.ocr_find_all", "yolo.Yolo.detect", "ai.find", "ai.find_all", "ai.ask", "ai.exists",
]);
const OCR = new Set([
  "screen.ocr", "screen.ocr_find", "screen.ocr_find_all", "screen.ocr_wait", "screen.ocr_click", "image.ocr",
  "paddle.ocr", "paddle.ocr_find", "paddle.ocr_find_all",
]);
const MODEL = new Set(["screen.detect", "yolo.load", "yolo.Yolo.detect", "onnx.load", "onnx.Session.run", "onnx.Session.run_argmax", "onnx.Session.run_first"]);
const AI = new Set(["ai.find", "ai.find_all", "ai.ask", "ai.exists", "ai.wait", "ai.click", "screen.ai_find", "screen.ai_find_all", "screen.ai_ask", "screen.ai_click"]);
const LOCAL = new Set([
  "event.start", "flow.branch", "flow.call", "flow.def", "flow.macro", "flow.for_range", "flow.for_each", "flow.while",
  "flow.wait", "flow.wait_until", "flow.retry", "flow.try", "flow.parallel", "flow.sequence", "flow.match", "flow.merge", "flow.end",
  "debug.log", "data.get", "data.set", "data.must", "data.default", "action.app.open", "action.sleep",
  "screen.size", "screen.capture_status", "screen.strict_capture", "screen.set_ocr_engine", "screen.imread",
  "image.imread", "image.bgr_to_raw", "image.raw_to_rgba", "image.rgba_to_bgr", "image.hex_to_rgb", "image.parse_color_points",
  "image.color_tolerance", "image.diff_from_similarity", "image.sort_by_ori", "image.ocr_filter", "image.match_template",
  "image.OcrRegion.centerX", "image.OcrRegion.centerY", "image.OcrRegion.height", "image.OcrRegion.width",
  "image.OcrResult.get", "image.OcrResult.keys", "image.OcrResult.to_dict",
  "models.directory", "models.path", "models.sha256", "models.installed", "yolo.decode", "yolo.nms", "yolo.letterbox",
  "yolo.Detection.get", "yolo.Detection.height", "yolo.Detection.width", "yolo.Detection.to_dict", "yolo.Yolo.label", "yolo.Yolo.nc",
  "node.Node.bottom", "node.Node.center_x", "node.Node.center_y", "node.Node.children", "node.Node.height", "node.Node.left",
  "node.Node.raw", "node.Node.right", "node.Node.to_dict", "node.Node.top", "node.Node.width",
  "tree.collect_matches", "tree.collect_related", "tree.find_by_path", "tree.index_tree", "tree.Indexed.path",
  "tree.match_filter", "tree.match_node", "tree.match_string", "tree.parse_xpath", "tree.Pipeline.add_filter",
  "tree.Pipeline.add_relation", "tree.Pipeline.copy", "tree.Pipeline.run", "tree.relate", "tree.run_xpath", "tree.walk",
  "xpath.compile_xpath", "xpath.select",
]);
const LOCAL_PURE = new Set([
  "math.add", "math.sub", "math.mul", "math.div", "math.mod", "math.eq", "math.ne", "math.lt", "math.gt", "math.le", "math.ge",
  "math.float", "math.int", "math.str", "math.bool", "math.floor", "math.random", "math.clamp", "logic.and", "logic.or", "logic.not",
  "string.concat", "string.format", "string.slice", "string.contains", "string.replace", "string.split", "string.regex", "string.len",
  "list.at", "list.push", "list.drop", "list.sort", "list.filter", "list.map", "dict.key", "dict.put", "json.parse", "json.dump",
  "time.now", "time.format", "time.diff",
]);
const SELECTOR_LOCAL = new Set([
  "checkable", "checked", "class_path", "click", "clickable", "copy", "desc", "desc_contains", "descendant", "editable",
  "enabled", "filter", "focusable", "focused", "hint", "id", "input", "long_click", "long_clickable", "package", "path",
  "regex", "scroll", "scrollable", "selected", "text", "text_contains", "text_matches", "type", "visible", "within",
]);

// Match dsl.ts: only these families are evaluated while reading an incoming data pin.
function compilerPure(node: FlowNode): boolean {
  return /^(math|logic|string|list|dict|json|time)\./.test(node.type) || node.type === "data.get";
}

type InputValue = { known: true; value: string | number | boolean | null } | { known: false };
const refNode = (ref: string) => ref.slice(0, ref.indexOf("."));
const refPin = (ref: string) => ref.slice(ref.indexOf(".") + 1);

/**
 * Inspect the editor's executable graph without running Python or probing a device.
 * Both possible branch outcomes are included. Arbitrary code, resources and dynamic inputs remain unknown.
 */
export function collectFlowRequirements(graph: FlowGraph, specs: Map<string, NodeSpec>): FlowRequirement[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const groups = new Map<string, { capability: FlowCapability; reason?: string; nodes: Set<string> }>();
  const active = new Set<string>();
  const visited = new Set<string>();
  const called = new Set<string>();
  const out = (id: string, pin: string) => graph.edges.find((edge) => edge.from === id + "." + pin);
  const add = (capability: FlowCapability, id: string, reason?: string) => {
    const key = capability + ":" + (reason ?? "");
    let row = groups.get(key);
    if (!row) {
      row = { capability, ...(reason ? { reason } : {}), nodes: new Set() };
      groups.set(key, row);
    }
    row.nodes.add(id);
  };
  const input = (node: FlowNode, pin: string): InputValue => {
    // The compiler gives a literal precedence over a wire, and a wire precedence over a spec default.
    const literal = node.inputs?.[pin];
    if (literal !== undefined) return { known: true, value: literal };
    if (graph.edges.some((edge) => edge.to === node.id + "." + pin)) return { known: false };
    const fallback = specs.get(node.type)?.inputs.find((item) => item.name === pin)?.default;
    return fallback === undefined ? { known: false } : { known: true, value: fallback };
  };
  const image = (node: FlowNode, pin = "image") => {
    const value = input(node, pin);
    if (!value.known) add("dependencies", node.id, "dynamic-image");
    else if (value.value === null) add("capture", node.id);
  };
  const classify = (node: FlowNode) => {
    const type = node.type;
    if (type === "code.python") { add("code", node.id); return; }
    if (!specs.has(type)) { add("dependencies", node.id, "unverified-node"); return; }
    let known = false;
    if (INPUT.has(type)) { add("input", node.id); known = true; }
    if (NODES.has(type)) { add("nodes", node.id); known = true; }
    if (CAPTURE.has(type)) { add("capture", node.id); known = true; }
    if (IMAGE.has(type)) { image(node); known = true; }
    if (OCR.has(type)) {
      add("ocr", node.id);
      const engine = input(node, "engine");
      // engine=None consults mutable process configuration; never assume that it still means ML Kit.
      if (type.startsWith("paddle.")) add("dependencies", node.id, "model-runtime");
      else if (type !== "image.ocr" && (!engine.known || engine.value !== "mlkit")) add("dependencies", node.id, "ocr-engine");
      known = true;
    }
    if (MODEL.has(type)) { add("dependencies", node.id, "model-runtime"); known = true; }
    if (AI.has(type)) { add("dependencies", node.id, "ai-runtime"); known = true; }
    if (type === "screen.ocr_click" || type === "screen.ai_click" || type === "ai.click") add("input", node.id);
    if (type === "action.Key.code") add("dependencies", node.id, "root-key");
    if (type === "screen.cache" || type === "image.set_cache") {
      const enabled = input(node, "enabled");
      if (!enabled.known) add("dependencies", node.id, "dynamic-cache");
      else if (Boolean(enabled.value)) add("capture", node.id);
      known = true;
    }
    const selectorLocal = type.startsWith("node.Selector.") && SELECTOR_LOCAL.has(type.slice("node.Selector.".length));
    if (!known && !LOCAL.has(type) && !LOCAL_PURE.has(type) && !selectorLocal) {
      add("dependencies", node.id, "unverified-node");
    }
  };
  const pins = (node: FlowNode): string[] => {
    const dynamic = (pattern: RegExp) => [...new Set(graph.edges.filter((edge) => refNode(edge.from) === node.id)
      .map((edge) => refPin(edge.from)).filter((pin) => pattern.test(pin)))];
    switch (node.type) {
      case "flow.branch": return ["then", "else"];
      case "flow.try": return ["body", "handler", "completed"];
      case "flow.parallel": return [...dynamic(/^b\d+$/), "joined"];
      case "flow.sequence": return [...dynamic(/^s\d+$/), "next"];
      case "flow.match": {
        try {
          const cases: unknown = JSON.parse(String(node.config?.cases ?? "[]"));
          return [...(Array.isArray(cases) ? cases.map((_item, index) => "c" + index) : []), "completed"];
        } catch { return ["completed"]; }
      }
      case "flow.wait_until": return ["then", "timeout"];
      case "flow.retry": return ["body", "ok", "failed"];
      case "flow.for_range": case "flow.for_each": case "flow.while": return ["body", "completed"];
      case "flow.end": return [];
      default: return ["then"];
    }
  };
  const queue: string[] = [];
  const follow = (edge: FlowGraph["edges"][number] | undefined) => {
    if (!edge) return;
    const pin = refPin(edge.to);
    // A control signal leaves/repeats an existing container; it does not execute it as a fresh node.
    if (pin === "break") {
      const exit = out(refNode(edge.to), "completed");
      if (exit) queue.push(refNode(exit.to));
    } else if (pin !== "continue" && pin !== "fail") queue.push(refNode(edge.to));
  };
  if (byId.get("start")?.type === "event.start") follow(out("start", "then"));
  while (queue.length) {
    const id = queue.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = byId.get(id);
    if (!node) continue;
    if (node.meta?.disabled) {
      // This deliberately mirrors disabledNext in dsl.ts, including its current completed pin for parallel.
      const region = ["flow.for_range", "flow.for_each", "flow.while", "flow.branch", "flow.match", "flow.try", "flow.wait_until", "flow.retry", "flow.parallel"].includes(node.type);
      follow(region ? out(id, "completed") : node.type === "flow.sequence" ? out(id, "next") : out(id, "then") ?? out(id, "next"));
      continue;
    }
    active.add(id);
    classify(node);
    if (node.type === "flow.call") {
      const callee = String(node.config?.callee ?? "");
      const def = byId.get(callee);
      if (!def || !["flow.def", "flow.macro"].includes(def.type)) add("dependencies", id, "missing-callee");
      else if (!called.has(callee)) { called.add(callee); follow(out(callee, "body")); }
    }
    for (const pin of pins(node)) follow(out(id, pin));
  }
  const dataSeen = new Set<string>();
  const visitData = (id: string) => {
    if (dataSeen.has(id)) return;
    dataSeen.add(id);
    const node = byId.get(id);
    if (!node || node.meta?.disabled) return;
    for (const edge of graph.edges) {
      if (refNode(edge.to) !== id) continue;
      const pin = refPin(edge.to);
      if (["exec", "break", "continue", "fail"].includes(pin) || node.inputs?.[pin] !== undefined) continue;
      const source = byId.get(refNode(edge.from));
      if (!source || source.meta?.disabled || source.type === "flow.def" || source.type === "flow.macro") continue;
      if (compilerPure(source)) { classify(source); visitData(source.id); }
      else if (!active.has(source.id)) add("dependencies", source.id, "unexecuted-source");
    }
  };
  for (const id of active) visitData(id);
  return [...groups.values()].map((row) => ({ capability: row.capability, nodes: [...row.nodes].sort(), ...(row.reason ? { reason: row.reason } : {}) }))
    .sort((a, b) => (a.capability + ":" + (a.reason ?? "")).localeCompare(b.capability + ":" + (b.reason ?? "")));
}
