import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { App as AntApp } from "antd";
import { createQueryClient } from "../src/queryClient";
import { PackForm, type PackInfo } from "../src/pages/pack/PackForm";

let submitted: Record<string, unknown> | undefined;
let submittedProject: File | null | undefined;
let scriptResponse: Promise<Response> | undefined;
let jobResponse: Promise<Response> | undefined;
let submissions: number;
const versions = { items: [
  { id: 7, version: "2.0.0", version_code: 70, current: true },
  { id: 8, version: "1.0.0", version_code: 69, current: false },
] };
const scripts = { items: [
  { id: 1, name: "签到助手", project_name: "checkin", channel: "ch_checkin", protect: false },
  { id: 2, name: "巡检助手", project_name: "monitor", channel: "ch_monitor", protect: true },
] };
const available: PackInfo = { available: true, reason: "", release_signing: false, public_url: "" };
const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });

beforeEach(() => {
  submitted = undefined;
  submittedProject = undefined;
  scriptResponse = undefined;
  jobResponse = undefined;
  submissions = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/scripts") return scriptResponse ?? json(scripts);
    if (/^\/api\/scripts\/\d+\/versions$/.test(url)) return json(versions);
    if (url === "/api/pack/jobs" && init?.body instanceof FormData) {
      submissions++;
      submitted = JSON.parse(String(init.body.get("options")));
      submittedProject = init.body.get("project") as File | null;
      return jobResponse ?? json({ id: 1 });
    }
    return json({ items: [] });
  }));
});

function renderForm(preset?: { script_id?: number; version_id?: number }, initialInfo: PackInfo | null = available) {
  const client = createQueryClient();
  const element = (info: PackInfo | null) => <AntApp><QueryClientProvider client={client}><MemoryRouter>
    <PackForm info={info ?? undefined} onCreated={() => {}} preset={preset} />
  </MemoryRouter></QueryClientProvider></AntApp>;
  const rendered = render(element(initialInfo));
  return { ...rendered, setInfo: (info: PackInfo | null) => rendered.rerender(element(info)) };
}
const nameInput = () => screen.getByLabelText("App 名称") as HTMLInputElement;
const step = () => document.querySelector('[aria-label="打包步骤"] [aria-current="step"]')?.textContent;
async function next(title: string) {
  await waitFor(() => expect(screen.getByRole("button", { name: /下一步|核对参数/ }).hasAttribute("disabled")).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: /下一步|核对参数/ }));
  await waitFor(() => expect(step()).toContain(title));
  await waitFor(() => expect(document.querySelector(".pack-step-actions .ant-btn-loading")).toBeNull());
}
async function back(title: string) {
  fireEvent.click(screen.getByRole("button", { name: "上一步" }));
  await waitFor(() => expect(step()).toContain(title));
}
async function reviewAndSubmit() {
  await next("功能与签名");
  await next("参数确认");
  fireEvent.click(screen.getByRole("button", { name: /确认并开始打包/ }));
}
async function upload(name: string) {
  const file = new File(["test project"], name, { type: "application/zip" });
  await waitFor(() => expect(document.querySelector('input[type="file"][accept=".zip"]')).toBeTruthy());
  fireEvent.change(document.querySelector('input[type="file"][accept=".zip"]')!, { target: { files: [file] } });
  await screen.findByTitle(name);
}
async function selectScript(label: string) {
  fireEvent.mouseDown(await screen.findByLabelText("小程序"));
  fireEvent.click(await screen.findByText(label, { selector: ".ant-select-item-option-content" }));
}

