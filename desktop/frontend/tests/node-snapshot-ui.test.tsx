import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { ServicesContext } from "../src/app-context";
import { createApi, type Api } from "../src/api";
import { RpcClient } from "../src/bridge/client";
import { NodeSnapshotPage } from "../src/components/NodeSnapshotPage";
import { createDemoTransport } from "../src/demo";
import type { NodeSnapshot } from "../src/node-snapshot";
import { readDraft } from "../src/flow/draft";

function fixture(overrides: Partial<NodeSnapshot> = {}): NodeSnapshot {
  return { format: "xscript-node-snapshot", version: 1, capturedAt: 1000,
    source: { deviceId: "old:offline", name: "Frozen source", status: { run_mode: "auto", channel: "accessibility" } },
    tree: { mode: 1, width: 100, height: 200, startedAt: 1000, finishedAt: 1001, roots: [
      { path: "0/2", id: "app:id/title", text: "Same", rect: { l: 10, t: 20, r: 60, b: 50 }, clickable: true },
      { path: "0/7", id: "app:id/title", text: "Same", rect: { l: 10, t: 60, r: 60, b: 90 } },
    ] }, screenshot: null, ...overrides };
}

async function setup(options: { online?: boolean; app?: boolean; patch?: (api: Api) => Partial<Api> } = {}) {
  const transport = createDemoTransport();
  transport.setHandler("nodeSnapshot.open", () => ({ opened: true, snapshot: fixture(), path: "/frozen.xscript-nodes.json" }));
  const rpc = new RpcClient(transport);
  const base = createApi(rpc);
  if (options.online) await base.connectAdb("emulator-5554");
  const api: Api = { ...base, ...options.patch?.(base) };
  const dirty = vi.fn();
  const mounted = render(<ServicesContext.Provider value={{ rpc, api, inShell: true }}>{options.app ? <App /> : <NodeSnapshotPage onDirtyChange={dirty} />}</ServicesContext.Provider>);
  return { ...mounted, transport, api, dirty };
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
async function open() { click("打开快照"); await screen.findByText(/Frozen source/); }
function filter(value: string) { click("添加条件"); fireEvent.change(screen.getByRole("textbox", { name: "匹配值 1" }), { target: { value } }); click("查询快照"); }

describe("node snapshot page", () => {
  it("preserves an unfinished flow draft and an unsaved snapshot while navigating between both pages", async () => {
    const { transport } = await setup({ app: true, online: true });
    const nav = within(screen.getByRole("navigation", { name: "main" }));
    fireEvent.click(nav.getByRole("button", { name: "流程" }));
    const draft = 'flow unfinished  # xflow 1\non start:\n  partial: log(message="keep my draft"\n';
    fireEvent.change(screen.getByRole("textbox", { name: "流程文本" }), { target: { value: draft } });
    await waitFor(() => expect(readDraft()?.text).toBe(draft));
    fireEvent.click(nav.getByRole("button", { name: "节点快照" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "采集节点快照" }) as HTMLButtonElement).disabled).toBe(false));
    click("采集节点快照");
    await screen.findByRole("img", { name: "尚未保存" });
    expect(transport.sent.filter((request) => request.method === "app.setUnsaved").at(-1)?.params?.unsaved).toBe(true);
    fireEvent.click(nav.getByRole("button", { name: "流程" }));
    expect((screen.getByRole("textbox", { name: "流程文本" }) as HTMLTextAreaElement).value).toBe(draft);
    click("检查运行条件");
    await act(async () => undefined);
    expect(transport.sent.some((request) => request.method === "flow.checkRuntime")).toBe(false);
    fireEvent.click(nav.getByRole("button", { name: /^节点快照/ }));
    expect(screen.getAllByRole("treeitem")).toHaveLength(2);
    await waitFor(() => expect(transport.sent.filter((request) => request.method === "app.setUnsaved").at(-1)?.params?.unsaved).toBe(true));
    expect(transport.sent.some((request) => ["project.write", "project.run", "device.action"].includes(request.method))).toBe(false);
  });

  it("opens from its keyboard shortcut and the command palette without a device", async () => {
    const { transport } = await setup({ app: true });
    fireEvent.keyDown(document, { key: "7", ctrlKey: true });
    expect(await screen.findByRole("heading", { level: 1, name: "节点快照" })).toBeTruthy();
    const nav = within(screen.getByRole("navigation", { name: "main" }));
    fireEvent.click(nav.getByRole("button", { name: "设备" }));
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    fireEvent.change(await screen.findByRole("combobox", { name: "命令面板" }), { target: { value: "offline" } });
    fireEvent.click(screen.getByRole("option", { name: /节点快照/ }));
    expect(screen.getByRole("heading", { level: 1, name: "节点快照" })).toBeTruthy();
    expect(transport.sent.some((r) => r.method === "nodeSnapshot.capture")).toBe(false);
  });

  it("opens and queries with no device, counts ambiguity, and copies code without device reads", async () => {
    const { transport } = await setup();
    expect((screen.getByRole("button", { name: "采集节点快照" }) as HTMLButtonElement).disabled).toBe(true);
    await open();
    filter("Same");
    expect(screen.getByText("匹配 2 个节点")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "组合查询代码" }) as HTMLTextAreaElement).value).toContain("node.Selector(1)");
    expect(screen.getAllByRole("treeitem")).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("treeitem")[1]);
    expect((screen.getByRole("textbox", { name: "所选节点代码" }) as HTMLTextAreaElement).value).toContain("0/7");
    expect((screen.getByRole("textbox", { name: "所选节点代码" }) as HTMLTextAreaElement).value).toContain("node.Selector(mode=1)");
    click("复制 XPath");
    await screen.findByText("已复制到剪贴板");
    expect(transport.sent.filter((r) => /^(device\.(uiTree|pixel|eval|action|refresh)|mirror\.|project\.|nodeSnapshot.capture)/.test(r.method))).toHaveLength(0);
  });

  it("invalidates old results on edits and handles zero matches and empty queries", async () => {
    await setup(); await open(); filter("Same");
    fireEvent.change(screen.getByRole("textbox", { name: "匹配值 1" }), { target: { value: "missing" } });
    expect(screen.queryByText("匹配 2 个节点")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "组合查询代码" })).toBeNull();
    click("查询快照");
    expect(screen.getByText("匹配 0 个节点")).toBeTruthy();
    expect(screen.getByText("快照中没有匹配节点。")).toBeTruthy();
    click("重置查询"); click("查询快照");
    expect(screen.getByText("浏览 2 个节点")).toBeTruthy();
  });

  it("combines short id and missing clickable=False using runtime semantics", async () => {
    await setup(); await open(); click("添加条件");
    fireEvent.change(screen.getByRole("combobox", { name: "属性 1" }), { target: { value: "id" } });
    fireEvent.change(screen.getByRole("textbox", { name: "匹配值 1" }), { target: { value: "title" } });
    click("添加条件");
    fireEvent.change(screen.getByRole("combobox", { name: "属性 2" }), { target: { value: "clickable" } });
    fireEvent.change(screen.getByRole("combobox", { name: "匹配值 2" }), { target: { value: "false" } });
    click("查询快照");
    expect(screen.getByText("匹配 1 个节点")).toBeTruthy();
    expect(screen.getByRole("treeitem").textContent).toContain("0/7");
  });

  it("explains invalid empty contains conditions and clears prior matches", async () => {
    await setup(); await open(); filter("Same");
    fireEvent.change(screen.getByRole("combobox", { name: "匹配方式 1" }), { target: { value: "contains" } });
    fireEvent.change(screen.getByRole("textbox", { name: "匹配值 1" }), { target: { value: "" } });
    click("查询快照");
    expect(screen.getByText(/包含匹配需要填写非空文字/)).toBeTruthy();
    expect(screen.queryByText("匹配 2 个节点")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "组合查询代码" })).toBeNull();
  });

  it("keeps the current snapshot on cancelled open and invalid file", async () => {
    const { transport } = await setup(); await open();
    transport.setHandler("nodeSnapshot.open", () => ({ opened: false }));
    click("打开快照"); await screen.findByText("已取消，当前快照保留。");
    expect(screen.getAllByRole("treeitem")).toHaveLength(2);
    transport.setHandler("nodeSnapshot.open", () => { throw { code: "nodeSnapshot.invalid", message: "Bad snapshot version" }; });
    click("打开快照"); await screen.findByText(/Bad snapshot version/);
    expect(screen.getAllByRole("treeitem")).toHaveLength(2);
  });

  it("protects unsaved captures, preserves them on cancelled save, and permits explicit clear", async () => {
    const { transport, dirty } = await setup({ online: true });
    await waitFor(() => expect((screen.getByRole("button", { name: "采集节点快照" }) as HTMLButtonElement).disabled).toBe(false));
    click("采集节点快照"); await screen.findByText("尚未保存");
    expect(dirty).toHaveBeenLastCalledWith(true);
    transport.setHandler("nodeSnapshot.save", () => ({ saved: false }));
    click("保存快照"); await screen.findByText("已取消，当前快照保留。");
    expect(dirty).toHaveBeenLastCalledWith(true);
    click("打开快照"); await screen.findByRole("dialog", { name: "替换尚未保存的快照？" });
    click("保留当前快照");
    expect(transport.sent.filter((r) => r.method === "nodeSnapshot.open")).toHaveLength(0);
    click("清空快照"); await screen.findByRole("dialog"); click("继续替换");
    await screen.findByText("还没有节点快照");
    expect(dirty).toHaveBeenLastCalledWith(false);
  });

  it("does not discard a snapshot or its dirty flag on save failure", async () => {
    const { transport, dirty } = await setup({ online: true });
    await waitFor(() => expect((screen.getByRole("button", { name: "采集节点快照" }) as HTMLButtonElement).disabled).toBe(false));
    click("采集节点快照"); await screen.findByText("尚未保存");
    transport.setHandler("nodeSnapshot.save", () => { throw { code: "nodeSnapshot.io", message: "Disk full" }; });
    click("保存快照"); await screen.findByText(/Disk full/);
    expect(screen.getAllByRole("treeitem")).toHaveLength(2);
    expect(dirty).toHaveBeenLastCalledWith(true);
  });

  it("disables repeated capture and preserves the frozen source if the device selection changes", async () => {
    let resolve!: (snapshot: NodeSnapshot) => void;
    const capture = vi.fn(() => new Promise<NodeSnapshot>((done) => { resolve = done; }));
    const { api } = await setup({ online: true, app: true, patch: () => ({ captureNodeSnapshot: capture }) });
    const nav = within(screen.getByRole("navigation", { name: "main" }));
    fireEvent.click(nav.getByRole("button", { name: "节点快照" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "采集节点快照" }) as HTMLButtonElement).disabled).toBe(false));
    click("采集节点快照"); click("采集节点快照");
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith("adb:emulator-5554", 1, true);
    await act(async () => { await api.connectAdb("second-device"); });
    fireEvent.change(screen.getByRole("combobox", { name: "当前设备" }), { target: { value: "adb:second-device" } });
    await act(async () => { resolve(fixture()); });
    expect(await screen.findByText(/Frozen source/)).toBeTruthy();
    expect(screen.queryByText(/second-device ·/)).toBeNull();
  });

  it("retains the snapshot across navigation and marks unsaved captures for shell close protection", async () => {
    const { transport } = await setup({ app: true, online: true });
    const nav = within(screen.getByRole("navigation", { name: "main" }));
    fireEvent.click(nav.getByRole("button", { name: "节点快照" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "采集节点快照" }) as HTMLButtonElement).disabled).toBe(false));
    click("采集节点快照"); await screen.findByRole("img", { name: "尚未保存" });
    await waitFor(() => expect(transport.sent.filter((r) => r.method === "app.setUnsaved").at(-1)?.params?.unsaved).toBe(true));
    fireEvent.click(nav.getByRole("button", { name: "流程" }));
    fireEvent.click(nav.getByRole("button", { name: /^节点快照/ }));
    expect(screen.getAllByRole("treeitem")).toHaveLength(2);
    click("保存快照"); await screen.findByText(/已保存 \/demo/);
    await waitFor(() => expect(transport.sent.filter((r) => r.method === "app.setUnsaved").at(-1)?.params?.unsaved).toBe(false));
  });

  it("warns about simple trees, missing fields, and unavailable screenshots", async () => {
    const { transport } = await setup();
    transport.setHandler("nodeSnapshot.open", () => ({ opened: true, snapshot: fixture({ tree: { ...fixture().tree, mode: 0 } }) }));
    await open();
    expect(screen.getByText(/精简树可能省略节点/)).toBeTruthy();
    expect(screen.getByText(/此快照没有截图/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("treeitem")[1]);
    expect(screen.getAllByText("未上报").length).toBeGreaterThan(0);
    expect((screen.getByRole("textbox", { name: "所选节点代码" }) as HTMLTextAreaElement).value).toContain("0/7");
  });

  it("disables image picking and overlays when sizes differ", async () => {
    const { transport } = await setup();
    transport.setHandler("nodeSnapshot.open", () => ({ opened: true, snapshot: fixture({ screenshot: { mime: "image/png", base64: "AAAA", width: 200, height: 100, startedAt: 1010, finishedAt: 1011 } }) }));
    await open();
    expect(screen.getByText(/截图与树的尺寸不一致/)).toBeTruthy();
    const image = screen.getByAltText("快照截图");
    fireEvent.click(image, { clientX: 20, clientY: 30 });
    expect(screen.queryByRole("textbox", { name: "所选节点代码" })).toBeNull();
    fireEvent.click(screen.getAllByRole("treeitem")[0]);
    expect(screen.queryByTestId("snapshot-hit")).toBeNull();
  });

  it("keeps offscreen reversed rectangles as raw evidence without drawing a negative overlay", async () => {
    const { transport } = await setup();
    const tree = fixture().tree;
    tree.roots[0].rect = { l: 10, t: 250, r: 60, b: 200 };
    transport.setHandler("nodeSnapshot.open", () => ({ opened: true, snapshot: fixture({ tree, screenshot: { mime: "image/png", base64: "AAAA", width: 100, height: 200, startedAt: 1010, finishedAt: 1011 } }) }));
    await open();
    fireEvent.click(screen.getAllByRole("treeitem")[0]);
    expect(screen.getByRole("textbox", { name: "所选节点代码" })).toBeTruthy();
    expect(screen.queryByTestId("snapshot-hit")).toBeNull();
  });

  it("picks a node from a matching frozen image without actions, then handles image decode failure", async () => {
    const { transport } = await setup();
    transport.setHandler("nodeSnapshot.open", () => ({ opened: true, snapshot: fixture({ screenshot: { mime: "image/png", base64: "AAAA", width: 100, height: 200, startedAt: 1010, finishedAt: 1011 } }) }));
    await open();
    const image = screen.getByAltText("快照截图");
    image.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 200, right: 100, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.click(image, { clientX: 20, clientY: 30 });
    expect(screen.getByTestId("snapshot-hit")).toBeTruthy();
    expect(transport.sent.some((r) => r.method === "device.action")).toBe(false);
    fireEvent.error(image);
    expect(screen.getByText(/截图无法显示/)).toBeTruthy();
    expect(screen.queryByTestId("snapshot-hit")).toBeNull();
  });

  it("checks the whole tree while limiting only the rendered node list", async () => {
    const { transport } = await setup();
    const tree = fixture().tree;
    tree.roots = Array.from({ length: 450 }, (_, i) => ({ path: `0/${i}`, text: `node-${i}` }));
    transport.setHandler("nodeSnapshot.open", () => ({ opened: true, snapshot: fixture({ tree }) }));
    await open();
    expect(screen.getAllByRole("treeitem")).toHaveLength(400);
    expect(screen.getByText(/列表仅展示前400/)).toBeTruthy();
    filter("node-449");
    expect(screen.getByRole("treeitem").textContent).toContain("node-449");
  });
});
