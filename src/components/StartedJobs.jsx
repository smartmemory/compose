import React, { useCallback, useEffect, useState } from 'react';
import { fetchStartedJobs, sayNotRunning, stopStarted } from '../lib/launchScope.js';
import { refreshFleet } from '../lib/fleetPoller.js';
import { useEscapeBack } from '../lib/useEscapeBack.js';
import { refreshUnitIndex } from '../lib/useUnitIndex.js';

/**
 * StartedJobs — the jobs started through "Start a filed unit" and the one way to stop them from the page (A08-G1).
 * `StopStart` is the button with its question and its answer; `StartedJobs` lists the jobs that run or came to an end in the last day.
 * The page names a start, never a process: the server finds the job, and the launcher stops exactly that one.
 */
const POLL_MS = 30_000;
const DAY_MS = 86_400_000;
const BTN = 'text-[10px] px-2 py-1 rounded border border-border text-foreground hover:bg-muted/50 disabled:opacity-50';
const DANGER = 'text-[10px] px-2 py-1 rounded border border-destructive text-destructive hover:bg-destructive/10 disabled:opacity-50';
const END_WORDS = { stopped: 'stopped by a person', failed: 'ended with an error', ended: 'ended', 'never started': 'never started',
  'given up': 'given up, somebody said that it does not run' };

export function StopStart({ request, unit, onStopped, stop = stopStarted }) {
  const [asking, ask] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(null);
  useEscapeBack(asking, () => { if (!busy) ask(false); }); // as "Let it run"
  const go = async () => {
    setBusy(true);
    const got = await stop(request);
    setAnswer(got); setBusy(false); ask(false);
    if (got.error) return;
    refreshUnitIndex(Date.now()); refreshFleet(); // Flow, Board and Fleet read again now, not at their next turn
    onStopped?.(got);
  };
  if (answer && !answer.error) return <p role="status" className="text-xs">{answer.message}</p>;
  return (
    <div className="text-xs">
      {answer?.error && <p role="alert" className="text-destructive">{answer.error}</p>}
      {asking ? (
        <div role="group" aria-label={`Stop ${unit}`}>
          <p>Stop the job of {unit}? It ends now. What it has written so far stays, and the unit can be started again (a step of a wave must be given back in the terminal first: the command is shown after the stop). No other job is touched.</p>
          <div className="flex gap-1.5 mt-1">
            <button type="button" className={BTN} disabled={busy} onClick={() => ask(false)}>Let it run</button>
            <button type="button" className={DANGER} disabled={busy} onClick={go}>{busy ? 'Stopping…' : `Stop ${unit}`}</button>
          </div>
        </div>
      ) : <button type="button" className={BTN} aria-label={`Stop ${unit}…`} onClick={() => { setAnswer(null); ask(true); }}>Stop…</button>}
    </div>
  );
}

/** The way on from a start nobody can tell anything about: a person looks, says that it does not run, and the unit can be tried again. */
export function NotRunning({ request, unit, onSaid, say = sayNotRunning }) {
  const [asking, ask] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(null);
  useEscapeBack(asking, () => { if (!busy) ask(false); });
  const go = async () => {
    setBusy(true);
    const got = await say(request);
    setAnswer(got); setBusy(false); ask(false);
    if (!got.error) onSaid?.(got);
  };
  if (answer && !answer.error) return <p role="status" className="text-xs">{answer.message}</p>;
  return (
    <div className="text-xs">
      {answer?.error && <p role="alert" className="text-destructive">{answer.error}</p>}
      {asking ? (
        <div role="group" aria-label={`${unit} does not run`}>
          <p>Compose finds no job of this start on this computer, but the launcher may have made one. Look for {unit} in Fleet first. If it runs after all, a new try would do the same work twice. Nothing is started now.</p>
          <div className="flex gap-1.5 mt-1">
            <button type="button" className={BTN} disabled={busy} onClick={() => ask(false)}>Back</button>
            <button type="button" className={BTN} disabled={busy} onClick={go}>It does not run</button>
          </div>
        </div>
      ) : <button type="button" className={BTN} aria-label={`${unit} does not run…`} onClick={() => { setAnswer(null); ask(true); }}>It does not run…</button>}
    </div>
  );
}

const time = (at) => new Date(at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

export default function StartedJobs({ load = fetchStartedJobs, stop = stopStarted, onStopped }) {
  const [jobs, setJobs] = useState(null);
  const read = useCallback(async () => { const got = await load(); if (got) setJobs(got); }, [load]);
  useEffect(() => {
    read();
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') read(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [read]);
  const shown = (jobs ?? []).filter((j) => j.state !== 'gone' || Date.now() - Date.parse(j.at) < DAY_MS);
  if (!shown.length) return null;
  return (
    <section aria-label="Jobs started here" data-testid="started-jobs" className="rounded border border-border p-2 space-y-1.5">
      <h3 className="text-xs font-medium">Jobs started here</h3>
      <ul className="space-y-1.5">
        {shown.map((j) => (
          <li key={j.request} data-unit={j.unit} data-state={j.end ?? j.state} className="flex flex-wrap items-center gap-2 text-xs">
            <b>{j.unit}</b>
            <span className="text-muted-foreground">started {time(j.at)} · {j.state === 'running' ? 'running' : j.state === 'gone' ? END_WORDS[j.end] ?? 'does not run any more'
              : j.canGiveUp ? 'not known whether it runs: look for it in Fleet' : 'not known whether it runs: look at the job in the terminal where it was started'}</span>
            {j.left && <p className="basis-full">{j.left}</p>}
            {j.canGiveUp && <NotRunning request={j.request} unit={j.unit} onSaid={() => { read(); onStopped?.(); }} />}
            {j.state === 'running' && <StopStart request={j.request} unit={j.unit} stop={stop} onStopped={() => { read(); onStopped?.(); }} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