describe("APK display name suggestions", () => {
  it("tracks a replacement zip and submits its name", async () => {
    renderForm();
    await upload("签到.zip");
    await upload("巡检.ZIP");
    await next("应用身份");
    await waitFor(() => expect(nameInput().value).toBe("巡检"));
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.demo" } });
    await reviewAndSubmit();
    await waitFor(() => expect(submitted?.app_name).toBe("巡检"));
  });

  it("limits a suggested zip name to the server's 64-character display-name limit", async () => {
    renderForm();
    const longName = "验".repeat(65);
    await upload(longName + ".zip");
    await next("应用身份");
    await waitFor(() => expect(nameInput().value).toBe(longName.slice(0, 64)));
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.longname" } });
    await reviewAndSubmit();
    await waitFor(() => expect(submitted?.app_name).toBe(longName.slice(0, 64)));
  });

  it("preserves a manually entered name when switching scripts and source", async () => {
    renderForm({ script_id: 1 });
    await next("应用身份");
    await waitFor(() => expect(nameInput().value).toBe("签到助手"));
    fireEvent.change(nameInput(), { target: { value: "我的专用工具" } });
    await back("工程来源");
    await selectScript("巡检助手（monitor）");
    await next("应用身份");
    expect(nameInput().value).toBe("我的专用工具");
    await back("工程来源");
    fireEvent.click(screen.getByRole("radio", { name: "上传 zip" }));
    await upload("新工程.zip");
    await next("应用身份");
    expect(nameInput().value).toBe("我的专用工具");
    fireEvent.change(nameInput(), { target: { value: "" } });
    await back("工程来源");
    await upload("另一个工程.zip");
    await next("应用身份");
    await waitFor(() => expect(nameInput().value).toBe("另一个工程"));
  });

  it("follows the active source until the name is edited", async () => {
    renderForm();
    await upload("本地工程.zip");
    fireEvent.click(screen.getByRole("radio", { name: "小程序版本" }));
    await selectScript("签到助手（checkin）");
    await next("应用身份");
    await waitFor(() => expect(nameInput().value).toBe("签到助手"));
    await back("工程来源");
    await selectScript("巡检助手（monitor）");
    await next("应用身份");
    expect(nameInput().value).toBe("巡检助手");
    await back("工程来源");
    fireEvent.click(screen.getByRole("radio", { name: "上传 zip" }));
    await next("应用身份");
    expect(nameInput().value).toBe("本地工程");
  });

  it("keeps edits made while a preset's script metadata is loading", async () => {
    let resolve!: (response: Response) => void;
    scriptResponse = new Promise(r => { resolve = r; });
    renderForm({ script_id: 1, version_id: 7 });
    await next("应用身份");
    fireEvent.change(nameInput(), { target: { value: "加载前手动填写" } });
    resolve(json(scripts));
    await waitFor(() => expect(document.body.textContent).toContain("签到助手（checkin）"));
    expect(nameInput().value).toBe("加载前手动填写");
  });

  it("submits only the active source and increments versionCode after success", async () => {
    renderForm({ script_id: 1, version_id: 7 });
    fireEvent.click(screen.getByRole("radio", { name: "上传 zip" }));
    await upload("实际工程.zip");
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.source" } });
    await reviewAndSubmit();
    await waitFor(() => expect(submitted).toBeDefined());
    expect(submitted?.app_name).toBe("实际工程");
    expect(submitted).not.toHaveProperty("script_id");
    expect(submitted).not.toHaveProperty("script_version_id");
    expect(submitted?.hot_update).toBe(false);
    expect(submittedProject?.name).toBe("实际工程.zip");
    await waitFor(() => expect(step()).toContain("工程来源"));
    fireEvent.click(screen.getByRole("radio", { name: "小程序版本" }));
    await next("应用身份");
    expect((screen.getByLabelText("versionCode") as HTMLInputElement).value).toBe("2");
    await waitFor(() => expect(nameInput().value).toBe("签到助手"));
    const firstSubmission = submitted;
    await reviewAndSubmit();
    await waitFor(() => expect(submitted).not.toBe(firstSubmission));
    expect(submitted?.script_id).toBe(1);
    expect(submitted?.script_version_id).toBe(7);
    expect(submitted?.app_name).toBe("签到助手");
    expect(submittedProject).toBeNull();
  });
});

