import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { App as AntApp } from "antd";
import { AuthProvider } from "../src/auth";
import { createQueryClient } from "../src/queryClient";
import PackPage from "../src/pages/Pack";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json" },
});
const environment = { available: true, reason: "", release_signing: false, public_url: "", mode: "remote" };
const job = (id: number, status = "running") => ({
  id, status, app_id: `com.example.job${id}`, app_name: `测试任务 ${id}`, version: "1.0.0", version_code: 1,
  project_name: "demo", options: {}, created_by: "operator", created_at: 1, started_at: null,
  finished_at: null, apk_size: null, error: null, has_apk: false, queue_position: null,
});
let role: string;
let info: () => Response | Promise<Response>;
let jobs: (page: number) => Response | Promise<Response>;

beforeEach(() => {
  role = "operator";
  info = () => json(environment);
  jobs = () => json({ items: [], total: 0 });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const parsed = new URL(url, "http://localhost");
    if (parsed.pathname === "/api/auth/me") return json({ id: 1, username: role, role, totp_enabled: true });
    if (parsed.pathname === "/api/pack/info") return info();
    if (parsed.pathname === "/api/pack/jobs") return jobs(Number(parsed.searchParams.get("page")));
    return json({ items: [], total: 0 });
  }));
});

function renderPage() {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false, gcTime: 0 } });
  const view = render(<AntApp><QueryClientProvider client={client}><MemoryRouter><AuthProvider>
    <PackPage />
  </AuthProvider></MemoryRouter></QueryClientProvider></AntApp>);
  return { client, ...view };
}

