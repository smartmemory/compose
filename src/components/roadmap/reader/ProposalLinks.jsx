// The review belongs to one saved draft. It never edits a declared dependency.
import React, { useState } from 'react';
import { workName } from './proposalApi.js';

const state = { proposed: 'Needs review', accepted: 'In this proposal', rejected: 'Rejected' };
const strength = { hard: 'Required', soft: 'Advisory' };

export function LinkSummary({ row: { edge, review } }) {
  return <div>
    <strong><span className="inline-block">{workName(edge.consumer)}</span> → <span className="inline-block">{workName(edge.prerequisite)}</span></strong>
    <p>{state[edge.disposition]} · {edge.disposition === 'accepted' ? strength[edge.strength]
      : 'Suggested as ' + strength[edge.strength].toLowerCase()}</p>
    <p>“{edge.evidence}”</p>
    {review && <p>Review · {review.reason}{review.by !== 'unknown' && ' · ' + review.by}</p>}
  </div>;
}

export function ProposalLinks({ selected, decide, disabled }) {
  const [chosen, choose] = useState(null);
  const { suggestions = [], notices = [] } = selected;
  if (!suggestions.length && !notices.length) return null;
  const waiting = suggestions.filter(row => row.edge.disposition === 'proposed').length;
  return <section className="rr-panel rr-pad rp-fields" aria-label="Suggested dependencies">
    <h3>Suggested dependencies · {waiting} to review</h3>
    <small>Only required links you use in this proposal extend its scope. Each decision saves a new draft revision.</small>
    {notices.map(note => <p className="rr-warn" key={note}>{note}</p>)}
    {suggestions.map(row => <article key={row.key} className="rr-inset rp-fields">
      <LinkSummary row={row} />
      <details>
        <summary>Inferred from the brief · Source {selected.source.slice(0, 10)}</summary>
        <p>{row.edge.reason} Confidence in the text match · {Math.round(row.edge.confidence * 100)}%. Verify the actual dependency separately.</p>
        <small>Evidence {row.key}</small>
        {row.review && <small>Reviewed from revision {row.review.of} · Source {row.review.source}</small>}
      </details>
      {decide && (chosen === row.key
        ? <ReviewLink {...{ row, disabled, decide }} cancel={() => choose(null)} />
        : <button disabled={disabled} data-rm={'link-' + row.key} onClick={() => choose(row.key)}>
          Review {row.edge.consumer.work} → {row.edge.prerequisite.work}
        </button>)}
    </article>)}
  </section>;
}

function ReviewLink({ row, decide, disabled, cancel }) {
  const [type, changeType] = useState(row.edge.strength);
  const [reason, explain] = useState('');
  const save = disposition => decide({ key: row.key, disposition, strength: type, reason });
  return <fieldset className="rp-fields" disabled={disabled}>
    <div className="rp-pair">
      <label>Dependency type<select value={type} onChange={e => changeType(e.target.value)}>
        <option value="hard">Required prerequisite</option>
        <option value="soft">Advisory link</option>
      </select></label>
      <label>Review reason<textarea rows={2} required maxLength={1000} value={reason} onChange={e => explain(e.target.value)} /></label>
    </div>
    <div className="rr-line">
      <button className="rr-primary" disabled={!reason.trim()} onClick={() => save('accepted')}>Use in proposal</button>
      <button disabled={!reason.trim()} onClick={() => save('rejected')}>Reject suggestion</button>
      <button onClick={cancel}>Cancel</button>
    </div>
  </fieldset>;
}
