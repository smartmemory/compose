import React, { useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { matches, statuses } from './model.js';
import { heldPieces } from './Alerts.jsx';

export const HELD_STEPS = 'Held steps';

// A step ID can outlive a retry. An open workflow detail must not
// silently switch to the next attempt or another project on a refresh.
function identity(e, p, workspaceId) {
  return JSON.stringify([workspaceId, e.id, p.id, p.unit, p.workflow?.run, p.workflow?.step,
    p.recorded?.run, p.recorded?.step, p.recorded?.number, p.recorded?.at]);
}

// Only an identified workflow has an attempt to pin. Ordinary effort
// details keep their live behavior as the reading changes.
export function taskSelection({ e, p }, workspaceId) {
  return { kind: 'Step', p, e, ...((p.workflow || p.recorded) && { taskKey: identity(e, p, workspaceId) }) };
}

export function heldSelection({ e, p }, workspaceId) {
  return { kind: 'Step', p, e, heldKey: identity(e, p, workspaceId) };
}

// The filter and scroll position stay in this window. A new visit from a
// bookmark still uses the verified task link, never a previous search.
export function heldOrigin(stack, decision) {
  const step = stack.at(-1);
  if (!step?.heldKey) return null;
  return { decision, key: step.heldKey, list: stack.at(-2)?.kind === HELD_STEPS,
    query: step.query, scroll: step.back?.scroll };
}

export function restoreHeld(origin, decision, task, workspaceId, root) {
  if (!origin || origin.decision !== decision) return null;
  const step = heldSelection(task, workspaceId);
  if (step.heldKey !== origin.key) return null;
  const opener = root.querySelector('button[data-testid="overview-held-steps"]') ??
    root.querySelector('[data-testid="monitor-personal"]');
  const back = { opener, scroll: 0 };
  if (!origin.list) return [{ ...step, back }];
  return [
    { kind: HELD_STEPS, query: origin.query, back },
    { ...step, query: origin.query, back: { scroll: origin.scroll, heldKey: origin.key } },
  ];
}

export function currentSelection(layer, data, workspaceId) {
  const efforts = data.efforts.filter(e => e.id === layer.e.id);
  const e = efforts.length === 1 ? efforts[0] : null;
  const steps = e?.pieces.filter(p => p.id === layer.p.id) ?? [];
  if (steps.length !== 1 || identity(e, steps[0], workspaceId) !== (layer.heldKey ?? layer.taskKey)) {
    return { kind: 'Missing held step' };
  }
  return { ...layer, e, p: steps[0] };
}

export function HeldStepCount({ data, show, workspaceId }) {
  const rows = heldPieces(data.efforts);
  const n = rows.length;
  const label = data.heldUnread && !n ? 'Held steps unknown' : n + ' held ' + (n === 1 ? 'step' : 'steps');
  if (!n || !show) return <span className="number" data-testid="overview-held-steps">{label}</span>;
  return <button type="button" className="held-step-count" data-testid="overview-held-steps" aria-haspopup="dialog"
    onClick={event => {
      event.currentTarget.focus({ preventScroll: true });
      show(n === 1 ? heldSelection(rows[0], workspaceId) : { kind: HELD_STEPS });
    }}>
    {label}<ChevronRight aria-hidden="true" />
  </button>;
}

export function HeldStepContext({ p, e, data, error }) {
  return <>
    <p className="muted">{e.name}{e.state !== p.state && ' · ' + statuses[e.state]}</p>
    {error ? <p className="caution" role="status">Last known step. Refresh Monitor to check its current state.</p> :
      p.state !== 'held' && <p role="status">Updated since opening. Current step status · {statuses[p.state]}</p>}
    {data.heldUnread && <p className="caution">Only some work records could be read.</p>}
  </>;
}

function briefReason(p) {
  const line = p.text?.startsWith(p.name + ': ') ? p.text.slice(p.name.length + 2) : p.text;
  return line?.replace(/^held, (.)/, (_, letter) => letter.toUpperCase()) || p.decisionNote || 'Reason unavailable';
}

export function HeldSteps({ data, show, error, workspaceId, initialQuery = '' }) {
  const [query, setQuery] = useState(initialQuery);
  const rows = heldPieces(data.efforts);
  const visible = rows.filter(({ e, p }) => matches(query, e.name, e.id, p.name, p.id, p.unit, p.text,
    p.decisionNote, p.recorded?.run));
  return <section className="held-step-list" aria-label="Steps across efforts">
    <p className="muted">Held steps across this project. Requests to you are under Decisions.</p>
    {error && <p className="caution" role="status">Last known steps. Refresh Monitor to check their current state.</p>}
    {data.heldUnread && <p className="caution">Only some work records could be read.</p>}
    <label className="field"><Search aria-hidden="true" />
      <input type="search" value={query} aria-label="Find a held step" placeholder="Find a step, effort or reason"
        onChange={event => setQuery(event.target.value)} />
    </label>
    <p className="muted" role="status">{visible.length} of {rows.length} held {rows.length === 1 ? 'step' : 'steps'}</p>
    {visible.map(({ e, p }) => {
      const layer = heldSelection({ e, p }, workspaceId);
      const context = [e.name, p.unit, p.recorded && 'Attempt ' + p.recorded.number].filter(Boolean);
      return <button key={layer.heldKey} data-held-key={layer.heldKey} type="button" className="itemLine" onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        show({ ...layer, query });
      }}>
        <strong>{p.name}</strong>
        <small>{context.join(' · ')}</small>
        <span>{briefReason(p)}</span>
      </button>;
    })}
    {!visible.length && <p>{rows.length ? 'No matching steps.' : data.heldUnread ? 'Held steps are unknown, some records could not be read.' : 'No held steps in this reading.'}</p>}
  </section>;
}
