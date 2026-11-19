import { describe, expect, it } from "vitest";
import { evaluateRuntime, type RuntimeSnapshot } from "../src/flow/preflight";
import type { FlowCapability, FlowRequirement } from "../src/flow/requirements";

const snapshot = (status: Record<string, unknown> = {}, state: RuntimeSnapshot["state"] = "online"): RuntimeSnapshot => ({
  deviceId: "adb:emulator-5556", checkedAt: 1794300000000, state, status,
});
const requirement = (capability: FlowCapability, nodes = [capability + "-node"], reason?: string): FlowRequirement =>
  ({ capability, nodes, ...(reason ? { reason } : {}) });
const capabilities: FlowCapability[] = ["input", "nodes", "capture", "ocr", "code", "dependencies"];
const check = (status: Record<string, unknown>, capability: FlowCapability) =>
  evaluateRuntime(snapshot({ running: false, ...status }), [requirement(capability)]).checks.find((item) => item.id === capability)!;

describe("runtime connection and run state", () => {
  it.each(["offline", "unpaired"] as const)("blocks an %s device without evaluating stale capability claims", (state) => {
    const observed = snapshot({ running: false, channel: "root", accessibility: true, capture_via: "projection" }, state);
    const result = evaluateRuntime(observed, capabilities.map((capability) => requirement(capability)));
    expect(result.snapshot).toEqual(observed);
    expect(result.checks).toEqual([{ id: "connection", state: "blocked", message: state, nodes: [] }]);
    expect(result.blocked).toBe(true);
    expect(result.review).toBe(true);
  });

  it("blocks an explicitly busy device even when all required routing conditions are reported", () => {
    const result = evaluateRuntime(snapshot({ running: true, channel: "accessibility", accessibility: true, capture_via: "projection" }),
      [requirement("input"), requirement("nodes"), requirement("capture")]);
    expect(result.checks.find((item) => item.id === "running")).toMatchObject({ state: "blocked", message: "busy" });
    expect(result.blocked).toBe(true);
    expect(result.review).toBe(true);
  });

  it.each([undefined, null, 0, 1, "false", "true"])("keeps malformed or missing running=%j unknown", (running) => {
    const result = evaluateRuntime(snapshot({ running }), []);
    expect(result.checks.find((item) => item.id === "running")).toMatchObject({ state: "unknown", message: "runningUnknown" });
    expect(result.blocked).toBe(false);
    expect(result.review).toBe(true);
  });

  it("does not invent permissions for a local-only flow with no device requirements", () => {
    const result = evaluateRuntime(snapshot({ running: false, channel: "none", accessibility: false, root: false, capture: false }), []);
    expect(result.checks).toEqual([
      { id: "connection", state: "ready", message: "connected", nodes: [] },
      { id: "running", state: "ready", message: "idle", nodes: [] },
    ]);
    expect(result.blocked).toBe(false);
    expect(result.review).toBe(false);
  });
});

describe("routing evidence and unknown status", () => {
  it("keeps absent capability fields unknown instead of reading them as false or ready", () => {
    const result = evaluateRuntime(snapshot({ running: false }), capabilities.map((capability) => requirement(capability)));
    for (const capability of capabilities) {
      expect(result.checks.find((item) => item.id === capability)).toMatchObject({ state: "unknown", nodes: [capability + "-node"] });
    }
    expect(result.blocked).toBe(false);
    expect(result.review).toBe(true);
  });

  it("does not coerce string and numeric booleans into capability readiness", () => {
    const result = evaluateRuntime(snapshot({ running: "false", accessibility: "true", root: 1, capture: "true", channel: true }),
      [requirement("input"), requirement("nodes"), requirement("capture")]);
    expect(result.checks.filter((item) => item.id !== "connection").every((item) => item.state === "unknown")).toBe(true);
    expect(result.blocked).toBe(false);
    expect(result.review).toBe(true);
  });

  it.each([undefined, null, true, 1, "hid", "Root", "auto"])("does not replace unknown channel=%j with a guessed route", (channel) => {
    expect(check({ channel, accessibility: true, root: true, run_mode: "auto" }, "input"))
      .toMatchObject({ state: "unknown", message: "inputUnknown" });
  });

  it.each(["root", "accessibility"])("reports input routing for the known %s channel without executing an action", (channel) => {
    expect(check({ channel }, "input")).toMatchObject({ state: "ready", message: "inputReported" });
  });

  it("can report script nodes via accessibility when the selected gesture channel is none", () => {
    const result = evaluateRuntime(snapshot({ running: false, channel: "none", accessibility: true, root: false, run_mode: "root" }),
      [requirement("nodes", ["find-button"]), requirement("input", ["tap-button"])]);
    expect(result.checks.find((item) => item.id === "nodes"))
      .toMatchObject({ state: "ready", message: "nodesReported", nodes: ["find-button"] });
    expect(result.checks.find((item) => item.id === "input"))
      .toMatchObject({ state: "attention", message: "inputMissing", nodes: ["tap-button"] });
    expect(result.blocked).toBe(false);
    expect(result.review).toBe(true);
  });

  it.each([false, undefined])("does not claim root guarantees a node dump when accessibility=%j", (accessibility) => {
    expect(check({ root: true, channel: "root", accessibility }, "nodes"))
      .toMatchObject({ state: "unknown", message: "nodesUnknown" });
  });

  it("marks an explicit lack of both node channels for attention without treating it as a connection failure", () => {
    const result = evaluateRuntime(snapshot({ running: false, accessibility: false, root: false }), [requirement("nodes")]);
    expect(result.checks.find((item) => item.id === "nodes")).toMatchObject({ state: "attention", message: "nodesMissing" });
    expect(result.blocked).toBe(false);
    expect(result.review).toBe(true);
  });
});

