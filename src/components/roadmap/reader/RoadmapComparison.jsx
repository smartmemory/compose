import React, { useState } from 'react';
import { useRead } from './useReader.js';

export function RoadmapComparison({ workspace, route, go, data, choices, children, reading, local, planningOnly = [] }) {
  const selected = route.peers ? route.peers.split(',') : [];
  const [pending, setPending] = useState(selected);
  const path = selected.length
    ? '/comparison?cut=' + encodeURIComponent(data.cut) + '&peers=' + encodeURIComponent(route.peers) + (reading ? '&reading=' + encodeURIComponent(reading) : '')
    : null;
  const result = useRead(workspace, path);
  const change = list => {
    setPending(list);
    go({ peers: list.join(','), branch: '', record: '', kept: '', part: '', match: '' });
  };
  const unavailable = pending.filter(id => !choices.includes(id));
  return (
    <>
      <details className="rr-panel rr-pad rc-compare" open={!!result.error || undefined}>
        <summary>Compare roadmaps{selected.length ? ' · ' + (selected.length + 1) + ' selected' : ''}</summary>
        <p>
          {choices.length
            ? 'Search across projects and compare work in one shortlist. Each roadmap keeps its own records and approvals.'
            : 'Only this roadmap is available. Use Switch project to open another independent workspace on this server, then return here and refresh.'}
        </p>
        {!!(choices.length || unavailable.length) && (
          <fieldset>
            <legend>Include alongside {workspace}</legend>
            {[...choices, ...unavailable].map(id => {
              const active = pending.includes(id);
              return <label key={id}>
                <input type="checkbox" checked={active} disabled={!active && pending.length >= 63}
                  onChange={() => setPending(active ? pending.filter(k => k !== id) : [...pending, id])} />
                {id}{planningOnly.includes(id) && ' (planning only)'}{unavailable.includes(id) && ' (unavailable)'}
              </label>;
            })}
          </fieldset>
        )}
        <div className="rr-line">
          {!!choices.length && <button className="rr-primary" disabled={!pending.length || !!unavailable.length || pending.join(',') === route.peers}
            onClick={() => change([...pending].sort())}>Compare with {workspace}</button>}
          {!!selected.length && <button onClick={() => change([])}>End comparison</button>}
        </div>
      </details>
      {result.error ? <p role="status">Comparison unavailable. {result.error} End comparison to review this workspace.</p>
        : result.data ? children(result.data)
          : path ? <p role="status">Reading selected roadmaps…</p> : local && children(local)}
    </>
  );
}
