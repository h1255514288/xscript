import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { App as AntApp } from "antd";
import { AuthProvider } from "../src/auth";
import { createQueryClient } from "../src/queryClient";
import type { Overview, Role } from "../src/api";
import OverviewPage from "../src/pages/Overview";

// TrendCard has its own data and interaction coverage; these tests exercise the overview request.
vi.mock("../src/pages/overview/TrendCard", () => ({
  default: () => <section aria-label="趋势数据">趋势</section>,
}));

const overview: Overview = {
  devices: { online: 7, running: 3, total: 12, active_24h: 9 },
  cards: { unused: 50, active: 21, expired: 0, exhausted: 0, unbound: 0, revoked: 0, total: 71 },
  tasks: { enabled: 4, total: 6 }, pack: { running: 2, queued: 5 },
  events: [{ text: "合成设备已上线", time: 1700000000 }], crashes: [],
  scripts: { total: 0, published: 0 }, alerts_24h: 0, last_backup: { time: 1700000000, ok: true },
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "content-type": "application/json" },
});
let response: () => Response | Promise<Response>;
let role: Role;
let username: string;
let overviewCalls: number;

beforeEach(() => {
  response = () => json(overview);
  role = "admin";
  username = "合成管理员";
  overviewCalls = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/auth/me") return json({ id: 1, username, role, totp_enabled: true });
    if (url === "/api/overview") { overviewCalls++; return response(); }
    throw new Error("unexpected request: " + url);
  }));
});

function Location() {
  const location = useLocation();
  return <output aria-label="当前位置">{location.pathname + location.search}</output>;
}

function renderPage() {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false, gcTime: 0 } });
  const view = render(<AntApp><QueryClientProvider client={client}><MemoryRouter><AuthProvider>
    <OverviewPage /><Location />
  </AuthProvider></MemoryRouter></QueryClientProvider></AntApp>);
  return { client, ...view };
}

