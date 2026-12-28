import React from 'react';
import { LOOK_STATES, hhmm } from '../lookData.js';
import { FOCUS } from './lookUi.jsx';
import useKeptFilter from '../../../../lib/useKeptFilter.js';

// All looks pass their already scoped items. No second read or ID-only join.
export function WorkNames({ items, data, ui, searchable = false }) {
  const [kept, setQuery] = useKeptFilter(['live work', 'names']);
  const query = searchable ? kept : ''; // a list without the box shows all it is given
  const term = query.trim().toLowerCase();
  const rows = term ? items.filter(i =>
    [i.name, i.id, i.lane, i.date, LOOK_STATES[i.state].label].some(s => s.toLowerCase().includes(term))) : items;
  return (
    <div className="flex flex-col h-full min-h-0 min-w-0 gap-1 text-xs">
      {searchable && <label className="flex items-center gap-2">
        <input type="search" aria-label="Find live work" placeholder="Name, ID, lane, date or status"
          className="bg-background border border-border rounded py-1.5 px-2 min-w-0 flex-1"
          value={query} onChange={e => setQuery(e.target.value)} />
        <span role="status" className="text-muted-foreground">{rows.length} of {items.length}</span>
      </label>}
      <div className="min-h-0 overflow-auto" data-testid="work-names">
        {!rows.length && <p className="p-2 text-muted-foreground">{term ? 'No matching records.' : 'No hourly marks recorded.'}</p>}
        {rows.map(i => (
          <button type="button" key={i.key} data-key={i.key} aria-pressed={ui.selected === i.key}
            className={`block w-full text-left py-2 px-2 border-b border-border hover:bg-muted [overflow-wrap:anywhere] aria-pressed:bg-sky-500/15 ${FOCUS}`}
            onClick={e => ui.open(i, e.currentTarget)}>
            <span className="inline-block w-2 h-2 mr-2 rounded-full" style={{ background: LOOK_STATES[i.state].color }} />
            <strong>{i.name}</strong>
            <span className="block text-muted-foreground mt-1">
              {i.name !== i.id && i.id + ' · '}{i.lane} · {i.date} · {i.since == null ? 'No stamp this day' : hhmm(i.since, data.offsetMin)}
              {' · '}{LOOK_STATES[i.state].label}{i.quiet && ' · quiet'}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function hourLabel(hour) {
  const { date, start, end, items, status, through } = hour;
  const note = { partial: 'through ' + through, unknown: 'read time unknown', unobserved: 'not observed' }[status];
  const count = status === 'unobserved' && !items.length ? '' : ' · ' + items.length;
  return date + ' · ' + start + '–' + end + count + (note ? ' · ' + note : '');
}
