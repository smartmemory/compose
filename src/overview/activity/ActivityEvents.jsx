import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronRight, Clock3, ExternalLink } from 'lucide-react';
import { action } from '../activityModel.js';
import { stamp, shortTime, timeZone } from './Timeline.jsx';
import { HANDOFF, keyOf } from '../Handoffs.jsx';

export function Evidence({ row, inspect, transfer }) {
  if (!row) return <p className="muted">Select a recorded event to inspect its evidence.</p>;
  return <div className="activity-evidence">
    <div className="activity-line"><span className="activity-state" data-kind={row.kind}>{action[row.kind]}</span>
      <time dateTime={row.at}>{stamp(row.at)}</time></div>
    <strong>{row.work.work}</strong>
    <div className="activity-line">
      <span>{row.sender ? row.sender + ' → ' + row.recipient : row.actor}</span>
      <span>{row.work.project}</span>
    </div>
    {row.source === 'launch' && <div className="activity-line">
      {row.wave && <span>Wave {row.wave}</span>}
      <span>{row.lane ? 'Lane ' + row.lane : 'Lane unconfirmed'}</span>
    </div>}
    {row.source !== 'launch' && row.lane && <small>Lane {row.lane}</small>}
    {row.carried && <small>Already waiting at the start of this interval.</small>}
    {transfer && <div className="activity-steps">
      {['sent', 'delivered', 'accepted'].map(kind => <span key={kind} data-observed={!!transfer[kind]}>
        <b>{action[kind]}</b>{transfer[kind] ? shortTime(transfer[kind].at) : 'Unconfirmed'}</span>)}
    </div>}
    {row.kind === 'ended' && <small>The process ended. Landing is unconfirmed.</small>}
    <details><summary>Receipt and identity</summary><Coordinates row={row} /></details>
    <button className="activity-open" onClick={inspect} data-focus="flow-open-attempt">
      Inspect {counted(row).toLowerCase()} <ArrowUpRight />
    </button>
  </div>;
}

// A launch counts its own attempts. A handoff counts how often the work was handed over, which is not how often a workflow step ran.
const counted = row => (row.source === 'launch' ? 'Attempt ' : 'Handoff revision ') + row.attempt.revision;

function Coordinates({ row }) {
  const details = [
    ['Receipt', row.evidence], ['Event', row.id], ['Recorded', row.at], ['Workspace', row.work.workspace],
    ['Project', row.work.project], ['Wave', row.wave], ['Lane', row.lane ?? (row.source === 'launch' ? 'Unconfirmed' : null)],
    ['Feature', row.feature], ['Work', row.work.work], ['Session', row.session],
    [row.source === 'launch' ? 'Run' : 'Assignment', row.attempt.assignment], ['Step', row.step],
    [row.source === 'launch' ? 'Attempt' : 'Handoff revision', row.attempt.revision], ['Attempt ID', row.attempt.attempt],
    ['Retry', row.retry], ['Transfer', row.handoff], ['Previous attempt', row.previousAttempt?.attempt],
  ];
  return <dl>{details.filter(([, v]) => v != null).map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

// Name the last observed step. The absence of acceptance alone does not prove a missed deadline.
const waitingFor = { sent: 'Awaiting delivery', delivered: 'Awaiting acceptance', held: 'Held',
  queued: 'In queue', submitted: 'Awaiting verification' };

export function Waiting({ rows, chosen, choose }) {
  if (!rows.length) return null;
  return <section className="activity-transfers" aria-label="Waiting at this point">
    <h3>Waiting at this point</h3>
    {rows.map(row => <button key={row.id} onClick={() => choose(row.id)} aria-pressed={row.id === chosen?.id}>
      <span><strong>{row.work.work}</strong><small>{row.work.project} · {counted(row)}</small></span>
      <span data-kind={row.kind}>{waitingFor[row.kind]}<small>{row.recipient || row.actor}</small></span>
      <time dateTime={row.at}>{stamp(row.at)}</time>
    </button>)}
  </section>;
}

const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
function ReceiptTime({ index: { from, until }, row, icon }) {
  const first = new Date(from).toDateString();
  const showDay = until - from > 86_400_000 || first !== new Date(until - 1).toDateString() ||
    (row.carried && first !== new Date(row.at).toDateString());
  return <time dateTime={row.at}>{icon}{showDay && <small>{day.format(row.time)}</small>} {shortTime(row.at)}</time>;
}

// Window the visible list independently of map size. An older event can be
// inspected without changing which outcomes are visible at the playhead.
export function EventList({ index, events, chosen, choose }) {
  const [limit, show] = useState(20);
  const end = events.length;
  const visible = events.slice(-limit).reverse();
  return <div className="activity-log">
    <div className="activity-line"><strong>Events</strong><span>{end} shown through this point</span></div>
    <div className="activity-rows" aria-label="Recorded events" role="group">
      {visible.map(e => <button key={e.id} aria-pressed={chosen?.id === e.id} onClick={() => choose(e.id)}>
        <ReceiptTime index={index} row={e} />
        <span data-kind={e.kind}>{action[e.kind]}</span>
        <span>{e.work.work}<small>{e.sender ? e.sender + ' → ' + e.recipient : e.actor}</small></span>
        <ChevronRight />
      </button>)}
      {end > limit && <button className="activity-more" onClick={() => show(n => n + 30)}><ChevronDown /> Show earlier events</button>}
      {!end && <small>No matching event through this point.</small>}
    </div>
  </div>;
}

export function AttemptLane({ row, index, position, close, show, handoffs }) {
  const back = useRef(null);
  useEffect(() => { back.current?.focus(); }, []);
  if (!row) return <p className="caution">This attempt is unavailable. <button onClick={close}>Back to Activity</button></p>;
  const records = index.attempts.get(row.key).filter(e => e.position <= position);
  const current = row.source === 'assignment' && handoffs?.items.find(item =>
    keyOf(item) === keyOf({ subject: row.work, attempt: row.attempt }));
  return <section className="activity-attempt" aria-label="Recorded attempt">
    <div className="activity-line">
      <button ref={back} onClick={close}><ArrowLeft /> Back to Activity</button>
      <span>Through {stamp(index.events[position].at)} · {timeZone}</span>
    </div>
    <h2>{row.work.work} · {counted(row)}</h2>
    <span>{row.work.project} / {row.attempt.assignment}{row.step && ' / ' + row.step}</span>
    <div className="activity-attempt-grid">
      <ol>
        {records.map(e => <li key={e.id} data-kind={e.kind}>
          <ReceiptTime index={index} row={e} icon={<Clock3 />} />
          <strong>{action[e.kind]}{e.carried && ' · carried'}</strong>
          <span>{e.sender ? e.sender + ' → ' + e.recipient : e.actor}</span>
          <small>Receipt · {e.evidence}</small>
          {e.previousAttempt && <small>Earlier attempt · {e.previousAttempt.attempt}</small>}
        </li>)}
      </ol>
      <div>
        <h3>Selected evidence</h3>
        <Coordinates row={row} />
        {current && <button onClick={() => show({ kind: HANDOFF, id: keyOf(current) })}>
          Current handoff in Monitor <ExternalLink />
        </button>}
      </div>
    </div>
  </section>;
}