describe("capture source evidence", () => {
  it.each(["projection", "accessibility", "root"])("reports the current %s candidate even if an older projection grant was lost", (capture_via) => {
    expect(check({ capture_via, capture: true, capture_lost: true }, "capture"))
      .toMatchObject({ state: "ready", message: "captureReported" });
  });

  it("accepts a recognized capture route when an optional legacy capture flag is absent", () => {
    expect(check({ capture_via: "projection" }, "capture")).toMatchObject({ state: "ready", message: "captureReported" });
  });

  it.each([
    { capture: true },
    { capture: true, capture_lost: false, capture_source: "无障碍截图" },
    { capture: true, capture_via: "" },
    { capture: true, capture_via: "future-driver" },
    { capture: false, capture_via: "projection" },
  ])("does not turn a broad, localized, unknown or conflicting capture report into ready: %j", (status) => {
    expect(check(status, "capture")).toMatchObject({ state: "unknown", message: "captureUnknown" });
  });

  it.each([
    { capture_via: "" },
    { capture_via: "", capture: false, capture_lost: true },
    { capture: false },
  ])("marks an explicitly unavailable current source for attention: %j", (status) => {
    expect(check(status, "capture")).toMatchObject({ state: "attention", message: "captureMissing" });
  });

  it.each(["true", "false", 0, 1, null])("does not infer capture readiness from an invalid legacy capture boolean %j", (capture) => {
    expect(check({ capture }, "capture"))
      .toMatchObject({ state: "unknown", message: "captureUnknown" });
  });

  it.each(["true", "false", 0, 1, null])("keeps an explicitly malformed capture report unknown even with a recognized source: %j", (capture) => {
    expect(check({ capture_via: "projection", capture }, "capture"))
      .toMatchObject({ state: "unknown", message: "captureUnknown" });
  });
});

describe("unverified engines, code and dependencies", () => {
  it("retains each requirement's nodes and reason while leaving OCR, arbitrary Python and dependencies unknown", () => {
    const requirements: FlowRequirement[] = [
      requirement("ocr", ["read-page", "read-file"]),
      requirement("code", ["custom-code"]),
      requirement("dependencies", ["detect"], "model-runtime"),
      requirement("dependencies", ["raw-key"], "root-key"),
    ];
    const result = evaluateRuntime(snapshot({ running: false, accessibility: true, root: true, channel: "root", capture_via: "projection",
      ocr: true, models: true, dependencies: true, code: true }), requirements);
    expect(result.checks.filter((item) => !["connection", "running"].includes(item.id))).toEqual([
      { id: "ocr", state: "unknown", message: "ocrUnknown", nodes: ["read-page", "read-file"] },
      { id: "code", state: "unknown", message: "codeUnknown", nodes: ["custom-code"] },
      { id: "dependencies", state: "unknown", message: "dependenciesUnknown", nodes: ["detect"], reason: "model-runtime" },
      { id: "dependencies", state: "unknown", message: "dependenciesUnknown", nodes: ["raw-key"], reason: "root-key" },
    ]);
    expect(result.blocked).toBe(false);
    expect(result.review).toBe(true);
  });

  it("describes ready capabilities as reported conditions and preserves the supplied observation without mutating it", () => {
    const observed = snapshot({ running: false, channel: "accessibility", accessibility: true, capture_via: "projection", capture: true });
    const requirements = [requirement("input", ["tap"], "required-for-flow"), requirement("nodes", ["find"]), requirement("capture", ["shot"])];
    const before = structuredClone({ observed, requirements });
    const result = evaluateRuntime(observed, requirements);
    expect(result.checks.slice(2).map((item) => item.message)).toEqual(["inputReported", "nodesReported", "captureReported"]);
    expect(result.checks.slice(2).every((item) => item.state === "ready")).toBe(true);
    expect(result.checks[2]).toMatchObject({ nodes: ["tap"], reason: "required-for-flow" });
    expect({ observed, requirements }).toEqual(before);
    expect(result.snapshot).toEqual(observed);
    expect(result.blocked).toBe(false);
    expect(result.review).toBe(false);
  });
});
