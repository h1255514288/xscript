import { describe, expect, it } from "vitest";
import { deployPlan } from "../src/flow/deploy";
import { parse } from "../src/flow/dsl";
import { captureDeployedBuild, createTraceReport } from "../src/flow/report";
import { SAMPLE_FLOW } from "../src/flow/sample";
import { builtinSpecs } from "../src/flow/specs";

const DEVICE = "adb:emulator-5554";

function launchedBuild() {
  const plan = deployPlan(parse(SAMPLE_FLOW), builtinSpecs());
  if (!plan.ok) throw new Error("The sample must compile for deployment.");
  return { plan, build: captureDeployedBuild(plan, DEVICE, 100) };
}

describe("flow report observations", () => {
  it("freezes the Python, DSL and traced map actually deployed, including nested map entries", () => {
    const { plan, build } = launchedBuild();
    const python = plan.files.find((file) => file.path === "flows/daily_signin.py")!.content;
    const dsl = plan.files.find((file) => file.path === "flows/daily_signin.xflow")!.content;
    const map = JSON.parse(JSON.stringify(plan.map));
    expect(python).toContain("__xf_trace");
    plan.files.find((file) => file.path === "flows/daily_signin.py")!.content = "print('later canvas')\n";
    plan.files.find((file) => file.path === "flows/daily_signin.xflow")!.content = "later DSL";
    plan.map.nodes.tap!.push("9999");
    plan.map.lines["9999"] = "later";
    expect(build).toEqual({ deviceId: DEVICE, project: "daily_signin", deployedAt: 100, python, dsl, map });
  });

  it("attributes a traceback with the frozen deployed map even after the canvas changes", () => {
    const { build } = launchedBuild();
    const line = Number(build.map.nodes.tap![0]);
    const logs = [
      "Traceback (most recent call last):",
      `  File "/data/projects/daily_signin/flows/daily_signin.py", line ${line}, in main`,
      "RuntimeError: node disappeared",
    ];
    const report = createTraceReport({ flow: "later_canvas", source: "device-follow", deviceId: DEVICE,
      createdAt: 200, trace: "\x1fXF\terror\ttap\tnode disappeared", logs, build });
    expect(report.flow).toBe("daily_signin");
    expect(report.error).toEqual({ node: "tap", line, message: "RuntimeError: node disappeared", file: "flows/daily_signin.py" });
    expect(report.build).toEqual(build);
    build.map.nodes.tap!.push("8888");
    build.map.lines[String(line)] = "edited";
    logs.push("later log line");
    expect(report.build!.map.nodes.tap).not.toContain("8888");
    expect(report.build!.map.lines[String(line)]).not.toBe("edited");
    expect(report.logs).not.toContain("later log line");
  });

  it("does not attach another device's build or blame its nodes", () => {
    const { build } = launchedBuild();
    const line = build.map.nodes.tap![0];
    const report = createTraceReport({ flow: "unverified_canvas", source: "device-follow", deviceId: "lan:other",
      createdAt: 200, trace: "", logs: ["Traceback (most recent call last):",
        `  File "flows/daily_signin.py", line ${line}, in main`, "ValueError: other device"], build });
    expect(report.deviceId).toBe("lan:other");
    expect(report.build).toBeUndefined();
    expect(report.error).toBeNull();
    expect(report.flow).toBe("unverified_canvas");
  });

  it("treats pasted text as its own source and drops old device logs, identity and build", () => {
    const { build } = launchedBuild();
    const report = createTraceReport({ flow: "pasted", source: "pasted-trace", deviceId: DEVICE, createdAt: 200,
      trace: "# seq 1\n\x1fXF\tenter\ttap\t\n# seq 4\n\x1fXF\terror\ttap\tpasted", logs: ["private old device log"], build });
    expect(report.source).toBe("pasted-trace");
    expect(report.deviceId).toBeUndefined();
    expect(report.build).toBeUndefined();
    expect(report.logs).toBe("");
    expect(report.error).toBeNull();
    expect(report.logGaps).toBe(true);
  });

  it("keeps local preview logs without implying a device run or a deployed build", () => {
    const { build } = launchedBuild();
    const report = createTraceReport({ flow: "preview", source: "editor-preview", deviceId: DEVICE,
      createdAt: 200, trace: "\x1fXF\tspan\tmessage\thello", logs: ["hello from local preview"], build });
    expect(report.source).toBe("editor-preview");
    expect(report.logs).toBe("hello from local preview");
    expect(report.deviceId).toBeUndefined();
    expect(report.build).toBeUndefined();
    expect(report.error).toBeNull();
    expect(report.flow).toBe("preview");
  });

  it("requires a device identity for followed logs", () => {
    expect(() => createTraceReport({ flow: "run", source: "device-follow", createdAt: 200,
      trace: "", logs: [] })).toThrow(/source is missing/i);
  });

  it("bounds both logs and trace and marks truncation rather than promising complete history", () => {
    const report = createTraceReport({ flow: "run", source: "device-follow", deviceId: DEVICE, createdAt: 200,
      trace: Array.from({ length: 205 }, (_, i) => `trace-${i}`).join("\r\n"),
      logs: Array.from({ length: 210 }, (_, i) => `log-${i}`) });
    expect(report.trace.split("\n")).toHaveLength(200);
    expect(report.trace.split("\n")[0]).toBe("trace-5");
    expect(report.logs.split("\n")).toHaveLength(200);
    expect(report.logs.split("\n")[0]).toBe("log-10");
    expect(report.logGaps).toBe(true);
    expect(report.limits).toEqual({ userLogLines: 200, traceLines: 200 });
    expect(createTraceReport({ flow: "run", source: "device-follow", deviceId: DEVICE, createdAt: 200,
      trace: "", logs: ["one page"], logGaps: true }).logGaps).toBe(true);
  });

  it("does not invent a flow error from an unrelated traceback file", () => {
    const { build } = launchedBuild();
    const report = createTraceReport({ flow: "daily_signin", source: "device-follow", deviceId: DEVICE,
      createdAt: 200, trace: "", logs: ["Traceback (most recent call last):",
        '  File "/data/projects/other/helper.py", line 1, in main', "ValueError: helper failed"], build });
    expect(report.error).toBeNull();
    expect(report.logs).toContain("helper failed");
  });
});
