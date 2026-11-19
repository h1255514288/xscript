import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Empty, Input, Modal } from "antd";
import type { InputRef } from "antd";
import { ArrowRightOutlined, SearchOutlined } from "@ant-design/icons";

export interface NavigationTarget { path: string; label: string; group: string; icon?: ReactNode }

/** The caller supplies only routes visible to the current account. */
export function NavigationSearch({ items, onNavigate, onOpen }: { items: NavigationTarget[]; onNavigate: (path: string) => void; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<InputRef>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const navigating = useRef(false);
  const opened = useRef(onOpen);
  opened.current = onOpen;
  const results = useRef<HTMLUListElement>(null);
  const filtered = items.filter((item) => `${item.label} ${item.group} ${item.path}`.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => { if (open) opened.current?.(); }, [open]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        navigating.current = false;
        setOpen((value) => !value);
        setQuery("");
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const choose = (path: string) => { navigating.current = true; setOpen(false); setQuery(""); onNavigate(path); };
  return <>
    <Button ref={trigger} className="nav-search-trigger" icon={<SearchOutlined />} aria-label="查找页面" aria-keyshortcuts="Control+k Meta+k"
      onClick={() => { navigating.current = false; setQuery(""); setOpen(true); }}>
      <span className="nav-search-label">查找页面</span><kbd>Ctrl K</kbd>
    </Button>
    <Modal title="前往页面" open={open} footer={null} onCancel={() => setOpen(false)} width={520} closable={{ "aria-label": "关闭页面查找" }}
      className="nav-search-dialog" focusable={{ focusTriggerAfterClose: false }} afterClose={() => { if (!navigating.current) trigger.current?.focus(); }}
      afterOpenChange={(visible) => { if (visible) input.current?.focus(); }}>
      <Input ref={input} size="large" prefix={<SearchOutlined />} placeholder="搜索页面名称或分组" aria-label="搜索页面名称或分组"
        value={query} allowClear onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" && filtered.length) {
            event.preventDefault(); results.current?.querySelector<HTMLButtonElement>("button")?.focus();
          } else if (event.key === "Enter" && filtered.length === 1) {
            event.preventDefault(); choose(filtered[0].path);
          }
        }} />
      <p className="nav-search-help" aria-live="polite">{filtered.length ? `${filtered.length} 个页面 · ↓ 选择，Enter 打开，Esc 关闭` : "没有匹配的页面，请换个关键词"}</p>
      {filtered.length ? <ul className="nav-search-results" ref={results} aria-label="匹配的页面" onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const buttons = Array.from(results.current?.querySelectorAll("button") ?? []);
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index < 0) return;
        event.preventDefault();
        if (event.key === "ArrowUp" && index === 0) input.current?.focus();
        else buttons[Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))]?.focus();
      }}>
        {filtered.map((item) => <li key={item.path}><button type="button" onClick={() => choose(item.path)}>
          <span className="nav-search-icon" aria-hidden>{item.icon}</span>
          <span className="nav-search-target"><strong>{item.label}</strong><small>{item.group || "工作台"}</small></span>
          <ArrowRightOutlined aria-hidden />
        </button></li>)}
      </ul> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尝试“设备”“发布”或“设置”" />}
    </Modal>
  </>;
}
