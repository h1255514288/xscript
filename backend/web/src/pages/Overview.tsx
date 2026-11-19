import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Empty, Progress, Skeleton, Tooltip } from "antd";
import {
  ArrowRightOutlined,
  BugOutlined,
  BuildOutlined,
  CheckCircleOutlined,
  CloudDownloadOutlined,
  ClockCircleOutlined,
  KeyOutlined,
  LoginOutlined,
  LogoutOutlined,
  MobileOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
} from "@ant-design/icons";
import { Link } from "react-router-dom";
import { api, type Overview } from "../api";
import { useAuth } from "../auth";
import { CARD_STATUS, toneColor, type Tone } from "../components";
import { fmtAgo, fmtTime } from "../format";
import TrendCard from "./overview/TrendCard";
import "./overview/Overview.css";

function StatTile({
  label,
  icon,
  tone,
  value,
  total,
  foot,
  to,
  loading,
}: {
  label: string;
  icon: ReactNode;
  tone: Tone;
  value: number;
  total?: number;
  foot?: ReactNode;
  to?: string;
  loading?: boolean;
}) {
  const content = (
    <>
      <div className="top">
        <span className="label">{label}</span>
        <span className={"icon-badge " + tone} aria-hidden="true">{icon}</span>
      </div>
      {loading ? (
        <Skeleton active paragraph={{ rows: 1 }} title={false} />
      ) : (
        <>
          <div className="value">
            {value.toLocaleString()}
            {total !== undefined && <small>/ {total.toLocaleString()}</small>}
          </div>
          {foot && <div className="foot">{foot}</div>}
        </>
      )}
    </>
  );
  return (
    <Card className={"stat-tile overview-stat" + (to ? " clickable" : "")} hoverable={!!to}>
      {to ? <Link className="overview-stat-content" to={to}
        aria-label={`${label}${loading ? "，加载中" : ` ${value.toLocaleString()}${total !== undefined ? ` / ${total.toLocaleString()}` : ""}`}，查看详情`}>
        {content}
      </Link> : <div className="overview-stat-content">{content}</div>}
    </Card>
  );
}

