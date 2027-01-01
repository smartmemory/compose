/**
 * BudgetPanel.jsx: the budget of one feature in its detail panel.
 *
 * Measured spend, the limit a person set and the calls without a price stand as three separate values. Rounds and time stay
 * beside them, apart from money. The words come from lib/budget-words.js, the same as in the build.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button.jsx';
import { Input } from '@/components/ui/input.jsx';
import { dollars, moneyText, reachedText, stopReason, unsureText } from '../../../lib/budget-words.js';
import { startBuild } from '../../lib/startBuild.js';
import { useStartReceipts } from '../../lib/startReceipts.js';
import { LIMIT_REACHED } from '../../lib/pipeline-steps.js';
import { getWorkspaceId } from '../../lib/wsFetch.js';
import { useVisionStore } from './useVisionStore.js';
import { BudgetProgress } from './BudgetProgress.jsx';
import './budget-panel.css';
import useFeatureBudget from './useFeatureBudget.js';

// ── 1. Words ─────────────────────────────────────────────────────────────────

const HEADING = 'text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1.5';
const AMOUNT_TEXT = 'Enter an amount in dollars, like 25 or 7.50.';
const AT_LIMIT = { warn: 'Warn, and work goes on', stop: 'Stop, no new step starts' };

const when = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? 'at an unknown time' : 'on ' + date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/** Who set the limit and when. Without a limit: who took the last one away. */
export function limitNote({ ceiling, changes }) {
  const author = name => name && name !== 'unknown' ? ' by ' + name : '';
  if (ceiling) return `Set${author(ceiling.setBy)} ${when(ceiling.setAt)}`;
  const last = changes[changes.length - 1];
  return last?.action === 'removed' ? `${dollars(last.usd)} removed${author(last.by)} ${when(last.at)}` : null;
}

export function roundsText({ used, state }) {
  if (state === 'unknown') return 'unknown';
  const rounds = `${used} ${used === 1 ? 'round' : 'rounds'}`;
  return state === 'at_least' ? `at least ${rounds}` : rounds;
}

