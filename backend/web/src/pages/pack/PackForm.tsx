import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Collapse,
  Form,
  Input,
  InputNumber,
  Radio,
  Row,
  Segmented,
  Select,
  Switch,
  Tooltip,
  Upload,
} from "antd";
import type { UploadFile } from "antd";
import {
  ArrowRightOutlined,
  BuildOutlined,
  CloudServerOutlined,
  InboxOutlined,
  LockOutlined,
  PictureOutlined,
  SafetyCertificateOutlined,
  SyncOutlined,
} from "@ant-design/icons";
import { api, type PackJob, type Script, type ScriptVersion } from "../../api";
import "./PackForm.css";

export interface PackInfo {
  available: boolean;
  reason: string;
  release_signing: boolean;
  public_url: string;
  /** local: built on this server; remote: claimed by 打包机. */
  mode?: "local" | "remote";
  /** Runtime delivery policy; a configured provider has not necessarily passed a connection test. */
  hot_update?: {
    delivery: "local" | "oss" | "cdn";
    oss_enabled: boolean;
    oss_configured: boolean;
    fallback: "local";
  };
}

function deliveryDescription(info?: PackInfo): string {
  const delivery = info?.hot_update;
  if (!delivery) return "分发策略由后台决定，当前未提供存储状态";
  if (delivery.delivery === "cdn") return "优先 CDN / 自定义域名，失败后回退后台本地下载";
  if (delivery.delivery === "oss") return "优先 OSS 签名下载，失败后回退后台本地下载";
  return delivery.oss_enabled && !delivery.oss_configured
    ? "OSS 配置不完整，使用后台本地下载"
    : "使用后台本地下载";
}

/** Selectable tile for an on/off build feature (used as a Form.Item child with valuePropName="checked"). */

function FeatureToggle({
  checked,
  onChange,
  icon,
  tone,
  title,
  desc,
  disabled,
  reason,
}: {
  checked?: boolean;
  onChange?: (v: boolean) => void;
  icon: React.ReactNode;
  tone: "violet" | "green" | "blue" | "amber";
  title: string;
  desc: string;
  disabled?: boolean;
  reason?: string;
}) {
  const on = !!checked && !disabled;
  return (
    <div
      role="switch"
      aria-checked={on}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      className={"feature-tile" + (on ? " on" : "") + (disabled ? " disabled" : "")}
      onClick={() => !disabled && onChange?.(!checked)}
      onKeyDown={(e) => {
        if (!disabled && (e.key === " " || e.key === "Enter")) {
          e.preventDefault();
          onChange?.(!checked);
        }
      }}
    >
      <div className="feature-top">
        <span className={"icon-badge " + tone}>{icon}</span>
        <Switch size="small" checked={on} disabled={disabled} tabIndex={-1} />
      </div>
      <b>{title}</b>
      <span className="feature-desc">{disabled && reason ? reason : desc}</span>
    </div>
  );
}

function Section({ step, title, extra, children }: { step: number; title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="form-section">
      <header>
        <span className="step">{step}</span>
        <h3>{title}</h3>
        {extra && <span className="extra">{extra}</span>}
      </header>
      {children}
    </section>
  );
}

