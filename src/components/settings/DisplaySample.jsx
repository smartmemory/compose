import React from 'react';
import { STATUSES } from '../vision/constants.js';

/**
 * DisplaySample.jsx: a chart of this project's work and a document in one look. It wears the same classes and variables as the
 * page (src/lib/projectDisplay.js), so what is seen here is what the choice does.
 */

const word = (status) => status.replace(/_/g, ' ');

/** How many items of the project stand where, only the states that occur. */
export function countsByStatus(items) {
  const counts = new Map();
  for (const { status } of items ?? []) if (status) counts.set(status, (counts.get(status) ?? 0) + 1);
  return [...counts].map(([status, count]) => ({ status, count }))
    .sort((a, b) => (STATUSES.indexOf(a.status) + 1 || 99) - (STATUSES.indexOf(b.status) + 1 || 99));
}

function StatusChart({ items }) {
  const rows = countsByStatus(items);
  const most = Math.max(1, ...rows.map((row) => row.count));
  return (
    <figure data-visual="chart" className="m-0 min-w-0">
      <figcaption className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-accent animate-pulse" />
        Work items by status
      </figcaption>
      {rows.length === 0 && <p className="text-xs text-muted-foreground">This project has no work items yet, so there is no bar to draw.</p>}
      <ul className="m-0 list-none space-y-1 p-0">
        {rows.map(({ status, count }) => (
          <li key={status} className="grid grid-cols-[6.5em_minmax(0,1fr)_3em] items-center gap-2 py-0.5 text-xs text-foreground">
            <span className="text-muted-foreground">{word(status)}</span>
            <span aria-hidden="true" className="h-2.5 rounded-sm border border-border bg-muted">
              <span className="block h-full rounded-sm bg-accent transition-all duration-300" style={{ width: `${(count / most) * 100}%` }} />
            </span>
            <span className="text-right tabular-nums">{count}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export default function DisplaySample({ look, textSize, items }) {
  return (
    <div data-testid="display-sample" role="group" aria-label="Sample of the look"
      className={`${look.classes.join(' ')} grid gap-4 rounded-md border border-border bg-background p-4 text-foreground sm:grid-cols-2`}
      style={{ ...look.vars, fontSize: `${textSize}px` }}>
      <StatusChart items={items} />
      <article className="canvas-markdown min-w-0">
        <h2>How a document reads</h2>
        <p>Plans, reports and notes look like this. <strong>Important words</strong> stand out and <em>side remarks</em> step back.</p>
        <ul>
          <li>Compact brings the rows closer together.</li>
          <li>Higher contrast makes lines and small words stronger.</li>
        </ul>
      </article>
    </div>
  );
}
