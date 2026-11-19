import type { FlowPreflight } from "../flow/preflight";
import { t } from "../strings";
import { Button } from "./ui/button";

export function FlowPreflightPanel({ result, busy, pending, onCheck, onContinue, onCancel, onLocate }: {
  result: FlowPreflight | null;
  busy: boolean;
  pending: boolean;
  onCheck: () => void;
  onContinue: () => void;
  onCancel: () => void;
  onLocate: (id: string) => void;
}) {
  const words = t.flowPreflight;
  return <section className="flow-preflight" aria-label={words.title} aria-busy={busy}>
    <div className="row">
      <strong className="grow">{words.title}</strong>
      <Button size="sm" disabled={busy} onClick={onCheck}>{busy ? words.checking : words.recheck}</Button>
    </div>
    <p className="hint">{words.scope}</p>
    {!result && !busy ? <p>{words.empty}</p> : null}
    {result ? <>
      <p className="muted mono">{result.snapshot.deviceId} · {new Date(result.snapshot.checkedAt).toLocaleTimeString()}</p>
      {result.snapshot.error ? <p className="err-hint">{result.snapshot.error}</p> : null}
      <ul className="flow-preflight-checks">
        {result.checks.map((check, index) => <li key={check.id + index} data-check={check.id} data-state={check.state}>
          <span className={"flow-preflight-state is-" + check.state}>{words.states[check.state]}</span>
          <span>{words.messages[check.message] ?? check.message}</span>
          {check.reason ? <span className="muted"> · {words.reasons[check.reason] ?? words.reasons["unverified-node"]}</span> : null}
          {check.nodes.length ? <span className="flow-preflight-nodes">{check.nodes.map((id) =>
            <Button key={id} size="sm" variant="ghost" onClick={() => onLocate(id)}>{id}</Button>)}</span> : null}
        </li>)}
      </ul>
      <p role="status">{result.blocked ? words.blocked : result.review ? words.review : words.ready}</p>
    </> : null}
    {pending ? <div className="row">
      <Button variant="primary" disabled={busy} onClick={onContinue}>{words.continueRun}</Button>
      <Button disabled={busy} onClick={onCancel}>{words.cancelRun}</Button>
    </div> : null}
  </section>;
}
