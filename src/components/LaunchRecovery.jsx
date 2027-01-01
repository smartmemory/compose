import LaunchReview from './LaunchReview.jsx';
import { OriginalExecutorCheck, VerifiedWorker } from './ReviewedStart.jsx';
import { NotRunning } from './StartedJobs.jsx';
import { outcomeWords, overWords } from '../../lib/roadmap-dispatch.js';
import React, { useEffect, useRef, useState } from 'react';
import StartDetails from './StartDetails.jsx';
import { lookupLaunch } from '../lib/reviewedStart.js';
import { getWorkspaceId } from '../lib/wsFetch.js';
import { REMINDER as prefix, canStopChecking, forgetStart, look, settled as isSettled, startWords, whatStarted } from '../lib/startReceipts.js';

// Save only identifiers before submitting. There is deliberately no replay
// envelope here. A reminder can be used only for a read of the original ID.
const key = ({workspace, request}) => prefix + JSON.stringify([workspace, request]);

function saved(workspace, feature) {
  const rows = [];
  try {
    for (const name of Object.keys(sessionStorage)) {
      if (!name.startsWith(prefix)) continue;
      let item;
      try { item = JSON.parse(sessionStorage.getItem(name)); }
      catch { continue; } // One unreadable reminder cannot hide later requests.
      if (![item?.unit, item?.feature, item?.request].every(v => typeof v === 'string' && v)) continue;
      if (item?.workspace === workspace && item.request && item.unit && key(item) === name &&
          (!feature || item.feature === feature)) rows.push(item);
    }
  } catch { /* The current view can still check its own submission. */ }
  return rows;
}

export function useLaunchRecovery(workspace, feature) {
  const [rows, setRows] = useState([]);
  const [temporary, warn] = useState(false);
  const active = useRef(new Map());
  const timers = useRef(new Set());
  const replace = item => setRows(current => [...current.filter(r => key(r) !== key(item)), item]);
  const check = async item => {
    const token = {};
    active.current.set(key(item), token);
    replace({ ...item, state:'checking' });
    let outcome;
    try { outcome = await lookupLaunch(item); }
    catch { outcome = { state:'unavailable' }; }
    if (active.current.get(key(item)) !== token) return;
    const { left, ...found } = outcome;
    replace({ ...item, ...found });
    if (!(left > 0)) return;
    // Until then it may still arrive. After that the answer is final, so look once more by itself.
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      if (active.current.get(key(item)) === token) check(item);
    }, left + 1000);
    timers.current.add(timer);
  };
  useEffect(() => {
    setRows([]);
    if (workspace) saved(workspace, feature).forEach(check);
    return () => { active.current.clear(); timers.current.forEach(clearTimeout); timers.current.clear(); };
  }, [workspace, feature]);
  const remember = ({ request, unit, feature, expires, reviewedStart }, outcome) => {
    const item = { workspace, request, unit, feature, ...(reviewedStart && { reviewedStart:true }), ...(Number.isFinite(expires) && { expires }) };
    if (!workspace || !request) return;
    try { sessionStorage.setItem(key(item),JSON.stringify(item)); } catch { warn(true); }
    replace({ ...item, state:'sending', ...outcome });
    return item;
  };
  const find = async request => {
    if (!workspace || workspace !== getWorkspaceId()) throw Error();
    const item = { request, workspace, feature };
    const id = key(item);
    const token = {};
    active.current.set(id, token);
    const receipt = await lookupLaunch(item);
    if (active.current.get(id) !== token || getWorkspaceId() !== workspace) throw Error();
    if (receipt.state === 'unknown') return false;
    remember(receipt, receipt);
    return true;
  };
  // A verified answer of the original executor. A look that was still under way must not put "pending" back.
  const answered = (item, found) => {
    if (item.workspace !== getWorkspaceId()) return;
    active.current.set(key(item), {});
    replace({ ...item, ...found });
  };
  const clear = item => {
    active.current.delete(key(item));
    try { sessionStorage.removeItem(key(item)); } catch { warn(true); }
    setRows(current => current.filter(r => key(r) !== key(item)));
  };
  const visible = rows.filter(r => r.workspace === workspace && (!feature || feature === r.feature));
  // Only an explicit retry can replace an earlier accepted start. An answered request need not be checked again.
  const blocking = (unit, retry) => visible.filter(r => r.unit === unit && !['refused', 'lost'].includes(r.state) &&
    !r.followed && !(retry && r.request === retry.of));
  return {
    rows: visible, temporary, check, remember, clear, find, answered,
    held: (unit, retry) => blocking(unit, retry).length > 0,
    holdReason(unit, retry) {
      const starts = blocking(unit, retry);
      if (!starts.length) return null;
      return starts.every(r => r.state === 'accepted') ? 'Earlier start accepted. See its receipt above.' : 'Check the original request first';
    },
  };
}

