import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { version } from "../package.json";
import { compile, type CompileResult } from "../src/flow/dsl";
import { diagnose, type Diagnostic } from "../src/flow/diagnostics";
import { builtinSpecs } from "../src/flow/specs";
import { sourceMap } from "../src/flow/map";
import { readFlow } from "./input";
import { writeOutputs } from "./output";

const HELP = `XScript flow CLI ${version}

Usage:
  xflow check INPUT [--json] [--warnings-as-errors]
  xflow compile INPUT [-o OUTPUT.py] [--map OUTPUT.map.json] [--trace]
                      [--warnings-as-errors]
  xflow --help
  xflow --version

INPUT is a UTF-8 .xflow DSL file, or a .json semantic graph (xflow 1).
check validates structure, node diagnostics and compilation without writing files.
compile writes Python to stdout unless -o / --output is given. --map writes the
matching source map. Diagnostics go to stderr; check --json writes a JSON report.
Use -- before positional paths that start with a dash.
Exit codes: 0 success, 1 invalid flow (or warnings-as-errors), 2 usage / I/O error.
This tool compiles offline; it does not execute Python or connect to devices.
`;

interface Options {
  command: "check" | "compile";
  file: string;
  json: boolean;
  strict: boolean;
  trace: boolean;
  output?: string;
  map?: string;
}

function options(args: string[]): Options {
  const command = args[0];
  if (command !== "check" && command !== "compile") throw new Error("Expected check or compile; use --help.");
  const result: Options = { command, file: "", json: false, strict: false, trace: false };
  let positional = false;
  const seen = new Set<string>();
  for (let i = 1; i < args.length; i += 1) {
    const arg = args[i];
    if (!positional && arg === "--") { positional = true; continue; }
    if (!positional && arg.startsWith("-")) {
      const key = arg === "-o" ? "--output" : arg;
      if (seen.has(key)) throw new Error("Repeated option: " + arg);
      seen.add(key);
      if (key === "--warnings-as-errors") result.strict = true;
      else if (key === "--json" && command === "check") result.json = true;
      else if (key === "--trace" && command === "compile") result.trace = true;
      else if ((key === "--output" || key === "--map") && command === "compile") {
        const value = args[++i];
        if (!value || value.startsWith("-")) throw new Error("Expected a path after " + arg);
        if (key === "--output") result.output = value;
        else result.map = value;
      } else throw new Error("Unknown option for " + command + ": " + arg);
    } else {
      if (result.file) throw new Error("Expected exactly one input file.");
      result.file = arg;
    }
  }
  if (!result.file) throw new Error("Expected an input file; use --help.");
  return result;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type CliDiagnostic = Diagnostic | { code: "E302"; severity: "error"; message: string };

function printDiagnostics(file: string, rows: CliDiagnostic[]): void {
  for (const row of rows) {
    process.stderr.write(`${file}: ${row.severity} ${row.code}${"node" in row && row.node ? " [" + row.node + "]" : ""}: ${row.message}\n`);
  }
}

async function main(args: string[]): Promise<number> {
  if (args.length === 1 && (args[0] === "--version" || args[0] === "-v")) {
    process.stdout.write(version + "\n");
    return 0;
  }
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h") || args.length === 2 && (args[1] === "--help" || args[1] === "-h") && (args[0] === "check" || args[0] === "compile")) {
    process.stdout.write(HELP);
    return 0;
  }
  const opts = options(args);
  // I/O failures are exit 2, distinct from an invalid document's exit 1.
  const text = await readFile(opts.file, "utf8");
  const specs = builtinSpecs();
  let result: CompileResult | undefined;
  const diagnostics: CliDiagnostic[] = [];
  try {
    const graph = readFlow(text, opts.file.toLowerCase().endsWith(".json") ? "json" : "dsl", specs);
    diagnostics.push(...diagnose(graph, undefined, specs));
    if (!diagnostics.some((row) => row.severity === "error")) {
      try { result = compile(graph, specs, { trace: opts.trace }); }
      catch (error) { diagnostics.push({ code: "E302", severity: "error", message: message(error) }); }
    }
  } catch (error) { diagnostics.push({ code: "E100", severity: "error", message: message(error) }); }
  const ok = !diagnostics.some((row) => row.severity === "error" || opts.strict && row.severity === "warning");
  if (opts.json) process.stdout.write(JSON.stringify({ version: 1, command: "check", file: opts.file, ok, diagnostics }, null, 2) + "\n");
  else printDiagnostics(opts.file, diagnostics);
  if (!ok) return 1;
  if (opts.command === "check") {
    if (!opts.json) process.stdout.write(opts.file + ": OK\n");
    return 0;
  }
  if (!result) throw new Error("Compiler did not produce a result.");
  const files: Array<{ path: string; content: string }> = [];
  if (opts.output) files.push({ path: opts.output, content: result.python });
  if (opts.map) files.push({ path: opts.map, content: JSON.stringify(sourceMap(result, opts.output ? basename(opts.output) : "main.py"), null, 2) + "\n" });
  if (files.length) await writeOutputs(opts.file, files);
  if (!opts.output) process.stdout.write(result.python);
  return 0;
}

try { process.exitCode = await main(process.argv.slice(2)); }
catch (error) {
  process.stderr.write("xflow: " + message(error) + "\n");
  process.exitCode = 2;
}
