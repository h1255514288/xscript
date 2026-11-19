import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createApi, type Api } from "../src/api";
import { ServicesContext } from "../src/app-context";
import { RpcClient } from "../src/bridge/client";
import { FlowPage } from "../src/components/FlowPage";
import { createDemoTransport } from "../src/demo";
import { keepDraft } from "../src/flow/draft";
import { parse, printFlow } from "../src/flow/dsl";
import { layoutFromGraph } from "../src/flow/layout";
import type { RuntimeSnapshot } from "../src/flow/preflight";

const DEVICE = "adb:emulator-5554";
const OTHER = "adb:emulator-5556";
const flow = (...lines: string[]) => ["flow preflight  # xflow 1", "on start:", ...lines.map((line) => "  " + line), ""].join("\n");
const LOCAL = flow('done: log(message="local only")');
const READY = { running: false, channel: "accessibility", accessibility: true, root: false, capture: true, capture_via: "accessibility", capture_lost: false };
const snapshot = (status: Record<string, unknown> = READY, state: RuntimeSnapshot["state"] = "online", deviceId = DEVICE): RuntimeSnapshot =>
  ({ deviceId, checkedAt: Date.now(), state, status });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function mount(source = LOCAL) {
  const graph = parse(source);
  keepDraft({ text: printFlow(graph), valid: printFlow(graph), layout: layoutFromGraph(graph) });
  const transport = createDemoTransport();
  const rpc = new RpcClient(transport);
  const base = createApi(rpc);
  await base.connectAdb("emulator-5554");
  let listed = (await base.listDevices()).devices;
  const calls: string[] = [];
  const check = vi.fn(async (_id: string): Promise<RuntimeSnapshot> => { calls.push("status"); return snapshot(); });
  const projects = vi.fn(async (_id: string) => { calls.push("projects"); return { projects: [] }; });
  const create = vi.fn(async (_id: string, _project: string) => { calls.push("create"); return { ok: true }; });
  const write = vi.fn(async (_id: string, _project: string, path: string, _content: string) => { calls.push("write:" + path); return { ok: true }; });
  const run = vi.fn(async (_id: string, _project: string) => { calls.push("run"); return { ok: true }; });
  const logs = vi.fn(async () => { calls.push("logs"); return { entries: [], next: 0 }; });
  const listDevices = vi.fn(async () => ({ devices: listed }));
  const api = { ...base, checkFlowRuntime: check, listDevices, projects, createProject: create, writeFile: write, run, logs } as Api;
  const mounted = render(<ServicesContext.Provider value={{ rpc, api, inShell: true }}><FlowPage /></ServicesContext.Provider>);
  await waitFor(() => expect(listDevices).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
  const switchDevice = async () => {
    listed = listed.map((device) => ({ ...device, id: OTHER, serial: "emulator-5556" }));
    await act(async () => {
      transport.push({ event: true, topic: "device.state", data: { id: OTHER, status: {} } });
      await Promise.resolve();
    });
  };
  return { ...mounted, api, calls, check, projects, create, write, run, logs, switchDevice };
}

const runButton = () => screen.getByRole("button", { name: "在设备上运行" });
const continueButton = () => screen.getByRole("button", { name: "按当前条件继续运行" });
const conditionPanel = () => screen.getByRole("region", { name: "运行条件" });
const messages = () => screen.getAllByRole("status").map((item) => item.textContent ?? "").join(" | ");
function noWrites(value: Awaited<ReturnType<typeof mount>>) {
  expect(value.create).not.toHaveBeenCalled();
  expect(value.write).not.toHaveBeenCalled();
  expect(value.run).not.toHaveBeenCalled();
}
async function openReview(value: Awaited<ReturnType<typeof mount>>) {
  fireEvent.click(runButton());
  await waitFor(() => expect(continueButton()).toBeTruthy());
  expect(value.check).toHaveBeenCalledTimes(1);
  noWrites(value);
}
function changeText(source: string) {
  fireEvent.click(screen.getByRole("tab", { name: "流程文本" }));
  fireEvent.change(screen.getByRole("textbox", { name: "流程文本" }), { target: { value: source } });
}
async function settle() { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 190)); }); }

