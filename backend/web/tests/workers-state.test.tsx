import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { App as AntApp } from "antd";
import { createQueryClient } from "../src/queryClient";
import { WorkersCard } from "../src/pages/pack/Workers";
import type { PackWorker } from "../src/api";

const machine: PackWorker = {
  id: 1,
  name: "独立构建机-用于验证很长的名称仍然完整可见",
  hint: "xsw_…test",
  created_at: 1,
  created_by: "admin",
  disabled: false,
  last_seen_at: Math.floor(Date.now() / 1000),
  last_ip: "2001:db8:abcd:1234:5678:9abc:def0:1234",
  online: true,
  release: true,
  version: "0.4.0",
  host: "android-build-host-with-a-very-long-hostname",
  job_id: 42,
};

let response: () => Promise<Response>;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "content-type": "application/json" },
});

beforeEach(() => {
  response = async () => json({ mode: "remote", items: [machine] });
  vi.stubGlobal("fetch", vi.fn(() => response()));
});

function renderWorkers(mode?: "local" | "remote") {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  render(<AntApp><QueryClientProvider client={client}><WorkersCard mode={mode} /></QueryClientProvider></AntApp>);
  return client;
}

describe("worker list loading and recovery", () => {
  it("shows loading without inventing an empty list or local build mode", () => {
    response = () => new Promise(() => {});
    renderWorkers();
    expect(screen.getByRole("status", { name: "正在加载打包机" })).toBeTruthy();
    expect(screen.queryByText(/还没有打包机/)).toBeNull();
    expect(screen.queryByText("当前在这台服务器上打包")).toBeNull();
    expect(screen.queryByText(/在线/)).toBeNull();
  });

  it("shows an initial failure and recovers when the user retries", async () => {
    response = async () => json({ detail: "暂不可用" }, 503);
    renderWorkers();
    expect(await screen.findByText("无法获取打包机列表")).toBeTruthy();
    expect(screen.queryByText(/还没有打包机/)).toBeNull();
    expect(screen.queryByText("当前在这台服务器上打包")).toBeNull();
    response = async () => json({ mode: "remote", items: [machine] });
    fireEvent.click(screen.getByRole("button", { name: /重\s*试/ }));
    expect(await screen.findByText(machine.name)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("无法获取打包机列表")).toBeNull());
    expect(screen.getByText("在线 1 / 1")).toBeTruthy();
  });

  it("shows a confirmed empty response separately from a failed request", async () => {
    response = async () => json({ mode: "local", items: [] });
    renderWorkers();
    expect(await screen.findByText(/还没有打包机/)).toBeTruthy();
    expect(screen.getByText("当前在这台服务器上打包")).toBeTruthy();
    expect(screen.queryByText("无法获取打包机列表")).toBeNull();
  });

  it("retains old machines after refresh failure and clears the warning after recovery", async () => {
    const client = renderWorkers("remote");
    expect(await screen.findByText(machine.name)).toBeTruthy();
    response = async () => json({ detail: "暂不可用" }, 503);
    await client.invalidateQueries({ queryKey: ["pack-workers"] });
    expect(await screen.findByText("打包机状态刷新失败")).toBeTruthy();
    expect(screen.getByText(machine.name)).toBeTruthy();
    expect(screen.getByText("在线 1 / 1（上次结果）")).toBeTruthy();
    expect(screen.queryByText(/还没有打包机/)).toBeNull();
    response = async () => json({ mode: "remote", items: [{ ...machine, online: false }] });
    fireEvent.click(screen.getByRole("button", { name: /重\s*试/ }));
    await waitFor(() => expect(screen.queryByText("打包机状态刷新失败")).toBeNull());
    expect(screen.getByText("在线 0 / 1")).toBeTruthy();
    expect(screen.getByText("离线")).toBeTruthy();
  });

  it("does not present an old workers mode as current after refresh fails", async () => {
    response = async () => json({ mode: "local", items: [machine] });
    const client = renderWorkers();
    expect(await screen.findByText("当前在这台服务器上打包")).toBeTruthy();
    response = async () => json({ detail: "暂不可用" }, 503);
    await client.invalidateQueries({ queryKey: ["pack-workers"] });
    expect(await screen.findByText("打包机状态刷新失败")).toBeTruthy();
    expect(screen.queryByText("当前在这台服务器上打包")).toBeNull();
    expect(screen.getByText(machine.name)).toBeTruthy();
  });

  it("labels an old empty result as historical after refresh fails", async () => {
    response = async () => json({ mode: "remote", items: [] });
    const client = renderWorkers("remote");
    expect(await screen.findByText(/还没有打包机/)).toBeTruthy();
    response = async () => json({ detail: "暂不可用" }, 503);
    await client.invalidateQueries({ queryKey: ["pack-workers"] });
    expect(await screen.findByText("打包机状态刷新失败")).toBeTruthy();
    expect(screen.getByText("上次加载时没有打包机。请重试以确认当前列表。")).toBeTruthy();
    expect(screen.queryByText(/还没有打包机/)).toBeNull();
  });

  it("keeps full machine identity, host, task and signing details in one accessible table", async () => {
    renderWorkers("remote");
    const table = within(await screen.findByRole("table", { name: "打包机列表" }));
    expect(table.getByText(machine.name)).toBeTruthy();
    expect(table.getByText(machine.host)).toBeTruthy();
    expect(table.getByText(new RegExp(machine.last_ip))).toBeTruthy();
    expect(table.getByText("#42")).toBeTruthy();
    expect(table.getByText("构建中")).toBeTruthy();
    expect(table.getByText("有证书")).toBeTruthy();
    expect(table.getByRole("button", { name: /停\s*用/ })).toBeTruthy();
    expect(screen.getAllByText(machine.name)).toHaveLength(1);
  });
});
