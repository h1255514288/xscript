import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Alert, App, Button, Card, Collapse, Descriptions, Form, Input, InputNumber, Select, Space, Switch, Tabs, Tag, Typography } from "antd";
import { api, type AiStatus, type Settings } from "../api";
import { useAuth } from "../auth";
import { CopyText, PageHeader } from "../components";
import { AlertSettings, MaintenanceSettings } from "../ops";
import { OssSettings } from "./settings/OssSettings";
import "./Settings.css";

const basicFields = ["site_name", "public_url"] as const;
const aiFields = ["ai_base_url", "ai_model"] as const;
const abuseFields = ["abuse_card_devices", "abuse_device_cards", "abuse_ip_devices", "abuse_ip_failures"] as const;

function pickFields(settings: Partial<Settings>, fields: readonly (keyof Settings)[]): Partial<Settings> {
  return Object.fromEntries(fields.map((field) => [field, settings[field]]));
}

/** Refreshes and saves in another panel must not discard an unfinished draft. */
function useSettingsDraft(settings: Settings, fields: readonly (keyof Settings)[]) {
  const [form] = Form.useForm<Partial<Settings>>();
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const saving = useRef(false);
  useEffect(() => {
    if (!dirtyRef.current && !saving.current) form.setFieldsValue(pickFields(settings, fields));
  }, [settings, fields, form]);
  return {
    form, dirty,
    changed: () => { dirtyRef.current = true; setDirty(true); },
    loadSaved: (saved = settings) => {
      form.setFieldsValue(pickFields(saved, fields));
      dirtyRef.current = false;
      setDirty(false);
    },
    beginSave: () => {
      if (saving.current) return false;
      saving.current = true;
      return true;
    },
    finishSave: () => { saving.current = false; },
  };
}

function DraftNotice({ dirty, error }: { dirty: boolean; error?: Error | null }) {
  return <>
    {dirty && <Alert className="settings-notice" type="warning" showIcon title="有未保存的修改" description="刷新配置或切换分类会保留当前输入；点击「恢复已保存」可载入服务器最新值。" />}
    {error && <Alert className="settings-notice" type="error" showIcon title="设置保存失败" description={error.message} />}
  </>;
}

function DraftActions({ dirty, pending, reset }: { dirty: boolean; pending: boolean; reset: () => void }) {
  return <Space wrap>
    {dirty && <Button disabled={pending} onClick={reset}>恢复已保存</Button>}
    <Button type="primary" htmlType="submit" loading={pending}>保存</Button>
  </Space>;
}