/** 需要关注: crashes in the last 24 h, backup problems, low 卡密 stock. Calm when nothing is wrong. */
function AttentionCard({ data, loading, stale }: { data?: Overview; loading: boolean; stale: boolean }) {
  const { can } = useAuth();
  if (loading || !data) {
    return (
      <Card title="需要关注" role="region" aria-label="需要关注" className="overview-attention">
        <Skeleton active paragraph={{ rows: 2 }} />
      </Card>
    );
  }
  const items: { tone: Tone; icon: ReactNode; title: ReactNode; sub?: ReactNode; to: string }[] = [];
  for (const c of data.crashes) {
    items.push({
      tone: "red",
      icon: <BugOutlined />,
      title: (
        <>
          {c.model || c.device} 上的 <b>{c.project}</b> 异常退出
        </>
      ),
      sub: (c.error || "退出码 " + c.exit) + " · " + fmtAgo(c.time),
      to: "/devices?q=" + encodeURIComponent(c.device),
    });
  }
  const b = data.last_backup;
  if (can("admin")) {
    if (b && !b.ok) {
      items.push({ tone: "red", icon: <CloudDownloadOutlined />, title: "自动备份失败", sub: b.error, to: "/settings?tab=storage" });
    } else if (!b) {
      items.push({
        tone: "amber",
        icon: <CloudDownloadOutlined />,
        title: "服务启动以来还没有备份",
        sub: "自动备份每天执行一次，也可以在系统设置里立即备份",
        to: "/settings?tab=storage",
      });
    }
  }
  if (data.cards.total > 0 && data.cards.unused < 20) {
    items.push({
      tone: "amber",
      icon: <SafetyCertificateOutlined />,
      title: `未使用的卡密只剩 ${data.cards.unused} 张`,
      sub: "到卡密管理生成新的一批",
      to: "/cards",
    });
  }
  return (
    <Card
      title="需要关注"
      role="region" aria-label="需要关注" className="overview-attention"
      extra={data.alerts_24h > 0 && <span className="muted">{stale ? "上次记录 · " : ""}24 小时告警 {data.alerts_24h} 条</span>}
    >
      {items.length === 0 ? (
        <div className="all-good">
          <span className={"icon-badge " + (stale ? "amber" : "green")} aria-hidden="true">
            {stale ? <ClockCircleOutlined /> : <CheckCircleOutlined />}
          </span>
          <div>
            <b>{stale ? "关注状态待更新" : "一切正常"}</b>
            <span className="muted">{stale ? "上次检查没有待处理事项，当前状态需刷新后确认。" : `最近 24 小时没有脚本崩溃${b?.ok ? `，上次备份 ${fmtAgo(b.time)}` : ""}`}</span>
          </div>
        </div>
      ) : (
        <>
        {stale && <p className="overview-historical">以下为上次成功加载的关注事项</p>}
        <ul className="attention">
          {items.slice(0, 6).map((it, i) => (
            <li key={i}>
              <Link to={it.to}>
                <span className={"icon-badge " + it.tone} aria-hidden="true">{it.icon}</span>
                <span className="body">
                  <span className="title">{it.title}</span>
                  {it.sub && <span className="sub">{it.sub}</span>}
                </span>
                <ArrowRightOutlined className="muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
        </>
      )}
    </Card>
  );
}

function eventStyle(text: string): [Tone, ReactNode] {
  if (text.includes("上线")) return ["green", <LoginOutlined key="i" />];
  if (text.includes("离线")) return ["gray", <LogoutOutlined key="i" />];
  return ["blue", <SendOutlined key="i" />];
}

function QuickActions() {
  const { can } = useAuth();
  if (!can("operator")) return null;
  const items = [
    { label: "批量下发", to: "/devices", tone: "green", icon: <SendOutlined /> },
    { label: "生成卡密", to: "/cards", tone: "violet", icon: <PlusOutlined /> },
    { label: "打包 APK", to: "/pack", tone: "amber", icon: <BuildOutlined /> },
    can("admin")
      ? { label: "设备密钥", to: "/device-keys", tone: "blue", icon: <KeyOutlined /> }
      : { label: "定时任务", to: "/tasks", tone: "blue", icon: <ClockCircleOutlined /> },
  ];
  return (
    <Card title="快捷操作" role="region" aria-label="快捷操作" className="overview-quick">
      <div className="quick">
        {items.map((item) => <Link key={item.to} to={item.to}>
          <span className={"icon-badge " + item.tone} aria-hidden="true">{item.icon}</span>
          <span>{item.label}</span>
          <ArrowRightOutlined className="overview-quick-arrow" aria-hidden="true" />
        </Link>)}
      </div>
    </Card>
  );
}

export default function OverviewPage() {
  const { user, can } = useAuth();
  const { data, isLoading, isFetching, isError, error, dataUpdatedAt, refetch } = useQuery({
    queryKey: ["overview"],
    queryFn: () => api.get<Overview>("/api/overview"),
    // A dashboard, not a live device view. Focusing the tab also refetches.
    refetchInterval: 15_000,
  });
  const d = data?.devices;
  const c = data?.cards;
  const onlinePct = d?.total ? Math.round((100 * d.online) / d.total) : 0;
  const busyPct = d?.online ? Math.round((100 * d.running) / d.online) : 0;
  const cardTotal = c?.total ?? 0;
  const showOverview = !!data || isLoading;
  const hour = new Date().getHours();
  const greet = hour < 6 ? "夜深了" : hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好";
  const refresh = () => { if (!isFetching) void refetch({ cancelRefetch: false }); };

  return (
    <div className="overview-page">
      <div className="hero overview-hero">
        <div className="overview-welcome">
          <h1><span>{greet}，</span><span className="overview-username" title={user?.username}>{user?.username}</span></h1>
          <p>设备、授权与打包概况，每 15 秒自动刷新。</p>
        </div>
        <div className="overview-refresh">
          <div className="overview-updated" role="status">
            {dataUpdatedAt > 0 ? <>
              <span>{isFetching ? "正在刷新 · " : isError ? "数据待更新 · " : "最近成功更新 · "}</span>
              <time aria-label="最近成功更新时间" dateTime={new Date(dataUpdatedAt).toISOString()} title={fmtTime(dataUpdatedAt / 1000)}>
                {new Date(dataUpdatedAt).toLocaleTimeString("zh-CN", { hour12: false })}
              </time>
            </> : isFetching ? "正在加载概况…" : "尚未成功加载概况"}
          </div>
          <Button icon={<ReloadOutlined aria-hidden="true" />} loading={isFetching} disabled={isFetching} onClick={refresh}>刷新概况</Button>
        </div>
      </div>

      {isError && <Alert type={data ? "warning" : "error"} showIcon className="overview-error"
        title={data ? "概况刷新失败" : "概况加载失败"}
        description={<>
          <div>{data ? "保留上次成功加载的数据，当前状态需刷新后确认。" : "暂时无法获取概况，请重试。"}</div>
          {error && <div className="overview-error-detail">{error.message}</div>}
        </>}
        action={<Button size="small" loading={isFetching} disabled={isFetching} onClick={refresh}>重试概况</Button>} />}

      {showOverview && <>
        <section className="overview-stats" aria-label="关键指标" aria-busy={isFetching}>
          <StatTile label="在线设备" icon={<MobileOutlined />} tone="green" value={d?.online ?? 0} total={d?.total ?? 0}
            loading={isLoading} to="/devices?online=1"
            foot={<><Progress percent={onlinePct} size={[80, 6]} showInfo={false} strokeColor="var(--xs-green)" /><span>在线率 {onlinePct}% · 24h 活跃 {d?.active_24h ?? 0}</span></>} />
          <StatTile label="正在运行" icon={<PlayCircleOutlined />} tone="blue" value={d?.running ?? 0} loading={isLoading}
            foot={<><Progress percent={busyPct} size={[80, 6]} showInfo={false} /><span>占在线设备 {busyPct}%</span></>} />
          <StatTile label="已激活卡密" icon={<SafetyCertificateOutlined />} tone="violet" value={c?.active ?? 0} total={cardTotal}
            loading={isLoading} to="/cards" foot={<>未使用 {c?.unused ?? 0} 张可发放</>} />
          <StatTile label="已启用任务" icon={<ClockCircleOutlined />} tone="amber" value={data?.tasks.enabled ?? 0} total={data?.tasks.total ?? 0}
            loading={isLoading} to="/tasks" foot={<>查看定时任务</>} />
        </section>
        <Link className="overview-pack-summary" to="/pack" aria-label="查看打包队列">
          <span className="overview-pack-title"><BuildOutlined aria-hidden="true" />打包队列</span>
          <span className="overview-pack-count">{isLoading ? "正在加载队列概况…" : <>{isError && "上次记录 · "}打包中 {data?.pack.running} · 排队 {data?.pack.queued}</>}</span>
          <ArrowRightOutlined aria-hidden="true" />
        </Link>
      </>}

      <div className={"overview-priority" + (can("operator") && showOverview ? " with-actions" : "")}>
        {showOverview && <AttentionCard data={data} loading={isLoading} stale={isError} />}
        <QuickActions />
      </div>

      <TrendCard />

      {showOverview && <div className="overview-detail-grid">
        <Card title="最近动态" role="region" aria-label="最近动态"
          extra={can("admin") && <Link to="/audit">操作日志 <ArrowRightOutlined aria-hidden="true" /></Link>}>
          {isLoading ? <Skeleton active /> : data?.events.length ? (
            <ul className="feed">
              {data.events.slice(0, 10).map((e, i) => {
                const [tone, icon] = eventStyle(e.text);
                return <li key={i}>
                  <span className={"dot icon-badge " + tone} aria-hidden="true">{icon}</span>
                  <span className="body">{e.text}</span>
                  <Tooltip title={fmtTime(e.time)}>
                    <time dateTime={new Date(e.time * 1000).toISOString()}>{fmtAgo(e.time)}</time>
                  </Tooltip>
                </li>;
              })}
            </ul>
          ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={isError ? "上次加载时还没有设备动态" : "服务启动后还没有设备动态"} />}
        </Card>
        <Card title="卡密分布" role="region" aria-label="卡密分布">
          {isLoading ? <Skeleton active paragraph={{ rows: 2 }} /> : cardTotal === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={isError ? "上次加载时还没有卡密" : "还没有卡密"} />
          ) : <>
            <div className="dist-bar" role="img" aria-label="卡密状态分布">
              {(Object.keys(CARD_STATUS) as (keyof typeof CARD_STATUS)[]).map((k) => c?.[k] ? (
                <Tooltip key={k} title={`${CARD_STATUS[k][1]} ${c[k]}`}>
                  <span style={{ flexGrow: c[k], background: toneColor(CARD_STATUS[k][0]) }} />
                </Tooltip>
              ) : null)}
            </div>
            <div className="dist-legend">
              {(Object.keys(CARD_STATUS) as (keyof typeof CARD_STATUS)[]).map((k) => <div key={k}>
                <i style={{ background: toneColor(CARD_STATUS[k][0]) }} />{CARD_STATUS[k][1]}<b>{c?.[k] ?? 0}</b>
              </div>)}
            </div>
          </>}
        </Card>
      </div>}
    </div>
  );
}