describe("总览页状态与入口", () => {
  it("distinguishes pending data from empty results and keeps shortcuts available", async () => {
    response = () => new Promise<Response>(() => {});
    renderPage();
    expect(await screen.findByText("正在加载概况…")).toBeTruthy();
    expect(screen.queryByText("一切正常")).toBeNull();
    expect(screen.queryByText("服务启动后还没有设备动态")).toBeNull();
    expect(within(screen.getByRole("region", { name: "关键指标" })).queryByText(/^0$/)).toBeNull();
    expect(screen.getByRole("link", { name: /打包 APK/ }).getAttribute("href")).toBe("/pack");
  });

  it("reports the initial failure without zero statistics or empty success, then retries", async () => {
    response = () => json({ error: "概况连接中断" }, 503);
    renderPage();
    expect(await screen.findByText("概况加载失败")).toBeTruthy();
    expect(screen.getByText(/概况连接中断/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "关键指标" })).toBeNull();
    expect(screen.queryByText("一切正常")).toBeNull();
    expect(screen.queryByText("服务启动后还没有设备动态")).toBeNull();
    response = () => json(overview);
    fireEvent.click(screen.getByRole("button", { name: "重试概况" }));
    expect(await screen.findByText("合成设备已上线")).toBeTruthy();
    expect(screen.queryByText("概况加载失败")).toBeNull();
  });

  it("states the actual refresh interval, shows a successful timestamp and avoids duplicate manual refreshes", async () => {
    renderPage();
    await screen.findByText("合成设备已上线");
    expect(screen.getByRole("heading", { level: 1, name: /合成管理员/ })).toBeTruthy();
    expect(screen.getByText(/每 15 秒自动刷新/)).toBeTruthy();
    const updated = screen.getByLabelText("最近成功更新时间");
    expect(Number.isFinite(Date.parse(updated.getAttribute("datetime")!))).toBe(true);
    let finish!: (value: Response) => void;
    response = () => new Promise<Response>((resolve) => { finish = resolve; });
    const button = screen.getByRole("button", { name: "刷新概况" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(overviewCalls).toBe(2));
    expect(button.hasAttribute("disabled")).toBe(true);
    finish(json({ ...overview, devices: { ...overview.devices, online: 8 } }));
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    expect(screen.getByRole("link", { name: /在线设备.*8/ })).toBeTruthy();
  });

  it("preserves successful data after refresh failure without declaring that everything is currently fine", async () => {
    const { client } = renderPage();
    await screen.findByText("一切正常");
    const successfulTime = screen.getByLabelText("最近成功更新时间").getAttribute("datetime");
    response = () => json({ error: "刷新暂不可达" }, 503);
    await act(() => client.invalidateQueries({ queryKey: ["overview"] }));
    expect(await screen.findByText("概况刷新失败")).toBeTruthy();
    expect(screen.getByText(/保留上次成功加载的数据/)).toBeTruthy();
    expect(screen.getByText("合成设备已上线")).toBeTruthy();
    expect(screen.getByRole("link", { name: /在线设备.*7/ })).toBeTruthy();
    expect(screen.queryByText("一切正常")).toBeNull();
    expect(screen.getByText("关注状态待更新")).toBeTruthy();
    expect(screen.getByLabelText("最近成功更新时间").getAttribute("datetime")).toBe(successfulTime);
    response = () => json(overview);
    fireEvent.click(screen.getByRole("button", { name: "重试概况" }));
    expect(await screen.findByText("一切正常")).toBeTruthy();
    expect(screen.queryByText("概况刷新失败")).toBeNull();
  });

  it("labels a cached empty activity list as historical after refresh fails", async () => {
    response = () => json({ ...overview, events: [] });
    const { client } = renderPage();
    await screen.findByText("服务启动后还没有设备动态");
    response = () => json({ error: "连接中断" }, 503);
    await act(() => client.invalidateQueries({ queryKey: ["overview"] }));
    expect(await screen.findByText("上次加载时还没有设备动态")).toBeTruthy();
    expect(screen.queryByText("服务启动后还没有设备动态")).toBeNull();
  });

  it("provides native keyboard navigation for statistics and separates the task and packaging destinations", async () => {
    renderPage();
    const online = await screen.findByRole("link", { name: /在线设备.*7/ });
    expect(online.tagName).toBe("A");
    expect(online.getAttribute("href")).toBe("/devices?online=1");
    act(() => online.focus());
    expect(document.activeElement).toBe(online);
    await userEvent.keyboard("{Enter}");
    expect(screen.getByLabelText("当前位置").textContent).toBe("/devices?online=1");
    expect(screen.getByRole("link", { name: /已启用任务/ }).getAttribute("href")).toBe("/tasks");
    const queue = screen.getByRole("link", { name: /查看打包队列/ });
    expect(queue.getAttribute("href")).toBe("/pack");
    expect(queue.textContent).toContain("打包中 2 · 排队 5");
  });

  it("places attention and shortcuts before the trend and opens backup storage directly", async () => {
    response = () => json({ ...overview, last_backup: { time: 1700000000, ok: false, error: "合成备份错误" } });
    renderPage();
    const backup = await screen.findByRole("link", { name: /自动备份失败/ });
    expect(backup.getAttribute("href")).toBe("/settings?tab=storage");
    const trend = screen.getByRole("region", { name: "趋势数据" });
    for (const name of ["需要关注", "快捷操作"]) {
      const region = screen.getByRole("region", { name });
      expect(region.compareDocumentPosition(trend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    fireEvent.click(backup);
    expect(screen.getByLabelText("当前位置").textContent).toBe("/settings?tab=storage");
  });

  it.each(["admin", "operator", "viewer"] as const)("keeps shortcuts appropriate to %s permissions", async (value) => {
    role = value;
    renderPage();
    await screen.findByText("合成设备已上线");
    if (value === "viewer") {
      expect(screen.queryByRole("region", { name: "快捷操作" })).toBeNull();
      expect(screen.queryByRole("link", { name: /生成卡密/ })).toBeNull();
    } else {
      expect(screen.getByRole("link", { name: /生成卡密/ })).toBeTruthy();
      if (value === "admin") expect(screen.getByRole("link", { name: /设备密钥/ }).getAttribute("href")).toBe("/device-keys");
      else expect(within(screen.getByRole("region", { name: "快捷操作" })).getByRole("link", { name: /定时任务/ }).getAttribute("href")).toBe("/tasks");
    }
    expect(screen.queryByRole("link", { name: /设备密钥/ }) !== null).toBe(value === "admin");
    expect(screen.getByRole("link", { name: /查看打包队列/ })).toBeTruthy();
  });
});
