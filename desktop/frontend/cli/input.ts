import { parse, registerNodeAliases, type FlowGraph, type NodeSpec } from "../src/flow/dsl";

const ID = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PIN_REF = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_DEPTH = 64;
type Row = Record<string, unknown>;

function fail(path: string, message: string): never {
  throw new Error(path + ": " + message);
}

function object(value: unknown, path: string): Row {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(path, "expected an object");
  return value as Row;
}

function array(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, "expected an array");
  return value;
}

function fields(row: Row, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(row)) {
    if (!allowed.includes(key)) fail(path + "." + key, "unsupported field");
  }
}

function present(row: Row, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(row, key);
}

function string(value: unknown, path: string): string {
  if (typeof value !== "string") fail(path, "expected a string");
  return value;
}

function identifier(value: unknown, path: string): string {
  const result = string(value, path);
  if (!ID.test(result)) fail(path, "expected an identifier");
  return result;
}

function boolean(value: unknown, path: string): void {
  if (typeof value !== "boolean") fail(path, "expected a boolean");
}

function scalar(value: unknown, path: string): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  fail(path, "expected a finite scalar (string, number, boolean or null)");
}

function scalars(value: unknown, path: string): void {
  for (const [key, item] of Object.entries(object(value, path))) scalar(item, path + "." + key);
}

/** Bound untrusted JSON before walking saved subgraphs recursively. */
function checkDepth(value: unknown): void {
  const pending = [{ value, depth: 0 }];
  while (pending.length) {
    const item = pending.pop()!;
    if (item.value === null || typeof item.value !== "object") continue;
    if (item.depth > MAX_DEPTH) fail("flow", "maximum nesting depth is " + MAX_DEPTH);
    for (const child of Object.values(item.value)) pending.push({ value: child, depth: item.depth + 1 });
  }
}

/** The DSL parser recurses through indented blocks and nested call arguments. */
function checkDslDepth(text: string): void {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if ((line.match(/^ */)?.[0].length ?? 0) > MAX_DEPTH * 2) fail("flow", "maximum nesting depth is " + MAX_DEPTH);
    let end = line.length;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === "#") { end = index; break; }
      else if (char === "[" || char === "{") fail("flow", "expected scalar literals, arrays and objects are unsupported");
      else if (char === "(") {
        depth += 1;
        if (depth > MAX_DEPTH) fail("flow", "maximum nesting depth is " + MAX_DEPTH);
      } else if (char === ")" || char === "]" || char === "}") depth -= 1;
    }
    // The parser serializes locals into config.locals; JSON.stringify would turn
    // an overflowing numeric default into null before the graph check can see it.
    const local = /^\s*local\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*(.+)$/.exec(line.slice(0, end));
    if (local) scalar(JSON.parse(local[2]), "flow.local." + local[1] + ".default");
  }
}

function variables(value: unknown, path: string): void {
  for (const [index, item] of array(value, path).entries()) {
    const at = path + "[" + index + "]";
    const row = object(item, at);
    fields(row, ["name", "type", "default", "doc", "category", "editable"], at);
    identifier(row.name, at + ".name");
    if (!string(row.type, at + ".type").trim()) fail(at + ".type", "must not be empty");
    if (present(row, "default")) scalar(row.default, at + ".default");
    if (present(row, "doc")) string(row.doc, at + ".doc");
    if (present(row, "category")) string(row.category, at + ".category");
    if (present(row, "editable")) boolean(row.editable, at + ".editable");
  }
}

function edges(value: unknown, path: string): void {
  for (const [index, item] of array(value, path).entries()) {
    const at = path + "[" + index + "]";
    const row = object(item, at);
    fields(row, ["from", "to"], at);
    for (const key of ["from", "to"]) {
      if (!PIN_REF.test(string(row[key], at + "." + key))) fail(at + "." + key, "expected node.pin");
    }
  }
}