describe("APK guided review", () => {
  it("reviews the fixed hot-update channel and code independently of the APK version", async () => {
    renderForm({ script_id: 2 }, { ...available, public_url: "https://control.example.test", hot_update: {
      delivery: "oss", oss_enabled: true, oss_configured: true, fallback: "local",
    } });
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.hot" } });
    await next("功能与签名");
    fireEvent.click(screen.getByRole("switch", { name: /热更新/ }));
    await next("参数确认");
    const review = within(screen.getByLabelText("待提交打包参数"));
    expect(review.getByText("ch_monitor")).toBeTruthy();
    expect(review.getByText("70（与 APK versionCode 独立）")).toBeTruthy();
    expect(review.getByText("1.0.0 · versionCode 1")).toBeTruthy();
    expect(review.getByText(/优先 OSS 签名下载，失败后回退后台本地下载/)).toBeTruthy();
    expect(review.getByText("monitor")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /确认并开始打包/ }));
    await waitFor(() => expect(submitted?.hot_update).toBe(true));
    expect(submitted?.script_version_id).toBe(7);
    expect(submitted?.version_code).toBe(1);
    expect(submitted?.project_name).toBe("monitor");
    expect(submitted?.protect).toBe(true);
    expect(Object.keys(submitted!).some(key => key.startsWith("oss_"))).toBe(false);
  });

  it("rejects a mismatched hot-update project before creating a task", async () => {
    renderForm({ script_id: 1 }, { ...available, public_url: "https://control.example.test" });
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.mismatch" } });
    await next("功能与签名");
    fireEvent.click(screen.getByRole("switch", { name: /热更新/ }));
    fireEvent.click(screen.getByText("高级选项"));
    fireEvent.change(screen.getByLabelText("工程名"), { target: { value: "other" } });
    fireEvent.click(screen.getByRole("button", { name: "核对参数" }));
    await screen.findByText(/热更新要求工程名和小程序一致（checkin）/);
    expect(step()).toContain("功能与签名");
    expect(submissions).toBe(0);
    fireEvent.change(screen.getByLabelText("工程名"), { target: { value: "" } });
    await next("参数确认");
    expect(within(screen.getByLabelText("待提交打包参数")).getByText("checkin")).toBeTruthy();
  });

  it("explains that a historical build follows the current published version", async () => {
    renderForm({ script_id: 1, version_id: 8 }, { ...available, public_url: "https://control.example.test", hot_update: {
      delivery: "local", oss_enabled: true, oss_configured: false, fallback: "local",
    } });
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.history" } });
    await next("功能与签名");
    fireEvent.click(screen.getByRole("switch", { name: /热更新/ }));
    await next("参数确认");
    expect(screen.getByText("所选版本不是当前发布版本")).toBeTruthy();
    const review = within(screen.getByLabelText("待提交打包参数"));
    expect(review.getByText("69（与 APK versionCode 独立）")).toBeTruthy();
    expect(review.getByText(/OSS 配置不完整，使用后台本地下载/)).toBeTruthy();
  });

  it("requires a separate confirmation click after opening review", async () => {
    renderForm();
    await upload("confirm.zip");
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.separate" } });
    await next("功能与签名");
    await next("参数确认");
    const button = screen.getByRole("button", { name: /确认并开始打包/ });
    fireEvent.click(button, { detail: 2 });
    expect(submissions).toBe(0);
    fireEvent.click(button, { detail: 1 });
    await waitFor(() => expect(submissions).toBe(1));
  });

  it("waits for script metadata before reviewing its effective protection and project", async () => {
    let resolve!: (response: Response) => void;
    scriptResponse = new Promise(r => { resolve = r; });
    renderForm({ script_id: 2 });
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.metadata" } });
    await next("功能与签名");
    fireEvent.click(screen.getByRole("button", { name: "核对参数" }));
    await screen.findByText("小程序信息尚未就绪，请等待加载完成，或返回工程来源重试");
    expect(step()).toContain("功能与签名");
    expect(submissions).toBe(0);
    resolve(json(scripts));
    await waitFor(() => expect(nameInput().value).toBe("巡检助手"));
    await next("参数确认");
    const review = screen.getByLabelText("待提交打包参数");
    expect(within(review).getByText("代码保护").nextElementSibling?.textContent).toBe("开启");
    expect(within(review).getByText("monitor")).toBeTruthy();
  });

  it.each(["url", "mode"])("requires another review after the environment %s changes", async (field) => {
    const info: PackInfo = { ...available, mode: "local", public_url: "https://first.example.test" };
    const view = renderForm(undefined, info);
    await upload("environment-change.zip");
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.changed" } });
    await next("功能与签名");
    await next("参数确认");
    view.setInfo(field === "url" ? { ...info, public_url: "https://second.example.test" } : { ...info, mode: "remote" });
    fireEvent.click(screen.getByRole("button", { name: /确认并开始打包/ }));
    await screen.findByText("打包环境已变化，请返回重新核对参数");
    expect(submissions).toBe(0);
    await back("功能与签名");
    await next("参数确认");
    fireEvent.click(screen.getByRole("button", { name: /确认并开始打包/ }));
    await waitFor(() => expect(submissions).toBe(1));
  });

  it("keeps Enter in a script selector on the source step", async () => {
    renderForm({ script_id: 1 });
    await screen.findByText("签到助手（checkin）");
    const selector = screen.getByLabelText("小程序");
    fireEvent.keyDown(selector, { key: "Enter", code: "Enter" });
    await waitFor(() => expect(document.querySelector(".ant-select-dropdown")).toBeTruthy());
    expect(step()).toContain("工程来源");
    expect(submissions).toBe(0);
  });

  it("validates each step and makes no request before final confirmation", async () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    await screen.findByText("先选择工程 zip");
    expect(step()).toContain("工程来源");
    await upload("demo.zip");
    await next("应用身份");
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    await screen.findByText("填写包名");
    expect(step()).toContain("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "bad-package" } });
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    await screen.findByText("格式如 com.me.game");
    expect(submissions).toBe(0);
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.review" } });
    await next("功能与签名");
    await next("参数确认");
    const review = screen.getByLabelText("待提交打包参数");
    expect(within(review).getByText("com.example.review")).toBeTruthy();
    expect(within(review).getByText("demo.zip")).toBeTruthy();
    expect(within(review).getByText("1.0.0 · versionCode 1")).toBeTruthy();
    expect(submissions).toBe(0);
    await back("功能与签名");
    await back("应用身份");
    expect(nameInput().value).toBe("demo");
    fireEvent.change(nameInput(), { target: { value: "核对后修改" } });
    await next("功能与签名");
    await next("参数确认");
    expect(within(screen.getByLabelText("待提交打包参数")).getByText("核对后修改")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /确认并开始打包/ }));
    await waitFor(() => expect(submitted?.app_name).toBe("核对后修改"));
  });

  it("pins the current script version and reviews enforced protection and advanced flags", async () => {
    renderForm({ script_id: 2 }, { ...available, release_signing: true, public_url: "https://control.example.test" });
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.pinned" } });
    await next("功能与签名");
    fireEvent.click(screen.getByText("高级选项"));
    fireEvent.click(screen.getByRole("switch", { name: "正式签名" }));
    fireEvent.click(screen.getByRole("switch", { name: "调试接口" }));
    await next("参数确认");
    const review = screen.getByLabelText("待提交打包参数");
    expect(within(review).getByText("巡检助手 · 2.0.0（版本 ID 7）")).toBeTruthy();
    expect(within(review).getByText("正式签名（使用已配置证书）")).toBeTruthy();
    expect(within(review).getByText("代码保护").nextElementSibling?.textContent).toBe("开启");
    fireEvent.click(screen.getByRole("button", { name: /确认并开始打包/ }));
    await waitFor(() => expect(submitted?.script_version_id).toBe(7));
    expect(submitted?.protect).toBe(true);
    expect(submitted?.dev_server).toBe(true);
    expect(submitted?.release).toBe(true);
    expect(submitted?.project_name).toBe("monitor");
  });

  it("does not duplicate an in-flight task on repeated confirmation", async () => {
    let resolve!: (response: Response) => void;
    jobResponse = new Promise(r => { resolve = r; });
    renderForm();
    await upload("once.zip");
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.once" } });
    await next("功能与签名");
    await next("参数确认");
    const confirm = screen.getByRole("button", { name: /确认并开始打包/ });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(submissions).toBe(1));
    expect(screen.getByRole("button", { name: "上一步" }).hasAttribute("disabled")).toBe(true);
    resolve(json({ id: 2 }));
    await waitFor(() => expect(step()).toContain("工程来源"));
  });

  it("retains the complete review after a failed POST and retries the same draft once", async () => {
    jobResponse = Promise.resolve(new Response(JSON.stringify({ error: "构建服务暂时不可用" }), {
      status: 503, headers: { "content-type": "application/json" },
    }));
    renderForm();
    await upload("retry-project.zip");
    await next("应用身份");
    fireEvent.change(nameInput(), { target: { value: "失败后保留的应用" } });
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.retry" } });
    await next("功能与签名");
    fireEvent.click(screen.getByRole("switch", { name: /代码保护/ }));
    await next("参数确认");
    const reviewText = screen.getByLabelText("待提交打包参数").textContent;
    fireEvent.click(screen.getByRole("button", { name: /确认并开始打包/ }), { detail: 1 });
    await screen.findByText("构建服务暂时不可用");
    await waitFor(() => expect(document.querySelector(".pack-step-actions .ant-btn-loading")).toBeNull());
    expect(step()).toContain("参数确认");
    expect(screen.getByLabelText("待提交打包参数").textContent).toBe(reviewText);
    expect(nameInput().value).toBe("失败后保留的应用");
    expect((screen.getByLabelText("包名") as HTMLInputElement).value).toBe("com.example.retry");
    expect((screen.getByLabelText("versionCode") as HTMLInputElement).value).toBe("1");
    expect(screen.getByRole("button", { name: "上一步" }).hasAttribute("disabled")).toBe(false);
    expect(submissions).toBe(1);
    const firstOptions = submitted;
    const firstProject = submittedProject;
    jobResponse = undefined;
    const retry = screen.getByRole("button", { name: /确认并开始打包/ });
    fireEvent.click(retry, { detail: 1 });
    fireEvent.click(retry, { detail: 1 });
    await waitFor(() => expect(step()).toContain("工程来源"));
    expect(submissions).toBe(2);
    expect(submitted).toEqual(firstOptions);
    expect(submitted?.protect).toBe(true);
    expect(submittedProject).toBe(firstProject);
    expect(submittedProject?.name).toBe("retry-project.zip");
  });

  it("blocks navigation and final submission when environment info is unknown", async () => {
    const view = renderForm(undefined, null);
    expect(screen.getByRole("button", { name: "下一步" }).hasAttribute("disabled")).toBe(true);
    view.setInfo(available);
    await upload("environment.zip");
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.environment" } });
    await next("功能与签名");
    await next("参数确认");
    view.setInfo(null);
    const confirm = screen.getByRole("button", { name: /确认并开始打包/ });
    expect(confirm.hasAttribute("disabled")).toBe(true);
    fireEvent.click(confirm);
    expect(submissions).toBe(0);
  });

  it("preserves a manual feature choice across environment refreshes", async () => {
    const info = { ...available, public_url: "https://control.example.test" };
    const view = renderForm(undefined, info);
    await upload("features.zip");
    await next("应用身份");
    fireEvent.change(screen.getByLabelText("包名"), { target: { value: "com.example.features" } });
    await next("功能与签名");
    const license = screen.getByRole("switch", { name: /卡密授权/ });
    fireEvent.click(license);
    view.setInfo(null);
    view.setInfo({ ...info });
    expect(license.getAttribute("aria-checked")).toBe("false");
    await next("参数确认");
    fireEvent.click(screen.getByRole("button", { name: /确认并开始打包/ }));
    await waitFor(() => expect(submitted?.license).toBe(false));
  });
});
