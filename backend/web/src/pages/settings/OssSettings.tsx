import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Card, Descriptions, Form, Input, InputNumber, Space, Switch, Typography } from "antd";
import { api, type OssProbeResult, type Settings } from "../../api";
import { fmtTime } from "../../format";
import "./OssSettings.css";
import { ossUrlError } from "./ossUrl";

const labels = {
  oss_enabled: "启用 OSS", oss_endpoint: "Endpoint", oss_bucket: "Bucket", oss_access_key_id: "AccessKey ID",
  oss_access_key_secret: "AccessKey Secret", oss_prefix: "对象前缀", oss_public_base: "CDN / 自定义域名", oss_url_expire: "签名有效期",
};
type Field = keyof typeof labels;
type Values = Pick<Settings, Exclude<Field, "oss_access_key_secret">> & { oss_access_key_secret: string };

function valuesFor(settings: Settings): Values {
  const state = settings.oss;
  const overridden = new Set(state?.source_overrides);
  const value = <K extends Exclude<Field, "oss_access_key_secret" | "oss_access_key_id">>(key: K, effective: Settings[K]): Settings[K] =>
    overridden.has(key) ? effective : settings[key];
  return {
    oss_enabled: value("oss_enabled", state?.enabled ?? settings.oss_enabled),
    oss_endpoint: value("oss_endpoint", state?.endpoint ?? settings.oss_endpoint),
    oss_bucket: value("oss_bucket", state?.bucket ?? settings.oss_bucket),
    oss_access_key_id: overridden.has("oss_access_key_id") ? "" : settings.oss_access_key_id,
    oss_access_key_secret: "",
    oss_prefix: value("oss_prefix", state?.prefix ?? settings.oss_prefix),
    oss_public_base: value("oss_public_base", state?.public_base ?? settings.oss_public_base),
    oss_url_expire: value("oss_url_expire", state?.url_expire ?? settings.oss_url_expire),
  };
}