function origin(value: unknown, path: string, specs: Map<string, NodeSpec>): void {
  const row = object(value, path);
  fields(row, ["nodes", "edges", "entry", "execOut", "dataIn", "dataOut"], path);
  nodes(row.nodes, path + ".nodes", specs);
  edges(row.edges, path + ".edges");
  if (row.entry !== null) identifier(row.entry, path + ".entry");
  for (const key of ["execOut", "dataIn", "dataOut"]) {
    const names = key === "dataIn" ? ["codePin", "to", "pin"] : ["codePin", "from", "pin"];
    for (const [index, item] of array(row[key], path + "." + key).entries()) {
      const at = path + "." + key + "[" + index + "]";
      const mapping = object(item, at);
      fields(mapping, names, at);
      for (const name of names) identifier(mapping[name], at + "." + name);
    }
  }
}

function nodes(value: unknown, path: string, specs: Map<string, NodeSpec>): Row[] {
  const ids = new Set<string>();
  return array(value, path).map((item, index) => {
    const at = path + "[" + index + "]";
    const row = object(item, at);
    fields(row, ["id", "type", "v", "inputs", "config", "meta"], at);
    const id = identifier(row.id, at + ".id");
    if (ids.has(id)) fail(at + ".id", "duplicate node id: " + id);
    ids.add(id);
    const type = string(row.type, at + ".type");
    if (!specs.has(type)) fail(at + ".type", "unknown node type: " + type);
    if (present(row, "v") && (typeof row.v !== "number" || !Number.isInteger(row.v) || row.v < 1)) fail(at + ".v", "expected a positive integer");
    for (const key of ["inputs", "config"]) if (present(row, key)) scalars(row[key], at + "." + key);
    if ((type === "flow.def" || type === "flow.macro") && row.config && present(row.config as Row, "locals")) {
      const localPath = at + ".config.locals";
      const raw = string((row.config as Row).locals, localPath);
      if (raw) {
        let declarations: unknown;
        try { declarations = JSON.parse(raw); }
        catch { fail(localPath, "expected a JSON array of local declarations"); }
        checkDepth(declarations);
        variables(declarations, localPath);
      }
    }
    if (present(row, "meta")) {
      const meta = object(row.meta, at + ".meta");
      fields(meta, ["comment", "disabled", "origin"], at + ".meta");
      if (present(meta, "comment")) string(meta.comment, at + ".meta.comment");
      if (present(meta, "disabled")) boolean(meta.disabled, at + ".meta.disabled");
      if (present(meta, "origin")) origin(meta.origin, at + ".meta.origin", specs);
    }
    return row;
  });
}

/** Read only the graph representation supported by the reference compiler. */
export function readFlow(text: string, format: "dsl" | "json", specs: Map<string, NodeSpec>): FlowGraph {
  const source = text.replace(/^\uFEFF/, "");
  if (format === "dsl") checkDslDepth(source);
  registerNodeAliases(specs.values());
  const value: unknown = format === "dsl" ? parse(source) : JSON.parse(source);
  checkDepth(value);
  const row = object(value, "flow");
  fields(row, ["xflow", "name", "nodes", "edges", "variables", "env", "params", "registry"], "flow");
  if (row.xflow !== 1) fail("flow.xflow", "only xflow version 1 is supported");
  identifier(row.name, "flow.name");
  const entries = nodes(row.nodes, "flow.nodes", specs).filter((node) => node.type === "event.start");
  if (entries.length !== 1 || entries[0].id !== "start") fail("flow.nodes", "expected exactly one event.start with id=start");
  edges(row.edges, "flow.edges");
  for (const key of ["variables", "params"]) if (present(row, key)) variables(row[key], "flow." + key);
  if (present(row, "env")) {
    for (const [index, item] of array(row.env, "flow.env").entries()) {
      const at = "flow.env[" + index + "]";
      const env = object(item, at);
      fields(env, ["name", "secret"], at);
      identifier(env.name, at + ".name");
      if (present(env, "secret")) boolean(env.secret, at + ".secret");
    }
  }
  if (present(row, "registry")) {
    for (const [key, item] of Object.entries(object(row.registry, "flow.registry"))) string(item, "flow.registry." + key);
  }
  return row as unknown as FlowGraph;
}
