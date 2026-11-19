import type { FlowRequirement } from "./requirements";

export interface RuntimeSnapshot {
  deviceId: string;
  checkedAt: number;
  state: "online" | "offline" | "unpaired";
  status: Record<string, unknown>;
  error?: string;
}

export type CheckState = "ready" | "attention" | "unknown" | "blocked";
export interface RuntimeCheck {
  id: string;
  state: CheckState;
  message: string;
  nodes: string[];
  reason?: string;
}
export interface FlowPreflight {
  snapshot: RuntimeSnapshot;
  checks: RuntimeCheck[];
  blocked: boolean;
  review: boolean;
}

/** Status is a report, not a probe of a gesture, UI query or recognition engine. */
export function evaluateRuntime(snapshot: RuntimeSnapshot, requirements: readonly FlowRequirement[]): FlowPreflight {
  const checks: RuntimeCheck[] = [];
  const add = (id: string, state: CheckState, message: string, nodes: string[] = [], reason?: string) =>
    checks.push({ id, state, message, nodes, ...(reason ? { reason } : {}) });
  const status = snapshot.status;
  if (snapshot.state !== "online") {
    add("connection", "blocked", snapshot.state === "unpaired" ? "unpaired" : "offline");
  } else {
    add("connection", "ready", "connected");
    add("running", status.running === true ? "blocked" : status.running === false ? "ready" : "unknown",
      status.running === true ? "busy" : status.running === false ? "idle" : "runningUnknown");
    for (const requirement of requirements) {
      const { capability, nodes, reason } = requirement;
      if (capability === "input") {
        const channel = status.channel;
        add(capability, channel === "accessibility" || channel === "root" ? "ready" : channel === "none" ? "attention" : "unknown",
          channel === "accessibility" || channel === "root" ? "inputReported" : channel === "none" ? "inputMissing" : "inputUnknown", nodes, reason);
      } else if (capability === "nodes") {
        // Script queries can prefer accessibility even when the selected gesture channel is root/none.
        add(capability, status.accessibility === true ? "ready" : status.accessibility === false && status.root === false ? "attention" : "unknown",
          status.accessibility === true ? "nodesReported" : status.accessibility === false && status.root === false ? "nodesMissing" : "nodesUnknown", nodes, reason);
      } else if (capability === "capture") {
        const via = status.capture_via;
        const knownVia = via === "projection" || via === "accessibility" || via === "root";
        const invalidCapture = "capture" in status && typeof status.capture !== "boolean";
        const invalidSource = "capture_via" in status && via !== null && typeof via !== "string";
        const inconsistent = invalidCapture || invalidSource || knownVia && status.capture === false || via === "" && status.capture === true;
        const ready = !inconsistent && knownVia;
        const missing = !inconsistent && (status.capture === false || via === "");
        add(capability, ready ? "ready" : missing ? "attention" : "unknown",
          ready ? "captureReported" : missing ? "captureMissing" : "captureUnknown", nodes, reason);
      } else {
        add(capability, "unknown", capability === "ocr" ? "ocrUnknown" : capability === "code" ? "codeUnknown" : "dependenciesUnknown", nodes, reason);
      }
    }
  }
  return { snapshot, checks, blocked: checks.some((check) => check.state === "blocked"), review: checks.some((check) => check.state !== "ready") };
}
