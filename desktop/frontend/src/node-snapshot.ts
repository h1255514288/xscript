import type { UiNode } from "./ui-tree";

/** A saved observation. The tree and screenshot are independent device captures. */
export interface NodeSnapshot {
  format: "xscript-node-snapshot";
  version: 1;
  capturedAt: number;
  source: { deviceId: string; name: string; status: Record<string, unknown> };
  tree: {
    mode: 0 | 1;
    width: number;
    height: number;
    roots: UiNode[];
    startedAt: number;
    finishedAt: number;
  };
  screenshot: {
    mime: "image/png";
    base64: string;
    width: number;
    height: number;
    startedAt: number;
    finishedAt: number;
  } | null;
  screenshotError?: string;
}

export interface SnapshotFilter {
  field: "id" | "text" | "desc" | "type" | "path" | "clickable";
  op: "exact" | "contains";
  value: string | boolean;
}

export type SnapshotWarning = "simple-tree" | "separate-captures" | "size-mismatch" | "screenshot-missing";

const FIELDS = new Set(["id", "text", "desc", "type", "path", "clickable"]);

function validateFilters(filters: readonly SnapshotFilter[], requireFilter: boolean): void {
  if (!Array.isArray(filters) || (requireFilter && filters.length === 0)) throw new Error("snapshot-filter-required");
  for (const filter of filters) {
    if (!filter || !FIELDS.has(filter.field) || (filter.op !== "exact" && filter.op !== "contains")) {
      throw new Error("snapshot-filter-invalid");
    }
    if (filter.field === "clickable") {
      if (filter.op !== "exact" || typeof filter.value !== "boolean") throw new Error("snapshot-filter-boolean");
    } else if (typeof filter.value !== "string" || (filter.op === "contains" && filter.value.length === 0)) {
      throw new Error("snapshot-filter-string");
    }
  }
}

/** Matches android/tree.py match_filter: missing strings are empty; missing clickable is false. */
function matches(node: UiNode, filter: SnapshotFilter): boolean {
  if (filter.field === "clickable") return Boolean(node.clickable) === filter.value;
  const actual = node[filter.field] ?? "";
  const expected = filter.value as string;
  if (filter.op === "contains") return actual.includes(expected);
  if (actual === expected) return true;
  if (filter.field === "type") return actual.slice(actual.lastIndexOf(".") + 1) === expected;
  if (filter.field === "id") {
    const delimiter = actual.indexOf(":id/");
    return delimiter >= 0 && actual.slice(delimiter + 4) === expected;
  }
  return false;
}

/** AND filters over every retained node, in runtime document order. Does not contact a device. */
export function querySnapshot(snapshot: NodeSnapshot, filters: readonly SnapshotFilter[]): UiNode[] {
  validateFilters(filters, true);
  const found: UiNode[] = [];
  const stack = [...snapshot.tree.roots].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    // tree.match_node rejects an empty dict even when its missing fields would otherwise match.
    if (Object.keys(node).length > 0 && filters.every((filter) => matches(node, filter))) found.push(node);
    const children = node.children ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
  }
  return found;
}

/** ASCII Python literal, including control characters, lone surrogates and astral code points. */
function pythonString(value: string): string {
  let out = '"';
  for (const char of value) {
    const point = char.codePointAt(0)!;
    if (char === '"' || char === "\\") out += "\\" + char;
    else if (point < 32 || point === 127) out += "\\x" + point.toString(16).padStart(2, "0");
    else if (point > 126) out += (point > 0xffff ? "\\U" : "\\u") + point.toString(16).padStart(point > 0xffff ? 8 : 4, "0");
    else out += char;
  }
  return out + '"';
}

/** Copyable device query only; generating this text never evaluates Python or verifies a live device. */
export function snapshotQueryCode(filters: readonly SnapshotFilter[], mode: 0 | 1 = 0): string {
  validateFilters(filters, false);
  if (mode !== 0 && mode !== 1) throw new Error("snapshot-mode-invalid");
  let chain = mode === 1 ? "node.Selector(1)" : "node.Selector()";
  for (const filter of filters) {
    if (filter.field === "clickable") {
      chain += `.clickable(${filter.value ? "True" : "False"})`;
    } else {
      const value = pythonString(filter.value as string);
      if (filter.op === "exact") chain += `.${filter.field}(${value})`;
      else if (filter.field === "text" || filter.field === "desc") chain += `.${filter.field}_contains(${value})`;
      // id/type/path have no contains method. Regex would differ from literal contains in tree.match_filter.
      else chain += `.filter(lambda n: ${value} in (n.get("${filter.field}") or ""))`;
    }
  }
  return `from xscript.android import node\n# Only checked against an offline snapshot; verify separately on the device.\nmatches = ${chain}.find_all()`;
}

/** Stable warning codes; presentation and translation belong to the snapshot page. */
export function snapshotWarnings(snapshot: NodeSnapshot): SnapshotWarning[] {
  const warnings: SnapshotWarning[] = [];
  if (snapshot.tree.mode === 0) warnings.push("simple-tree");
  if (snapshot.screenshot === null) warnings.push("screenshot-missing");
  else {
    warnings.push("separate-captures");
    if (snapshot.tree.width !== snapshot.screenshot.width || snapshot.tree.height !== snapshot.screenshot.height) {
      warnings.push("size-mismatch");
    }
  }
  return warnings;
}