describe("打包工作台读取状态", () => {
  it("does not guess local mode, an idle queue or empty records before loading", async () => {
    info = () => new Promise<Response>(() => {});
    jobs = () => new Promise<Response>(() => {});
    renderPage();
    expect(await screen.findByText(/正在获取打包环境/)).toBeTruthy();
    expect(screen.getByText("正在加载记录…")).toBeTruthy();
    expect(screen.queryByText("还没有打包记录")).toBeNull();
    expect(screen.queryByText("空闲")).toBeNull();
    expect(screen.queryByText(/构建在服务器上进行/)).toBeNull();
  });

  it("shows independent errors instead of empty results, then recovers with retry", async () => {
    info = () => json({ error: "环境暂不可达" }, 503);
    jobs = () => json({ error: "记录暂不可达" }, 503);
    renderPage();
    expect(await screen.findByText("打包环境加载失败")).toBeTruthy();
    expect(await screen.findByText("打包记录加载失败")).toBeTruthy();
    expect(screen.getByText("记录状态未知")).toBeTruthy();
    expect(screen.queryByText("还没有打包记录")).toBeNull();
    expect(screen.queryByText(/构建在服务器上进行/)).toBeNull();
    info = () => json(environment);
    jobs = () => json({ items: [], total: 0 });
    fireEvent.click(screen.getByRole("button", { name: "重试环境" }));
    fireEvent.click(screen.getByRole("button", { name: "重试记录" }));
    expect(await screen.findByText("还没有打包记录")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("打包环境加载失败")).toBeNull());
    expect(screen.getByText("当前页 · 构建中 0 · 排队 0")).toBeTruthy();
  });

  it("keeps successful records and labels them stale when refresh fails", async () => {
    jobs = () => json({ items: [job(1)], total: 1 });
    const { client } = renderPage();
    expect(await screen.findByText("测试任务 1")).toBeTruthy();
    jobs = () => json({ error: "连接中断" }, 503);
    await client.invalidateQueries({ queryKey: ["pack-jobs"] });
    expect(await screen.findByText("打包记录刷新失败")).toBeTruthy();
    expect(screen.getByText("测试任务 1")).toBeTruthy();
    expect(screen.getByText(/下方保留上次成功加载的结果/)).toBeTruthy();
    expect(screen.getByText("记录状态未知")).toBeTruthy();
    expect(screen.queryByText("还没有打包记录")).toBeNull();
    jobs = () => json({ items: [job(1, "succeeded")], total: 1 });
    fireEvent.click(screen.getByRole("button", { name: "重试记录" }));
    await waitFor(() => expect(screen.queryByText("打包记录刷新失败")).toBeNull());
    expect(screen.getByText("当前页 · 构建中 0 · 排队 0")).toBeTruthy();
  });

  it("does not present an old empty response as the current result after refresh fails", async () => {
    const { client } = renderPage();
    await screen.findByText("还没有打包记录");
    jobs = () => json({ error: "连接中断" }, 503);
    await client.invalidateQueries({ queryKey: ["pack-jobs"] });
    expect(await screen.findByText("上次加载时没有打包记录")).toBeTruthy();
    expect(screen.queryByText("还没有打包记录")).toBeNull();
  });

  it("does not describe a stale local environment as confirmed after refresh fails", async () => {
    info = () => json({ ...environment, mode: "local" });
    const { client } = renderPage();
    await screen.findByText(/构建在服务器上进行/);
    info = () => json({ error: "环境连接中断" }, 503);
    await client.invalidateQueries({ queryKey: ["pack-info"] });
    expect(await screen.findByText("打包环境刷新失败")).toBeTruthy();
    expect(screen.queryByText(/构建在服务器上进行/)).toBeNull();
    expect(screen.getByText(/恢复前暂停创建任务/)).toBeTruthy();
  });

  it("labels counts as current-page values and does not count the previous page during navigation", async () => {
    let finish: (response: Response) => void = () => {};
    const secondPage = new Promise<Response>((resolve) => { finish = resolve; });
    jobs = (page) => page === 2 ? secondPage : json({ items: [job(1)], total: 11 });
    renderPage();
    await screen.findByText("测试任务 1");
    expect(screen.getByText("当前页 · 构建中 1 · 排队 0")).toBeTruthy();
    fireEvent.click(within(screen.getByTitle("2")).getByRole("button"));
    expect(await screen.findByText("正在加载第 2 页，下方暂时显示上一页记录。")).toBeTruthy();
    expect(screen.queryByText("当前页 · 构建中 1 · 排队 0")).toBeNull();
    finish(json({ items: [job(11, "succeeded")], total: 11 }));
    expect(await screen.findByText("测试任务 11")).toBeTruthy();
    expect(screen.getByText("当前页 · 构建中 0 · 排队 0")).toBeTruthy();
    expect(screen.queryByText("空闲")).toBeNull();
  });

  it("can return from an empty later page after records have been removed", async () => {
    jobs = (page) => page === 2 ? json({ items: [], total: 1 }) : json({ items: [job(1)], total: 11 });
    renderPage();
    await screen.findByText("测试任务 1");
    fireEvent.click(within(screen.getByTitle("2")).getByRole("button"));
    expect(await screen.findByText("当前页没有打包记录")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "返回第一页" }));
    expect(await screen.findByText("测试任务 1")).toBeTruthy();
  });

  it("can return to the first page when a later page fails without cached data", async () => {
    jobs = (page) => page === 2 ? json({ error: "第二页不可用" }, 503) : json({ items: [job(1)], total: 11 });
    renderPage();
    await screen.findByText("测试任务 1");
    fireEvent.click(within(screen.getByTitle("2")).getByRole("button"));
    expect(await screen.findByText("打包记录加载失败")).toBeTruthy();
    expect(screen.queryByText("还没有打包记录")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "返回第一页" }));
    expect(await screen.findByText("测试任务 1")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("打包记录加载失败")).toBeNull());
  });

  it("explains the empty state for viewers without exposing creation or worker controls", async () => {
    role = "viewer";
    renderPage();
    await screen.findByText("还没有打包记录");
    expect(screen.getByText(/管理员或操作员创建任务后会显示在这里/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /添加打包机/ })).toBeNull();
    expect(screen.queryByLabelText("包名")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith("/api/pack/workers"))).toBe(false);
  });
});
