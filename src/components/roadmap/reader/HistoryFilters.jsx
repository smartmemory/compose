// Dates, group and feature for the timeline and for the comparison of two plans. One set of address keys, so switching keeps them.
import React from 'react';

export function HistoryFilters({ route, data, ids, set, status, children }) {
  return (
    <div className="rr-line rr-filters" role="group" aria-label="History filters">
      <label>
        From
        <input type="date" value={route.since || ''} onChange={(e) => set({ since: e.target.value, old: '' })} />
      </label>
      <label>
        Through
        <input type="date" value={route.until || ''} onChange={(e) => set({ until: e.target.value, recent: '' })} />
      </label>
      <label>
        Current group
        <select value={route.group || ''} onChange={(e) => set({ group: e.target.value })}>
          <option value="">All groups</option>
          {data.blocks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        Feature
        <select value={route.feature || ''} onChange={(e) => set({ feature: e.target.value })}>
          <option value="">All features</option>
          {ids.map((id) => (
            <option key={id}>{id}</option>
          ))}
        </select>
      </label>
      {children}
      <button onClick={() => set({ since: '', until: '', feature: '', group: '', old: '', recent: '' })}>Clear</button>
      <span role="status">{status}</span>
    </div>
  );
}