/** Effective server configuration is shown separately from unsaved form input. */
export function OssSettings({ settings }: { settings?: Settings }) {
  const { message } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<Values>();
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const saving = useRef(false);
  const testing = useRef(false);
  const [lastProbe, setLastProbe] = useState<{ fingerprint: string; result: OssProbeResult }>();
  const testingFingerprint = useRef("");
  const state = settings?.oss;
  const overrides = new Set(state?.source_overrides);
  const fingerprint = JSON.stringify([state, settings?.oss_access_key_id]);
  const fingerprintRef = useRef(fingerprint);
  fingerprintRef.current = fingerprint;

  const loadSaved = (value: Settings) => {
    form.setFieldsValue(valuesFor(value));
    dirtyRef.current = false;
    setDirty(false);
  };
  useEffect(() => {
    // A query refresh must not overwrite unsaved values or an in-flight secret.
    if (!settings || saving.current) return;
    const values = valuesFor(settings);
    if (!dirtyRef.current) form.setFieldsValue(values);
    else form.setFieldsValue(Object.fromEntries(Object.entries(values).filter(([key]) => settings.oss?.source_overrides?.includes(key))));
  }, [settings, form]);

  const probe = useMutation({
    mutationFn: () => api.post<OssProbeResult>("/api/settings/oss/test"),
    onSuccess: (result) => setLastProbe({ fingerprint: testingFingerprint.current, result }),
    onSettled: () => { testing.current = false; },
  });
  const save = useMutation({
    mutationFn: (values: Values) => {
      // Only OSS fields go to the server. Environment overrides stay deployment-owned.
      const payload = Object.fromEntries(Object.entries(values).filter(([key, value]) =>
        key in labels && !overrides.has(key) && (key !== "oss_access_key_secret" || !!value),
      ));
      return api.put<Settings>("/api/settings", payload);
    },
    onSuccess: (saved) => {
      loadSaved(saved);
      setLastProbe(undefined);
      probe.reset();
      qc.setQueryData(["settings"], saved);
      message.success("OSS 配置已保存，请测试当前配置");
    },
    onSettled: () => { saving.current = false; },
  });
  const busy = save.isPending || probe.isPending;
  const testDisabled = !settings || !state?.enabled || !state.configured || dirty || busy;
  const result = lastProbe?.fingerprint === fingerprint ? lastProbe.result : undefined;
  const extra = (field: Field) => overrides.has(field) ? "由服务器环境配置覆盖；需在部署配置中修改" : undefined;
  const urlRule = (allowPath: boolean) => ({ validator: (_: unknown, value: string | undefined) => {
    const error = ossUrlError(value, allowPath);
    return error ? Promise.reject(new Error(error)) : Promise.resolve();
  } });
  const invalid = state?.invalid ?? [];

  return (
    <Card title="热更新 OSS" className="oss-settings" loading={!settings}>
      <Typography.Paragraph type="secondary">
        OSS 分发已发布的热更新 ZIP，APK 仍从后台取得签名更新清单。未启用或上传失败时使用后台本地文件。
        先保存配置，再测试实际读写与下载；环境变量 XSCRIPT_OSS_* 优先于表单保存值。
      </Typography.Paragraph>
      {state ? <>
        <Alert type={state.enabled && !state.configured ? "warning" : "info"} showIcon className="oss-notice"
          title={state.enabled ? state.configured ? "当前配置已就绪，连接结果以测试为准" : invalid.length ? `已启用，配置无效：${invalid.join("、")}` : `已启用，缺少：${state.missing.join("、")}` : "当前未启用 OSS，热更新使用后台本地文件"}
          description={invalid.length ? `请修正配置后再测试；环境覆盖的字段需要在部署配置中修改。${state.missing.length ? `另缺少：${state.missing.join("、")}。` : ""}` : undefined} />
        <Descriptions className="oss-effective" title="服务器当前生效配置" column={1} size="small" bordered
          items={[
            { label: "Endpoint", children: state.endpoint || "未配置" },
            { label: "Bucket / 前缀", children: `${state.bucket || "未配置"} / ${state.prefix}` },
            { label: "下载方式", children: !state.enabled || !state.configured ? "后台本地文件" : state.public_base ? `CDN / 自定义域名：${state.public_base}` : `OSS 私有签名 URL（有效期 ${state.url_expire} 秒）` },
            { label: "密钥", children: state.secret_set ? "已设置，不回显" : "未设置" },
            ...(state.connect_timeout ? [{ label: "连接超时", children: `${state.connect_timeout} 秒` }] : []),
          ]} />
        {overrides.size > 0 && <Alert type="info" showIcon className="oss-notice"
          title="部分配置由服务器环境提供"
          description={`受控字段：${[...overrides].map((key) => labels[key as Field] ?? key).join("、")}。表单显示其生效值，保存时不会改写这些字段。`} />}
      </> : settings && <Alert type="warning" showIcon className="oss-notice" title="后台未提供 OSS 生效状态，请刷新或核对后台版本后再测试" />}

      <Form form={form} layout="vertical" disabled={busy}
        onValuesChange={() => {
          dirtyRef.current = true;
          setDirty(true);
          setLastProbe(undefined);
          if (save.isError) save.reset();
          if (probe.isError) probe.reset();
        }}
        onFinish={(values) => {
          if (saving.current || testing.current) return;
          saving.current = true;
          save.mutate(values);
        }}>
        <Form.Item name="oss_enabled" label="启用 OSS" valuePropName="checked" extra={extra("oss_enabled")}><Switch disabled={busy || overrides.has("oss_enabled")} /></Form.Item>
        <div className="oss-field-grid">
          <Form.Item name="oss_endpoint" label="Endpoint" rules={[urlRule(false)]} extra={extra("oss_endpoint") ?? "例如 https://oss-cn-hangzhou.aliyuncs.com；只填服务根地址"}><Input maxLength={255} disabled={busy || overrides.has("oss_endpoint")} placeholder="https://oss-cn-hangzhou.aliyuncs.com" /></Form.Item>
          <Form.Item name="oss_bucket" label="Bucket" rules={[{ pattern: /^$|^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, message: "使用 3–63 位小写字母、数字或横线，首尾不能为横线" }]} extra={extra("oss_bucket")}><Input maxLength={63} disabled={busy || overrides.has("oss_bucket")} placeholder="my-xscript-bucket" /></Form.Item>
          <Form.Item name="oss_access_key_id" label="AccessKey ID" rules={[{ pattern: /^\S*$/, message: "不能包含空白字符" }]} extra={extra("oss_access_key_id")}><Input maxLength={255} autoComplete="off" disabled={busy || overrides.has("oss_access_key_id")} placeholder={overrides.has("oss_access_key_id") ? "由服务器环境提供" : undefined} /></Form.Item>
          <Form.Item name="oss_access_key_secret" label="AccessKey Secret" rules={[{ pattern: /^\S*$/, message: "不能包含空白字符" }]} extra={extra("oss_access_key_secret") ?? (state?.secret_set ? "已保存密钥；留空保存保持不变" : "仅写入服务器，不会回显")}><Input.Password maxLength={255} autoComplete="new-password" disabled={busy || overrides.has("oss_access_key_secret")} placeholder={overrides.has("oss_access_key_secret") ? "由服务器环境提供" : undefined} /></Form.Item>
          <Form.Item name="oss_prefix" label="对象前缀" rules={[{ validator: (_, value: string) => !value || (!/\s|\\/.test(value) && !value.split("/").includes("..")) ? Promise.resolve() : Promise.reject(new Error("不能包含空白、反斜杠或 .. 路径段")) }]} extra={extra("oss_prefix")}><Input maxLength={128} disabled={busy || overrides.has("oss_prefix")} placeholder="xscript/hot-update" /></Form.Item>
          <Form.Item name="oss_url_expire" label="签名有效期（秒）" rules={[{ type: "integer", min: 60, max: 604800, message: "填写 60–604800 的整数" }]} extra={extra("oss_url_expire")}><InputNumber min={60} max={604800} precision={0} disabled={busy || overrides.has("oss_url_expire")} style={{ width: "100%" }} /></Form.Item>
        </div>
        <Form.Item name="oss_public_base" label="CDN / 自定义域名（可选）" rules={[urlRule(true)]} extra={extra("oss_public_base") ?? "支持对象路径与中文路径，域名必须能读取这些对象；留空使用 OSS 签名 URL，测试会校验内容。"}><Input maxLength={255} disabled={busy || overrides.has("oss_public_base")} placeholder="https://cdn.example.com" /></Form.Item>

        {dirty && <Alert type="warning" showIcon className="oss-notice" title="有未保存的修改，请先保存再测试" description="刷新配置不会覆盖当前输入；测试只使用服务器已保存的生效配置。" />}
        {save.isError && <Alert type="error" showIcon className="oss-notice" title="OSS 配置保存失败" description={save.error.message} />}
        {probe.isError && <Alert type="error" showIcon className="oss-notice" title="OSS 测试失败" description={probe.error.message} />}
        {result && <Alert type={result.checks?.cleanup === false || !result.checks?.read ? "warning" : "success"} showIcon className="oss-notice"
          title={result.checks?.read ? "OSS 读写与下载验证通过" : "连接测试已完成，后台未提供下载内容校验结果"}
          description={<>
            <div>Bucket：{result.bucket} · 前缀：{result.prefix}</div>
            {result.checked_at && <div>测试时间：{fmtTime(result.checked_at)}</div>}
            {result.checks?.cleanup === false ? <div>{result.warning || "测试对象清理失败，请检查删除权限并清理测试对象。"}</div> : result.checks?.cleanup && <div>临时测试对象已清理。</div>}
            <div>测试结果仅对应本次配置与连接，不代表所有更新包均已上传或真机更新通过。</div>
          </>} />}
        <Space wrap className="oss-actions">
          <Button type="primary" htmlType="submit" loading={save.isPending} disabled={probe.isPending}>保存 OSS 配置</Button>
          <Button loading={probe.isPending} disabled={testDisabled} onClick={() => {
            if (dirtyRef.current || saving.current || testing.current || !state?.enabled || !state.configured) return;
            testing.current = true;
            testingFingerprint.current = fingerprintRef.current;
            setLastProbe(undefined);
            probe.mutate();
          }}>测试已保存配置</Button>
          {dirty && <Button disabled={busy} onClick={() => { if (settings) loadSaved(settings); save.reset(); probe.reset(); }}>放弃修改</Button>}
        </Space>
        <Typography.Paragraph type="secondary" className="oss-test-note">
          测试会创建一个很小的临时对象、按当前下载方式读取并校验，再尝试删除；不会发布小程序或创建 APK。
        </Typography.Paragraph>
      </Form>
    </Card>
  );
}
