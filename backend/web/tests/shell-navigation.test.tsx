import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { App as AntApp, ConfigProvider } from "antd";
import App from "../src/App";
import { AuthProvider } from "../src/auth";
import { createQueryClient } from "../src/queryClient";
import { NavigationSearch } from "../src/components/NavigationSearch";

vi.mock("../src/pages/Overview", () => ({ default: () => <h1>概览内容</h1> }));
vi.mock("../src/pages/Pack", () => ({ default: () => <h1>打包内容</h1> }));
let role = "viewer";
beforeEach(() => {
  role = "viewer";
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (path: string) => new Response(JSON.stringify(path === "/api/auth/me"
    ? { id: 1, username: "合成用户", role, needs_totp_setup: false }
    : { site_name: "合成站点" }), { headers: { "content-type": "application/json" } })));
});

function shell() {
  render(<ConfigProvider theme={{ token: { motion: false } }}><AntApp><QueryClientProvider client={createQueryClient()}><MemoryRouter><AuthProvider><App /></AuthProvider></MemoryRouter></QueryClientProvider></AntApp></ConfigProvider>);
}

describe("console navigation", () => {
  it("offers only the pages visible to the current account", async () => {
    shell();
    fireEvent.click(await screen.findByRole("button", { name: "查找页面" }));
    const dialog = await screen.findByRole("dialog", { name: "前往页面" });
    expect(within(dialog).getByRole("button", { name: /APK 打包/ })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /账号与令牌/ })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /设备密钥|操作日志|用户/ })).toBeNull();
  });

  it("searches with Ctrl K, moves to a result with the keyboard and focuses the new page", async () => {
    const user = userEvent.setup();
    shell();
    await screen.findByText("概览内容");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("textbox", { name: "搜索页面名称或分组" });
    fireEvent.change(input, { target: { value: "pack" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const result = screen.getByRole("button", { name: /APK 打包/ });
    expect(document.activeElement).toBe(result);
    await user.keyboard("{Enter}");
    await screen.findByText("打包内容");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main", { name: "APK 打包" })));
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "instant" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "前往页面" })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("main", { name: "APK 打包" }));
  });

  it("keeps unmatched searches in the dialog and can choose the sole result with Enter", async () => {
    const navigate = vi.fn();
    render(<AntApp><NavigationSearch items={[{ path: "/pack", label: "APK 打包", group: "发布" }]} onNavigate={navigate} /></AntApp>);
    fireEvent.click(screen.getByRole("button", { name: "查找页面" }));
    const input = screen.getByRole("textbox", { name: "搜索页面名称或分组" });
    fireEvent.change(input, { target: { value: "没有这个页面" } });
    expect(await screen.findByText("没有匹配的页面，请换个关键词")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "发布" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/pack");
  });

  it("leaves candidate selection keys with the input method while composing", () => {
    const navigate = vi.fn();
    render(<AntApp><NavigationSearch items={[{ path: "/pack", label: "APK 打包", group: "发布" }]} onNavigate={navigate} /></AntApp>);
    fireEvent.click(screen.getByRole("button", { name: "查找页面" }));
    const input = screen.getByRole("textbox", { name: "搜索页面名称或分组" });
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowDown", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(document.activeElement).toBe(input);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("gives mobile navigation an explicit close control and closes when choosing the current page", async () => {
    shell();
    const open = await screen.findByRole("button", { name: "打开菜单" });
    fireEvent.click(open);
    const dialog = await screen.findByRole("dialog", { name: "导航菜单" });
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭导航菜单" }));
    await waitFor(() => expect(open.getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(open);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "导航菜单" })).getByText("概览"));
    await waitFor(() => expect(open.getAttribute("aria-expanded")).toBe("false"));
  });

  it("lets keyboard users skip the navigation and gives resellers their own destinations", async () => {
    role = "reseller";
    shell();
    const skip = await screen.findByRole("link", { name: "跳转到主内容" });
    fireEvent.click(skip);
    expect(document.activeElement).toBe(screen.getByRole("main"));
    fireEvent.click(screen.getByRole("button", { name: "查找页面" }));
    const dialog = await screen.findByRole("dialog", { name: "前往页面" });
    expect(within(dialog).getByRole("button", { name: /我的卡密/ })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /APK 打包|系统设置/ })).toBeNull();
  });
});
