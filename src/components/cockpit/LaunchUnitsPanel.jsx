import { OriginalExecutorCheck, VerifiedWorker } from '../ReviewedStart.jsx';
import StartDetails from '../StartDetails.jsx';
import LaunchReview from '../LaunchReview.jsx';
import StartedJobs from '../StartedJobs.jsx';
import React, { useEffect, useState } from 'react';
import { entryName, fetchLaunchables, fetchPlan, groupEntries, launchPlanned } from '../../lib/launchScope.js';
import { pickerResult } from '../../lib/reviewedStart.js';
import { getWorkspaceId } from '../../lib/wsFetch.js';
import { LaunchRecovery, ReceiptFinder, useLaunchRecovery } from '../LaunchRecovery.jsx';
import { useEscapeBack } from '../../lib/useEscapeBack.js';
import UnitRecord from './ops/looks/UnitRecord.jsx';
import { notLoadedWords, whyWords } from '../../lib/sourceWords.js';

/**
 * LaunchUnitsPanel — filed units and wave steps, launched through the ops launcher (COMP-LAUNCH-SCOPE-1).
 * Three views: PICK (the list), CONFIRM (what will run; nothing has started), RESULT (the job, or the launcher's refusal verbatim).
 * The receipt search accepts a request ID only. Launch settings stay at the CLI.
 */
const BTN = 'text-[10px] px-2 py-1 rounded border border-border text-muted-foreground hover:bg-muted/50 disabled:opacity-50';
const PRIMARY = 'text-[10px] px-2 py-1 rounded border border-accent bg-accent/10 text-foreground disabled:opacity-50';
/** A Cadence hold reads amber; a pass (or no reading) reads muted, so a pass never looks like a warning. */
const holdClass = (h) => `text-[10px] font-mono break-words ${h?.decision === 'pass' ? 'text-muted-foreground' : 'text-amber-500'}`;
const LABEL = 'text-[10px] font-medium uppercase tracking-wider text-muted-foreground';

const ENDS = { 'given up': 'somebody looked and said so', 'never started': 'the launcher gave no answer and nothing runs', ended: 'it ran to its end', stopped: 'it was stopped', failed: 'it ended with an error' };
/** How the last start ended, for a unit that can be tried again. */
function lastTry({ attempt, end, at, handedIn, of }) {
  if (end === 'refused') return `Try ${attempt}. The executor refused request ${of} before the job started.`;
  if (end === 'cancelled') return `Try ${attempt}. The executor confirmed that request ${of} was canceled.`;
  return `Try ${attempt}. The last start (${new Date(at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}) does not run any more: ${ENDS[end] ?? 'it left no result'}.`
    + (handedIn ? ' It handed in a result: look at that first.' : '');
}

function CadenceTime({ reading }) {
  if (!reading?.evaluatedAt) return null;
  const when = value => <time dateTime={value}>{new Date(value).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</time>;
  return <div className="text-[10px] text-muted-foreground">
    Cadence checked {when(reading.evaluatedAt)}.
    {reading.rechecked && ' Rechecked against current work.'}
    {Date.parse(reading.nextEvaluationAt) > Date.now() && <> Next check expected {when(reading.nextEvaluationAt)}.</>}
  </div>;
}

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
          <button type="button" className={BTN} onClick={() => onChoose(e)} data-testid={`launch-choose-${e.id}`}>{e.retry ? 'Try again' : 'Choose'}</button>
        ) : null}
      </div>
      {e.retry ? <div className="text-[10px] text-muted-foreground" data-testid={`launch-retry-${e.id}`}>{lastTry(e.retry)}</div> : null}
      <CadenceTime reading={e.cadence} />
      {e.hold?.line ? (
        <div className={holdClass(e.hold)} data-testid={`launch-hold-${e.id}`}>{e.hold.line}</div>
      ) : null}
      {!e.launchable && e.why ? <div className="text-[10px] text-muted-foreground" data-testid={`launch-why-${e.id}`}>{e.why}</div> : null}
    </li>
  );
}

