// Use the same workspace snapshot as the full handoff list. A chart period,
// title or queue label cannot narrow this list to a particular assignment.
import React, { useState } from 'react';
import { ArrowLeftRight, ChevronRight, Search } from 'lucide-react';
import { HANDOFF, Freshness, Status, assignmentText, byCheck, keyOf, statusText } from './Handoffs.jsx';
import { stamp } from './model.js';

export const HANDOFFS = 'Handoffs';

function inspect(event, show, item) {
  event.currentTarget.focus({ preventScroll: true });
  show(item ? { kind: HANDOFF, id: keyOf(item) } : { kind: HANDOFFS });
}

export function HandoffShortcut({ handoffs, show }) {
  const n = handoffs?.items.length;
  if (!n) return handoffs?.stale ? <small className="held">Handoffs unavailable</small> : null;
  return <button type="button" aria-haspopup="dialog" className="handoff-shortcut"
    onClick={event => inspect(event, show, n === 1 ? handoffs.items[0] : null)}>
    <ArrowLeftRight aria-hidden="true" />
    {handoffs.stale && 'Last known · '}{n} {n === 1 ? 'handoff' : 'handoffs'}
  </button>;
}

// A reused internal assignment name must not match an unrelated title.
function matches(item, words) {
  const { subject, attempt } = item;
  const haystack = [item.title, subject.project, subject.work, statusText(item), assignmentText(item), attempt.attempt,
    item.participant && (item.permission === 'review' ? 'Reviewer' : 'Worker'), item.participant].filter(Boolean).join(' ').toLowerCase();
  return words.every(word => haystack.includes(word));
}

export function HandoffLookup({ handoffs, show }) {
  const [query, search] = useState('');
  if (!handoffs?.items.length) return <p role="status">These handoffs are no longer available.</p>;
  const words = query.trim().toLowerCase().split(/\s+/);
  const rows = handoffs.items.filter(item => matches(item, words)).sort(byCheck);
  return <section className="handoff-lookup">
    <Freshness handoffs={handoffs} />
    <label className="field"><Search aria-hidden="true" />
      <input type="search" aria-label="Find a handoff" placeholder="Find work, person or attempt"
        value={query} onChange={event => search(event.target.value)} />
    </label>
    <p className="muted" role="status">{rows.length} of {handoffs.items.length} handoffs in this workspace</p>
    {rows.map(item => <button type="button" key={keyOf(item)} className="itemLine"
      onClick={event => inspect(event, show, item)}>
      <strong>{item.title}</strong>
      <small>{item.subject.project} · {item.subject.work} · {item.attempt.attempt}</small>
      <span className="handoff-who"><Status item={item} />
        {item.executionHolds && <span>Assignment · {assignmentText(item)}</span>}
        {item.participant && <span>{item.permission === 'review' ? 'Reviewer' : 'Worker'} · {item.participant}</span>}
      </span>
      <small>Updated {stamp(item.asOf)}</small>
      <ChevronRight aria-hidden="true" />
    </button>)}
    {!rows.length && <p>No matching handoffs.</p>}
  </section>;
}
