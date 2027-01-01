// What an approval would record, in the server's own comparison.
import React from 'react';
import { changed, counts, decisions, itemKey, membershipWords, names, placement, protectionWords } from './planRevision.js';
import { workName } from './proposalApi.js';

export function PlanRevisionPreview({ preview, owners, earlier }) {
  const { scope, items } = preview;
  const project = scope.owner.project, first = scope.baseVersion === 0;
  const preserved = items.filter(row => row.protections.length);
  const review = items.filter(row => row.decision === 'review');
  const same = items.filter(row => !changed(row));
  const others = owners.filter(owner => owner !== project);
  return <section className="rv-preview" aria-label={(earlier ? 'Approved comparison for ' : 'Comparison for ') + project}>
    <h4>{project} · {first ? (earlier ? 'First approved revision' : 'Proposed first revision') : 'Change from version ' + scope.baseVersion}</h4>
    <small>Target {workName(scope.target)}</small>
    <p>{counts(items).join(' · ')}</p>
    <p>Preserved work · {preserved.length ? names(preserved) : 'None recorded'}</p>
    <p>Decisions to review · {review.length ? names(review) : 'None'}</p>
    {items.filter(changed).map(row => <Item key={itemKey(row)} row={row} first={first} />)}
    {!!same.length && <details><summary>{same.length} unchanged</summary>
      {same.map(row => <Item key={itemKey(row)} row={row} first={first} />)}
    </details>}
    {!!others.length && <small>{others.join(', ')}: reviewed and approved separately.</small>}
  </section>;
}

function Item({ row, first }) {
  const facts = [membershipWords(row), decisions[row.decision]].filter(Boolean);
  return <div className="rv-item">
    <strong>{workName(row.work)}</strong>
    <span>{first ? 'No approved plan' : placement(row.before)} → {placement(row.after)}</span>
    {!!row.protections.length && <small>{protectionWords(row.protections)}</small>}
    {!!facts.length && <small>{facts.join(' · ')}</small>}
  </div>;
}