function PickView({ list, onChoose, recovery }) {
  const [showOther, setShowOther] = useState(false);
  if (!list) return <div className="text-[10px] text-muted-foreground" data-testid="launch-units-loading">Reading the launch list…</div>;
  if (list.error) {
    return <div className="text-[10px] text-destructive break-words" role="alert" data-testid="launch-units-error">{notLoadedWords('Cannot list launchable work.', list.error)} Nothing to launch here.</div>;
  }
  const { launchable, other } = groupEntries((list.entries ?? []).map(e => e.launchable && recovery.held(e.id, e.retry)
    ? { ...e, launchable:false, why:'Check the original request first.' } : e));
  const faults = Object.entries(list.sources ?? {}).filter(([, v]) => typeof v === 'string' && v !== 'ok');
  return (
    <div className="space-y-1.5" data-testid="launch-units-list">
      {list.readOnly || faults.length ? (
        <div className="text-[10px] text-destructive break-words" role="alert" data-testid="launch-units-readonly">
          {list.readOnly ? 'Read-only: ' : ''}{faults.map(([k, v]) => whyWords(v) || `${k}: ${v}`).join('; ')}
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
        <div className="text-[10px] text-destructive break-words" role="alert" data-testid="launch-plan-error">{plan.error}</div>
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
      {plan.words?.retry ? <div className="text-[10px] text-foreground" data-testid="launch-confirm-retry">{lastTry(plan.words.retry)} {plan.words.retry.end === 'refused' ? 'This start needs its own approval.' : 'The new try is a job of its own. The old one and its report stay.'}</div> : null}
      <LaunchReview words={plan.words} />
      {plan.request && <div className="text-xs break-all">Request {plan.request}</div>}
      <CadenceTime reading={plan.entry?.cadence ?? entry.cadence} />
      {entry.hold?.line ? <div className={holdClass(entry.hold)}>{entry.hold.line}</div> : null}
      <div className="text-[10px] text-muted-foreground">The launcher applies every gate (Cadence list, wave cap and overlap, seat, day budget). If one refuses, you will see its own words.</div>
      <div className="flex justify-end gap-1.5">
        <button type="button" className={BTN} onClick={onBack} disabled={busy} data-testid="launch-back">Back</button>
        <button type="button" className={PRIMARY} onClick={onLaunch} disabled={busy} data-testid="launch-confirm-go">{busy ? 'Launching…' : entry.retry ? 'Try again' : entry.kind === 'wave' ? 'Launch this wave step' : 'Launch this unit'}</button>
      </div>
    </div>
  );
}

function ResultView({ entry, result, checked, onBack, onClose, onLink }) {
  const [live, setLive] = useState(false);
  if (result.ok) {
    const receipt = {...result,state:'accepted',job:result.job.label,mark:result.job.mark};
    const details = checked && (result.planLinkPending || result.jobResult || result.jobResultUnavailable);
    return (
      <div className="space-y-1.5" data-testid="launch-result-ok">
        <div className="text-[11px] text-foreground">Launcher accepted <span className="font-mono">{result.job.label}</span></div>
        <div className="text-[10px] text-muted-foreground">{[result.job.session && `session ${result.job.session}`, result.job.account && `on ${result.job.account}`].filter(Boolean).join(' · ')}</div>
        {result.job.briefSha256 && <p className="text-xs break-all">Brief verified · <code>{result.job.briefSha256}</code></p>}
        {result.job.mark && <p className="text-xs break-all">Launch mark · {result.job.mark}</p>}
        {details ? <>
          <p role="status"><VerifiedWorker workspace={result.workspace} receipt={receipt} /></p>
          <OriginalExecutorCheck workspace={result.workspace} receipt={receipt} onAnswer={onLink} />
        </> : <p className="text-[11px] text-muted-foreground">{checked
          ? 'Original worker verified for this checked start. That does not show its current progress.'
          : 'The exact execution attempt is still unverified. The unit record can include other attempts.'}</p>}
        {checked && <StartDetails workspace={result.workspace} receipt={receipt} />}
        <button type="button" className={BTN} onClick={() => setLive(!live)} aria-expanded={live} data-testid="launch-live-toggle">{live ? 'Hide' : 'Show'} unit record</button>
        {live ? <div className="max-h-64 overflow-y-auto"><UnitRecord id={entry.id} /></div> : null}
        <div className="flex justify-end"><button type="button" className={BTN} onClick={onClose} data-testid="launch-close">Close</button></div>
      </div>
    );
  }
  return (
    <div className="space-y-1.5" data-testid="launch-result-refused">
      <div className={LABEL}>{result.refusal ? 'The launcher refused' : result.notSubmitted ? 'Not submitted' : 'Check the original request'}</div>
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
  const workspace = getWorkspaceId();
  return <FiledWork key={workspace} workspace={workspace} api={api} onClose={onClose} />;
}

function FiledWork({workspace, api, onClose}) {
  const recovery = useLaunchRecovery(workspace);
  const [list, setList] = useState(null);
  const [refresh, reload] = useState(0);
  const reread = () => { setList(null); reload(n => n + 1); };
  const [entry, setEntry] = useState(null);
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    let live = true;
    api.fetchLaunchables().then((l) => { if (live) setList(l); });
    return () => { live = false; };
  }, [api, workspace, refresh]);

  const choose = async (e) => { setEntry(e); setPlan(null); setResult(null); setPlan(await api.fetchPlan(e)); };
  const back = () => { setEntry(null); setPlan(null); setResult(null); };
  useEscapeBack(Boolean(entry), () => { if (!busy) back(); });
  const launch = async () => {
    if (busy || !plan?.planHash || recovery.held(entry.id, entry.retry)) return;
    if (plan.workspace && (plan.workspace !== getWorkspaceId() || plan.entry?.id !== entry.id)) {
      setPlan({error:'Workspace or unit changed. Choose the unit again.'});
      return;
    }
    setBusy(true);
    const item = recovery.remember({ request:plan.request, feature:plan.feature, unit:entry.id, expires:plan.expires, reviewedStart:Boolean(plan.words?.capacity) });
    let outcome;
    try { outcome = await api.launchPlanned(entry, plan.planHash); }
    catch { outcome = { error:'No launch response received.' }; }
    if (plan.words?.capacity && (outcome?.ok || outcome?.refusal) &&
        (getWorkspaceId() !== plan.workspace || !pickerResult(outcome, plan))) {
      outcome = { error: 'The answer does not confirm this start. Check the original request before trying again.' };
    }
    if (item) {
      if (outcome.ok || outcome.refusal || outcome.notSubmitted) recovery.clear(item);
      else recovery.check(item);
    }
    if (!outcome.refusal && !outcome.notSubmitted) reread();
    setResult(outcome);
    setBusy(false);
  };

  return <>
    <LaunchRecovery recovery={recovery} onDismiss={reread} settled={list?.settled} outcomes={list?.outcomes} entries={list?.entries} />
    {!entry && workspace && <ReceiptFinder recovery={recovery} />}
    {result ? <ResultView entry={entry} result={result} checked={Boolean(plan?.words?.capacity)}
        onLink={answer => setResult(current => current?.request === result.request
          ? {...current,planLinkPending:answer.planLinkPending,jobResult:answer.jobResult,jobResultUnavailable:answer.jobResultUnavailable} : current)} onBack={back} onClose={() => onClose?.()} />
      : entry ? <ConfirmView entry={entry} plan={plan} busy={busy} onLaunch={launch} onBack={back} />
        : <><StartedJobs onStopped={reread} /><PickView list={list} onChoose={choose} recovery={recovery} /></>}
  </>;
}
