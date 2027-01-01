import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CircleCheck, Clock3, MessageCircleQuestion } from 'lucide-react';
import { activeForUnit, decisionSearch, requestKey, taskAt, taskDecision } from '../../lib/decision-place.js';
import { stripTag } from '../../lib/owner-queue-class.js';
import { useSendingAnswer } from '../components/cockpit/notify/useNotifyState.js';
import { displayAnswer, readReceipt } from './decisionReceipt.js';
import { stamp, statuses } from './model.js';
import { questionImpacts } from './monitor/impact.js';
import { ImpactSummary } from './monitor/RecordImpact.jsx';
import './task-decision.css';

const names = row => stripTag(row.title);
const forStep = (row, e, p) => row.effort === e.id && row.step === p.id && row.unit === p.unit;
const answered = r => r?.status === 'closed' && r.outcome === 'answered' && r.answered;

// A quick inspection opens the task. A question goes straight to the
// existing Decisions form, with the same identifiers as the task drawer.
function QuestionLink({ row, p, workspaceId, decide }) {
  const label = names(row).split('\n')[0] || 'Open question';
  if (!workspaceId || !decide || !row.src || !row.id || !row.version) return <span>{label}</span>;
  const href = decisionSearch('?view=first&tab=review', taskDecision(workspaceId, row, p));
  return <a href={href} data-focus={'question-' + requestKey(row)} onClick={event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    decide(row, p);
  }}>
    <span>{label}</span><ArrowRight aria-hidden="true" />
  </a>;
}

function WaitingTask({ task, open, workspaceId, decide, impact }) {
  const { e, p, questions } = task;
  const context = [e.name !== p.name && e.name, p.unit, p.recorded && 'Attempt ' + p.recorded.number].filter(Boolean);
  const link = row => <QuestionLink key={requestKey(row)} {...{ row, p, workspaceId, decide }} />;
  return <div className="waiting-task">
    <button type="button" data-focus={'blocked-' + p.id} onClick={() => open(p, e)}>
      <span><strong>{p.name}</strong><small>{context.join(' · ')}</small></span>
      <span className="task-hint">View task</span>
    </button>
    <div className="waiting-questions">
      {impact && <ImpactSummary paths={impact} />}
      {questions.slice(0, 2).map(link)}
      {questions.length > 2 && <details>
        <summary>{questions.length - 2} more {questions.length === 3 ? 'question' : 'questions'}</summary>
        {questions.slice(2).map(link)}
      </details>}
    </div>
  </div>;
}

export function BlockedTasks({ data, open, area, openQuestion, workspaceId, decide, error, read, roadmap }) {
  const impacts = useMemo(() => !error && questionImpacts(read, roadmap, data, workspaceId),
    [read, roadmap, data, workspaceId, error]);
  if (data.workElsewhere) return null;
  const unbound = (data.asks ?? []).filter(row => row.matchCount > 1 && (!area ||
    data.efforts.some(e => e.area === area && e.pieces.some(p => activeForUnit(p, row.unit)))));
  const tasks = new Map();
  const efforts = new Map(data.efforts.map(item => [item.id, item]));
  for (const row of data.asks ?? []) {
    if (!row.step || !row.unit || row.matchCount > 1) continue;
    const e = efforts.get(row.effort);
    const p = e?.pieces.find(item => forStep(row, e, item));
    if (!p || (area && area !== e.area) || !activeForUnit(p, row.unit)) continue;
    const key = JSON.stringify([e.id, p.id, p.unit]);
    if (!tasks.has(key)) tasks.set(key, { key, p, e, questions: [] });
    tasks.get(key).questions.push(row);
  }
  if (!tasks.size && !unbound.length) return null;
  // A task outside the work-area filter can still share the same unit.
  // Only offer a shortcut when this reading pins exactly one active step.
  const active = new Map();
  if (!error && !data.asksUnread && !data.effortsUnread) {
    for (const e of data.efforts) for (const p of e.pieces) {
      if (activeForUnit(p, p.unit)) active.set(p.unit, (active.get(p.unit) ?? 0) + 1);
    }
  }
  return <>
    {tasks.size > 0 && <section className="decision-holds" aria-label="Tasks waiting on a decision">
      <h2><MessageCircleQuestion /> Waiting on a decision <span>{tasks.size} {tasks.size === 1 ? 'task' : 'tasks'}</span></h2>
      <div className="decision-hold-list">
        {[...tasks.values()].map(task => {
          const unique = active.get(task.p.unit) === 1;
          return <WaitingTask key={task.key} {...{ task, open, workspaceId }}
            impact={unique && impacts && impacts.get(task.p)} decide={unique ? decide : null} />;
        })}
      </div>
    </section>}
    {unbound.length > 0 && <section className="decision-holds" aria-label="Questions without a unique task">
      <h2><MessageCircleQuestion /> Which task is waiting? <span>{unbound.length}</span></h2>
      <div className="decision-hold-list">
        {unbound.map(row => (
          <button key={requestKey(row)} type="button" onClick={() => openQuestion(row)}>
            <span><strong>{row.unit}</strong><small>{row.matchCount} matching tasks · No specific attempt is linked</small></span>
            <span>{names(row)}<small>Open in Decisions</small></span><ArrowRight />
          </button>
        ))}
      </div>
    </section>}
  </>;
}