function useCompactSettings() {
  const [compact, setCompact] = useState(() => window.matchMedia("(max-width: 575px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 575px)");
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return compact;
}

function BasicSettings({ settings, compact }: { settings: Settings; compact: boolean }) {
  const { can } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const draft = useSettingsDraft(settings, basicFields);
  const save = useMutation({
    mutationFn: (values: Partial<Settings>) => api.put<Settings>("/api/settings", pickFields(values, basicFields)),
    onSuccess: (saved) => {
      draft.loadSaved(saved);
      qc.setQueryData(["settings"], saved);
      qc.invalidateQueries({ queryKey: ["pack-info"] });
      message.success("已保存");
    },
    onSettled: draft.finishSave,
  });
  const pub = (settings.public_url || window.location.origin).replace(/\/$/, "");
  return <div className="settings-basic-grid">
    <Card title="基本设置">
      <Form form={draft.form} layout="vertical" disabled={!can("admin") || save.isPending}
        onValuesChange={() => { draft.changed(); save.reset(); }}
        onFinish={(values) => { if (draft.beginSave()) save.mutate(values); }}>
        <Form.Item name="site_name" label="站点名称"><Input maxLength={64} /></Form.Item>
        <Form.Item name="public_url" label="服务器公网地址"
          extra="打包出来的 App 用它激活卡密、连接云控、检查热更新，例如 https://cloud.example.com。App 发布后不要再改，否则旧 App 连不上。"
          rules={[{ pattern: /^(|https?:\/\/[^\s/?#]+(:\d+)?(\/[^\s?#]*)?)$/, message: "以 http:// 或 https:// 开头" }]}>
          <Input placeholder="https://cloud.example.com" />
        </Form.Item>
        {can("admin") && <>
          <DraftNotice dirty={draft.dirty} error={save.error} />
          <DraftActions dirty={draft.dirty} pending={save.isPending} reset={() => { draft.loadSaved(); save.reset(); }} />
        </>}
      </Form>
    </Card>
    <Card title="接入信息" className="settings-access">
      <Descriptions column={1} layout={compact ? "vertical" : "horizontal"} bordered size="small" items={[
        { label: "设备云控地址", children: <CopyText text={pub.replace(/^http/, "ws") + "/ws?token=<设备密钥>"} /> },
        { label: "卡密激活接口", children: <CopyText text={pub + "/license/activate"} /> },
        { label: "REST API 文档", children: <a href="/api/docs" target="_blank" rel="noreferrer">/api/docs</a> },
        { label: "正式签名证书", children: settings.release_signing ? <Tag color="green">已配置</Tag> : <Tag>未配置（XSCRIPT_KEYSTORE）</Tag> },
        { label: "数据库", children: settings.database === "postgresql" ? <Tag color="blue">PostgreSQL</Tag> : settings.database === "sqlite" ? <Tag>SQLite（默认，可用 XSCRIPT_DATABASE_URL 换成 PostgreSQL）</Tag> : <Tag>后台未提供</Tag> },
        { label: "版本", children: settings.version || "后台未提供" },
      ]} />
    </Card>
    <Card title="卡密签名公钥" className="settings-public-key">
      <Typography.Paragraph type="secondary">开启卡密或热更新的 App 使用此公钥验证签名。发布前请备份对应私钥。</Typography.Paragraph>
      <Collapse items={[{ key: "public-key", label: "公钥与备份说明", children: <>
        <Alert className="settings-notice" type="warning" showIcon title="私钥保存在数据目录 keys/private.pem；「备份与存储」的备份包含它。丢失或更换私钥后，已发布的 App 将无法激活和更新。" />
        <Input.TextArea aria-label="卡密签名公钥" value={settings.license_public_key} readOnly autoSize className="mono" />
        <div className="settings-key-copy"><CopyText text={settings.license_public_key} mono={false}>复制公钥</CopyText></div>
      </> }]} />
    </Card>
  </div>;
}

/** Security changes save immediately; guard the click synchronously as well as visually. */
function SecuritySettings({ settings }: { settings: Settings }) {
  const { user } = useAuth();
  const { message } = App.useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const saving = useRef(false);
  const save = useMutation({
    mutationFn: (on: boolean) => api.put<Settings>("/api/settings", { require_totp_admin: on }),
    onSuccess: (saved) => {
      qc.setQueryData(["settings"], saved);
      message.success(saved.require_totp_admin ? "已要求管理员开启两步验证" : "已取消要求");
    },
    onSettled: () => { saving.current = false; },
  });
  return <Card title="登录安全">
    <Space align="start" size={16}>
      <Switch checked={!!settings.require_totp_admin} loading={save.isPending}
        disabled={save.isPending || (!user?.totp_enabled && !settings.require_totp_admin)}
        onChange={(on) => { if (!saving.current) { saving.current = true; save.mutate(on); } }} aria-label="要求管理员开启两步验证" />
      <div><Typography.Text strong>要求管理员开启两步验证</Typography.Text>
        <Typography.Paragraph type="secondary" style={{ margin: "4px 0 0" }}>开启后，没有开两步验证的管理员登录后只能先完成设置，才能进入后台。API 令牌不受影响。</Typography.Paragraph>
      </div>
    </Space>
    {save.isError && <Alert className="settings-notice" type="error" showIcon title="登录安全设置保存失败" description={save.error.message} />}
    {!user?.totp_enabled && <Alert className="settings-notice" type="info" showIcon title="你自己还没有开启两步验证，先开启才能打开这个开关。"
      action={<Button size="small" onClick={() => navigate("/account")}>去开启</Button>} />}
  </Card>;
}

function AiSettings({ settings }: { settings: Settings }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const draft = useSettingsDraft(settings, aiFields);
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => api.get<AiStatus>("/api/ai/status") });
  const save = useMutation({
    mutationFn: (values: Partial<Settings>) => api.put<Settings>("/api/settings", { ai_base_url: (values.ai_base_url ?? "").trim(), ai_model: (values.ai_model ?? "").trim() }),
    onSuccess: (saved) => {
      draft.loadSaved(saved);
      qc.setQueryData(["settings"], saved);
      qc.invalidateQueries({ queryKey: ["ai-status"] });
      message.success("已保存");
    },
    onSettled: draft.finishSave,
  });
  const st = status.data;
  return <Card title="AI 写脚本">
    <Typography.Paragraph type="secondary">
      「AI 写脚本」页面使用的模型，任何 OpenAI 兼容接口都可以（请求 <span className="mono">接口地址/chat/completions</span>）。
      和设备脚本的 <span className="mono">ai.config</span> 使用同一配置；留空时使用服务器环境变量 <span className="mono">XSCRIPT_AI_BASE_URL</span> / <span className="mono">XSCRIPT_AI_MODEL</span>。
      密钥只能通过环境变量 <span className="mono">XSCRIPT_AI_KEY</span> 设置，不会保存到数据库，也不会在页面上显示。
    </Typography.Paragraph>
    {status.isError && <Alert className="settings-notice" type="warning" showIcon title="AI 生效状态读取失败" description={status.error.message}
      action={<Button size="small" loading={status.isFetching} onClick={() => void status.refetch()}>重试状态</Button>} />}
    {st && <Descriptions className="settings-ai-status" column={1} bordered size="small" items={[
      { label: "当前生效", children: st.configured ? <Space size={6} wrap><Tag color="green">已配置</Tag><span className="mono">{st.model}</span><Typography.Text type="secondary">{st.base_url}（来自{st.source === "settings" ? "系统设置" : "环境变量"}）</Typography.Text></Space> : <Tag>未配置</Tag> },
      { label: "密钥 XSCRIPT_AI_KEY", children: st.key_set ? <Tag color="green">已设置</Tag> : <Tag>未设置（本地模型可以不设）</Tag> },
    ]} />}
    <Form form={draft.form} layout="vertical" disabled={save.isPending} onValuesChange={() => { draft.changed(); save.reset(); }}
      onFinish={(values) => { if (draft.beginSave()) save.mutate(values); }}>
      <Form.Item name="ai_base_url" label="接口地址" extra="包含 API 前缀，例如 https://api.example.com/v1 或 http://127.0.0.1:11434/v1；留空使用环境变量。"
        rules={[{ pattern: /^(|https?:\/\/[^\s/?#@]+(:\d+)?(\/[^\s?#]*)?)$/, message: "以 http:// 或 https:// 开头，不能带账号、参数" }]}>
        <Input placeholder={st?.source === "env" && st.base_url ? st.base_url : "https://api.example.com/v1"} />
      </Form.Item>
      <Form.Item name="ai_model" label="模型" extra="留空使用环境变量。写代码建议用代码能力强的模型。"><Input placeholder={st?.source === "env" && st.model ? st.model : "模型名称"} maxLength={128} /></Form.Item>
      <DraftNotice dirty={draft.dirty} error={save.error} />
      <DraftActions dirty={draft.dirty} pending={save.isPending} reset={() => { draft.loadSaved(); save.reset(); }} />
    </Form>
  </Card>;
}

function AbuseSettings({ settings }: { settings: Settings }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const draft = useSettingsDraft(settings, abuseFields);
  const save = useMutation({
    mutationFn: (values: Partial<Settings>) => api.put<Settings>("/api/settings", pickFields(values, abuseFields)),
    onSuccess: (saved) => { draft.loadSaved(saved); qc.setQueryData(["settings"], saved); message.success("已保存"); },
    onSettled: draft.finishSave,
  });
  const field = (name: keyof Settings, label: string, extra: string) => <Form.Item name={name} label={label} extra={extra}><InputNumber min={0} max={10000} style={{ width: "100%" }} /></Form.Item>;
  return <Card title="卡密滥用告警">
    <Typography.Paragraph type="secondary">统计窗口 24 小时，填 0 关闭对应检查。命中后写入审计日志和「卡密 → 滥用告警」，并通过订阅了「卡密滥用告警」的渠道通知（同一对象每小时最多一次）。</Typography.Paragraph>
    <Form form={draft.form} layout="vertical" disabled={save.isPending} onValuesChange={() => { draft.changed(); save.reset(); }}
      onFinish={(values) => { if (draft.beginSave()) save.mutate(values); }}>
      <div className="settings-field-grid">
        {field("abuse_card_devices", "同一张卡被多少台不同设备尝试（被拒绝）", "卡密疑似被转卖或共享")}
        {field("abuse_device_cards", "同一台设备激活多少张卡密", "可能在刷卡或薅体验卡")}
        {field("abuse_ip_devices", "同一个 IP 为多少台设备激活卡密", "可能是脚本批量激活；NAT 出口较多的机房可适当调高")}
        {field("abuse_ip_failures", "同一个 IP 输入多少次不存在的卡密", "暴力猜卡密；接口本身已对该 IP 限流")}
      </div>
      <DraftNotice dirty={draft.dirty} error={save.error} />
      <DraftActions dirty={draft.dirty} pending={save.isPending} reset={() => { draft.loadSaved(); save.reset(); }} />
    </Form>
  </Card>;
}

function AllowlistSettings({ settings }: { settings: Settings }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [text, setText] = useState(() => (settings.login_ip_allowlist ?? []).join("\n"));
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const saving = useRef(false);
  useEffect(() => {
    if (!dirtyRef.current && !saving.current) setText((settings.login_ip_allowlist ?? []).join("\n"));
  }, [settings]);
  const loadSaved = (saved = settings) => { setText((saved.login_ip_allowlist ?? []).join("\n")); dirtyRef.current = false; setDirty(false); };
  const save = useMutation({
    mutationFn: (list: string[]) => api.put<Settings>("/api/settings", { login_ip_allowlist: list }),
    onSuccess: (saved) => { loadSaved(saved); qc.setQueryData(["settings"], saved); message.success(saved.login_ip_allowlist_on ? "白名单已生效" : "白名单已关闭"); },
    onSettled: () => { saving.current = false; },
  });
  const changeText = (value: string) => { dirtyRef.current = true; setDirty(true); setText(value); save.reset(); };
  const list = text.split(/[\s,;]+/).filter(Boolean);
  return <Card title="登录 IP 白名单">
    <Typography.Paragraph type="secondary">
      每行一个 IP 或网段（如 <span className="mono">203.0.113.7</span>、<span className="mono">10.0.0.0/8</span>、<span className="mono">2001:db8::/32</span>）。
      只有名单内的 IP 能登录后台、使用已有会话和 API 令牌；留空不限制。设备云控连接、卡密激活和 App 的公开接口不受影响。
      当前 IP：<span className="mono">{settings.your_ip}</span>，名单不包含它时无法保存。
    </Typography.Paragraph>
    <Typography.Paragraph type="secondary">被锁在外面时，在服务器执行 <span className="mono">xscript-server reset-allowlist</span>；使用反向代理时应以 <span className="mono">--behind-proxy</span> 启动。</Typography.Paragraph>
    <label htmlFor="settings-login-allowlist" className="settings-input-label">允许登录的 IP / 网段</label>
    <Input.TextArea id="settings-login-allowlist" rows={5} value={text} disabled={save.isPending} onChange={(event) => changeText(event.target.value)} className="mono" placeholder={"203.0.113.7\n10.0.0.0/8"} />
    <DraftNotice dirty={dirty} error={save.error} />
    <Space wrap className="settings-actions">
      <Button type="primary" loading={save.isPending} onClick={() => { if (!saving.current) { saving.current = true; save.mutate(list); } }}>保存</Button>
      <Button disabled={save.isPending || !settings.your_ip || list.includes(settings.your_ip)} onClick={() => changeText([...list, settings.your_ip].join("\n"))}>加入我的 IP</Button>
      {dirty && <Button disabled={save.isPending} onClick={() => { loadSaved(); save.reset(); }}>恢复已保存</Button>}
    </Space>
  </Card>;
}

const categories = [
  { key: "basic", label: "基本", title: "基本信息", description: "配置站点与公网地址，查看设备接入、签名和版本信息。" },
  { key: "alerts", label: "告警通知", title: "告警通知", description: "设置通知渠道、订阅事件和设备离线提醒。" },
  { key: "security", label: "安全", title: "登录与卡密安全", description: "管理管理员两步验证、登录 IP 白名单和卡密滥用告警。" },
  { key: "ai", label: "AI 写脚本", title: "AI 写脚本配置", description: "设置模型接口，核对服务器当前生效配置。" },
  { key: "storage", label: "备份与存储", title: "备份与热更新存储", description: "配置热更新 OSS，测试读写下载，并管理备份与保留策略。" },
];

export default function SettingsPage() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/api/settings") });
  const [params, setParams] = useSearchParams();
  const compact = useCompactSettings();
  const visible = can("admin") ? categories : categories.slice(0, 1);
  const requestedTab = params.get("tab") ?? "basic";
  const active = visible.find((item) => item.key === requestedTab) ?? categories[0];
  useEffect(() => {
    if (requestedTab === active.key) return;
    const next = new URLSearchParams(params);
    next.delete("tab");
    setParams(next, { replace: true });
  }, [active.key, requestedTab, params, setParams]);
  const changeTab = (key: string) => {
    const next = new URLSearchParams(params);
    if (key === "basic") next.delete("tab"); else next.set("tab", key);
    setParams(next, { replace: true });
  };
  const settings = q.data;
  const panels = settings ? {
    basic: <BasicSettings settings={settings} compact={compact} />,
    alerts: <AlertSettings settings={settings} editable />,
    security: <div className="settings-stack"><SecuritySettings settings={settings} /><AllowlistSettings settings={settings} /><AbuseSettings settings={settings} /></div>,
    ai: <AiSettings settings={settings} />,
    storage: <div className="settings-stack"><OssSettings settings={settings} /><MaintenanceSettings settings={settings} /></div>,
  } : undefined;
  return <div className="settings-page">
    <PageHeader title="系统设置" desc="管理站点接入、登录安全、AI、告警通知和备份存储。" />
    {q.isError && <Alert className="settings-notice" type={settings ? "warning" : "error"} showIcon
      title={settings ? "系统设置刷新失败" : "系统设置加载失败"} description={q.error.message}
      action={<Button loading={q.isFetching} onClick={() => void q.refetch()}>重试设置</Button>} />}
    {!settings && q.isPending && <Card title="正在加载系统设置" loading />}
    {panels && <>
      {compact && <div className="settings-category-select"><label htmlFor="settings-category">设置分类</label><Select id="settings-category" value={active.key} onChange={changeTab} options={visible.map(({ key, label }) => ({ value: key, label }))} /></div>}
      <div className="settings-category-summary"><Typography.Title level={4}>{active.title}</Typography.Title><Typography.Paragraph type="secondary">{active.description}</Typography.Paragraph></div>
      <Tabs activeKey={active.key} onChange={changeTab} renderTabBar={compact ? () => <></> : undefined}
        items={visible.map(({ key, label }) => ({ key, label, children: panels[key as keyof typeof panels] }))} />
    </>}
  </div>;
}
