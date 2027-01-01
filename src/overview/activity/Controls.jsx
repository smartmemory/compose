import React, { useState } from 'react';
import { Activity, History, RefreshCw, Search } from 'lucide-react';
import { recent, visitFlow } from './visit.js';
import { timeZone } from './Timeline.jsx';

const local = ms => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function Controls({ range, workspace, live, follow, freeze, search, filter, refresh, busy, changed, delta }) {
  const [dates, change] = useState(null);
  // The picker edits minutes. Preserve each untouched instant, even in a
  // repeated hour or when Live has advanced since the form was opened.
  const endpoint = key => dates[key] === local(dates.original[key]) ? dates.original[key] : Date.parse(dates[key]);
  const from = dates && endpoint('from'), until = dates && endpoint('until');
  const apply = e => {
    e.preventDefault();
    if (from < until) {
      change(null);
      if (live || from !== range.from || until !== range.until) visitFlow(workspace, { from, until });
    }
  };
  return <>
    <div className="activity-controls">
      <div className="activity-mode" role="group" aria-label="Activity mode">
        <button onClick={follow} aria-pressed={live}><Activity /> Live</button>
        <button onClick={freeze} aria-pressed={!live}><History /> Replay</button>
      </div>
      <div className="activity-period" role="group" aria-label="Activity interval">
        {[[1, '1h'], [24, '24h'], [168, '7d'], [720, '30d']].map(([h, name]) =>
          <button key={h} title={'Last ' + name} aria-pressed={!!history.state?.flowView?.recent && range.until - range.from === h * 3_600_000}
            onClick={() => visitFlow(workspace, recent(h * 3_600_000), { live })}>{name}</button>)}
        <button aria-expanded={!!dates} onClick={() => change(dates ? null : {
          original: { from: range.from, until: range.until }, from: local(range.from), until: local(range.until),
        })}>Dates</button>
      </div>
      <label className="activity-search"><Search /><input type="search" placeholder="Work, person, wave or lane"
        aria-label="Find activity" value={search} onChange={e => filter(e.target.value)} /></label>
      <button disabled={busy} aria-label="Refresh activity" title="Refresh activity" onClick={() => refresh()}><RefreshCw className={busy ? 'spin' : ''} /></button>
    </div>
    {dates && <form className="activity-dates" onSubmit={apply}>
      {['from', 'until'].map(name => <label key={name}>{name === 'from' ? 'From' : 'Until'}
        <input type="datetime-local" required value={dates[name]} onChange={e => change({ ...dates, [name]: e.target.value })} /></label>)}
      <small>{timeZone}</small>
      <button disabled={!(from < until)}>Show interval</button>
    </form>}
    {changed && !live && <button className="activity-changed" onClick={() => refresh()}>
      {delta?.added ? delta.added + (delta.added === 1 ? ' new event' : ' new events') : 'Source changed'} · Refresh this interval
    </button>}
  </>;
}
