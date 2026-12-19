import React, { useEffect, useState } from 'react';
import { entryName, fetchLaunchables, fetchPlan, groupEntries, launchPlanned } from '../../lib/launchScope.js';
import UnitRecord from './ops/looks/UnitRecord.jsx';

/**
 * LaunchUnitsPanel — filed units and wave steps, launched through the ops launcher (COMP-LAUNCH-SCOPE-1).
 * Three views: PICK (the list), CONFIRM (what will run; nothing has started), RESULT (the job, or the launcher's refusal verbatim).
 * No input field exists here: no owner quote, seat, model, effort or label. Those stay at the CLI.
 */
const BTN = 'text-[10px] px-2 py-1 rounded border border-border text-muted-foreground hover:bg-muted/50 disabled:opacity-50';
const PRIMARY = 'text-[10px] px-2 py-1 rounded border border-accent bg-accent/10 text-foreground disabled:opacity-50';
/** A Cadence hold reads amber; a pass (or no reading) reads muted, so a pass never looks like a warning. */
const holdClass = (h) => `text-[10px] font-mono break-words ${h?.decision === 'pass' ? 'text-muted-foreground' : 'text-amber-500'}`;
const LABEL = 'text-[10px] font-medium uppercase tracking-wider text-muted-foreground';

function Row({ e, onChoose }) {
  return (
    <li className="rounded border border-border p-1.5 space-y-0.5" data-testid={`launch-entry-${e.id}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] text-foreground font-mono break-all">{entryName(e)}</div>
          {e.title ? <div className="text-[10px] text-muted-foreground truncate" title={e.title}>{e.title}</div> : null}
          <div className="text-[10px] text-muted-foreground">
            {[e.lane, e.workKind, e.model].filter(Boolean).join(' · ')}
          </div>
        </div>
        {e.launchable ? (
          <button type="button" className={BTN} onClick={() => onChoose(e)} data-testid={`launch-choose-${e.id}`}>Choose</button>
        ) : null}
      </div>
      {e.hold?.line ? (
        <div className={holdClass(e.hold)} data-testid={`launch-hold-${e.id}`}>{e.hold.line}</div>
      ) : null}
      {!e.launchable && e.why ? <div className="text-[10px] text-muted-foreground" data-testid={`launch-why-${e.id}`}>{e.why}</div> : null}
    </li>
  );
}

function PickView({ list, onChoose }) {
  const [showOther, setShowOther] = useState(false);
  if (!list) return <div className="text-[10px] text-muted-foreground" data-testid="launch-units-loading">Reading the launch list…</div>;
  if (list.error) {
    return <div className="text-[10px] text-destructive" role="alert" data-testid="launch-units-error">Cannot list launchable work: {list.error}. Nothing to launch here.</div>;
  }
  const { launchable, other } = groupEntries(list.entries);
  const faults = Object.entries(list.sources ?? {}).filter(([, v]) => v !== 'ok');
  return (
    <div className="space-y-1.5" data-testid="launch-units-list">
      {list.readOnly || faults.length ? (
        <div className="text-[10px] text-destructive" role="alert" data-testid="launch-units-readonly">
          {list.readOnly ? 'Read-only: ' : ''}{faults.map(([k, v]) => `${k}: ${v}`).join('; ')}
        </div>
      ) : null}
      {launchable.length ? (
        <ul className="space-y-1 max-h-64 overflow-y-auto">{launchable.map((e) => <Row key={`${e.kind}:${e.id}`} e={e} onChoose={onChoose} />)}</ul>
      ) : <div className="text-[10px] text-muted-foreground" data-testid="launch-units-none">No ready unit or issued wave step can be launched from here.</div>}
      {other.length ? (
        <div>
          <button type="button" className="text-[10px] text-muted-foreground underline" onClick={() => setShowOther(!showOther)} aria-expanded={showOther} data-testid="launch-units-other-toggle">
            {showOther ? 'Hide' : 'Show'} {other.length} ready but not launchable here
          </button>
          {showOther ? <ul className="mt-1 space-y-1 max-h-48 overflow-y-auto">{other.map((e) => <Row key={`${e.kind}:${e.id}`} e={e} onChoose={onChoose} />)}</ul> : null}
        </div>
      ) : null}
    </div>
  );
}

const WORDS = [['command', 'Command'], ['unit', 'Unit'], ['wave', 'Wave step'], ['model', 'Model'], ['engine', 'Engine'], ['workKind', 'Work kind'],
  ['effort', 'Effort'], ['label', 'Job label'], ['session', 'Session'], ['cwd', 'Working folder'], ['report', 'Report'], ['seat', 'Seat']];

function ConfirmView({ entry, plan, busy, onLaunch, onBack }) {
  if (!plan) return <div className="text-[10px] text-muted-foreground">Reading the plan…</div>;
  if (plan.error) {
    return (
      <div className="space-y-1.5">
        <div className="text-[10px] text-destructive" role="alert" data-testid="launch-plan-error">{plan.error}</div>
        <button type="button" className={BTN} onClick={onBack}>Back</button>
      </div>
    );
  }
  return (
    <div className="space-y-1.5" data-testid="launch-confirm">
      <div className={LABEL}>This will run (nothing has started yet)</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[10px]">
        {WORDS.filter(([k]) => plan.words?.[k]).map(([k, label]) => (
          <React.Fragment key={k}><dt className="text-muted-foreground">{label}</dt><dd className="text-foreground font-mono break-all" data-testid={`launch-word-${k}`}>{plan.words[k]}</dd></React.Fragment>
        ))}
      </dl>
      {entry.hold?.line ? <div className={holdClass(entry.hold)}>{entry.hold.line}</div> : null}
      <div className="text-[10px] text-muted-foreground">The launcher applies every gate (Cadence list, wave cap and overlap, seat, day budget). If one refuses, you will see its own words.</div>
      <div className="flex justify-end gap-1.5">
        <button type="button" className={BTN} onClick={onBack} disabled={busy} data-testid="launch-back">Back</button>
        <button type="button" className={PRIMARY} onClick={onLaunch} disabled={busy} data-testid="launch-confirm-go">{busy ? 'Launching…' : entry.kind === 'wave' ? 'Launch this wave step' : 'Launch this unit'}</button>
      </div>
    </div>
  );
}

function ResultView({ entry, result, onBack, onClose }) {
  const [live, setLive] = useState(false);
  if (result.ok) {
    return (
      <div className="space-y-1.5" data-testid="launch-result-ok">
        <div className="text-[11px] text-foreground">Launcher accepted <span className="font-mono">{result.job.label}</span></div>
        <div className="text-[10px] text-muted-foreground">{[result.job.session && `session ${result.job.session}`, result.job.account && `on ${result.job.account}`].filter(Boolean).join(' · ')}</div>
        <p className="text-[11px] text-muted-foreground">The exact execution attempt is still unverified. The unit record can include other attempts.</p>
        <button type="button" className={BTN} onClick={() => setLive(!live)} aria-expanded={live} data-testid="launch-live-toggle">{live ? 'Hide' : 'Show'} unit record</button>
        {live ? <div className="max-h-64 overflow-y-auto"><UnitRecord id={entry.id} /></div> : null}
        <div className="flex justify-end"><button type="button" className={BTN} onClick={onClose} data-testid="launch-close">Close</button></div>
      </div>
    );
  }
  return (
    <div className="space-y-1.5" data-testid="launch-result-refused">
      <div className={LABEL}>{result.refusal ? 'The launcher refused' : 'Not launched'}</div>
      <pre className="text-[10px] text-destructive whitespace-pre-wrap break-words font-mono" role="alert" data-testid="launch-refusal">{result.refusal?.reason ?? result.error}</pre>
      <div className="flex justify-end gap-1.5">
        <button type="button" className={BTN} onClick={onBack} data-testid="launch-back">Back</button>
        <button type="button" className={BTN} onClick={onClose} data-testid="launch-close">Close</button>
      </div>
    </div>
  );
}

const DEFAULT_API = Object.freeze({ fetchLaunchables, fetchPlan, launchPlanned });

export default function LaunchUnitsPanel({ onClose, api = DEFAULT_API }) {
  const [list, setList] = useState(null);
  const [entry, setEntry] = useState(null);
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    let live = true;
    api.fetchLaunchables().then((l) => { if (live) setList(l); });
    return () => { live = false; };
  }, [api]);

  const choose = async (e) => { setEntry(e); setPlan(null); setResult(null); setPlan(await api.fetchPlan(e)); };
  const back = () => { setEntry(null); setPlan(null); setResult(null); };
  const launch = async () => {
    if (busy || !plan?.planHash) return;
    setBusy(true);
    setResult(await api.launchPlanned(entry, plan.planHash));
    setBusy(false);
  };

  if (result) return <ResultView entry={entry} result={result} onBack={back} onClose={() => onClose?.()} />;
  if (entry) return <ConfirmView entry={entry} plan={plan} busy={busy} onLaunch={launch} onBack={back} />;
  return <PickView list={list} onChoose={choose} />;
}
