// COMP-WORK-RECOVERY-1 · Read-only work assignments in Monitor. The drawer pins a scoped attempt, never a title.
import React, { useState } from 'react';
import { CheckCircle2, Circle, ChevronRight } from 'lucide-react';
import ExpandVisual from '../components/ExpandVisual.jsx';
import { ProgressNote } from './ProgressNote.jsx';
import { stamp } from './model.js';
import './handoffs.css';

export const HANDOFF = 'Work handoff';
const labels = {
  uncertain: 'Uncertain', held: 'Held', submitted: 'Awaiting verification', offered: 'Awaiting acceptance',
  accepted: 'Accepted', active: 'In progress', verified: 'Verified', retired: 'Retired',
};

// Show the earliest outstanding checks first, with finished work below open assignments.
export function Handoffs({ handoffs, show, page }) {
  const [expanded, expand] = useState(false);
  if (!handoffs?.items.length) return null;
  const items = [...handoffs.items].sort(byCheck);
  const compact = page === 'home' && items.length > 2;
  return (
    <section className="handoffs" aria-label="Work handoffs">
      <div className="sectionHead">
        <h2>Handoffs <span className="number">{items.length}</span></h2>
        <Freshness handoffs={handoffs} />
        {handoffs.checkFailed && <small className="held" role="status">A handoff check failed. Check the mailbox and server log.</small>}
        {handoffs.monitored === false && <small>Automatic checks are off for this workspace</small>}
        {compact && <button className="ghost" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? 'Show fewer' : 'Show all'}
        </button>}
      </div>
      {(compact && !expanded ? items.slice(0, 2) : items).map((item) => (
        <button key={keyOf(item)} className="handoffRow" onClick={() => show({ kind: HANDOFF, id: keyOf(item) })}>
          <span><strong>{item.title}</strong><small>{item.subject.project} · {item.subject.work}
            {item.participant && (item.permission === 'review' ? ' · For ' : ' · Worker ') + item.participant}</small></span>
          {item.executionHolds
            ? <span><Status item={item} /><small>{item.nextAction}</small></span>
            : <span><b>{item.responsible}</b> · {item.nextAction}</span>}
          <span>{item.executionHolds ? <b>{item.responsible} · {assignmentText(item)}</b> : <Status item={item} />}
            <small><Check item={item} /></small></span>
          <ChevronRight aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}

// Resolve against the latest reading so a scope change, supersession or access loss clears the open detail.
export function HandoffDetail({ handoffs, id }) {
  const matches = handoffs?.items.filter(x => keyOf(x) === id) ?? [];
  const item = matches.length === 1 ? matches[0] : null;
  if (!item) return <p role="status">This attempt is no longer current. Close to review the latest handoffs.</p>;
  const { subject, attempt, history } = item;
  const events = history.filter((e) => keyOf({ subject, attempt: e.attempt }) === id);
  // A look by Compose itself points at its own journal: that is no evidence from the work.
  const evidence = events.findLast((event) => event.evidence && !event.evidence.startsWith('work-journal:'))?.evidence;
  const previous = history.filter((e) => keyOf({ subject, attempt: e.attempt }) !== id);
  return (
    <article className="handoffDetail" data-visual="panel">
      <div className="pair">
        <Freshness handoffs={handoffs} />
        <ExpandVisual name="Handoff timeline" />
      </div>
      <h2>{item.title}</h2>
      <small>{subject.project} · {subject.work} · {attempt.attempt}</small>
      <div className="handoff-next">
        <Status item={item} />
        <span><strong>{item.responsible}</strong> · {item.nextAction}</span>
      </div>
      {item.executionHolds && <p>Assignment · {assignmentText(item)}</p>}
      {item.reason && <p className="held">{item.reason}</p>}
      <small>Next check · <Check item={item} /></small>
      <HandoffEvents {...{ events, handoffs, subject }} />
      {item.permission === 'review' && <ReviewMilestones item={item} events={events} />}
      {item.permission === 'review' && <ReviewIntervals item={item} events={events} />}
      <details className="handoff-meta">
        <summary>Assignment and sources</summary>
        <dl>
          {item.participant && <><dt>{item.permission === 'review' ? 'Reviewer' : 'Worker'}</dt><dd>{item.participant}</dd></>}
          <dt>Updated</dt><dd>{stamp(item.asOf)}</dd>
          <dt>Delivered</dt><dd>{item.deliveredAt ? stamp(item.deliveredAt) : 'No receipt'}</dd>
          <dt>Last progress</dt><dd>{item.lastProgress ? stamp(item.lastProgress) : 'No progress recorded'}</dd>
          <dt>Last evidence</dt><dd>{evidence || 'None recorded'}</dd>
          {item.jobMark && <><dt>Run</dt><dd>{item.jobMark}</dd></>}
          <dt>Workspace</dt><dd>{subject.workspace}</dd>
          <dt>Project</dt><dd>{subject.project}</dd>
          <dt>Work</dt><dd>{subject.work} · v{item.version}</dd>
          <dt>Assignment</dt><dd>{attempt.assignment} · revision {attempt.revision}</dd>
          <dt>Attempt</dt><dd>{attempt.attempt}</dd>
        </dl>
      </details>
      <h3>Attempt timeline</h3>
      <Timeline events={events} />
      {previous.length > 0 && <details>
        <summary>Other attempts · {previous.length} {previous.length === 1 ? 'event' : 'events'}</summary>
        <Timeline events={previous} other />
      </details>}
    </article>
  );
}

// An offer and an acceptance can name different people. Never promote the
// intended recipient or a later journal inspection into a progress report.
function HandoffEvents({ events, handoffs, subject }) {
  const progress = events.findLast(event => event.op === 'progress');
  const facts = [
    ['Offered by', events.find(event => event.op === 'offer')],
    ['Accepted by', events.find(event => event.op === 'accept')],
    ['Progress by', progress],
  ].filter(([, event]) => event);
  if (!facts.length) return null;
  return <>
    <div className="handoff-events" role="group" aria-label="Handoff events">
      {facts.map(([label, event]) => <div key={label}>
        <small>{label}</small><strong>{event.actor}</strong>
        <time dateTime={event.at}>{stamp(event.at)}</time>
      </div>)}
    </div>
    <ProgressNote event={progress} {...{ handoffs, subject }} />
  </>;
}

// A return can arrive without an intermediate finding. Never fill missing
// milestones from a later state or an earlier attempt.
function ReviewMilestones({ item, events }) {
  const recorded = new Set(events.map(event => event.op));
  const steps = [
    ['Delivered', Boolean(item.deliveredAt)], ['Accepted', recorded.has('accept')],
    ['Progress', recorded.has('progress')], ['Returned', recorded.has('submit')],
    ['Verified', item.state === 'verified' && recorded.has('verify')],
  ];
  return (
    <div className="reviewMilestones" role="group" aria-label="Review milestones">
      {steps.map(([label, done]) => {
        const Icon = done ? CheckCircle2 : Circle;
        return <span key={label} role="img" data-recorded={done} aria-label={label + (done ? ', recorded' : ', no record')}>
          <Icon size={16} aria-hidden="true" />{label}
        </span>;
      })}
    </div>
  );
}

function duration(from, to) {
  const ms = Date.parse(to ?? '') - Date.parse(from ?? '');
  if (!Number.isFinite(ms) || ms < 0) return 'Unknown';
  if (ms < 60000) return ms === 0 ? '0 sec' : '<1 min';
  const minutes = Math.floor(ms / 60000);
  return minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min';
}

function ReviewIntervals({item, events}) {
  const first = op => events.find(e => e.op === op)?.at;
  const accepted = first('accept');
  const spans = [
    ['Delivery to acceptance', item.deliveredAt, accepted],
    ['Acceptance to first progress', accepted, first('progress')],
    ['Return to verification', first('submit'), item.state === 'verified' && first('verify')],
  ];
  return <div className="reviewIntervals" role="group" aria-label="Review intervals">
    {spans.map(([label, from, to]) => <div key={label}>
      <small>{label}</small><strong>{duration(from, to)}</strong>
    </div>)}
  </div>;
}

// Native disclosures preserve focus and expansion as the journal appends entries.
function Timeline({ events, other }) {
  return (
    <ol aria-label={other ? 'Other attempts' : 'Attempt timeline'}>
      {events.map(({ at, op, actor, reason, evidence, attempt }, i) => (
        <li key={i}>
          <details>
            <summary>
              <b>{op.replaceAll('_', ' ')}</b> · {actor} <small>{stamp(at)}</small>
              {other && <small>{attempt.assignment} · revision {attempt.revision} · {attempt.attempt}</small>}
            </summary>
            {reason && <p>{reason}</p>}
            {!reason && !evidence && <small>No additional evidence recorded.</small>}
            {evidence && <code>{evidence}</code>}
          </details>
        </li>
      ))}
    </ol>
  );
}

export function assignmentText(item) {
  return item.state === 'offered' && !item.deliveredAt ? 'Awaiting delivery' : labels[item.state];
}

// Stops take precedence, without hiding a refusal or an unresolved result on the same assignment.
export function statusText(item) {
  const { humanStops, toolRefusals, unconfirmed } = item.executionHolds ?? {};
  return [
    humanStops && (humanStops === 1 ? 'Human stop' : humanStops + ' human stops'),
    unconfirmed && (unconfirmed === 1 ? 'Execution unconfirmed' : unconfirmed + ' unconfirmed results'),
    toolRefusals && (toolRefusals === 1 ? 'Tool refusal' : toolRefusals + ' tool refusals'),
  ].filter(Boolean).join(' · ') || assignmentText(item);
}

export function Status({ item }) {
  return <span className="handoffStatus" data-state={item.executionHolds ? 'held' : item.state}>{statusText(item)}</span>;
}

function Check({ item }) {
  return item.checkAt
    ? <time dateTime={item.checkAt}>{due(item) < Date.now() ? 'Overdue · ' : 'Due · '}{stamp(item.checkAt)}</time>
    : 'No check scheduled';
}

export function Freshness({ handoffs }) {
  const minutes = Math.floor((Date.now() - Date.parse(handoffs.asOf)) / 60_000);
  return (
    <small title={stamp(handoffs.asOf)}>
      {handoffs.stale && <span className="held" role="status">Refresh failed · last reading </span>}
      {minutes < 1 ? 'Read just now' : 'Read ' + minutes + ' min ago'}
    </small>
  );
}

export function byCheck(a, b) {
  return due(a) - due(b);
}

function due(item) {
  return item.checkAt ? Date.parse(item.checkAt) : Number.MAX_SAFE_INTEGER;
}

export function keyOf({ subject, attempt }) {
  return JSON.stringify([subject.workspace, subject.project, subject.work, attempt.assignment, attempt.revision, attempt.attempt]);
}
