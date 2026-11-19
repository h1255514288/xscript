import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { App as AntApp } from "antd";
import { MemoryRouter } from "react-router-dom";
import { createQueryClient } from "../src/queryClient";
import { AuthProvider } from "../src/auth";
import { OssSettings } from "../src/pages/settings/OssSettings";
import SettingsPage from "../src/pages/Settings";
import type { Settings } from "../src/api";

const initial = {
  site_name: "合成测试站点", oss_enabled: true, oss_endpoint: "https://oss.example.test", oss_bucket: "test-bucket",
  oss_access_key_id: "synthetic-id", oss_prefix: "test/updates", oss_public_base: "", oss_url_expire: 3600,
  oss: { enabled: true, configured: true, endpoint: "https://oss.example.test", bucket: "test-bucket", prefix: "test/updates",
    public_base: "", url_expire: 3600, secret_set: true, missing: [], source_overrides: [], delivery: "oss", connect_timeout: 10 },
} as unknown as Settings;
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
let saveResponse: () => Response | Promise<Response>;
let testResponse: () => Response | Promise<Response>;
let calls: { method: string; path: string; body: Record<string, unknown> }[];

beforeEach(() => {
  calls = [];
  saveResponse = () => json(initial);
  testResponse = () => json({ ok: true, bucket: "test-bucket", prefix: "test/updates", checks: { write: true, read: true, cleanup: true }, checked_at: 1700000000 });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", path, body: JSON.parse(String(init?.body ?? "{}")) });
    return path === "/api/settings/oss/test" ? testResponse() : saveResponse();
  }));
});

function renderOss(settings: Settings = initial) {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  function Subject() {
    const query = useQuery({ queryKey: ["settings"], queryFn: async () => settings, initialData: settings, enabled: false });
    return <OssSettings settings={query.data} />;
  }
  render(<AntApp><QueryClientProvider client={client}><Subject /></QueryClientProvider></AntApp>);
  return { client, refresh: (value: Settings) => act(() => { client.setQueryData(["settings"], value); }) };
}
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const testButton = () => screen.getByRole("button", { name: /测试已保存配置/ });
const saveButton = () => screen.getByRole("button", { name: /保存 OSS 配置/ });

