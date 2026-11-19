import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApi, type Api } from "../src/api";
import { ServicesContext } from "../src/app-context";
import { RpcClient } from "../src/bridge/client";
import { FlowPage } from "../src/components/FlowPage";
import { createDemoTransport } from "../src/demo";
import { DeviceProvider, useCurrentDevice } from "../src/device-context";
import { deployPlan } from "../src/flow/deploy";
import { keepDraft } from "../src/flow/draft";
import { parse } from "../src/flow/dsl";
import { layoutFromGraph } from "../src/flow/layout";
import { createTraceReport, type FlowReportResult, type FlowTraceReport } from "../src/flow/report";
import { builtinSpecs } from "../src/flow/specs";
import { t } from "../src/strings";

const DEVICE = "adb:emulator-5554";
const OTHER = "lan:10.0.0.8:9860";
const FLOW = 'flow report_case  # xflow 1\non start:\n  msg: log(message="deployed message")\n';
const LATER = 'flow later_canvas  # xflow 1\non start:\n  later: log(message="later canvas message")\n';
const clients: RpcClient[] = [];
type LogPage = Awaited<ReturnType<Api["logs"]>>;

afterEach(() => clients.splice(0).forEach((rpc) => rpc.dispose()));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function page(lines: string[], first = 1): LogPage {
  return { entries: lines.map((line, index) => ({ seq: first + index, line, ts: 1, stream: "stdout" })),
    next: first + lines.length - 1 };
}

function SwitchDevice() {
  const { select } = useCurrentDevice();
  return <button onClick={() => void select(OTHER)}>switch device</button>;
}

async function mount(options: { shell?: boolean; shared?: boolean; patch?: (base: Api) => Partial<Api> } = {}) {
  const graph = parse(FLOW);
  keepDraft({ text: FLOW, valid: FLOW, layout: layoutFromGraph(graph) });
  const transport = createDemoTransport();
  const rpc = new RpcClient(transport);
  clients.push(rpc);
  const base = createApi(rpc);
  await base.connectAdb("emulator-5554");
  if (options.shared) await base.connectLan("10.0.0.8:9860");
  const devices = await base.listDevices();
  const api = { ...base, listDevices: async () => devices, ...options.patch?.(base) } as Api;
  const view = render(
    <ServicesContext.Provider value={{ rpc, api, inShell: options.shell ?? true }}>
      {options.shared ? <DeviceProvider unsaved={false}><SwitchDevice /><FlowPage /></DeviceProvider> : <FlowPage />}
    </ServicesContext.Provider>,
  );
  await act(async () => undefined);
  return { base, api, transport, ...view };
}

function traceTab() {
  fireEvent.click(screen.getByRole("tab", { name: t.flow.trace }));
}

const reportButton = () => screen.getByRole("button", { name: t.flow.exportReport });
const evidence = () => screen.getByRole("checkbox", { name: t.flow.reportEvidence }) as HTMLInputElement;
const traceInput = () => screen.getByRole("textbox", { name: t.flow.traceLog }) as HTMLTextAreaElement;
const userLogs = () => screen.getByRole("list", { name: t.flow.userLog }).textContent ?? "";
const statuses = () => screen.queryAllByRole("status").map((item) => item.textContent).join(" | ");
const disabled = (element: HTMLElement) => (element as HTMLButtonElement).disabled;

async function editFlow(text: string) {
  fireEvent.click(screen.getByRole("tab", { name: t.flow.dsl }));
  fireEvent.change(screen.getByRole("textbox", { name: t.flow.dsl }), { target: { value: text } });
  fireEvent.click(screen.getByRole("tab", { name: t.flow.python }));
  // The generated node map confirms that the debounced text edit reached the canvas/compiler.
  await waitFor(() => expect(screen.getByRole("list", { name: t.flow.python }).textContent).toContain("later"));
  traceTab();
}

function deployedLogs() {
  const plan = deployPlan(parse(FLOW), builtinSpecs());
  if (!plan.ok) throw new Error("The report fixture must deploy.");
  const line = Number(plan.map.nodes.msg![0]);
  return { plan, line, lines: [
    "\x1fXF\terror\tmsg\tnode disappeared",
    "Traceback (most recent call last):",
    `  File "/data/projects/report_case/flows/report_case.py", line ${line}, in main`,
    "RuntimeError: node disappeared",
  ] };
}