// Only available in the filed work picker. This reads a request ID and never
// takes launch inputs or replays the command, even when the queue is offline.
export function ReceiptFinder({ recovery }) {
  const [open, toggle] = useState(false);
  const [request, edit] = useState('');
  const [message, report] = useState('');
  const [busy, wait] = useState(false);
  const valid = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(request.trim());
  async function find(event) {
    event.preventDefault();
    if (!valid || busy) return;
    wait(true);
    report('');
    try {
      const found = await recovery.find(request.trim());
      if (found) { toggle(false); edit(''); }
      else report('No receipt found in this workspace. Check the original job before starting again.');
    } catch {
      report('Receipt unavailable. Check the workspace and request ID.');
    } finally { wait(false); }
  }
  return <div className="text-xs mb-2">
    <button type="button" aria-expanded={open} className="underline min-h-8" onClick={() => toggle(!open)}>Find a launch receipt</button>
    {open && <form onSubmit={find} className="space-y-2">
      <label className="block">Original request ID
        <input className="block w-full rounded border border-border bg-background p-2 font-mono"
          autoComplete="off" value={request} disabled={busy} onChange={e => { edit(e.target.value); report(''); }} />
      </label>
      <button type="submit" className="rounded border border-border px-2 min-h-8 disabled:opacity-50" disabled={!valid || busy}>
        {busy ? 'Checking…' : 'Find receipt'}
      </button>
      {message && <p role="status">{message}</p>}
    </form>}
  </div>;
}

export function LaunchRecovery({ recovery, onDismiss, settled = [], outcomes = {}, entries = [] }) {
  if (!recovery.rows.length) return null;
  return <section aria-label="Launch receipts" className="space-y-2 text-xs break-words mb-2">
    {recovery.temporary && <p role="alert">Tab storage unavailable. Keep this request ID before closing.</p>}
    {recovery.rows.map(row => {
      const { state, request, unit, job, reason } = row;
      const over = row.followed ? 'A new try followed this start.'
        : row.jobResult || row.jobResultUnavailable ? null
        : settled.includes(request) && ['pending', 'accepted'].includes(state) ? overWords(outcomes[request], entries, request, 'You can try the unit again.') : null;
      const running = !over && outcomes[request]?.state === 'running' ? outcomeWords(outcomes[request]) : null;
      return <div key={request} className="rounded-lg border border-border bg-muted/40 p-3 space-y-2">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className={'w-2 h-2 rounded-full shrink-0 ' +
            (state === 'accepted' ? 'bg-emerald-500' : state === 'refused' ? 'bg-destructive' : 'bg-amber-500')} />
          <strong className="min-w-0">{unit}</strong>
        </div>
        <div className="break-all text-muted-foreground">Request {request}</div>
        {row.wave && <div className="break-all">Wave step · {row.wave}</div>}
        {row.briefSha256 && <div className="break-all">{state === 'accepted' ? 'Verified' : 'Requested'} brief · <code>{row.briefSha256}</code></div>}
        {row.review && <LaunchReview words={row} recorded />}
        {row.mark && <div className="break-all">Launch mark · {row.mark}</div>}
        <p>{row.feature}{row.at && ' · Requested ' + new Date(row.at).toLocaleString('en-US')}
          {row.answeredAt && ' · Answered ' + new Date(row.answeredAt).toLocaleString('en-US')}</p>
        <p role="status">
          {state === 'sending' && 'Sending approved request…'}
          {state === 'checking' && 'Checking the original receipt…'}
          {over ?? (state === 'pending' && !running && 'Request recorded. Launcher outcome unconfirmed. Do not start again.')}
          {state === 'pending' && running}
          {state === 'unknown' && 'No verified receipt yet. Check the original job before taking further action.'}
          {state === 'lost' && 'This request never arrived, and its preview has run out, so nothing was started. You can try the unit again.'}
          {state === 'unavailable' && 'Receipt unavailable. Keep this request ID and check again.'}
          {!over && state === 'accepted' && <>Launcher accepted {job}. {row.reviewedStart && row.executionVerified
            ? <VerifiedWorker workspace={row.workspace} receipt={row} />
            : running ?? 'Execution attempt still unverified.'}</>}
          {state === 'refused' && <>Launcher refused. {reason}</>}
        </p>
        <StartDetails workspace={row.workspace} receipt={row} />
        {!over && <OriginalExecutorCheck workspace={row.workspace} receipt={row}
          onAnswer={found => { recovery.answered(row, found); onDismiss?.(); }} />}
        {/* A checked start is settled by its own executor only: no giving up on it here. */}
        {!over && !row.reviewedStart && ['pending','accepted'].includes(state) && outcomes[request]?.canGiveUp &&
          <NotRunning request={request} unit={unit} onSaid={onDismiss} />}
        {over || ['accepted','refused','lost'].includes(state)
          ? <button type="button" className="underline min-h-8" onClick={() => { recovery.clear(row); onDismiss?.(); }}>Dismiss receipt</button>
          : <button type="button" className="border border-border rounded-md min-h-8 px-2 bg-background hover:bg-muted" disabled={['checking','sending'].includes(state)}
              onClick={async () => { await recovery.check(row); onDismiss?.(); }}>Check original request</button>}
      </div>;
    })}
  </section>;
}

