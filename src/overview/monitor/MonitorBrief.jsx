import React from 'react';
import { CalendarCheck, ChevronRight, CirclePause } from 'lucide-react';
import { count } from './projectActivity.js';
import { RecordSearch, WorkList } from './ProjectRecords.jsx';
import { briefList } from './brief.js';

export function MonitorBrief({ brief, inspect, read }) {
  const { focus, holds } = brief;
  const held = holds.length === 1 ? { key: holds[0].row.key, group: holds[0].group.key } : { brief: 'holds' };
  const blocked = holds.some(({ row }) => row.status === 'blocked');
  return <>
    {focus && <button className="pm-day-link" type="button"
      aria-label={focus.short + ' · ' + count(focus.entries.length, 'landing record')}
      onClick={() => inspect({ brief: 'landings', date: focus.id })}>
      <CalendarCheck />{focus.short} · {count(focus.entries.length, 'landing')}<ChevronRight /></button>}
    {!!holds.length && <button className="pm-hold-link" type="button" onClick={() => inspect(held)}>
      <CirclePause />{blocked ? 'Held or blocked' : 'Held'} in view · {holds.length}<ChevronRight /></button>}
    {(read.stale || read.partial) && <span className="pm-reading">{read.stale ? 'Last known reading' : 'Partial queue coverage'}</span>}
  </>;
}

// Keep the selected date and project on the open dialog. Updating one should
// never change the underlying Monitor filters, page or browser history.
export function BriefDetails({ brief, detail, inspect, read, selection }) {
  const { day, holds, entries, projects, list, missing, scoped, repeated } = briefList(brief, detail);
  const set = patch => inspect({ ...detail, find: '', page: 0, focus: null, ...patch });
  const show = (next, page) => inspect({ ...next, back: { ...detail, page, focus: next.key } });
  const suggested = list.filter(({ row }) => row.suggested).length;
  const unassigned = list.filter(({ row }) => row.unassigned).length;
  const suffix = holds ? 'record' : 'landing record';
  const title = holds ? 'Held or blocked in view' : 'Landings';
  const disabled = !day && !holds;
  return <>
    <h2 tabIndex={-1}>{title}</h2>
    <div className="pm-brief-scope">
      {!holds && brief.dates.length > 1 && <select aria-label="Landing date" value={detail.date}
        onChange={e => set({ date: e.target.value })}>
        {disabled && <option disabled value={detail.date}>{detail.date} · Unavailable</option>}
        {brief.dates.map(d => <option value={d.id} key={d.id}>{d.title} · {d.entries.length}</option>)}
      </select>}
      {day && brief.dates.length === 1 && <strong>{day.title}</strong>}
      {projects.size > 1 || detail.project ? <select value={detail.project ?? ''}
        aria-label={holds ? 'Held project' : 'Landing project'} onChange={e => set({ project: e.target.value })}>
        <option value="">All projects in view · {entries.length}</option>
        {missing && <option disabled value={detail.project}>Project unavailable</option>}
        {[...projects].map(([id, p]) => <option key={id} value={id}>{p.name} · {p.n}</option>)}
      </select> : null}
    </div>
    {disabled || missing ? <p role="status">This selection is no longer in this reading.{' '}
      {missing && <button type="button" onClick={() => set({ project: null })}>Show all projects</button>}</p> : <>
      {holds && <small>Current queue status of records in your period. A hold may not need a decision.</small>}
      <RecordSearch total={scoped.length} value={detail.find} label="Search this list"
        placeholder="Find work, project or lane" change={find => set({ find })} />
      <p role="status">{count(list.length, suffix)}
        {selection.product && ' · ' + (entries[0]?.group.product || selection.product)}
        {selection.status && ' · Queue state ' + selection.status}
        {!holds && ' · ' + Intl.DateTimeFormat().resolvedOptions().timeZone}
        {day?.partial && ' · Day in progress'}
      </p>
      {read.stale && <p className="caution">Last known reading. Refresh before acting.</p>}
      {read.partial && <p className="caution">Partial queue coverage. Counts may be incomplete or repeated.</p>}
      {repeated && <p className="caution">Some records share the same ID. Each row is shown separately.</p>}
      {(suggested > 0 || unassigned > 0) && <small className="pm-assigned">
        {[suggested > 0 && '* ' + suggested + ' suggested by work ID', unassigned > 0 && unassigned + ' unassigned']
          .filter(Boolean).join(' · ')}
      </small>}
      {list.length > 0 && <WorkList key={JSON.stringify([detail.date, detail.project, detail.find])}
        inspect={show} start={detail.page} entries={list} />}
    </>}
  </>;
}
