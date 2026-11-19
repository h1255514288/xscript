import { useEffect, useRef, useState } from "react";
import { useServices } from "../app-context";
import { useCurrentDevice } from "../device-context";
import { querySnapshot, snapshotQueryCode, type NodeSnapshot, type SnapshotFilter } from "../node-snapshot";
import { flattenTree, hitTest, nodeLabel, nodeXPath, rectPercent, selectorCode, type UiNode } from "../ui-tree";
import { t } from "../strings";
import { ErrorBanner } from "./ErrorBanner";
import { useToast } from "./Toast";
import { Alert } from "./ui/alert";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Input } from "./ui/input";
import { Select } from "./ui/select";
import { Textarea } from "./ui/textarea";

type Operation = "capture" | "open" | "clear";
const FIELDS: SnapshotFilter["field"][] = ["id", "text", "desc", "type", "path", "clickable"];
const stamp = (ms: number) => new Date(ms).toLocaleString();
const interval = (value: { startedAt: number; finishedAt: number }) => `${stamp(value.startedAt)} · ${value.finishedAt - value.startedAt} ms`;

/** No polling or device actions: only an explicit capture reads the device. Files and queries work without one. */
export function NodeSnapshotPage({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const { api } = useServices();
  const { device } = useCurrentDevice();
  const [snapshot, setSnapshot] = useState<NodeSnapshot | null>(null);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<0 | 1>(1);
  const [includeScreenshot, setIncludeScreenshot] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<Operation | null>(null);
  const [filters, setFilters] = useState<SnapshotFilter[]>([]);
  const [matches, setMatches] = useState<UiNode[] | null>(null);
  const [selected, setSelected] = useState<UiNode | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const working = useRef(false);
  const alive = useRef(true);
  const restoreFocus = useRef(true);
  const { toast, toasts } = useToast();

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const replace = (next: NodeSnapshot | null, unsaved: boolean) => {
    setSnapshot(next);
    setDirty(unsaved);
    setSelected(null);
    setMatches(null);
    setFilters([]);
    setImageFailed(false);
  };

  const perform = async (operation: Operation | "save") => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      if (operation === "clear") replace(null, false);
      else if (operation === "capture") {
        if (!device || device.state !== "online") return;
        // The source is fixed when capture starts; a later top-bar switch never changes its identity.
        const next = await api.captureNodeSnapshot(device.id, mode, includeScreenshot);
        if (alive.current) replace(next, true);
      } else if (operation === "open") {
        const result = await api.openNodeSnapshot();
        if (!alive.current) return;
        if (result.opened && result.snapshot) {
          replace(result.snapshot, false);
          setNotice(t.snapshot.opened(result.path ?? ""));
        } else setNotice(t.snapshot.cancelled);
      } else if (snapshot) {
        const result = await api.saveNodeSnapshot(snapshot);
        if (!alive.current) return;
        if (result.saved) {
          setDirty(false);
          setNotice(t.snapshot.saved(result.path ?? ""));
        } else setNotice(t.snapshot.cancelled);
      }
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const request = (operation: Operation) => {
    if (working.current) return;
    if (dirty) setPending(operation);
    else void perform(operation);
  };
  const changeFilter = (index: number, value: SnapshotFilter) => {
    setFilters((current) => current.map((item, i) => i === index ? value : item));
    setMatches(null);
    setSelected(null);
    setError(null);
  };
  const copy = async (value: string) => {
    try { await api.copyText(value); if (alive.current) toast(t.snapshot.copied); }
    catch (e) { if (alive.current) setError(e); }
  };

  const allRows = snapshot ? flattenTree(snapshot.tree.roots, 10_001) : [];
  const rows = matches === null ? allRows : matches.map((node) => ({ node, depth: 0, truncated: false }));
  const screenshot = snapshot?.screenshot;
  const sameSize = Boolean(snapshot && screenshot && screenshot.width === snapshot.tree.width && screenshot.height === snapshot.tree.height);
  const box = snapshot && selected?.rect && sameSize && !imageFailed ? rectPercent(selected.rect, { w: snapshot.tree.width, h: snapshot.tree.height }) : null;
  let queryCode = "";
  try { if (matches !== null && filters.length && snapshot) queryCode = snapshotQueryCode(filters, snapshot.tree.mode); } catch { /* query errors appear on submit */ }

  return (
    <div className="page node-snapshots">
      <section className="panel tight">
        <div className="row wrap">
          <Button variant="primary" disabled={busy || device?.state !== "online"} onClick={() => request("capture")}>{t.snapshot.capture}</Button>
          <Button disabled={busy} onClick={() => request("open")}>{t.snapshot.open}</Button>
          <Button disabled={busy || !snapshot} onClick={() => void perform("save")}>{t.snapshot.save}</Button>
          <Button disabled={busy || !snapshot} onClick={() => request("clear")}>{t.snapshot.clear}</Button>
          {busy && <span role="status">{t.snapshot.busy}</span>}
          {dirty && <span className="hint">{t.snapshot.unsaved}</span>}
        </div>
        <div className="row wrap snapshot-options">
          <label>{t.snapshot.mode} <Select aria-label={t.snapshot.mode} value={mode} disabled={busy} onChange={(e) => setMode(Number(e.target.value) as 0 | 1)}>
            <option value={1}>{t.snapshot.full}</option><option value={0}>{t.snapshot.simple}</option>
          </Select></label>
          <label className="row"><input type="checkbox" checked={includeScreenshot} disabled={busy} onChange={(e) => setIncludeScreenshot(e.target.checked)} />{t.snapshot.includeScreenshot}</label>
        </div>
        <p className="hint">{t.snapshot.captureHint}</p>
      </section>
      {error !== null && <ErrorBanner error={error} onDismiss={() => setError(null)} />}
      {notice && <p className="hint snapshot-notice" role="status">{notice}</p>}
      {!snapshot ? <section className="panel"><h2>{t.snapshot.empty}</h2><p className="muted">{t.snapshot.emptyHint}</p></section> : <>
        <section className="panel tight">
          <h2>{t.snapshot.offline}</h2>
          <dl className="snapshot-metadata">
            <dt>{t.snapshot.source}</dt><dd>{snapshot.source.name || snapshot.source.deviceId} · {snapshot.source.deviceId}</dd>
            <dt>{t.snapshot.dimensions}</dt><dd>{snapshot.tree.width} × {snapshot.tree.height} · {snapshot.tree.mode === 1 ? t.snapshot.full : t.snapshot.simple}</dd>
            <dt>{t.snapshot.treeTime}</dt><dd>{interval(snapshot.tree)}</dd>
            {screenshot && <><dt>{t.snapshot.screenshotTime}</dt><dd>{interval(screenshot)}</dd></>}
            <dt>{t.snapshot.runMode}</dt><dd>{String(snapshot.source.status.run_mode ?? t.snapshot.notReported)}</dd>
            <dt>{t.snapshot.channel}</dt><dd>{String(snapshot.source.status.channel ?? t.snapshot.notReported)}</dd>
          </dl>
          <p className="hint">{t.snapshot.offlineHint}</p>
          {snapshot.tree.mode === 0 && <Alert tone="warn">{t.snapshot.simpleHint}</Alert>}
          {screenshot && <p className="hint">{t.snapshot.separate(Math.max(0, screenshot.startedAt - snapshot.tree.finishedAt))}</p>}
          {screenshot && !sameSize && <Alert tone="warn">{t.snapshot.mismatch}</Alert>}
          {snapshot.screenshotError && <p className="hint">{snapshot.screenshotError}</p>}
        </section>
        <div className="snapshot-workbench">
          <section className="panel tight snapshot-visual">
            <h2>{t.snapshot.image}</h2>
            {screenshot && !imageFailed ? <div className="snapshot-image">
              <img alt={t.snapshot.image} src={`data:image/png;base64,${screenshot.base64}`} draggable={false} onError={() => setImageFailed(true)} onClick={(e) => {
                if (!sameSize) return;
                const bounds = e.currentTarget.getBoundingClientRect();
                if (bounds.width <= 0 || bounds.height <= 0) return;
                const hit = hitTest(snapshot.tree.roots, (e.clientX - bounds.left) / bounds.width * screenshot.width, (e.clientY - bounds.top) / bounds.height * screenshot.height);
                setSelected(hit);
              }} />
              {box && <span className="snapshot-hit" data-testid="snapshot-hit" style={box} aria-hidden="true" />}
            </div> : <p className="muted">{imageFailed ? t.snapshot.imageFailed : t.snapshot.noImage}</p>}
          </section>
          <section className="panel tight snapshot-query">
            <h2>{t.snapshot.filters}</h2>
            <p className="hint">{t.snapshot.queryHint}</p>
            <form onSubmit={(e) => {
              e.preventDefault(); setError(null); setSelected(null);
              try { setMatches(filters.length ? querySnapshot(snapshot, filters) : null); }
              catch { setMatches(null); setError(new Error(t.snapshot.invalidFilter)); }
            }}>
              {filters.map((filter, i) => <div className="snapshot-filter" key={i}>
                <Select aria-label={`${t.snapshot.field} ${i + 1}`} value={filter.field} onChange={(e) => {
                  const field = e.target.value as SnapshotFilter["field"];
                  changeFilter(i, { field, op: "exact", value: field === "clickable" ? true : "" });
                }}>{FIELDS.map((field) => <option value={field} key={field}>{t.snapshot.fields[field]}</option>)}</Select>
                <Select aria-label={`${t.snapshot.operator} ${i + 1}`} value={filter.op} disabled={filter.field === "clickable"} onChange={(e) => changeFilter(i, { ...filter, op: e.target.value as SnapshotFilter["op"] })}>
                  <option value="exact">{t.snapshot.exact}</option>{filter.field !== "clickable" && <option value="contains">{t.snapshot.contains}</option>}
                </Select>
                {filter.field === "clickable" ? <Select aria-label={`${t.snapshot.value} ${i + 1}`} value={String(filter.value)} onChange={(e) => changeFilter(i, { ...filter, value: e.target.value === "true" })}>
                  <option value="true">{t.snapshot.yes}</option><option value="false">{t.snapshot.no}</option>
                </Select> : <Input aria-label={`${t.snapshot.value} ${i + 1}`} value={String(filter.value)} onChange={(e) => changeFilter(i, { ...filter, value: e.target.value })} />}
                <Button type="button" size="sm" aria-label={`${t.snapshot.removeFilter} ${i + 1}`} onClick={() => { setFilters(filters.filter((_, n) => i !== n)); setMatches(null); setSelected(null); }}>{t.snapshot.removeFilter}</Button>
              </div>)}
              <div className="row wrap">
                <Button type="button" disabled={filters.length >= 12} onClick={() => { setFilters([...filters, { field: "text", op: "exact", value: "" }]); setMatches(null); setSelected(null); }}>{t.snapshot.addFilter}</Button>
                <Button type="submit" variant="primary">{t.snapshot.query}</Button>
                <Button type="button" onClick={() => { setFilters([]); setMatches(null); setSelected(null); setError(null); }}>{t.snapshot.resetQuery}</Button>
              </div>
            </form>
            <p role="status">{matches === null ? t.snapshot.browse(allRows.length) : t.snapshot.results(matches.length)}</p>
            {rows.length === 0 && <p className="muted">{t.snapshot.zero}</p>}
            {rows.length > 400 && <p className="hint">{t.snapshot.limited}</p>}
            <div className="tree-scroll" role="tree" aria-label={t.snapshot.tree}>
              {rows.slice(0, 400).map(({ node, depth }, i) => <Button variant="bare" className="tree-item" role="treeitem" aria-selected={selected === node} key={i} title={node.path} style={{ paddingLeft: `${8 + Math.min(depth, 8) * 12}px` }} onClick={() => setSelected(node)}>
                {nodeLabel(node)}<span className="muted snapshot-path">{node.path}</span>
              </Button>)}
            </div>
            {queryCode && <><Textarea className="code-snip" aria-label={t.snapshot.queryCode} value={queryCode} readOnly rows={5} /><Button size="sm" onClick={() => void copy(queryCode)}>{t.snapshot.copy}</Button></>}
          </section>
        </div>
        {selected && <section className="panel tight">
          <h2>{t.snapshot.selected}</h2>
          <dl className="snapshot-metadata">{FIELDS.map((field) => <div key={field} className="snapshot-property"><dt>{t.snapshot.fields[field]}</dt><dd>{selected[field] === undefined ? t.snapshot.notReported : String(selected[field])}</dd></div>)}</dl>
          <p className="hint">{t.snapshot.missingHint}</p>
          <details><summary>{t.snapshot.attributes}</summary><pre className="snapshot-raw">{JSON.stringify({ ...selected, children: undefined }, null, 2)}</pre></details>
          <details><summary>{t.snapshot.status}</summary><pre className="snapshot-raw">{JSON.stringify(snapshot.source.status, null, 2)}</pre></details>
          <Textarea className="code-snip" aria-label={t.snapshot.nodeCode} value={selectorCode(selected, snapshot.tree.roots, snapshot.tree.mode)} readOnly rows={5} />
          <Textarea className="code-snip" aria-label={t.snapshot.xpath} value={nodeXPath(selected, snapshot.tree.roots)} readOnly rows={2} />
          <div className="row wrap">
            <Button onClick={() => void copy(selectorCode(selected, snapshot.tree.roots, snapshot.tree.mode))}>{t.snapshot.copy}</Button>
            <Button onClick={() => void copy(nodeXPath(selected, snapshot.tree.roots))}>{t.snapshot.copyXpath}</Button>
          </div>
        </section>}
      </>}
      {pending && <Dialog title={t.snapshot.replaceTitle} onClose={() => setPending(null)} closeLabel={t.snapshot.keep} restoreFocus={restoreFocus} ownsKeys closeButton={false}>
        <p>{t.snapshot.replaceHint}</p><div className="row wrap"><Button variant="primary" onClick={() => { const next = pending; setPending(null); void perform(next); }}>{t.snapshot.replace}</Button><Button onClick={() => setPending(null)}>{t.snapshot.keep}</Button></div>
      </Dialog>}
      {toasts}
    </div>
  );
}