describe("flow runtime preflight before deployment", () => {
  it.each(["offline", "unpaired", "busy"])("blocks %s without any project mutation or run", async (kind) => {
    const value = await mount();
    value.check.mockResolvedValue(snapshot(kind === "busy" ? { ...READY, running: true } : {}, kind === "busy" ? "online" : kind as "offline" | "unpaired"));
    fireEvent.click(runButton());
    await waitFor(() => expect(conditionPanel().textContent).toContain("当前无法启动"));
    expect(screen.queryByRole("button", { name: "按当前条件继续运行" })).toBeNull();
    expect(value.projects).not.toHaveBeenCalled();
    noWrites(value);
  });

  it("reads fresh status before project reads, mutations and run for a ready flow", async () => {
    const value = await mount(flow('button: node.find(text="OK")', "tap: click(target=button.node)"));
    fireEvent.click(runButton());
    await waitFor(() => expect(value.run).toHaveBeenCalledTimes(1));
    expect(value.calls[0]).toBe("status");
    expect(value.calls.indexOf("status")).toBeLessThan(value.calls.indexOf("projects"));
    expect(value.calls.indexOf("create")).toBeLessThan(value.calls.findIndex((call) => call.startsWith("write:")));
    expect(value.calls.findIndex((call) => call.startsWith("write:"))).toBeLessThan(value.calls.indexOf("run"));
    expect(value.run).toHaveBeenCalledWith(DEVICE, "preflight");
  });

  it.each([
    ["node permission", flow('button: node.find(text="OK")'), { ...READY, accessibility: false, root: false, channel: "none" }],
    ["root tree fallback", flow('button: node.find(text="OK")'), { ...READY, accessibility: false, root: true, channel: "root" }],
    ["input channel", flow('typing: action.input(text="hello")'), { ...READY, channel: "none" }],
    ["capture source", flow("shot: screen.capture()"), { ...READY, capture: false, capture_via: "" }],
    ["custom code", flow('custom: code(source="print(1)")'), READY],
  ])("requires review for %s, then rereads status before an explicitly approved run", async (_name, source, reported) => {
    const value = await mount(source as string);
    value.check.mockImplementation(async () => { value.calls.push("status"); return snapshot(reported as Record<string, unknown>); });
    await openReview(value);
    fireEvent.click(continueButton());
    await waitFor(() => expect(value.run).toHaveBeenCalledTimes(1));
    expect(value.check).toHaveBeenCalledTimes(2);
    expect(value.calls.filter((call) => call === "status")).toHaveLength(2);
    expect(value.calls.slice(0, 2)).toEqual(["status", "status"]);
  });

  it("requires a second review if the fresh check signature changes", async () => {
    const value = await mount(flow('button: node.find(text="OK")'));
    value.check.mockResolvedValueOnce(snapshot({ ...READY, accessibility: false, root: false }))
      .mockResolvedValue(snapshot({ ...READY, accessibility: false, root: true, channel: "root" }));
    await openReview(value);
    fireEvent.click(continueButton());
    await waitFor(() => expect(value.check).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(conditionPanel().textContent).toContain("Root授权不代表"));
    noWrites(value);
    fireEvent.click(continueButton());
    await waitFor(() => expect(value.run).toHaveBeenCalledTimes(1));
    expect(value.check).toHaveBeenCalledTimes(3);
  });

  it("blocks a continued run if the fresh status became busy", async () => {
    const value = await mount(flow('custom: code(source="print(1)")'));
    value.check.mockResolvedValueOnce(snapshot()).mockResolvedValue(snapshot({ ...READY, running: true }));
    await openReview(value);
    fireEvent.click(continueButton());
    await waitFor(() => expect(conditionPanel().textContent).toContain("设备已有工程运行"));
    noWrites(value);
  });

  it("manual checks and rechecks never deploy and do not authorize a later run", async () => {
    const value = await mount(flow('custom: code(source="print(1)")'));
    fireEvent.click(screen.getByRole("button", { name: "检查运行条件" }));
    await waitFor(() => expect(conditionPanel().textContent).toContain("自定义Python"));
    expect(screen.queryByRole("button", { name: "按当前条件继续运行" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重新检查" }));
    await waitFor(() => expect(value.check).toHaveBeenCalledTimes(2));
    noWrites(value);
    fireEvent.click(runButton());
    await waitFor(() => expect(continueButton()).toBeTruthy());
    expect(value.check).toHaveBeenCalledTimes(3);
    noWrites(value);
  });

  it("clears a successful manual check while rechecking and keeps it cleared after a failed response", async () => {
    const value = await mount();
    fireEvent.click(screen.getByRole("button", { name: "检查运行条件" }));
    await waitFor(() => expect(conditionPanel().textContent).toContain("所需基础状态已上报，可以尝试运行"));
    expect(conditionPanel().querySelector('[data-state="ready"]')).not.toBeNull();

    const waiting = deferred<RuntimeSnapshot>();
    value.check.mockReturnValue(waiting.promise);
    fireEvent.click(screen.getByRole("button", { name: "重新检查" }));
    expect(value.check).toHaveBeenCalledTimes(2);
    expect(conditionPanel().getAttribute("aria-busy")).toBe("true");
    expect(conditionPanel().querySelector(".flow-preflight-checks")).toBeNull();
    expect(conditionPanel().textContent).not.toContain("所需基础状态已上报，可以尝试运行");

    await act(async () => waiting.reject(new Error("status unavailable")));
    await waitFor(() => expect(messages()).toContain("运行条件检查失败：status unavailable"));
    expect(conditionPanel().getAttribute("aria-busy")).toBe("false");
    expect(conditionPanel().querySelector('[data-state="ready"]')).toBeNull();
    expect(conditionPanel().textContent).not.toContain("所需基础状态已上报，可以尝试运行");
    expect(value.projects).not.toHaveBeenCalled();
    noWrites(value);
  });

  it("does not reuse a green manual check when the device later disconnects", async () => {
    const value = await mount();
    value.check.mockResolvedValueOnce(snapshot()).mockResolvedValue(snapshot({}, "offline"));
    fireEvent.click(screen.getByRole("button", { name: "检查运行条件" }));
    await waitFor(() => expect(conditionPanel().textContent).toContain("所需基础状态已上报"));
    fireEvent.click(runButton());
    await waitFor(() => expect(conditionPanel().textContent).toContain("当前无法启动"));
    expect(value.check).toHaveBeenCalledTimes(2);
    noWrites(value);
  });

  it("canceling a review leaves the device untouched and a new run asks again", async () => {
    const value = await mount(flow('custom: code(source="print(1)")'));
    await openReview(value);
    fireEvent.click(screen.getByRole("button", { name: "取消本次运行" }));
    expect(screen.queryByRole("button", { name: "按当前条件继续运行" })).toBeNull();
    noWrites(value);
    fireEvent.click(runButton());
    await waitFor(() => expect(continueButton()).toBeTruthy());
    expect(value.check).toHaveBeenCalledTimes(2);
    noWrites(value);
  });

  it("shows a failed status request without falling through to project writes", async () => {
    const value = await mount();
    value.check.mockRejectedValue({ code: "device.timeout", message: "status unavailable" });
    fireEvent.click(runButton());
    await waitFor(() => expect(messages()).toContain("设备响应超时"));
    noWrites(value);
    expect(value.projects).not.toHaveBeenCalled();
  });

  it("coalesces repeated run clicks while a status request is pending", async () => {
    const value = await mount();
    const waiting = deferred<RuntimeSnapshot>();
    value.check.mockReturnValue(waiting.promise);
    fireEvent.click(runButton());
    fireEvent.click(runButton());
    expect(value.check).toHaveBeenCalledTimes(1);
    noWrites(value);
    await act(async () => waiting.resolve(snapshot()));
    await waitFor(() => expect(value.run).toHaveBeenCalledTimes(1));
  });

  it("rejects a status response for a different device", async () => {
    const value = await mount();
    value.check.mockResolvedValue(snapshot(READY, "online", OTHER));
    fireEvent.click(runButton());
    await waitFor(() => expect(messages()).toContain("does not match"));
    noWrites(value);
  });

  it.each(["device", "text", "canvas"])("discards an in-flight status snapshot after changing %s", async (change) => {
    const value = await mount();
    const waiting = deferred<RuntimeSnapshot>();
    value.check.mockReturnValue(waiting.promise);
    fireEvent.click(runButton());
    expect(value.check).toHaveBeenCalledTimes(1);
    if (change === "device") await value.switchDevice();
    else if (change === "text") changeText(flow('next: log(message="changed")'));
    else {
      fireEvent.click(screen.getByRole("checkbox", { name: "done" }));
      fireEvent.keyDown(window, { key: "Delete" });
    }
    await act(async () => waiting.resolve(snapshot()));
    await waitFor(() => expect(messages()).toContain("设备或流程已变化"));
    expect(value.projects).not.toHaveBeenCalled();
    noWrites(value);
  });

  it("invalid DSL cannot deploy the last valid canvas", async () => {
    const value = await mount();
    changeText("flow invalid\non start:\n  ???\n");
    await settle();
    fireEvent.click(runButton());
    expect(messages()).toContain("流程文本尚未同步或存在错误");
    expect(value.check).not.toHaveBeenCalled();
    noWrites(value);
  });

  it("unsynchronized DSL cannot deploy the old canvas during the debounce", async () => {
    const value = await mount();
    changeText(flow('next: log(message="new")'));
    fireEvent.click(runButton());
    expect(messages()).toContain("流程文本尚未同步或存在错误");
    expect(value.check).not.toHaveBeenCalled();
    noWrites(value);
  });

  it("changing the flow while an approved recheck is pending never starts deployment", async () => {
    const value = await mount(flow('custom: code(source="print(1)")'));
    await openReview(value);
    const waiting = deferred<RuntimeSnapshot>();
    value.check.mockReturnValue(waiting.promise);
    fireEvent.click(continueButton());
    expect(value.check).toHaveBeenCalledTimes(2);
    changeText(flow('changed: code(source="print(2)")'));
    await act(async () => waiting.resolve(snapshot()));
    await waitFor(() => expect(messages()).toContain("设备或流程已变化"));
    noWrites(value);
  });

  it("changing device clears an old review and checks the newly selected device", async () => {
    const value = await mount(flow('custom: code(source="print(1)")'));
    await openReview(value);
    await value.switchDevice();
    expect(screen.queryByRole("button", { name: "按当前条件继续运行" })).toBeNull();
    value.check.mockResolvedValue(snapshot(READY, "online", OTHER));
    fireEvent.click(runButton());
    await waitFor(() => expect(continueButton()).toBeTruthy());
    expect(value.check).toHaveBeenLastCalledWith(OTHER);
    noWrites(value);
  });

  it("changing device while project listing waits prevents any project mutation", async () => {
    const value = await mount();
    const listing = deferred<{ projects: never[] }>();
    value.projects.mockReturnValue(listing.promise);
    fireEvent.click(runButton());
    await waitFor(() => expect(value.projects).toHaveBeenCalledTimes(1));
    await value.switchDevice();
    await act(async () => listing.resolve({ projects: [] }));
    await waitFor(() => expect(messages()).toContain("设备或流程已变化"));
    noWrites(value);
  });

  it("changing device during project creation prevents subsequent writes and run", async () => {
    const value = await mount();
    const creating = deferred<{ ok: boolean }>();
    value.create.mockReturnValue(creating.promise);
    fireEvent.click(runButton());
    await waitFor(() => expect(value.create).toHaveBeenCalledTimes(1));
    await value.switchDevice();
    await act(async () => creating.resolve({ ok: true }));
    await waitFor(() => expect(messages()).toContain("设备或流程已变化"));
    expect(value.write).not.toHaveBeenCalled();
    expect(value.run).not.toHaveBeenCalled();
  });

  it("changing device during one file write prevents remaining writes and run", async () => {
    const value = await mount();
    const writing = deferred<{ ok: boolean }>();
    value.write.mockReturnValue(writing.promise);
    fireEvent.click(runButton());
    await waitFor(() => expect(value.write).toHaveBeenCalledTimes(1));
    await value.switchDevice();
    await act(async () => writing.resolve({ ok: true }));
    await waitFor(() => expect(messages()).toContain("设备或流程已变化"));
    expect(value.write).toHaveBeenCalledTimes(1);
    expect(value.run).not.toHaveBeenCalled();
  });

  it("changing device after deployment while the log baseline waits prevents run", async () => {
    const value = await mount();
    const logging = deferred<{ entries: never[]; next: number }>();
    value.logs.mockReturnValue(logging.promise);
    fireEvent.click(runButton());
    await waitFor(() => expect(value.logs).toHaveBeenCalledTimes(1));
    expect(value.write.mock.calls.length).toBeGreaterThan(1);
    const written = value.write.mock.calls.length;
    await value.switchDevice();
    await act(async () => logging.resolve({ entries: [], next: 0 }));
    await waitFor(() => expect(messages()).toContain("设备或流程已变化"));
    expect(value.write).toHaveBeenCalledTimes(written);
    expect(value.run).not.toHaveBeenCalled();
  });

  it("unmounting while status is pending prevents any later deployment", async () => {
    const value = await mount();
    const waiting = deferred<RuntimeSnapshot>();
    value.check.mockReturnValue(waiting.promise);
    fireEvent.click(runButton());
    value.unmount();
    await act(async () => waiting.resolve(snapshot()));
    expect(value.projects).not.toHaveBeenCalled();
    noWrites(value);
  });
});