describe("OSS settings saved configuration and connection tests", () => {
  it("opens storage directly and initializes the lazy basic form with the latest saved settings on return", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (path: string) => {
      if (path === "/api/auth/me") return json({ id: 1, username: "synthetic", role: "admin", totp_enabled: true, disabled: false });
      if (path === "/api/settings") return json({ ...initial, public_url: "https://saved.example.test", license_public_key: "synthetic-public-key" });
      return json({ items: [], total: 0 });
    }));
    const client = createQueryClient();
    render(<AntApp><QueryClientProvider client={client}><MemoryRouter initialEntries={["/settings?tab=storage"]}><AuthProvider>
      <SettingsPage />
    </AuthProvider></MemoryRouter></QueryClientProvider></AntApp>);
    await screen.findByText("服务器当前生效配置");
    act(() => { client.setQueryData(["settings"], { ...initial, site_name: "刷新后的基本设置", public_url: "https://latest.example.test", license_public_key: "synthetic-public-key" }); });
    fireEvent.click(screen.getByRole("tab", { name: "基本" }));
    await waitFor(() => expect(input("站点名称").value).toBe("刷新后的基本设置"));
    expect(input("服务器公网地址").value).toBe("https://latest.example.test");
    expect(errors.mock.calls.some((args) => args.join(" ").includes("not connected to any Form"))).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("shows effective environment overrides without exposing stored credentials or allowing them to be overwritten", async () => {
    renderOss({ ...initial, oss: { ...initial.oss!, enabled: false, endpoint: "https://env.example.test", source_overrides: ["oss_enabled", "oss_endpoint", "oss_access_key_id", "oss_access_key_secret"] } });
    expect(await screen.findByText("当前未启用 OSS，热更新使用后台本地文件")).toBeTruthy();
    expect(input("Endpoint").value).toBe("https://env.example.test");
    expect(input("Endpoint").disabled).toBe(true);
    expect(input("AccessKey ID").value).toBe("");
    expect(input("AccessKey ID").disabled).toBe(true);
    expect(input("AccessKey Secret").value).toBe("");
    expect(screen.getByRole("switch", { name: "启用 OSS" }).hasAttribute("disabled")).toBe(true);
    expect(testButton().hasAttribute("disabled")).toBe(true);
    fireEvent.change(input("对象前缀"), { target: { value: "new/prefix" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).not.toHaveProperty("oss_enabled");
    expect(calls[0].body).not.toHaveProperty("oss_endpoint");
    expect(calls[0].body).not.toHaveProperty("oss_access_key_id");
    expect(calls[0].body).not.toHaveProperty("oss_access_key_secret");
  });

  it("preserves dirty input through query refresh and can discard it for the latest saved values", async () => {
    const { refresh } = renderOss();
    fireEvent.change(input("Bucket"), { target: { value: "local-edited-bucket" } });
    expect(testButton().hasAttribute("disabled")).toBe(true);
    const updated = { ...initial, oss_bucket: "server-new-bucket", oss: { ...initial.oss!, bucket: "server-new-bucket" } };
    refresh(updated);
    await screen.findByText("server-new-bucket / test/updates");
    expect(input("Bucket").value).toBe("local-edited-bucket");
    expect(screen.getByText("有未保存的修改，请先保存再测试")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    await waitFor(() => expect(input("Bucket").value).toBe("server-new-bucket"));
    expect(testButton().hasAttribute("disabled")).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("saves only OSS fields, keeps an empty secret unchanged and clears a replacement secret after success", async () => {
    renderOss();
    fireEvent.change(input("Bucket"), { target: { value: "saved-new-bucket" } });
    fireEvent.click(saveButton());
    await screen.findByText("OSS 配置已保存，请测试当前配置");
    expect(calls[0].method).toBe("PUT");
    expect(calls[0].body).not.toHaveProperty("site_name");
    expect(calls[0].body).not.toHaveProperty("oss");
    expect(calls[0].body).not.toHaveProperty("oss_access_key_secret");
    fireEvent.change(input("AccessKey Secret"), { target: { value: "synthetic-replacement-secret" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].body.oss_access_key_secret).toBe("synthetic-replacement-secret");
    await waitFor(() => expect(input("AccessKey Secret").value).toBe(""));
    expect(testButton().hasAttribute("disabled")).toBe(false);
  });

  it("keeps edits and a secret after save failure and allows an independent retry", async () => {
    saveResponse = () => json({ error: "合成保存失败" }, 503);
    renderOss();
    fireEvent.change(input("AccessKey Secret"), { target: { value: "synthetic-secret-to-save" } });
    fireEvent.click(saveButton());
    expect(await screen.findByText("OSS 配置保存失败")).toBeTruthy();
    expect(input("AccessKey Secret").value).toBe("synthetic-secret-to-save");
    expect(testButton().hasAttribute("disabled")).toBe(true);
    saveResponse = () => json(initial);
    fireEvent.click(saveButton());
    await waitFor(() => expect(calls).toHaveLength(2));
    await waitFor(() => expect(input("AccessKey Secret").value).toBe(""));
    expect(screen.queryByText("OSS 配置保存失败")).toBeNull();
  });

  it("does not test or duplicate a save while the saved configuration is being updated", async () => {
    let finish!: (response: Response) => void;
    saveResponse = () => new Promise<Response>((resolve) => { finish = resolve; });
    renderOss();
    fireEvent.change(input("对象前缀"), { target: { value: "next/prefix" } });
    fireEvent.click(saveButton());
    fireEvent.click(saveButton());
    fireEvent.click(testButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(input("Bucket").disabled).toBe(true);
    expect(testButton().hasAttribute("disabled")).toBe(true);
    finish(json(initial));
    await waitFor(() => expect(input("Bucket").disabled).toBe(false));
    expect(testButton().hasAttribute("disabled")).toBe(false);
    expect(calls[0].method).toBe("PUT");
  });

  it("tests saved effective settings once, reports verified download and cleanup, and never renders a probe URL", async () => {
    let finish!: (response: Response) => void;
    testResponse = () => new Promise<Response>((resolve) => { finish = resolve; });
    renderOss();
    fireEvent.click(testButton());
    fireEvent.click(testButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ method: "POST", path: "/api/settings/oss/test", body: {} });
    expect(input("Bucket").disabled).toBe(true);
    finish(json({ ok: true, bucket: "test-bucket", prefix: "test/updates", url: "https://private.invalid/probe?Signature=do-not-render", checks: { write: true, read: true, cleanup: true }, checked_at: 1700000000 }));
    expect(await screen.findByText("OSS 读写与下载验证通过")).toBeTruthy();
    expect(screen.getByText("临时测试对象已清理。")).toBeTruthy();
    expect(document.body.textContent).not.toContain("do-not-render");
    expect(document.querySelector('a[href*="private.invalid"]')).toBeNull();
  });

  it("reports cleanup failure separately and supports retry after a failed connection test", async () => {
    testResponse = () => json({ error: "OSS 下载读取失败，请检查权限或域名配置" }, 502);
    renderOss();
    fireEvent.click(testButton());
    expect(await screen.findByText("OSS 测试失败")).toBeTruthy();
    expect(input("Bucket").value).toBe("test-bucket");
    testResponse = () => json({ ok: true, bucket: "test-bucket", prefix: "test/updates", checks: { write: true, read: true, cleanup: false }, warning: "测试对象未删除，请核对 DeleteObject 权限" });
    fireEvent.click(testButton());
    expect(await screen.findByText("测试对象未删除，请核对 DeleteObject 权限")).toBeTruthy();
    expect(screen.queryByText("临时测试对象已清理。")).toBeNull();
    expect(screen.queryByText("OSS 测试失败")).toBeNull();
  });

  it("does not claim a legacy test verified download and invalidates old results when configuration changes", async () => {
    testResponse = () => json({ ok: true, bucket: "test-bucket", prefix: "test/updates", url: "" });
    const { refresh } = renderOss();
    fireEvent.click(testButton());
    expect(await screen.findByText("连接测试已完成，后台未提供下载内容校验结果")).toBeTruthy();
    refresh({ ...initial, oss: { ...initial.oss!, prefix: "new/prefix" }, oss_prefix: "new/prefix" });
    await waitFor(() => expect(screen.queryByText("连接测试已完成，后台未提供下载内容校验结果")).toBeNull());
  });

  it("does not present a late probe result as verification of a newly changed server configuration", async () => {
    let finish!: (response: Response) => void;
    testResponse = () => new Promise<Response>((resolve) => { finish = resolve; });
    const { refresh } = renderOss();
    fireEvent.click(testButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    refresh({ ...initial, oss: { ...initial.oss!, bucket: "changed-bucket" }, oss_bucket: "changed-bucket" });
    await screen.findByText("changed-bucket / test/updates");
    finish(json({ ok: true, bucket: "test-bucket", prefix: "test/updates", checks: { write: true, read: true, cleanup: true } }));
    await waitFor(() => expect(testButton().hasAttribute("disabled")).toBe(false));
    expect(screen.queryByText("OSS 读写与下载验证通过")).toBeNull();
  });

  it("does not send a malformed URL and explains disabled tests for incomplete saved configuration", async () => {
    renderOss({ ...initial, oss: { ...initial.oss!, configured: false, missing: ["Bucket"] } });
    expect(screen.getByText("已启用，缺少：Bucket")).toBeTruthy();
    expect(testButton().hasAttribute("disabled")).toBe(true);
    fireEvent.change(input("Endpoint"), { target: { value: "https://user:secret@example.test?key=value" } });
    fireEvent.click(saveButton());
    expect(await screen.findByText("以 http:// 或 https:// 开头，不能带账号、查询参数或片段")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["Endpoint", "https://oss.example.test:invalid", "端口须为 1–65535 的整数，且域名格式有效"],
    ["Endpoint", "https://oss.example.test:0", "端口须为 1–65535 的整数，且域名格式有效"],
    ["CDN / 自定义域名（可选）", "https://cdn.example.test:65536", "端口须为 1–65535 的整数，且域名格式有效"],
    ["Endpoint", "https://oss.example.test/path", "Endpoint 只能填写服务根地址，不能包含路径"],
    ["CDN / 自定义域名（可选）", "https://cdn.example.test/releases/%ZZ", "路径不能包含 .、.. 或无效的百分号编码"],
    ["CDN / 自定义域名（可选）", "https://cdn.example.test/releases/%2e%2e/private", "路径不能包含 .、.. 或无效的百分号编码"],
    ["CDN / 自定义域名（可选）", `https://cdn.example.test/${"中".repeat(30)}`, "地址规范化后不能超过 255 个字符"],
  ])("blocks invalid %s %s before sending settings", async (label, value, error) => {
    renderOss();
    fireEvent.change(input(label), { target: { value } });
    fireEvent.click(saveButton());
    expect(await screen.findByText(error)).toBeTruthy();
    expect(input(label).value).toBe(value);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["Endpoint", "https://[::1]:8443/", "oss_endpoint"],
    ["CDN / 自定义域名（可选）", "https://更新.example.test/中文/%20/v1", "oss_public_base"],
  ])("accepts supported %s %s without changing the input before save", async (label, value, field) => {
    renderOss();
    fireEvent.change(input(label), { target: { value } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body[field]).toBe(value);
  });

  it("explains invalid effective fields separately from missing ones and keeps local delivery available", async () => {
    renderOss({ ...initial, oss: { ...initial.oss!, configured: false, endpoint: "", public_base: "", invalid: ["Endpoint", "CDN / 自定义域名"], missing: ["Bucket"], source_overrides: ["oss_endpoint", "oss_public_base"] } });
    expect(await screen.findByText("已启用，配置无效：Endpoint、CDN / 自定义域名")).toBeTruthy();
    expect(screen.getByText(/另缺少：Bucket/)).toBeTruthy();
    expect(screen.getByText("后台本地文件")).toBeTruthy();
    expect(input("Endpoint").disabled).toBe(true);
    expect(testButton().hasAttribute("disabled")).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