export function TaskQuestions({ e, p, data, decide, openQuestion, decision, workspaceId, error, refresh }) {
  const questions = (data.asks ?? []).filter(row => forStep(row, e, p));
  const possible = (data.asks ?? []).filter(row => row.matchCount > 1 && activeForUnit(p, row.unit));
  const selected = decision?.step === p.id && decision.effort === e.id;
  const task = selected && taskAt(data, decision, workspaceId);
  if (data.workElsewhere || (!questions.length && !possible.length && !selected)) return null;
  return (
    <div className="task-questions">
      {selected && (task ?
        <DecisionResult key={requestKey(decision)} {...{ decision, data, p, questions, refresh, error }} /> :
        <p role="alert">The selected task or attempt has changed. Its earlier decision cannot be applied here.</p>)}
      {possible.length > 0 && <p className="caution">{p.decisionNote} No specific attempt is linked.</p>}
      {[...possible, ...questions].map(row => (
        <button type="button" className="decision-open" key={requestKey(row)}
          onClick={() => row.matchCount > 1 ? openQuestion(row) : decide(row, p)}>
          <span>{names(row)}<small>Open in Decisions</small></span><ArrowRight />
        </button>
      ))}
    </div>
  );
}

// A recorded answer and a fresh task state are separate facts. Never infer a
// successful build, release or cleared prerequisite from the absence of a row.
function DecisionResult({ decision, data, p, questions, refresh, error }) {
  const [receipt, setReceipt] = useState(null);
  const [fault, setFault] = useState('');
  const [attempt, retry] = useState(0);
  const result = useRef(null);
  const key = requestKey(decision);
  const old = questions.some(row => requestKey(row) === key);
  const sending = useSendingAnswer(decision);
  useEffect(() => {
    if (decision.src !== 'owner-queue' || !decision.version || sending) return;
    const controller = new AbortController();
    setFault('');
    setReceipt(null);
    readReceipt(decision, controller.signal).then(row => {
      if (!controller.signal.aborted) setReceipt(row);
    }).catch(err => { if (!controller.signal.aborted) setFault(err.message); });
    return () => controller.abort();
  }, [decision, attempt, sending, old]);
  useEffect(() => { result.current?.focus({ preventScroll: true }); }, [key]);
  if (decision.src !== 'owner-queue' || !decision.version) return null;
  const partial = error || data.asksUnread || data.effortsUnread || data.missing.includes('stratum');
  const active = data.efforts.flatMap(item => item.pieces).filter(step => activeForUnit(step, p.unit));
  const ambiguous = active.length > 1 || (active.length === 1 && active[0].id !== p.id);
  const remaining = questions.filter(row => requestKey(row) !== key);
  const state = statuses[p.state];
  return (
    <section className="decision-result" data-answered={!!answered(receipt)} aria-label="Decision outcome" tabIndex={-1} ref={result}>
      {sending ? <p role="status">Sending your answer…</p> : fault ? <p role="alert">{fault}</p> : !receipt ? <p role="status">Checking the answer…</p> :
        answered(receipt) ? <>
          <strong><CircleCheck /> Decision recorded</strong>
          <p>{stripTag(receipt.asked).split('\n')[0]}</p>
          <b>{displayAnswer(receipt.answered)}</b>
          {receipt.closed_ts && <small>{stamp(new Date(receipt.closed_ts * 1000))}</small>}
          {partial || old || ambiguous ? <p>Task status unverified. Refresh to check the remaining blockers.</p> : <>
            <p>This question no longer blocks <b>{p.unit}</b>.</p>
            <p>{remaining.length ? remaining.length + ' other question' + (remaining.length === 1 ? '' : 's') + ' still waiting.' :
              'No other recorded questions for this task.'} Task status · {state}</p>
            {p.state === 'held' && <small>Work is still held. See the reason below.</small>}
            {p.state === 'next' && <small>This reply did not start the task.</small>}
          </>}
        </> : <p>{receipt.status === 'open' ? 'This question is still open.' : 'The request closed without a confirmed answer.'}</p>}
      {(fault || partial || ambiguous || (old && answered(receipt))) &&
        <button type="button" onClick={() => { refresh?.(); retry(n => n + 1); }}>Check again</button>}
    </section>
  );
}

export function DecisionOrigin({ decision, data, workspaceId, back }) {
  const task = taskAt(data, decision, workspaceId);
  if (!task) return <p className="caution" role="alert">The original task or attempt is unavailable in this project. No replacement was selected.</p>;
  const { p } = task;
  return (
    <div className="decision-origin">
      <button type="button" onClick={back}><ArrowLeft /> Return to task</button>
      <strong>{p.name}</strong>
      <span>{p.unit}</span>
      {p.recorded && <span><Clock3 /> Attempt {p.recorded.number}</span>}
    </div>
  );
}
