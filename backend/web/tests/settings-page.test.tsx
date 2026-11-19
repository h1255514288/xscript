import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { App as AntApp } from "antd";
import { AuthProvider } from "../src/auth";
import { createQueryClient } from "../src/queryClient";
import SettingsPage from "../src/pages/Settings";
import type { Settings } from "../src/api";

const initial = { site_name: "合成站点", public_url: "https://saved.example.test", database: "sqlite", version: "0.4.0",
  license_public_key: "synthetic public key", ai_base_url: "", ai_model: "saved-model", login_ip_allowlist: [], your_ip: "203.0.113.5",
  abuse_card_devices: 3, abuse_device_cards: 4, abuse_ip_devices: 5, abuse_ip_failures: 6,
  alert_webhooks: [], alert_events: {}, require_totp_admin: false } as unknown as Settings;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
let getSettings: () => Response | Promise<Response>;
let putSettings: (body: Partial<Settings>) => Response | Promise<Response>;
let writes: Partial<Settings>[];
let role: string;
let getAiStatus: () => Response;

beforeEach(() => {
  role = "admin";
  writes = [];
  getSettings = () => json(initial);
  getAiStatus = () => json({ configured: true, model: "saved-model", base_url: "https://ai.example.test", key_set: true, source: "settings" });
  putSettings = (body) => json({ ...initial, ...body });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/auth/me") return json({ id: 1, role, username: role, totp_enabled: true });
    if (url === "/api/settings" && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)); writes.push(body); return putSettings(body);
    }
    if (url === "/api/settings") return getSettings();
    if (url === "/api/ai/status") return getAiStatus();
    return json({ items: [], total: 0 });
  }));
});

function renderSettings(path = "/settings") {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  function Location() { return <output aria-label="当前地址">{useLocation().search}</output>; }
  render(<AntApp><QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><AuthProvider>
    <SettingsPage /><Location />
  </AuthProvider></MemoryRouter></QueryClientProvider></AntApp>);
  return { client, refresh: (settings: Settings) => act(() => { client.setQueryData(["settings"], settings); }) };
}
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const card = (title: string) => within(screen.getByText(title, { selector: ".ant-card-head-title" }).closest(".ant-card") as HTMLElement);

