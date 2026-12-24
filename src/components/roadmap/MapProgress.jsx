import React from 'react';
import { statusWord } from '@/lib/statusWord.js';

const colors = {
  COMPLETE: '#34d399',
  IN_PROGRESS: '#60a5fa',
  PARTIAL: '#38bdf8',
  PLANNED: '#64748b',
  BLOCKED: '#fb7185',
  SUPERSEDED: '#a78bfa',
  PARKED: '#fbbf24',
};

// Show measured child counts without assigning an inferred status to the group.
export function MapProgress({ node }) {
  const entries = Object.entries(node.by_status ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const summary = entries.map(([status, n]) => n + ' ' + statusWord(status).toLowerCase()).join(', ');
  if (!entries.length) return <span className="text-muted-foreground">No features</span>;
  return (
    <span className="map-progress" role="img" aria-label={summary} title={summary}>
      <span aria-hidden="true">
        {node.by_status.COMPLETE ?? 0}/{node.children} complete
      </span>
      <span className="map-progress-track" aria-hidden="true">
        {entries.map(([status, n]) => (
          <span key={status} style={{ flex: n, backgroundColor: colors[status] ?? '#94a3b8' }} />
        ))}
      </span>
    </span>
  );
}
