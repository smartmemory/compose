import React, { useState } from 'react';
import useKeptFilter from '../../../lib/useKeptFilter.js';

const labels = {
  'multiple-ready': 'Multiple ready rows',
  'prior-work': 'Ready alongside dispatched or landed work',
  ready: 'Ready alongside another record',
  other: 'No ready row',
};

export function QueueConflicts({ reading }) {
  const [scope, setScope] = useKeptFilter(['duplicate units', 'scope'], 'ready');
  const [query, setQuery] = useKeptFilter(['duplicate units', 'search']);
  const [page, setPage] = useState(0);
  const rows = reading?.disputes ?? [];
  if (!reading?.disputed) return null;
  if (!rows.length)
    return (
      <small className="rr-warn">{reading.disputed} duplicate IDs excluded. Refresh to inspect their lanes.</small>
    );
  const ready = rows.filter((r) => r.risk !== 'other').length;
  const filter = query.trim().toLowerCase();
  const matches = rows.filter(
    (r) =>
      (scope === 'all' || r.risk !== 'other') &&
      [r.id, ...r.occurrences.flatMap((o) => [o.lane, ...o.targets])].some((v) => v.toLowerCase().includes(filter)),
  );
  const limit = 8;
  const start = page * limit < matches.length ? page * limit : 0;
  return (
    <details className="ex-conflicts">
      <summary className="rr-warn">
        Review {rows.length} duplicate unit IDs · {ready} with ready rows
      </summary>
      <p>
        These IDs occur more than once in the host queues. Compose holds all copies until each ID has one source row.
        Check the lane and work history before correcting a queue.
      </p>
      <div className="rr-line">
        <label>
          Show{' '}
          <select
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setPage(0);
            }}
          >
            <option value="ready">With ready rows ({ready})</option>
            <option value="all">All duplicates ({rows.length})</option>
          </select>
        </label>
        <input
          type="search"
          aria-label="Search duplicate units"
          placeholder="Unit, lane or feature"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
        />
        <small role="status">
          {matches.length
            ? start + 1 + '–' + Math.min(start + limit, matches.length) + ' of ' + matches.length
            : 'No matching units'}
        </small>
        {matches.length > limit && (
          <>
            <button disabled={start === 0} onClick={() => setPage(page - 1)}>
              Previous units
            </button>
            <button disabled={start + limit >= matches.length} onClick={() => setPage(start / limit + 1)}>
              Next units
            </button>
          </>
        )}
      </div>
      <ul>
        {matches.slice(start, start + limit).map((r) => (
          <li key={r.id}>
            <div>
              <b>{r.id}</b>
              <small className={r.risk === 'other' ? '' : 'rr-warn'}>{labels[r.risk]}</small>
            </div>
            <div>
              {r.occurrences.map((o, i) => (
                <span key={i}>
                  {o.lane} · {o.state}
                  {o.dispatched ? ' · dispatched' : ''}
                  {o.landed && o.state !== 'landed' ? ' · landed' : ''}
                  {o.source && <small> · {o.source}</small>}
                  {o.targets.length ? ' · ' + o.targets.join(', ') : ''}
                </span>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