/** The time of the rounds. Rounds without a time are unknown, not 0. */
export function timeText({ usedIterations, totalTimeMs }) {
  if (!totalTimeMs) return usedIterations ? 'unknown' : 'nothing measured yet';
  if (totalTimeMs < 60_000) return `${Math.max(1, Math.round(totalTimeMs / 1000))} s`;
  const minutes = Math.round(totalTimeMs / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The typed amount as a number, or null. A comma is read as the decimal point when it can be nothing else. */
export function amountOf(typed) {
  const text = typed.trim().replace(/^\$\s*/, '');
  return /^\d+([.,]\d{1,2})?$/.test(text) && Number(text.replace(',', '.')) > 0 ? Number(text.replace(',', '.')) : null;
}

function gapsText({ buildsWithoutCalls: builds, damagedLines, estimatedCalls }) {
  return [
    builds ? `${builds} earlier ${builds === 1 ? 'build' : 'builds'} left no record of what was spent.` : null,
    damagedLines ? 'Part of the record cannot be read.' : null,
    estimatedCalls ? `The price of ${estimatedCalls} ${estimatedCalls === 1 ? 'call' : 'calls'} is an estimate.` : null,
  ].filter(Boolean).join(' ');
}

// ── 2. Parts ─────────────────────────────────────────────────────────────────

function Value({ label, id, note, children }) {
  return (
    <div className="budget-row">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="ml-auto text-xs text-foreground font-medium text-right break-words min-w-0" data-testid={id}>{children}</dd>
      {note && <dd className="w-full text-[11px] text-muted-foreground break-words">{note}</dd>}
    </div>
  );
}

function LimitWarning({ money }) {
  const stop = stopReason(money);
  const reached = reachedText(money);
  const text = stop ?? (reached ? `${reached} Work goes on, because this project only warns.` : unsureText(money));
  if (!text) return null;
  const tone = stop ? 'border-destructive bg-destructive/10' : 'border-accent bg-accent/10';
  return <p role="status" data-testid="budget-warning" data-stops={Boolean(stop)} className={`mb-1.5 rounded border-l-2 px-2 py-1.5 text-xs text-foreground ${tone}`}>{text}</p>;
}

const sameAttempt = (a, b) => (a == null) === (b == null)
  && ['flowId', 'mode', 'startedAt', 'status'].every((key) => a?.[key] === b?.[key]);

/** Another build is there than when the person began to type. They look at it before the amount is saved. */
function ReviewBuild({ attempt, busy, problem, accept }) {
  return (
    <div className="basis-full">
      {!problem && <p role="status" className="text-xs">The build changed while you were editing. Review it before saving.</p>}
      <Button type="button" size="sm" disabled={busy} onClick={accept}>{attempt ? 'Use current build' : 'Review without a build'}</Button>
    </div>
  );
}

/** The limit in the hand of a person. The version is the one they saw when they began. */
function LimitControls({ money, attempt, save }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const changed = draft && !sameAttempt(draft.attempt, attempt);
  const send = async (usd, revision, expectedAttempt) => {
    setBusy(true);
    const refused = await save({ usd, revision, expectedAttempt });
    setBusy(false);
    setProblem(refused);
    if (!refused) setDraft(null);
    else setDraft((now) => (now ? { ...now, revision: null } : now)); // what is set now is shown above, the next try is made on it
  };
  const submit = (event) => {
    event.preventDefault();
    if (busy || changed) return;
    const usd = amountOf(draft.text);
    if (usd === null) setProblem(AMOUNT_TEXT);
    else send(usd, draft.revision ?? money.revision, draft.attempt);
  };
  return (
    <div className="mt-1.5 space-y-1">
      {draft ? (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-1.5">
          <Input autoFocus aria-label="Limit in dollars" inputMode="decimal" placeholder="25.00" value={draft.text} disabled={busy}
            onChange={(e) => { setProblem(null); setDraft({ ...draft, text: e.target.value }); }} className="h-8 w-28" />
          {changed ? (
            <ReviewBuild attempt={attempt} busy={busy} problem={problem}
              accept={() => { setProblem(null); setDraft({ ...draft, revision: money.revision, attempt }); }} />
          ) : <Button type="submit" size="sm" disabled={busy}>Save limit</Button>}
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setDraft(null); setProblem(null); }}>Cancel</Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" disabled={busy}
            onClick={() => { setProblem(null); setDraft({ text: money.ceiling ? String(money.ceiling.usd) : '', revision: money.revision, attempt }); }}>
            {money.ceiling ? 'Change limit' : 'Set a limit'}
          </Button>
          {money.ceiling && <Button size="sm" variant="ghost" disabled={busy} onClick={() => send(null, money.revision, attempt)}>Remove limit</Button>}
        </div>
      )}
      {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
    </div>
  );
}

/** A build that ended at the limit goes on from here once the limit no longer holds it. Only the run shown above is named. */
function GoOn({ featureCode, money, attempt, refresh }) {
  const workspace = useVisionStore((s) => s.snapshotWorkspace);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const { held: startPending } = useStartReceipts();
  // A new limit is not a receipt. Respect the same pending request across edits, reloads and other entry points.
  const pending = startPending({ featureCode, mode: attempt?.mode });
  const held = attempt?.status === LIMIT_REACHED && !stopReason(money);
  const identified = Boolean(attempt?.flowId) && ['feature', 'bug'].includes(attempt.mode);
  const go = async () => {
    if (pending || busy) return;
    if ((getWorkspaceId() ?? null) !== (workspace ?? null)) { setProblem('Another project was opened. Nothing was started.'); return; }
    setBusy(true);
    setProblem(null);
    try {
      const answer = await startBuild({ featureCode, mode: attempt.mode, expectedFlowId: attempt.flowId });
      if (answer?.ok === false) setProblem(answer.reason || answer.error || 'The build did not start.');
    } catch (e) {
      if (!e.lost) setProblem(e.message);
    }
    await refresh(); // the run as it is by now, before the button can be pressed again
    setBusy(false);
  };
  // A refusal still matters after refresh replaces the run in this panel.
  if (!held && !problem) return null;
  return (
    <div className="mt-1.5 space-y-1">
      {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
      {held && !identified && <p role="status" className="text-xs">The paused run cannot be identified for continuation. Check the build record.</p>}
      {held && pending && !busy && (
        <p role="alert" className="text-xs">An earlier start for {featureCode} is still being checked. See Earlier starts in Builds.</p>
      )}
      {held && identified && !pending && (
        <Button className="budget-continue" type="button" size="sm" disabled={busy} onClick={go}>Go on with the build</Button>
      )}
    </div>
  );
}

function Rounds({ budget }) {
  const kinds = [['review', 'Review'], ['coverage', 'Coverage']];
  const all = budget.feature_total.usedIterations;
  const limitOf = ({ maxTotal }) => maxTotal == null ? null : `Limit ${maxTotal} across all rounds`;
  return (
    <>
      <p className="budget-round-label text-xs">{all} total {all === 1 ? 'round' : 'rounds'} in this feature</p>
      <dl className="budget-rounds" aria-label="Rounds and time">
        {kinds.map(([kind, label]) => (
          <Value key={kind} label={label} id={`budget-rounds-${kind}`} note={limitOf(budget.per_loop_type[kind])}>{roundsText(budget.per_loop_type[kind].rounds)}</Value>
        ))}
        <Value label="Round time" id="budget-time">{timeText(budget.feature_total)}</Value>
      </dl>
    </>
  );
}

function Money({ money }) {
  const text = moneyText(money);
  return (
    <dl className="budget-totals">
      <Value label="Measured spend" id="budget-spend" note={gapsText(money.spend)}>{text.spend}</Value>
      <Value label="Limit" id="budget-limit" note={limitNote(money)}>{text.ceiling}</Value>
      <Value label="Calls without a price" id="budget-unpriced">{text.unpriced}</Value>
      <Value label="At the limit" id="budget-at-limit" note="Set for the whole project in Settings">{AT_LIMIT[money.atCeiling]}</Value>
    </dl>
  );
}

// ── 3. The panel ─────────────────────────────────────────────────────────────

/** Somebody came from a warning: the budget is brought into view once and takes the focus. */
function useArrival(request, root, ready) {
  const arrived = useRef(null);
  useEffect(() => {
    if (!request || !ready || arrived.current === request.requestedAt) return;
    arrived.current = request.requestedAt;
    root.current?.scrollIntoView?.({ block: 'start' });
    root.current?.focus?.({ preventScroll: true });
  }, [request, ready, root]);
}

/**
 * @param {{ featureCode: string, request?: {requestedAt: number}|null, onBack?: () => void }} props
 *   `request` is set when a warning led here, `onBack` then restores what was open before.
 */
export default function BudgetPanel({ featureCode, request = null, onBack }) {
  const { budget, error, save, refresh } = useFeatureBudget(featureCode);
  const root = useRef(null);
  useArrival(request, root, Boolean(budget || error));
  return (
    <section ref={root} tabIndex={-1} aria-label="Budget" data-testid="budget-panel" className="feature-budget outline-none">
      {request && onBack && <Button size="sm" variant="outline" className="mb-2" data-testid="budget-back" onClick={onBack}>Back to where you were</Button>}
      <h3 className={HEADING}>Budget <span>{featureCode}</span></h3>
      {error && <div className="flex flex-wrap gap-1.5"><p role="alert" className="text-xs text-destructive">{error}</p>
        <Button size="sm" variant="outline" onClick={refresh}>Retry</Button>
      </div>}
      {!budget && !error && <p className="text-xs text-muted-foreground">Reading the budget</p>}
      {budget && (
        <>
          <BudgetProgress money={budget.money} attempt={budget.attempt} />
          <LimitWarning money={budget.money} />
          <Money money={budget.money} />
          <LimitControls money={budget.money} attempt={budget.attempt} save={save} />
          <GoOn featureCode={featureCode} money={budget.money} attempt={budget.attempt} refresh={refresh} />
          <Rounds budget={budget} />
          <p className="mt-1.5 text-[11px] text-muted-foreground">Only work that Compose ran itself is counted.</p>
        </>
      )}
    </section>
  );
}