async function deployFixture() {
  const fixture = deployedLogs();
  let ran = false;
  const mounted = await mount({ patch: (base) => ({
    run: async (id, project) => { ran = true; return base.run(id, project); },
    logs: async (_id, since) => ran ? { ...page(fixture.lines, 11), entries: page(fixture.lines, 11).entries.filter((row) => row.seq > since) }
      : { entries: [], next: 10 },
  }) });
  fireEvent.click(screen.getByRole("button", { name: t.flow.runOnDevice }));
  await waitFor(() => expect(statuses()).toContain("已在设备上运行工程 report_case"));
  traceTab();
  await waitFor(() => expect(userLogs()).toContain("RuntimeError: node disappeared"));
  return { ...mounted, ...fixture };
}

describe("flow report export UI", () => {
  it.each(["blocked", "cancelled", "changed-on-continue"] as const)("retains the last successful build when the next preflight is %s", async (mode) => {
    const { api, transport, plan } = await deployFixture();
    fireEvent.click(screen.getByRole("button", { name: t.flow.stopOnDevice }));
    await screen.findByRole("button", { name: t.flow.runOnDevice });
    if (mode !== "blocked") await editFlow('flow later_canvas  # xflow 1\non start:\n  later: code(source="print(1)")\n');
    const ready = { running: false, channel: "accessibility", accessibility: true, root: false };
    const check = vi.fn(async () => ({ deviceId: DEVICE, checkedAt: Date.now(), state: "online" as const,
      status: mode === "blocked" ? { ...ready, running: true } : ready }));
    api.checkFlowRuntime = check;
    const mutations = () => transport.sent.filter((request) => ["project.create", "project.write", "project.run"].includes(request.method));
    const before = mutations().length;
    fireEvent.click(screen.getByRole("button", { name: t.flow.runOnDevice }));
    if (mode === "blocked") await screen.findByText(t.flowPreflight.blocked);
    else {
      const proceed = await screen.findByRole("button", { name: t.flowPreflight.continueRun });
      if (mode === "cancelled") fireEvent.click(screen.getByRole("button", { name: t.flowPreflight.cancelRun }));
      else {
        check.mockImplementation(async () => ({ deviceId: DEVICE, checkedAt: Date.now(), state: "online" as const,
          status: { ...ready, running: true } }));
        fireEvent.click(proceed);
        await screen.findByText(t.flowPreflight.blocked);
        expect(check).toHaveBeenCalledTimes(2);
      }
    }
    expect(mutations()).toHaveLength(before);
    traceTab();
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain(t.flow.reportCancelled));
    const report = transport.sent.find((request) => request.method === "flow.exportReport")!.params!.report as FlowTraceReport;
    expect(report).toMatchObject({ source: "device-follow", deviceId: DEVICE, flow: "report_case",
      build: { deviceId: DEVICE, project: "report_case", map: plan.map } });
    expect(report.build!.dsl).toContain('message="deployed message"');
    expect(report.build!.dsl).not.toContain("later_canvas");
  });

  it("retains the original stop target when the device changes after an authorized run was sent", async () => {
    const startup = deferred<Awaited<ReturnType<Api["run"]>>>();
    const run = vi.fn(() => startup.promise);
    const stop = vi.fn(async () => ({ ok: true }));
    const { transport } = await mount({ shared: true, patch: () => ({ run, stop, logs: async () => ({ entries: [], next: 10 }) }) });
    fireEvent.click(screen.getByRole("button", { name: t.flow.runOnDevice }));
    await waitFor(() => expect(run).toHaveBeenCalledWith(DEVICE, "report_case"));
    traceTab();
    const pasted = "\x1fXF\terror\tmsg\tkeep this observed source";
    fireEvent.change(traceInput(), { target: { value: pasted } });
    fireEvent.click(screen.getByRole("button", { name: "switch device" }));
    await act(async () => undefined);
    await act(async () => startup.resolve({ ok: true, running: true, project: "report_case" }));
    expect(traceInput().value).toBe(pasted);
    expect(screen.getByRole("button", { name: t.flow.follow }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain(t.flow.reportCancelled));
    const report = transport.sent.find((request) => request.method === "flow.exportReport")!.params!.report as FlowTraceReport;
    expect(report.source).toBe("pasted-trace");
    expect(report.build).toBeUndefined();
    expect(report.deviceId).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: t.flow.stopOnDevice }));
    await waitFor(() => expect(stop).toHaveBeenCalledWith(DEVICE, "report_case"));
  });

  it.each([true, false])("requires observed content and a desktop shell (shell=%s)", async (shell) => {
    await mount({ shell });
    traceTab();
    expect(disabled(reportButton())).toBe(true);
    expect(evidence().disabled).toBe(true);
    fireEvent.change(traceInput(), { target: { value: "\x1fXF\tenter\tmsg\t" } });
    expect(disabled(reportButton())).toBe(!shell);
    expect(evidence().disabled).toBe(true);
  });

  it("exports the actual deployed Python, DSL and map after later canvas edits", async () => {
    const { base, transport, plan, line } = await deployFixture();
    const actualPython = (await base.readFile(DEVICE, "report_case", "flows/report_case.py")).content;
    const actualDsl = (await base.readFile(DEVICE, "report_case", "flows/report_case.xflow")).content;
    const actualMap = JSON.parse((await base.readFile(DEVICE, "report_case", "flows/report_case.xflow.map.json")).content);
    await editFlow(LATER);
    transport.setHandler("flow.exportReport", () => ({ saved: true, path: "C:/reports/run.zip", warnings: ["screen unavailable"] }));
    expect(evidence().checked).toBe(false);
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain("追踪报告已保存：C:/reports/run.zip"));
    expect(statuses()).toContain("screen unavailable");
    const request = transport.sent.find((item) => item.method === "flow.exportReport")!;
    const report = request.params!.report as FlowTraceReport;
    expect(request.params).toMatchObject({ deviceId: DEVICE, includeDeviceEvidence: false });
    expect(report).toMatchObject({ source: "device-follow", flow: "report_case", deviceId: DEVICE,
      error: { node: "msg", line, message: "RuntimeError: node disappeared", file: "flows/report_case.py" },
      build: { deviceId: DEVICE, project: "report_case", python: actualPython, dsl: actualDsl, map: actualMap } });
    expect(report.build!.map).toEqual(plan.map);
    expect(report.build!.python).not.toContain("later canvas message");
    expect(report.build!.dsl).not.toContain("later_canvas");
    expect(report.logs).toContain("RuntimeError: node disappeared");
  });

  it("freezes a single pending export, respects evidence choice, and recovers from cancel and failure", async () => {
    let rows = page(["\x1fXF\tenter\tmsg\t", "before export"]);
    const { transport } = await mount({ patch: () => ({ logs: async (_id, since) => ({
      ...rows, entries: rows.entries.filter((row) => row.seq > since),
    }) }) });
    const pending = deferred<FlowReportResult>();
    transport.setHandler("flow.exportReport", () => pending.promise);
    traceTab();
    fireEvent.click(screen.getByRole("button", { name: t.flow.follow }));
    await waitFor(() => expect(userLogs()).toBe("before export"));
    fireEvent.click(evidence());
    const button = reportButton();
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(disabled(screen.getByRole("button", { name: t.flow.reportExporting }))).toBe(true);
    expect(evidence().disabled).toBe(true);
    rows = page(["\x1fXF\tenter\tmsg\t", "before export", "after export"]);
    await waitFor(() => expect(userLogs()).toContain("after export"));
    const requests = transport.sent.filter((item) => item.method === "flow.exportReport");
    expect(requests).toHaveLength(1);
    expect(requests[0].params).toMatchObject({ deviceId: DEVICE, includeDeviceEvidence: true,
      report: { source: "device-follow", logs: "before export" } });
    await act(async () => pending.resolve({ saved: false }));
    await waitFor(() => expect(statuses()).toContain(t.flow.reportCancelled));
    expect(disabled(reportButton())).toBe(false);
    transport.setHandler("flow.exportReport", () => { throw { code: "flow.report", message: "disk full" }; });
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain("追踪报告导出失败：disk full"));
    expect(disabled(reportButton())).toBe(false);
    transport.setHandler("flow.exportReport", () => ({ saved: true, path: "C:/reports/retry.zip" }));
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain("追踪报告已保存：C:/reports/retry.zip"));
    expect(transport.sent.filter((item) => item.method === "flow.exportReport")).toHaveLength(3);
  });

  it("drops previous device logs, build and evidence when trace text is pasted", async () => {
    const { transport } = await deployFixture();
    fireEvent.click(evidence());
    fireEvent.change(traceInput(), { target: { value: "# seq 1\n\x1fXF\tenter\tmsg\t\n# seq 4\n\x1fXF\terror\tmsg\tpasted" } });
    expect(screen.getByRole("button", { name: t.flow.follow }).getAttribute("aria-pressed")).toBe("false");
    expect(userLogs()).toBe("");
    expect(evidence().disabled).toBe(true);
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain(t.flow.reportCancelled));
    const request = transport.sent.find((item) => item.method === "flow.exportReport")!;
    const report = request.params!.report as FlowTraceReport;
    expect(request.params!.includeDeviceEvidence).toBe(false);
    expect(request.params!.deviceId).toBeUndefined();
    expect(report).toMatchObject({ source: "pasted-trace", logs: "", error: null, logGaps: true });
    expect(report.deviceId).toBeUndefined();
    expect(report.build).toBeUndefined();
  });

  it("keeps local preview output separate from the earlier deployed run", async () => {
    const { transport } = await deployFixture();
    fireEvent.click(evidence());
    await editFlow(LATER);
    fireEvent.click(screen.getByRole("button", { name: t.flow.runFlow }));
    await waitFor(() => expect(userLogs()).toContain("later canvas message"));
    expect(userLogs()).not.toContain("RuntimeError: node disappeared");
    expect(screen.getByRole("button", { name: t.flow.follow }).getAttribute("aria-pressed")).toBe("false");
    expect(evidence().disabled).toBe(true);
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain(t.flow.reportCancelled));
    const request = transport.sent.find((item) => item.method === "flow.exportReport")!;
    const report = request.params!.report as FlowTraceReport;
    expect(request.params!.includeDeviceEvidence).toBe(false);
    expect(report).toMatchObject({ source: "editor-preview", flow: "later_canvas", error: null });
    expect(report.logs).toContain("later canvas message");
    expect(report.trace).toContain("later");
    expect(report.deviceId).toBeUndefined();
    expect(report.build).toBeUndefined();
  });

  it.each(["pasted-trace", "editor-preview"] as const)("preserves %s chosen while device startup is pending", async (source) => {
    const startup = deferred<Awaited<ReturnType<Api["run"]>>>();
    const run = vi.fn(() => startup.promise);
    const { transport } = await mount({ patch: () => ({ run, logs: async () => ({ entries: [], next: 10 }) }) });
    fireEvent.click(screen.getByRole("button", { name: t.flow.runOnDevice }));
    await waitFor(() => expect(run).toHaveBeenCalledWith(DEVICE, "report_case"));
    traceTab();
    if (source === "pasted-trace") {
      fireEvent.change(traceInput(), { target: { value: "\x1fXF\terror\tmsg\tuser pasted while starting" } });
    } else {
      await editFlow(LATER);
      fireEvent.click(screen.getByRole("button", { name: t.flow.runFlow }));
      await waitFor(() => expect(userLogs()).toContain("later canvas message"));
    }
    const chosenTrace = traceInput().value;
    const chosenLogs = userLogs();
    await act(async () => startup.resolve({ ok: true, running: true, project: "report_case" }));
    expect(screen.getByRole("button", { name: t.flow.follow }).getAttribute("aria-pressed")).toBe("false");
    expect(traceInput().value).toBe(chosenTrace);
    expect(userLogs()).toBe(chosenLogs);
    expect(evidence().disabled).toBe(true);
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain(t.flow.reportCancelled));
    const request = transport.sent.find((item) => item.method === "flow.exportReport")!;
    const report = request.params!.report as FlowTraceReport;
    expect(report).toMatchObject({ source, trace: chosenTrace, error: null });
    expect(report.logs).toBe(source === "pasted-trace" ? "" : "later canvas message");
    expect(report.deviceId).toBeUndefined();
    expect(report.build).toBeUndefined();
    expect(request.params!.includeDeviceEvidence).toBe(false);
  });

  it("preserves the observed source when only the device changes during the deployment baseline read", async () => {
    const baseline = deferred<LogPage>();
    const logs = vi.fn(() => baseline.promise);
    const run = vi.fn(async () => ({ ok: true, running: true, project: "report_case" }));
    const { transport } = await mount({ shared: true, patch: () => ({ logs, run }) });
    traceTab();
    const pasted = "\x1fXF\terror\tmsg\tpasted before deployment";
    fireEvent.change(traceInput(), { target: { value: pasted } });
    fireEvent.click(screen.getByRole("button", { name: t.flow.runOnDevice }));
    await waitFor(() => expect(logs).toHaveBeenCalledWith(DEVICE, 0));
    fireEvent.click(screen.getByRole("button", { name: "switch device" }));
    await act(async () => undefined);
    await act(async () => baseline.resolve({ entries: [], next: 40 }));
    expect(screen.getByRole("button", { name: t.flow.follow }).getAttribute("aria-pressed")).toBe("false");
    expect(traceInput().value).toBe(pasted);
    expect(evidence().disabled).toBe(true);
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain(t.flow.reportCancelled));
    const request = transport.sent.find((item) => item.method === "flow.exportReport")!;
    const report = request.params!.report as FlowTraceReport;
    expect(report).toMatchObject({ source: "pasted-trace", trace: pasted, logs: "", error: null });
    expect(report.deviceId).toBeUndefined();
    expect(report.build).toBeUndefined();
    expect(request.params!.includeDeviceEvidence).toBe(false);
  });

  it("starts another device at its own cursor and ignores an old in-flight page and build", async () => {
    const oldPage = deferred<LogPage>();
    let oldReads = 0;
    const logs = vi.fn((id: string, since: number): Promise<LogPage> => {
      if (id === OTHER) return Promise.resolve({ ...page(["other device only"]), entries: since ? [] : page(["other device only"]).entries });
      oldReads += 1;
      if (oldReads === 1) return Promise.resolve({ entries: [], next: 40 });
      if (oldReads === 2) return Promise.resolve(page(["old device only"], 41));
      return oldPage.promise;
    });
    const { transport } = await mount({ shared: true, patch: () => ({ logs }) });
    fireEvent.click(screen.getByRole("button", { name: t.flow.runOnDevice }));
    await waitFor(() => expect(statuses()).toContain("已在设备上运行工程 report_case"));
    traceTab();
    await waitFor(() => expect(userLogs()).toBe("old device only"));
    await waitFor(() => expect(oldReads).toBeGreaterThanOrEqual(3));
    fireEvent.click(screen.getByRole("button", { name: "switch device" }));
    await waitFor(() => expect(userLogs()).toBe("other device only"));
    expect(logs.mock.calls.some(([id, since]) => id === OTHER && since === 0)).toBe(true);
    await act(async () => oldPage.resolve(page(["late private old device line"], 42)));
    expect(userLogs()).toBe("other device only");
    fireEvent.click(reportButton());
    await waitFor(() => expect(statuses()).toContain(t.flow.reportCancelled));
    const request = transport.sent.find((item) => item.method === "flow.exportReport")!;
    const report = request.params!.report as FlowTraceReport;
    expect(report).toMatchObject({ source: "device-follow", deviceId: OTHER, logs: "other device only", error: null });
    expect(report.build).toBeUndefined();
    expect(report.logs).not.toContain("old device");
  });
});

describe("demo flow report RPC", () => {
  it("exposes the export contract without pretending that the browser saved an archive", async () => {
    const transport = createDemoTransport();
    const rpc = new RpcClient(transport);
    clients.push(rpc);
    const api = createApi(rpc);
    const report = createTraceReport({ flow: "pasted", source: "pasted-trace", createdAt: 10,
      trace: "\x1fXF\tenter\tmsg\t", logs: [] });
    const result = await api.exportFlowReport(report);
    expect(result).toMatchObject({ saved: false });
    expect(result.path).toBeUndefined();
    expect(result.warnings?.join(" ")).toMatch(/browser.*does not save/i);
    expect(transport.sent[0]).toMatchObject({ method: "flow.exportReport", params: { report, includeDeviceEvidence: false } });
  });
});
