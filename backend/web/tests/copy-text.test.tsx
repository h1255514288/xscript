import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { App } from "antd";
import { CopyText, PageHeader } from "../src/components";
import { copy } from "../src/format";

vi.mock("../src/format", async (original) => ({ ...await original<typeof import("../src/format")>(), copy: vi.fn() }));

describe("shared page controls", () => {
  it("reports a rejected clipboard operation and leaves text selectable", async () => {
    vi.mocked(copy).mockRejectedValueOnce(new Error("permission denied"));
    render(<App><CopyText text="https://synthetic.invalid/a-very-long-path" /></App>);
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    expect(await screen.findByText("复制失败，请选择文本手动复制")).toBeTruthy();
    expect(screen.getByText("https://synthetic.invalid/a-very-long-path")).toBeTruthy();
  });
  it("keeps the complete copied value and exposes a primary page heading", async () => {
    vi.mocked(copy).mockResolvedValueOnce(undefined);
    render(<App><PageHeader title="设备管理" extra={<button>添加设备</button>} /><CopyText text="complete-value" /></App>);
    expect(screen.getByRole("heading", { level: 1, name: "设备管理" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    expect(await screen.findByText("已复制")).toBeTruthy();
    expect(copy).toHaveBeenCalledWith("complete-value");
  });
});