describe("settings page state and drafts", () => {
  it("shows a recoverable initial error without editable empty settings or a guessed database", async () => {
    getSettings = () => json({ error: "服务暂不可用" }, 503);
    renderSettings();
    await screen.findByText("系统设置加载失败");
    expect(screen.queryByLabelText("站点名称")).toBeNull();
    expect(screen.queryByText(/SQLite/)).toBeNull();
    getSettings = () => json(initial);
    fireEvent.click(screen.getByRole("button", { name: "重试设置" }));
    await waitFor(() => expect(field("站点名称").value).toBe("合成站点"));
  });

  it("preserves dirty basic fields across cache refresh and leaving and returning to the tab", async () => {
    const { refresh } = renderSettings();
    await waitFor(() => expect(field("站点名称").value).toBe("合成站点"));
    fireEvent.change(field("站点名称"), { target: { value: "尚未保存的站点" } });
    refresh({ ...initial, site_name: "后台新值" });
    expect(field("站点名称").value).toBe("尚未保存的站点");
    fireEvent.click(screen.getByRole("tab", { name: "AI 写脚本" }));
    await screen.findByLabelText("模型");
    fireEvent.click(screen.getByRole("tab", { name: "基本" }));
    expect(field("站点名称").value).toBe("尚未保存的站点");
    fireEvent.click(card("基本设置").getByRole("button", { name: "恢复已保存" }));
    expect(field("站点名称").value).toBe("后台新值");
  });

  it("normalizes unknown tabs and viewer-only tabs while preserving other query parameters", async () => {
    role = "viewer";
    renderSettings("/settings?tab=security&from=pack");
    await screen.findByLabelText("站点名称");
    expect(screen.queryByRole("tab", { name: "安全" })).toBeNull();
    expect(field("站点名称").disabled).toBe(true);
    await waitFor(() => expect(screen.getByLabelText("当前地址").textContent).toBe("?from=pack"));
  });

  it("keeps cached settings and a draft visible on refresh failure and retries without losing input", async () => {
    const { client } = renderSettings();
    await waitFor(() => expect(field("站点名称").value).toBe("合成站点"));
    fireEvent.change(field("站点名称"), { target: { value: "本地草稿" } });
    getSettings = () => json({ error: "刷新不可用" }, 503);
    await act(async () => { await client.invalidateQueries({ queryKey: ["settings"] }); });
    await screen.findByText("系统设置刷新失败");
    expect(field("站点名称").value).toBe("本地草稿");
    getSettings = () => json({ ...initial, site_name: "重新取得的设置" });
    fireEvent.click(screen.getByRole("button", { name: "重试设置" }));
    await waitFor(() => expect(screen.queryByText("系统设置刷新失败")).toBeNull());
    expect(field("站点名称").value).toBe("本地草稿");
    fireEvent.click(card("基本设置").getByRole("button", { name: "恢复已保存" }));
    expect(field("站点名称").value).toBe("重新取得的设置");
  });

  it("submits basic fields once while pending and retains the draft after a failed save", async () => {
    let finish!: (response: Response) => void;
    putSettings = () => new Promise<Response>((resolve) => { finish = resolve; });
    renderSettings();
    await waitFor(() => expect(field("站点名称").value).toBe("合成站点"));
    fireEvent.change(field("站点名称"), { target: { value: "待保存站点" } });
    const save = card("基本设置").getByRole("button", { name: "保 存" });
    fireEvent.click(save); fireEvent.click(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({ site_name: "待保存站点", public_url: initial.public_url });
    expect(field("站点名称").disabled).toBe(true);
    expect(card("基本设置").getByRole("button", { name: "恢复已保存" }).hasAttribute("disabled")).toBe(true);
    finish(json({ error: "保存暂不可用" }, 503));
    await card("基本设置").findByText("设置保存失败");
    expect(field("站点名称").value).toBe("待保存站点");
    expect(field("站点名称").disabled).toBe(false);
    putSettings = (body) => json({ ...initial, ...body });
    fireEvent.click(save);
    await waitFor(() => expect(writes).toHaveLength(2));
    await waitFor(() => expect(card("基本设置").queryByText("有未保存的修改")).toBeNull());
    expect(field("站点名称").value).toBe("待保存站点");
  });

  it("preserves the AI draft across refresh and tabs, then guards its pending save", async () => {
    let finish!: (response: Response) => void;
    putSettings = () => new Promise<Response>((resolve) => { finish = resolve; });
    const { refresh } = renderSettings("/settings?tab=ai&from=pack");
    await waitFor(() => expect(field("模型").value).toBe("saved-model"));
    fireEvent.change(field("模型"), { target: { value: " draft-model " } });
    refresh({ ...initial, ai_model: "remote-model" });
    expect(field("模型").value).toBe(" draft-model ");
    fireEvent.click(screen.getByRole("tab", { name: "基本" }));
    await screen.findByLabelText("站点名称");
    fireEvent.click(screen.getByRole("tab", { name: "AI 写脚本" }));
    expect(field("模型").value).toBe(" draft-model ");
    expect(screen.getByLabelText("当前地址").textContent).toContain("from=pack");
    const save = card("AI 写脚本").getByRole("button", { name: "保 存" });
    fireEvent.click(save); fireEvent.click(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({ ai_base_url: "", ai_model: "draft-model" });
    expect(field("模型").disabled).toBe(true);
    finish(json({ ...initial, ...writes[0] }));
    await waitFor(() => expect(field("模型").value).toBe("draft-model"));
    await waitFor(() => expect(card("AI 写脚本").queryByText("有未保存的修改")).toBeNull());
  });

  it("protects allowlist and abuse drafts when another security setting saves", async () => {
    let finish!: (response: Response) => void;
    putSettings = () => new Promise<Response>((resolve) => { finish = resolve; });
    const { refresh } = renderSettings("/settings?tab=security");
    await screen.findByLabelText("允许登录的 IP / 网段");
    fireEvent.change(field("允许登录的 IP / 网段"), { target: { value: "198.51.100.8" } });
    fireEvent.change(field("同一台设备激活多少张卡密"), { target: { value: "25" } });
    const latest = { ...initial, login_ip_allowlist: ["203.0.113.9"], abuse_device_cards: 9 };
    refresh(latest);
    expect(field("允许登录的 IP / 网段").value).toBe("198.51.100.8");
    expect(field("同一台设备激活多少张卡密").value).toBe("25");
    const toggle = screen.getByRole("switch", { name: "要求管理员开启两步验证" });
    fireEvent.click(toggle); fireEvent.click(toggle);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({ require_totp_admin: true });
    expect(toggle.hasAttribute("disabled")).toBe(true);
    finish(json({ ...latest, require_totp_admin: true }));
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect(field("允许登录的 IP / 网段").value).toBe("198.51.100.8");
    expect(field("同一台设备激活多少张卡密").value).toBe("25");
    fireEvent.click(card("登录 IP 白名单").getByRole("button", { name: "加入我的 IP" }));
    expect(field("允许登录的 IP / 网段").value).toBe("198.51.100.8\n203.0.113.5");
    fireEvent.click(card("登录 IP 白名单").getByRole("button", { name: "恢复已保存" }));
    fireEvent.click(card("卡密滥用告警").getByRole("button", { name: "恢复已保存" }));
    expect(field("允许登录的 IP / 网段").value).toBe("203.0.113.9");
    expect(field("同一台设备激活多少张卡密").value).toBe("9");
  });

  it.each([
    ["登录 IP 白名单", "允许登录的 IP / 网段", "203.0.113.5\n198.51.100.8", { login_ip_allowlist: ["203.0.113.5", "198.51.100.8"] }],
    ["卡密滥用告警", "同一台设备激活多少张卡密", "25", { abuse_card_devices: 3, abuse_device_cards: 25, abuse_ip_devices: 5, abuse_ip_failures: 6 }],
  ])("guards pending %s saves and preserves failed input", async (title, label, value, payload) => {
    let finish!: (response: Response) => void;
    putSettings = () => new Promise<Response>((resolve) => { finish = resolve; });
    renderSettings("/settings?tab=security");
    await screen.findByLabelText(label);
    fireEvent.change(field(label), { target: { value } });
    const save = card(title).getByRole("button", { name: "保 存" });
    fireEvent.click(save); fireEvent.click(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual(payload);
    expect(field(label).disabled).toBe(true);
    finish(json({ error: "保存暂不可用" }, 503));
    await card(title).findByText("设置保存失败");
    expect(field(label).value).toBe(value);
    expect(field(label).disabled).toBe(false);
  });

  it("recovers the AI status query without clearing editable settings", async () => {
    getAiStatus = () => json({ error: "模型状态暂不可用" }, 503);
    renderSettings("/settings?tab=ai");
    await screen.findByText("AI 生效状态读取失败");
    expect(field("模型").value).toBe("saved-model");
    fireEvent.change(field("模型"), { target: { value: "本地模型草稿" } });
    getAiStatus = () => json({ configured: true, model: "remote-model", key_set: true, source: "settings" });
    fireEvent.click(screen.getByRole("button", { name: "重试状态" }));
    await screen.findByText("remote-model");
    expect(screen.queryByText("AI 生效状态读取失败")).toBeNull();
    expect(field("模型").value).toBe("本地模型草稿");
  });

  it("normalizes an unknown admin category without dropping unrelated parameters", async () => {
    renderSettings("/settings?tab=unknown&from=pack");
    await screen.findByLabelText("站点名称");
    await waitFor(() => expect(screen.getByLabelText("当前地址").textContent).toBe("?from=pack"));
    fireEvent.click(screen.getByRole("tab", { name: "安全" }));
    await screen.findByLabelText("允许登录的 IP / 网段");
    expect(screen.getByLabelText("当前地址").textContent).toBe("?from=pack&tab=security");
  });

  it("uses one labeled category selector on narrow screens and keeps tab drafts while navigating", async () => {
    const matchMedia = window.matchMedia;
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({ ...matchMedia(query), matches: query === "(max-width: 575px)" }));
    renderSettings("/settings?from=pack");
    await screen.findByLabelText("站点名称");
    const selector = screen.getByRole("combobox", { name: "设置分类" });
    expect(screen.queryByRole("tab")).toBeNull();
    fireEvent.change(field("站点名称"), { target: { value: "手机草稿" } });
    fireEvent.mouseDown(selector);
    fireEvent.click(await screen.findByText("安全", { selector: ".ant-select-item-option-content" }));
    await screen.findByLabelText("允许登录的 IP / 网段");
    expect(screen.getByLabelText("当前地址").textContent).toBe("?from=pack&tab=security");
    fireEvent.mouseDown(selector);
    fireEvent.click(await screen.findByText("基本", { selector: ".ant-select-item-option-content" }));
    expect(field("站点名称").value).toBe("手机草稿");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByLabelText("当前地址").textContent).toBe("?from=pack");
  });
});
