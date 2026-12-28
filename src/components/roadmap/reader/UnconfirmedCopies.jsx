import React from 'react';
import { unconfirmed } from './model.js';

/** Shown above every view that plans from this roadmap: which items are copies whose own project did not confirm them. */
export function UnconfirmedCopies({ index }) {
  const rows = [...index.byId.values()].filter(unconfirmed);
  return [rows.filter((r) => !r.ownerSays.opened), rows.filter((r) => r.ownerSays.opened)]
    .map((part, i) => part.length > 0 && <Notice key={i} rows={part} opened={i === 1} />);
}

function Notice({ rows, opened }) {
  const projects = [...new Set(rows.map((r) => r.ownerSays.workspace))];
  const one = projects.length === 1;
  const names = rows.slice(0, 3).map((r) => r.id).join(', ') + (rows.length > 3 ? ' and ' + (rows.length - 3) + ' more' : '');
  return (
    <p className="rr-warn" role="status">
      {rows.length === 1 ? 'One item is' : rows.length + ' items are'} not confirmed: {names}. {rows.length === 1 ? 'It belongs' : 'They belong'} to{' '}
      {projects.join(', ')}, {opened ? 'where the record of it is missing or needs a check' : 'which could not be checked since Compose started'}.
      {' '}The status here is only a copy and does not count as done, so work that waits for it is listed under Needs review.{' '}
      {opened ? 'Check the record in ' + (one ? 'that project' : 'those projects') : 'Open ' + (one ? 'that project' : 'each of these projects') + ' once in Compose'}, then reload the roadmap.
    </p>
  );
}