export function PackForm({
  info,
  onCreated,
  preset,
}: {
  info?: PackInfo;
  onCreated: () => void;
  preset?: { script_id?: number; version_id?: number };
}) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form] = Form.useForm();
  const [step, setStep] = useState(0);
  const [validating, setValidating] = useState(false);
  const [review, setReview] = useState<{
    options: Record<string, unknown>;
    project?: File;
    icon?: File;
    source: string;
    publicUrl: string;
    mode?: "local" | "remote";
    update?: { channel: string; code: number; current: boolean; delivery: string };
  }>();
  const submitting = useRef(false);
  const advancing = useRef(false);
  const [project, setProject] = useState<UploadFile[]>([]);
  const customAppName = useRef(false);
  const initializedFeatures = useRef(false);
  const [icon, setIcon] = useState<File | null>(null);
  const iconUrl = useMemo(() => (icon ? URL.createObjectURL(icon) : null), [icon]);
  useEffect(() => () => void (iconUrl && URL.revokeObjectURL(iconUrl)), [iconUrl]);
  const source = (Form.useWatch("source", form) as string | undefined) ?? (preset?.script_id ? "script" : "upload");
  const scriptId = Form.useWatch("script_id", form) as number | undefined;
  const w = Form.useWatch([], form) as Record<string, unknown> | undefined;
  const scripts = useQuery({
    queryKey: ["scripts"],
    queryFn: () => api.get<{ items: Script[] }>("/api/scripts"),
    enabled: source === "script",
  });
  const versions = useQuery({
    queryKey: ["script-versions", scriptId],
    queryFn: () => api.get<{ items: ScriptVersion[] }>(`/api/scripts/${scriptId}/versions`),
    enabled: source === "script" && !!scriptId,
  });
  useEffect(() => {
    if (preset?.script_id) form.setFieldsValue({ source: "script", script_id: preset.script_id, script_version_id: preset.version_id });
  }, [preset, form]);
  const suggestedName = source === "script"
    ? scripts.data?.items.find(s => s.id === scriptId)?.name
    : project[0]?.name.replace(/\.zip$/i, "").trim();
  useEffect(() => {
    // Suggestions follow zip replacement, source changes and asynchronously loaded
    // presets. An explicit edit belongs to the user until they clear the field.
    if (!customAppName.current) form.setFieldValue("app_name", suggestedName === undefined
      ? undefined : Array.from(suggestedName).slice(0, 64).join(""));
  }, [suggestedName, source, scriptId, form]);
  const needsUrl = !info?.public_url;
  const off = !info?.available;
  // 卡密, 云控 and 热更新 need a public URL the app can reach; keep them off until one is set.
  useEffect(() => {
    // A temporary capability-request failure is unknown, not a settings change.
    // Preserve edits through refreshes and initialize the default only once.
    if (!info) return;
    if (!info.public_url) form.setFieldsValue({ license: false, cloud: false, hot_update: false });
    else if (!initializedFeatures.current) form.setFieldValue("license", true);
    initializedFeatures.current = true;
  }, [info?.public_url, form]);
  useEffect(() => {
    if (source !== "script") form.setFieldValue("hot_update", false);
  }, [source, form]);

  const submit = useMutation({
    mutationFn: (draft: NonNullable<typeof review>) => {
      const fd = new FormData();
      fd.append("options", JSON.stringify(draft.options));
      if (draft.project) fd.append("project", draft.project);
      if (draft.icon) fd.append("icon", draft.icon);
      return api.post<PackJob>("/api/pack/jobs", fd);
    },
    onSuccess: (j) => {
      message.success(`已提交打包任务 #${j.id}`);
      qc.invalidateQueries({ queryKey: ["pack-jobs"] });
      // Bump versionCode so the next build installs as an update.
      form.setFieldValue("version_code", (form.getFieldValue("version_code") ?? 1) + 1);
      setStep(0);
      setReview(undefined);
      onCreated();
    },
    onError: (e) => message.error((e as Error).message),
    onSettled: () => { submitting.current = false; },
  });
  const controlsOff = off || validating || submit.isPending;

  const identityFields = ["app_name", "app_id", "version", "version_code"];
  const featureFields = ["project_name", "abis", "license", "cloud", "cloud_group", "hot_update", "protect", "release", "autostart", "dev_server", "bundle_requirements"];
  const next = async () => {
    if (off || submitting.current || advancing.current) return;
    advancing.current = true;
    setValidating(true);
    try {
      const currentSource = form.getFieldValue("source") as string;
      const currentScriptId = form.getFieldValue("script_id") as number | undefined;
      const sourceFields = currentSource === "script" ? ["script_id", "script_version_id"] : [];
      await form.validateFields(step === 0 ? sourceFields : step === 1 ? identityFields : featureFields);
      if (currentSource === "upload" && !project.length) {
        message.error("先选择工程 zip");
        return;
      }
      let sourceVersion: ScriptVersion | undefined;
      if (currentSource === "script") {
        // A fast click can precede useWatch's render after changing scripts.
        // Resolve the versions for the actual form selection, not an old query.
        const data = await qc.ensureQueryData({
          queryKey: ["script-versions", currentScriptId],
          queryFn: () => api.get<{ items: ScriptVersion[] }>(`/api/scripts/${currentScriptId}/versions`),
        });
        const versionId = form.getFieldValue("script_version_id") as number | undefined;
        sourceVersion = data.items.find((v) => versionId ? v.id === versionId : v.current);
        if (!sourceVersion) {
          message.error("选择一个可用的小程序版本");
          return;
        }
      }
      if (form.getFieldValue("source") !== currentSource || (currentSource === "script" && form.getFieldValue("script_id") !== currentScriptId)) return;
      if (step === 2) {
        await form.validateFields([...sourceFields, ...identityFields, ...featureFields]);
        const values = form.getFieldsValue(true) as Record<string, unknown>;
        const { source: _source, script_id: _sid, script_version_id: _vid, ...options } = values;
        const script = scripts.data?.items.find((s) => s.id === currentScriptId);
        if (currentSource === "script" && !script) {
          message.error("小程序信息尚未就绪，请等待加载完成，或返回工程来源重试");
          return;
        }
        options.app_name = String(options.app_name ?? "").trim() || suggestedName || "";
        for (const flag of ["license", "cloud", "hot_update", "protect", "release", "autostart", "dev_server", "bundle_requirements"]) {
          options[flag] = !!options[flag];
        }
        if (currentSource === "script") {
          options.script_id = currentScriptId;
          options.script_version_id = sourceVersion!.id;
          options.protect = !!options.protect || !!script?.protect;
          options.project_name = options.project_name || script?.project_name || "";
          if (options.hot_update && options.project_name !== script!.project_name) {
            message.error(`热更新要求工程名和小程序一致（${script!.project_name}），请清空或修正高级选项里的工程名`);
            return;
          }
          if (options.hot_update && (!script!.channel || !Number.isInteger(sourceVersion!.version_code) || sourceVersion!.version_code < 1)) {
            message.error("热更新频道或代码版本尚未就绪，请返回工程来源重新加载");
            return;
          }
        } else {
          options.hot_update = false;
        }
        setReview({
          options,
          project: currentSource === "upload" ? project[0].originFileObj as File : undefined,
          icon: icon ?? undefined,
          source: currentSource === "upload" ? project[0].name : `${script!.name} · ${sourceVersion!.version}（版本 ID ${sourceVersion!.id}）`,
          publicUrl: info?.public_url ?? "",
          mode: info?.mode,
          update: options.hot_update ? {
            channel: script!.channel,
            code: sourceVersion!.version_code,
            current: sourceVersion!.current,
            delivery: deliveryDescription(info),
          } : undefined,
        });
      }
      setStep((s) => Math.min(3, s + 1));
    } catch (error) {
      // Field errors stay beside the inputs; no request is sent before review.
      if (!(error && typeof error === "object" && "errorFields" in error)) message.error((error as Error).message || "工程版本加载失败，请重试");
    } finally {
      advancing.current = false;
      setValidating(false);
    }
  };
  const confirm = () => {
    if (off || submitting.current || !review) return;
    if (review.publicUrl !== info?.public_url || review.mode !== info?.mode) {
      message.error("打包环境已变化，请返回重新核对参数");
      return;
    }
    if (review.options.release && !info?.release_signing) {
      message.error("正式签名不可用，请返回检查功能与签名");
      return;
    }
    if ((review.options.license || review.options.cloud || review.options.hot_update) && !info?.public_url) {
      message.error("公网地址未配置，请返回检查功能与签名");
      return;
    }
    submitting.current = true;
    submit.mutate(review);
  };

  const summary = [
    w?.app_id ? String(w.app_id) : "未填包名",
    "v" + String(w?.version ?? "1.0.0"),
    String(w?.abis ?? "arm64-v8a") === "arm64-v8a" ? "arm64" : "arm64 + x86_64",
    w?.license && "卡密",
    w?.cloud && "云控",
    w?.hot_update && "热更新",
    w?.protect && "代码保护",
    w?.release && "正式签名",
  ].filter(Boolean) as string[];
  const urlReason = "先在系统设置填写服务器公网地址";

  return (
    <Card className="pack-form">
      <ol className="pack-steps" aria-label="打包步骤">
        {["工程来源", "应用身份", "功能与签名", "参数确认"].map((title, index) => (
          <li key={title} aria-current={step === index ? "step" : undefined} className={step === index ? "current" : step > index ? "done" : ""}>
            <span>{index + 1}</span>{title}
          </li>
        ))}
      </ol>
      <Form
        form={form}
        layout="vertical"
        requiredMark={false}
        onValuesChange={(changes) => {
          if ("app_name" in changes) customAppName.current = !!changes.app_name?.trim();
        }}
        onKeyDown={(e) => {
          const input = e.target as HTMLInputElement;
          if (e.key === "Enter" && !e.defaultPrevented && !e.nativeEvent.isComposing && input.tagName === "INPUT" && ["text", "number"].includes(input.type) && input.getAttribute("role") !== "combobox" && !input.closest(".ant-select")) {
            e.preventDefault();
            if (step < 3) void next();
          }
        }}
        initialValues={{
          source: preset?.script_id ? "script" : "upload",
          script_id: preset?.script_id,
          script_version_id: preset?.version_id,
          version: "1.0.0",
          version_code: 1,
          abis: "arm64-v8a",
          license: false,
          cloud: false,
          protect: false,
          hot_update: false,
        }}
        disabled={controlsOff}
      >
        <div hidden={step !== 0}>
        <Section step={1} title="选择工程">
          <Form.Item name="source" style={{ marginBottom: 12 }}>
            <Segmented
              block
              options={[
                { value: "upload", label: "上传 zip" },
                { value: "script", label: "小程序版本" },
              ]}
            />
          </Form.Item>
          {source === "upload" ? (
            <Form.Item style={{ marginBottom: 0 }}>
              <Upload.Dragger
                className="dropzone"
                accept=".zip"
                maxCount={1}
                fileList={project}
                beforeUpload={() => false}
                onChange={({ fileList }) => {
                  const picked = fileList.slice(-1);
                  setProject(picked);
                }}
              >
                <div className="dropzone-body">
                  <span className="icon-badge blue">
                    <InboxOutlined />
                  </span>
                  <div>
                    <b>点击或拖入工程 zip</b>
                    <span>工程目录（含 __init__.py）的压缩包，AScript 导出的也可以</span>
                  </div>
                </div>
              </Upload.Dragger>
            </Form.Item>
          ) : (
            <Row gutter={12}>
              <Col xs={24} sm={14}>
                <Form.Item name="script_id" label="小程序" rules={[{ required: true, message: "选择小程序" }]} style={{ marginBottom: 0 }}>
                  <Select
                    placeholder="选择小程序"
                    showSearch
                    optionFilterProp="label"
                    options={(scripts.data?.items ?? []).map((s) => ({ value: s.id, label: `${s.name}（${s.project_name}）` }))}
                    onChange={() => form.setFieldValue("script_version_id", undefined)}
                    notFoundContent="还没有小程序，先到「小程序」页上传"
                  />
                </Form.Item>
              </Col>
              <Col xs={24} sm={10}>
                <Form.Item name="script_version_id" label="版本" style={{ marginBottom: 0 }}>
                  <Select
                    allowClear
                    placeholder="当前发布版本"
                    options={(versions.data?.items ?? []).map((v) => ({
                      value: v.id,
                      label: `${v.version}${v.current ? "（当前）" : ""}`,
                    }))}
                  />
                </Form.Item>
              </Col>
            </Row>
          )}
        </Section>
        {source === "script" && (scripts.isError || versions.isError) && (
          <Alert type="error" showIcon title="工程或版本加载失败" description="请重试后选择要打包的版本。" action={
            <Button size="small" onClick={() => { void scripts.refetch(); if (scriptId) void versions.refetch(); }}>重试加载</Button>
          } />
        )}
        </div>

        <div hidden={step !== 1}>
        <Section step={2} title="应用信息">
          <div className="app-info">
            <Upload
              accept=".png"
              showUploadList={false}
              beforeUpload={(f) => {
                setIcon(f);
                return false;
              }}
            >
              <Tooltip title={icon ? "更换图标" : "上传图标（PNG，建议 512×512）"}>
                <button type="button" className="icon-picker" aria-label="上传图标" disabled={controlsOff}>
                  {iconUrl ? <img src={iconUrl} alt="图标预览" /> : <PictureOutlined />}
                  <span>{icon ? "更换" : "图标"}</span>
                </button>
              </Tooltip>
            </Upload>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Row gutter={12}>
                <Col xs={24} sm={12}>
                  <Form.Item name="app_name" label="App 名称">
                    <Input maxLength={64} placeholder="默认用小程序名或 zip 文件名" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={12}>
                  <Form.Item
                    name="app_id"
                    label="包名"
                    rules={[
                      { required: true, message: "填写包名" },
                      { pattern: /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/, message: "格式如 com.me.game" },
                    ]}
                  >
                    <Input className="mono" maxLength={128} placeholder="com.me.game" />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="version" label="版本号" rules={[{ required: true, message: "填写版本号" }, { pattern: /^[0-9A-Za-z.\-_+]+$/, message: "只使用字母、数字、点、横线、下划线或加号" }]} style={{ marginBottom: 0 }}>
                    <Input maxLength={32} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item
                    name="version_code"
                    label={
                      <Tooltip title="每次发布更新都要增大，提交后会自动 +1">
                        <span>versionCode</span>
                      </Tooltip>
                    }
                    rules={[{ required: true }, { type: "integer", min: 1, max: 2100000000, message: "填写 1–2100000000 的整数" }]}
                    style={{ marginBottom: 0 }}
                  >
                    <InputNumber min={1} max={2100000000} precision={0} style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
              </Row>
            </div>
          </div>
          {icon && (
            <Button type="link" size="small" style={{ padding: 0, marginTop: 6 }} onClick={() => setIcon(null)}>
              移除图标
            </Button>
          )}
        </Section>
        </div>

        <div hidden={step !== 2}>
        <Section
          step={3}
          title="功能与签名"
          extra={
            needsUrl && (
              <a onClick={() => navigate("/settings")}>
                填写公网地址 <ArrowRightOutlined />
              </a>
            )
          }
        >
          {needsUrl && (
            <div className="inline-note">卡密、云控和热更新需要 App 能连回这台服务器，先在系统设置里填写服务器公网地址。</div>
          )}
          <div className="feature-grid">
            <Form.Item name="license" valuePropName="checked" noStyle>
              <FeatureToggle
                icon={<SafetyCertificateOutlined />}
                tone="violet"
                title="卡密授权"
                desc="输入卡密才能运行，在本后台激活和复核"
                disabled={controlsOff || needsUrl}
                reason={urlReason}
              />
            </Form.Item>
            <Form.Item name="cloud" valuePropName="checked" noStyle>
              <FeatureToggle
                icon={<CloudServerOutlined />}
                tone="green"
                title="连接云控"
                desc="首次启动自动接入，单独生成设备密钥"
                disabled={controlsOff || needsUrl}
                reason={urlReason}
              />
            </Form.Item>
            <Form.Item name="hot_update" valuePropName="checked" noStyle>
              <FeatureToggle
                icon={<SyncOutlined />}
                tone="blue"
                title="热更新"
                desc="发布新版本后自动更新代码，不用重装"
                disabled={controlsOff || needsUrl || source !== "script"}
                reason={needsUrl ? urlReason : "从「小程序版本」打包时可用"}
              />
            </Form.Item>
            <Form.Item name="protect" valuePropName="checked" noStyle>
              <FeatureToggle
                icon={<LockOutlined />}
                tone="amber"
                title="代码保护"
                desc="只打包字节码，不含 .py 源码"
                disabled={controlsOff}
              />
            </Form.Item>
          </div>
          {source === "script" && w?.hot_update ? (
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 14 }}
              title="代码热更新与 APK 安装更新分别管理"
              description={<>App 将跟随此小程序的当前发布版本，包含回滚；脚本空闲时检查并验证签名和摘要。{deliveryDescription(info)}。OSS 凭据只留在后台，调整存储配置无需重新打包。</>}
            />
          ) : null}
          <Form.Item noStyle shouldUpdate={(a, b) => a.cloud !== b.cloud}>
            {({ getFieldValue }) =>
              getFieldValue("cloud") && (
                <Form.Item name="cloud_group" label="云控分组" style={{ marginTop: 14, marginBottom: 0 }}>
                  <Input maxLength={64} placeholder="设备连上后归入这个分组（可选）" />
                </Form.Item>
              )
            }
          </Form.Item>
        </Section>

        <Collapse
          ghost
          size="small"
          className="adv-collapse"
          items={[
            {
              key: "adv",
              label: "高级选项",
              children: (
                <>
                  <Form.Item name="abis" label="CPU 架构">
                    <Radio.Group
                      optionType="button"
                      options={[
                        { value: "arm64-v8a", label: "仅 arm64（真机，约小 40%）" },
                        { value: "arm64-v8a,x86_64", label: "arm64 + x86_64（含模拟器）" },
                      ]}
                    />
                  </Form.Item>
                  <Form.Item name="project_name" label="工程名" extra="App 内的 Python 包名，默认用 zip 里的目录名"
                    rules={[{ pattern: /^[\p{L}\p{Nl}\p{No}_][\p{L}\p{N}_]*$/u, message: "使用合法的 Python 包名（字母或下划线开头）" }]}>
                    <Input className="mono" maxLength={64} />
                  </Form.Item>
                  <div className="switch-grid">
                    <Form.Item name="autostart" valuePropName="checked" label="开机自启">
                      <Switch />
                    </Form.Item>
                    <Form.Item name="bundle_requirements" valuePropName="checked" label="构建时装依赖">
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      name="dev_server"
                      valuePropName="checked"
                      label={
                        <Tooltip title="保留局域网调试接口，仅调试用（电脑端需输入手机上的配对码）">
                          <span>调试接口</span>
                        </Tooltip>
                      }
                    >
                      <Switch />
                    </Form.Item>
                    <Form.Item
                      name="release"
                      valuePropName="checked"
                      label={
                        <Tooltip
                          title={
                            info?.mode === "remote"
                              ? info.release_signing
                                ? "交给配置了签名证书的打包机构建"
                                : "没有打包机配置 XSCRIPT_KEYSTORE"
                              : info?.release_signing
                                ? "使用服务器配置的签名证书"
                                : "服务器未配置 XSCRIPT_KEYSTORE"
                          }
                        >
                          <span>正式签名</span>
                        </Tooltip>
                      }
                    >
                      <Switch disabled={!info?.release_signing} />
                    </Form.Item>
                  </div>
                </>
              ),
            },
          ]}
        />
        </div>

        {step === 3 && review && (
          <Section step={4} title="核对打包参数">
            <p className="muted">确认后创建构建任务。请核对包名、版本和签名，构建完成后再下载或分发。</p>
            <dl className="pack-review" aria-label="待提交打包参数">
              <dt>工程来源</dt><dd>{review.source}</dd>
              <dt>App 名称</dt><dd>{String(review.options.app_name || "使用工程默认名称")}</dd>
              <dt>包名</dt><dd className="mono">{String(review.options.app_id)}</dd>
              <dt>版本</dt><dd>{String(review.options.version)} · versionCode {String(review.options.version_code)}</dd>
              <dt>CPU 架构</dt><dd>{String(review.options.abis)}</dd>
              <dt>执行位置</dt><dd>{review.mode === "remote" ? "独立打包机" : review.mode === "local" ? "后台服务器" : "位置未知"}</dd>
              <dt>公网服务地址</dt><dd>{review.publicUrl || "未配置"}</dd>
              <dt>签名</dt><dd>{review.options.release ? "正式签名（使用已配置证书）" : "调试签名（用于内部验证）"}</dd>
              <dt>应用图标</dt><dd>{review.icon?.name || "默认图标"}</dd>
              <dt>工程名</dt><dd>{String(review.options.project_name || "从 ZIP 工程目录读取")}</dd>
              {[
                ["卡密授权", "license"], ["连接云控", "cloud"], ["热更新", "hot_update"], ["代码保护", "protect"],
                ["开机自启", "autostart"], ["构建时装依赖", "bundle_requirements"], ["调试接口", "dev_server"],
              ].map(([label, key]) => <div className="pack-review-row" key={key}><dt>{label}</dt><dd>{review.options[key] ? "开启" : "关闭"}</dd></div>)}
              {review.options.cloud ? <><dt>云控分组</dt><dd>{String(review.options.cloud_group || "默认分组")}</dd></> : null}
              {review.update && <>
                <dt>热更新频道</dt><dd className="mono">{review.update.channel}</dd>
                <dt>内置代码版本</dt><dd>{review.update.code}（与 APK versionCode 独立）</dd>
                <dt>更新策略</dt><dd>跟随此小程序的当前发布版本，支持回滚</dd>
                <dt>热更新分发</dt><dd>{review.update.delivery}；按后台运行配置选择</dd>
              </>}
            </dl>
            {review.update && !review.update.current && <Alert type="warning" showIcon style={{ marginBottom: 12 }} title="所选版本不是当前发布版本" description="此包首次检查热更新时会跟随当前发布版本，可能升级或回滚。若小程序尚未发布，发布后才会收到更新。" />}
            {!review.options.release && <Alert type="warning" showIcon title="本次使用调试签名" description="正式分发前请配置并确认固定签名证书，后续安装更新须保持签名一致。" />}
            {review.options.dev_server ? <Alert type="warning" showIcon title="已保留调试接口" style={{ marginTop: 12 }} description="请确认此包用于调试；正式分发前关闭调试接口。" /> : null}
          </Section>
        )}

        <div className="pack-submit">
          <div className="pack-summary">
            {summary.map((s, i) => (
              <span key={i}>{s}</span>
            ))}
          </div>
          <div className="pack-step-actions">
            {step > 0 && <Button key="back" size="large" disabled={submit.isPending || validating} onClick={() => { setStep((s) => s - 1); setReview(undefined); }}>上一步</Button>}
            {step < 3 ? <Button key="next" type="primary" size="large" aria-label={step === 2 ? "核对参数" : "下一步"} aria-busy={validating} loading={validating} disabled={off || validating} onClick={() => void next()}>{step === 2 ? "核对参数" : "下一步"}</Button> : (
              <Button key="confirm" type="primary" icon={<BuildOutlined />} loading={submit.isPending} disabled={off} size="large" onClick={(e) => { if (e.detail <= 1) confirm(); }}>确认并开始打包</Button>
            )}
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            构建用时取决于工程和打包机，可以离开页面，从任务记录查看进度、下载或分发
          </span>
        </div>
      </Form>
    </Card>
  );
}
