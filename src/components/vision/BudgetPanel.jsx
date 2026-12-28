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
import { LIMIT_REACHED } from '../../lib/pipeline-steps.js';
import { getWorkspaceId } from '../../lib/wsFetch.js';
import { useVisionStore } from './useVisionStore.js';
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
  if (ceiling) return `Set by ${ceiling.setBy} ${when(ceiling.setAt)}`;
  const last = changes[changes.length - 1];
  return last?.action === 'removed' ? `${dollars(last.usd)} removed by ${last.by} ${when(last.at)}` : null;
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
    <div className="flex flex-wrap items-baseline gap-x-3 px-2 py-1 rounded bg-muted/30">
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

/** The limit in the hand of a person. The version is the one they saw when they began. */
function LimitControls({ money, save }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const send = async (usd, revision) => {
    setBusy(true);
    const refused = await save({ usd, revision });
    setBusy(false);
    setProblem(refused);
    if (!refused) setDraft(null);
    else setDraft((now) => (now ? { ...now, revision: null } : now)); // what is set now is shown above, the next try is made on it
  };
  const submit = (event) => {
    event.preventDefault();
    const usd = amountOf(draft.text);
    if (usd === null) setProblem(AMOUNT_TEXT);
    else send(usd, draft.revision ?? money.revision);
  };
  return (
    <div className="mt-1.5 space-y-1">
      {draft ? (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-1.5">
          <Input autoFocus aria-label="Limit in dollars" inputMode="decimal" placeholder="25.00" value={draft.text} disabled={busy}
            onChange={(e) => { setProblem(null); setDraft({ ...draft, text: e.target.value }); }} className="h-8 w-28" />
          <Button type="submit" size="sm" disabled={busy}>Save limit</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setDraft(null); setProblem(null); }}>Cancel</Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" disabled={busy}
            onClick={() => { setProblem(null); setDraft({ text: money.ceiling ? String(money.ceiling.usd) : '', revision: money.revision }); }}>
            {money.ceiling ? 'Change limit' : 'Set a limit'}
          </Button>
          {money.ceiling && <Button size="sm" variant="ghost" disabled={busy} onClick={() => send(null, money.revision)}>Remove limit</Button>}
        </div>
      )}
      {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
    </div>
  );
}

/** A build that ended at the limit goes on from here once the limit no longer holds it. */
function GoOn({ featureCode, money }) {
  const build = useVisionStore((s) => s.activeBuild);
  const workspace = useVisionStore((s) => s.snapshotWorkspace);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  if (build?.featureCode !== featureCode || build.status !== LIMIT_REACHED || stopReason(money)) return null;
  const go = async () => {
    if ((getWorkspaceId() ?? null) !== (workspace ?? null)) { setProblem('Another project was opened. Nothing was started.'); return; }
    setBusy(true);
    setProblem(null);
    try {
      const answer = await startBuild({ featureCode, mode: build.mode || 'feature', expectedFlowId: build.flowId });
      if (answer?.ok === false) setProblem(answer.reason || answer.error || 'The build did not start.');
    } catch (e) { setProblem(e.message); }
    setBusy(false);
  };
  return (
    <div className="mt-1.5 space-y-1">
      <p className="text-xs text-muted-foreground">The build of this feature stopped at the limit and can go on.</p>
      <Button size="sm" disabled={busy} onClick={go}>Go on with the build</Button>
      {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
    </div>
  );
}

function Rounds({ budget }) {
  const kinds = [['review', 'Review'], ['coverage', 'Coverage']];
  const all = budget.feature_total.usedIterations;
  const limitOf = ({ maxTotal }) => (maxTotal == null ? null : `Ends at ${maxTotal}, counted over all rounds of this feature (${all} so far)`);
  return (
    <>
      <p className="mt-2 mb-1 text-[11px] text-muted-foreground">Rounds and time</p>
      <dl className="space-y-1">
        {kinds.map(([kind, label]) => (
          <Value key={kind} label={label} id={`budget-rounds-${kind}`} note={limitOf(budget.per_loop_type[kind])}>{roundsText(budget.per_loop_type[kind].rounds)}</Value>
        ))}
        <Value label="Time in rounds" id="budget-time">{timeText(budget.feature_total)}</Value>
      </dl>
    </>
  );
}

function Money({ money }) {
  const text = moneyText(money);
  return (
    <dl className="space-y-1">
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
  const { budget, error, save } = useFeatureBudget(featureCode);
  const root = useRef(null);
  useArrival(request, root, Boolean(budget || error));
  return (
    <section ref={root} tabIndex={-1} aria-label="Budget" data-testid="budget-panel" className="outline-none scroll-mt-2">
      {request && onBack && <Button size="sm" variant="outline" className="mb-2" data-testid="budget-back" onClick={onBack}>Back to where you were</Button>}
      <h3 className={HEADING}>Budget</h3>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {!budget && !error && <p className="text-xs text-muted-foreground">Reading the budget</p>}
      {budget && (
        <>
          <LimitWarning money={budget.money} />
          <Money money={budget.money} />
          <LimitControls money={budget.money} save={save} />
          <GoOn featureCode={featureCode} money={budget.money} />
          <Rounds budget={budget} />
          <p className="mt-1.5 text-[11px] text-muted-foreground">Only work that Compose ran itself is counted.</p>
        </>
      )}
    </section>
  );
}
