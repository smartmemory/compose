// Dates, project, group and feature for the timeline and for the comparison of two plans. One set of address keys, so switching keeps them.
import React from 'react';

/** `projects`: the parent and its open members, only for a parent. `groups`: [{project, groups: [{value, title}]}]. */
export function HistoryFilters({ route, projects = [], groups, ids, items, set, status, children }) {
  const label = id => {
    const title = items?.get(id)?.title;
    return title && title !== id ? title + ' · ' + id : id;
  };
  const options = (list) => list.map((g) => <option key={g.value} value={g.value}>{g.title}</option>);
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
      {projects.length > 1 && (
        <label>
          Project
          <select value={route.member || ''}
            onChange={(e) => set({ member: e.target.value, group: '', feature: '', old: '', recent: '' })}>
            <option value="">{route.compare ? 'This roadmap' : 'All projects'}</option>
            {projects.map((p) => <option key={p.workspace} value={p.workspace}>{p.name}</option>)}
          </select>
        </label>
      )}
      <label>
        Current group
        <select value={route.group || ''} onChange={(e) => set({ group: e.target.value })}>
          <option value="">All groups</option>
          {groups.length > 1
            ? groups.filter((g) => g.groups.length).map((g) => <optgroup key={g.project} label={g.project}>{options(g.groups)}</optgroup>)
            : options(groups[0]?.groups ?? [])}
        </select>
      </label>
      <label>
        Feature
        <select title={route.feature ? label(route.feature) : undefined} value={route.feature || ''} onChange={(e) => set({ feature: e.target.value })}>
          <option value="">All features</option>
          {ids.map((id) => (
            <option key={id} value={id}>{label(id)}</option>
          ))}
        </select>
      </label>
      {children}
      <button onClick={() => set({ since: '', until: '', member: '', feature: '', group: '', old: '', recent: '' })}>Clear</button>
      <span role="status">{status}</span>
    </div>
  );
}
