import { codeFunctionName, codePins, isPure, pyIdent, readLocals, shouldInline, type FlowGraph, type FlowNode, type NodeSpec } from "./dsl";
import type { Diagnostic } from "./diagnostics";

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const EXEC_INPUT = /\.(exec|break|continue|fail)$/;

interface Scope {
  names: Map<string, { name: string; generated?: boolean }>;
}

/** Names are checked where the compiler binds them, without inspecting Python code bodies. */
export function identifierDiagnostics(graph: FlowGraph, specs?: Map<string, NodeSpec>): Diagnostic[] {
  const out: Diagnostic[] = [];
  const global: Scope = { names: new Map() };
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const definitions = graph.nodes.filter((node) => node.type === "flow.def" || node.type === "flow.macro");
  const localScopes = new Map(definitions.map((node) => [node.id, { names: new Map() } as Scope]));
  const owners = new Map<string, Set<Scope>>();
  const exec = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const execIncoming = new Set<string>();
  const nodeOf = (ref: string) => ref.slice(0, ref.indexOf("."));
  for (const edge of graph.edges) {
    const from = nodeOf(edge.from);
    const to = nodeOf(edge.to);
    const map = EXEC_INPUT.test(edge.to) ? exec : incoming;
    const key = map === exec ? from : to;
    const list = map.get(key);
    if (list) list.push(map === exec ? to : from);
    else map.set(key, [map === exec ? to : from]);
    if (map === exec) execIncoming.add(to);
  }
  const body = (node: FlowNode) => graph.edges.find((edge) => edge.from === node.id + ".body")?.to;
  const visit = (entry: string, scope: Scope) => {
    const pending = [entry];
    const seen = new Set<string>();
    while (pending.length) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const node = byId.get(id);
      if (!node || node.type === "flow.def" || node.type === "flow.macro" || node.type === "event.start") continue;
      const scopes = owners.get(id) ?? new Set<Scope>();
      scopes.add(scope);
      owners.set(id, scopes);
      pending.push(...(exec.get(id) ?? []));
      // A macro body is emitted in its caller's scope; def bodies get their own scope below.
      const callee = node.type === "flow.call" ? byId.get(String(node.config?.callee ?? "")) : undefined;
      const inline = callee?.type === "flow.macro" ? body(callee) : undefined;
      if (inline) pending.push(nodeOf(inline));
      for (const source of incoming.get(id) ?? []) {
        const dependency = byId.get(source);
        if (!dependency) continue;
        const pure = specs ? specs.get(dependency.type)?.exec.in.length === 0 : !execIncoming.has(source);
        if (pure) pending.push(source);
      }
    }
  };
  const start = graph.edges.find((edge) => edge.from === "start.then")?.to;
  if (start) visit(nodeOf(start), global);
  for (const node of definitions) {
    const entry = body(node);
    if (entry && node.type === "flow.def") visit(nodeOf(entry), localScopes.get(node.id)!);
  }

  const report = (message: string, node?: string) => out.push({ code: "E303", severity: "error", node, message });
  const add = (scope: Scope, name: string, node?: string, unique = false, generated = false) => {
    if (name === "__debug__") {
      report("Python 不允许绑定名称 __debug__", node);
      return;
    }
    const emitted = pyIdent(name);
    const prior = scope.names.get(emitted);
    if (prior !== undefined && (prior.name !== name || unique || prior.generated || generated)) {
      report(prior.generated || generated
        ? "名称 " + emitted + " 与编译器生成的代码辅助函数冲突"
        : prior.name === name ? "重复的形参 " + name : "名称 " + prior.name + " 和 " + name + " 都编译为 " + emitted, node);
    } else scope.names.set(emitted, { name, generated });
  };
  const bindsId = (node: FlowNode): boolean => {
    if (isPure(node)) return graph.edges.some((edge) => edge.from.startsWith(node.id + ".")) && !shouldInline(graph, node);
    if (node.type === "flow.for_range" || node.type === "flow.for_each" || node.type === "flow.merge") return true;
    if (node.type === "flow.call") return Boolean(byId.get(String(node.config?.callee ?? ""))?.config?.returns);
    if (node.type === "code.python") return !node.meta?.origin && codePins(node).outputs.length > 0;
    // A node label is only a trace/source-map marker unless its compile template
    // writes that name. Output pins alone do not imply a Python assignment.
    const stmt = specs?.get(node.type)?.py?.stmt;
    if (stmt) {
      if (/(?:^|[;\n])\s*\{id\}\s*=(?!=)/.test(stmt)) return true;
      return /(?:^|[;\n])\s*\{node\}\s*=(?!=)/.test(stmt)
        && node.inputs?.node === undefined && !graph.edges.some((edge) => edge.to === node.id + ".node");
    }
    // Without a registry only infer assignments that the built-in compiler owns.
    return node.type === "node.find" || node.type === "data.must" || node.type === "data.default";
  };
  for (const row of [...(graph.variables ?? []), ...(graph.env ?? []), ...(graph.params ?? [])]) add(global, row.name);
  for (const node of graph.nodes) {
    if (node.type === "flow.def") {
      add(global, node.id, node.id);
      continue;
    }
    if (node.meta?.disabled || node.type === "event.start" || node.type === "flow.macro") continue;
    for (const scope of owners.get(node.id) ?? [global]) {
      if (bindsId(node)) add(scope, node.id, node.id);
      if (node.type === "data.set" && typeof node.inputs?.name === "string") add(scope, node.inputs.name, node.id);
      if (node.type === "code.python") add(scope, codeFunctionName(node.id), node.id, false, true);
    }
  }
  for (const node of definitions) {
    const scope = localScopes.get(node.id)!;
    const parameters: Scope = { names: new Map() };
    const raw = node.config?.params;
    if (raw !== undefined && (typeof raw !== "string" || raw.trim() !== "")) {
      if (typeof raw !== "string") report("子流程形参必须是逗号分隔的标识符", node.id);
      else for (const part of raw.split(",")) {
        const name = part.trim();
        if (!IDENTIFIER.test(name)) report("无效的子流程形参 " + JSON.stringify(name), node.id);
        else {
          const count = out.length;
          add(parameters, name, node.id, true);
          if (out.length === count) add(scope, name, node.id);
        }
      }
    }
    // Local declarations are already parsed by the DSL. Check their emitted names,
    // while leaving malformed serialized locals to the compiler's existing handling.
    for (const local of readLocals(node)) {
      if (typeof local?.name === "string") add(scope, local.name, node.id);
    }
  }
  for (const node of graph.nodes) {
    if (node.type !== "code.python" || node.meta?.origin || node.meta?.disabled) continue;
    const scope: Scope = { names: new Map() };
    for (const pin of codePins(node).inputs) add(scope, pin.name, node.id, true);
  }
  return out;
}
