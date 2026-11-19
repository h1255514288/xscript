import type { DeployFile } from "./deploy";
import { blame, type FlowFault, type FlowSourceMap } from "./map";
import { readTrace, seqGap } from "./trace";

/** The last build successfully launched by this editor, independent of later edits. */
export interface DeployedFlowBuild {
  deviceId: string;
  project: string;
  deployedAt: number;
  python: string;
  dsl: string;
  map: FlowSourceMap;
}

export interface FlowTraceReport {
  version: 1;
  createdAt: number;
  flow: string;
  source: "device-follow" | "pasted-trace" | "editor-preview";
  deviceId?: string;
  trace: string;
  logs: string;
  error: (FlowFault & { file: string }) | null;
  logGaps: boolean;
  limits: { userLogLines: 200; traceLines: 200 };
  build?: DeployedFlowBuild;
}

export interface FlowReportResult {
  saved: boolean;
  path?: string;
  bytes?: number;
  files?: string[];
  warnings?: string[];
}

export function captureDeployedBuild(
  plan: { project: string; files: readonly DeployFile[]; map: FlowSourceMap },
  deviceId: string,
  deployedAt: number,
): DeployedFlowBuild {
  return {
    deviceId, project: plan.project, deployedAt,
    python: plan.files.find((file) => file.path === "flows/" + plan.project + ".py")?.content ?? "",
    dsl: plan.files.find((file) => file.path === "flows/" + plan.project + ".xflow")?.content ?? "",
    map: JSON.parse(JSON.stringify(plan.map)) as FlowSourceMap,
  };
}

/** Export only observed data. Never recompile the current canvas to describe an older run. */
export function createTraceReport(input: {
  flow: string;
  source: FlowTraceReport["source"];
  deviceId?: string;
  createdAt: number;
  trace: string;
  logs: readonly string[];
  logGaps?: boolean;
  build?: DeployedFlowBuild | null;
}): FlowTraceReport {
  const deviceId = input.source === "device-follow" ? input.deviceId : undefined;
  if (input.source === "device-follow" && !deviceId) throw new Error("Device log source is missing.");
  const traceLines = input.trace.split(/\r?\n/);
  const trace = traceLines.slice(-200).join("\n");
  const logs = input.source !== "pasted-trace" ? input.logs.slice(-200).join("\n") : "";
  const build = deviceId && input.build?.deviceId === deviceId
    ? JSON.parse(JSON.stringify(input.build)) as DeployedFlowBuild : undefined;
  const fault = build ? blame([trace, logs].join("\n"), build.map) : null;
  return {
    version: 1, createdAt: input.createdAt, flow: build?.project ?? input.flow, source: input.source,
    ...(deviceId ? { deviceId } : {}), trace, logs,
    error: fault && build ? { ...fault, file: build.map.file } : null,
    logGaps: Boolean(input.logGaps || traceLines.length > 200 || input.source !== "pasted-trace" && input.logs.length >= 200
      || input.source === "pasted-trace" && seqGap(readTrace(trace).seqs)),
    limits: { userLogLines: 200, traceLines: 200 },
    ...(build ? { build } : {}),
  };
}