function FileHolds({ notes }) {
  if (!notes || !Object.keys(notes).length) return null;
  return <div className="rounded-md border border-amber-500/50 p-2 space-y-1">
    <strong>Held only in the roadmap file</strong>
    <p>Review these edits before saving a status. Regenerating the file can remove them.</p>
    <ul aria-label="File-only holds" className="max-h-40 overflow-y-auto divide-y divide-border" tabIndex={0}>
      {Object.entries(notes).map(([code, note]) => <li key={code} className="py-1"><strong>{code}</strong> · {note}</li>)}
    </ul>
  </div>;
}

function BatchResults({ receipt }) {
  if (!receipt || !['built', 'failed', 'skipped'].some(key => receipt[key]?.length)) return null;
  const { built = [], failed = [], skipped = [], skippedReasons } = receipt;
  return <ul aria-label="Batch results" className="max-h-60 overflow-y-auto divide-y divide-border" tabIndex={0}>
    {built.map(code => <li key={code} className="py-1"><strong>{code}</strong> · Built</li>)}
    {failed.map(code => <li key={code} className="py-1"><strong>{code}</strong> · Failed</li>)}
    {skipped.map(code => <li key={code} className="py-1"><strong>{code}</strong> · Skipped
      {skippedReasons && Object.hasOwn(skippedReasons, code) && ' · ' + skippedReasons[code]}</li>)}
  </ul>;
}

/** The starts of builds that have no clear answer yet, a lost one or the first attempt that a second one met. Reads only. */
export function StartReceipts({ rows, className = '' }) {
  if (!rows.length) return null;
  return <section aria-label="Earlier starts" className={'space-y-2 text-xs [overflow-wrap:anywhere] ' + className}>
    {rows.map(row => {
      const done = isSettled(row);
      return <div key={row.request} className="rounded-lg border border-border bg-muted/40 p-3 space-y-2">
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className={'w-2 h-2 rounded-full shrink-0 ' + (!done ? 'bg-amber-500'
            : row.receipt?.outcome === 'complete' ? 'bg-emerald-500' : row.receipt?.outcome === 'failed' ? 'bg-destructive' : 'bg-muted-foreground')} />
          <strong className="min-w-0">{whatStarted(row)}</strong>
        </div>
        {row.at && <p className="text-muted-foreground">Requested {new Date(row.at).toLocaleString()}</p>}
        <p role="status">{startWords(row, { withDetails: row.mode === 'all' })}</p>
        {row.mode === 'all' && <FileHolds notes={row.receipt?.fileHolds} />}
        {row.mode === 'all' && <BatchResults receipt={row.receipt} />}
        {canStopChecking(row) && <details>
          <summary className="cursor-pointer">Check request details</summary>
          <p>Request <code>{row.request}</code></p>
          <p>Check the original project first. Stopping these checks allows another {row.mode === 'all' ? 'batch' : 'start'}.
            It does not cancel the original request. Starting again could run the work twice.</p>
          <button type="button" className="min-h-9 underline" onClick={() => forgetStart(row.request)}>Stop checking this request</button>
        </details>}
        {done
          ? <button type="button" className="underline min-h-8" onClick={() => forgetStart(row.request)}>Dismiss</button>
          : row.state !== 'sending' && <button type="button" className="border border-border rounded-md min-h-8 px-2 bg-background hover:bg-muted" onClick={() => look(row)}>Check again</button>}
      </div>;
    })}
  </section>;
}
