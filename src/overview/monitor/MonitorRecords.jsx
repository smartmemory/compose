// An indexed record is not necessarily a launch. Only open an attempt on an unambiguous link.
import React from 'react';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { labels, kinds } from './profile.js';

const fmt = ms => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const stamp = ms => new Date(ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'long' });
const color = state => ({ landed: 'done', review: 'next', held: 'held', waiting: 'held', dispatched: 'blue' })[state];

export function RecordDetails({ row, data, open, change }) {
  const { unit, features, events } = row;
  const matches = row.duplicate ? [] : data.efforts.flatMap(e => e.pieces.filter(p =>
    p.unit === unit.id && !p.gone && (!p.lane || p.lane === unit.lane)).map(p => ({ e, p })));
  return <div className="mon-details">
    <div>
      <b>{unit.title || unit.id}</b>
      <p>{unit.id} · {unit.lane} · {unit.repo ?? 'Repository not recorded'}</p>
      {row.duplicate && <p>Multiple observations share this lane and ID. No specific task is linked.</p>}
      {features.map(f => <button type="button" key={f} onClick={() => change({ find: 'feature:' + f })}>{f} <ArrowRight /></button>)}
      {matches.map(({ e, p }) => <button type="button" key={JSON.stringify([e.id, p.id])} onClick={() => open(p, e)}>
        {matches.length === 1 ? 'Open task' : 'Possible task'} · {e.name}{p.recorded ? ' · Attempt ' + p.recorded.number : ''} <ArrowRight />
      </button>)}
    </div>
    <ol aria-label="Recorded milestones">{events.map((e, i) => <li key={i}>
      <span className="mon-dot" style={{ background: 'var(--m' + kinds.indexOf(e.kind) + ')' }} />
      {labels[kinds.indexOf(e.kind)]}<time dateTime={new Date(e.at).toISOString()}>{stamp(e.at)}</time>
    </li>)}</ol>
  </div>;
}

export function MonitorRecords({ result, selection, change, data, open, reset }) {
  const total = result.records.length;
  const chosen = selection.record ? result.records.findIndex(row => row.key === selection.record) : -1;
  const page = chosen >= 0 ? Math.floor(chosen / 8) : Math.min(Math.max(0, Math.ceil(total / 8) - 1), selection.page ?? 0);
  const rows = result.records.slice(page * 8, page * 8 + 8);
  const missing = selection.record && !rows.some(row => row.key === selection.record);
  return <div className="mon-records" aria-label="Monitor work records" role="region">
    <div className="mon-section">
      <h2>Work records</h2>
      <select aria-label="Order work records" value={selection.sort ?? 'latest'} onChange={e => change({ sort: e.target.value })}>
        <option value="latest">Latest</option><option value="oldest">Oldest</option><option value="lane">Lane</option>
      </select>
      <button type="button" aria-label="Previous work records" disabled={!page} onClick={() => change({ page: page - 1 })}><ChevronLeft /></button>
      <span aria-live="polite">{total ? page * 8 + 1 + '–' + (page * 8 + rows.length) + ' of ' + total.toLocaleString('en-US') : '0 records'}</span>
      <button type="button" aria-label="Next work records" disabled={page * 8 + 8 >= total} onClick={() => change({ page: page + 1 })}><ChevronRight /></button>
    </div>
    {missing && <p role="status">The selected record is no longer in this reading. <button type="button" onClick={() => change({ record: null }, true)}>Dismiss</button></p>}
    {!total && <p>No matching recorded milestones in this interval. <button type="button" onClick={reset}>Reset filters</button></p>}
    {!!total && <div className="mon-row mon-head" aria-hidden="true"><span>Work</span><span>Lane</span><span>Queue state</span>
      <span>Reviews / fixes</span><span>Latest</span><span /></div>}
    {rows.map(r => {
      const { unit, events } = r;
      const expanded = selection.record === r.key;
      const count = kind => events.filter(e => e.kind === kind).length;
      const text = unit.title || unit.id;
      return <div key={r.key} className="mon-item">
        <button className="mon-row" type="button" data-focus={'monitor-record-' + r.key} aria-expanded={expanded}
          onClick={() => change({ record: expanded ? null : r.key }, true)}>
          <span><b title={text}>{text}</b><small>{unit.title ? unit.id : unit.repo || unit.lane}</small></span>
          <span>{unit.lane}</span>
          <span style={{ color: color(unit.state) && 'var(--' + color(unit.state) + ')' }}>{unit.state ?? 'Unreported'}</span>
          <span><em>Reviews / fixes </em>{count('review')} / {count('fix')}</span>
          <time title={stamp(r.latest)} dateTime={new Date(r.latest).toISOString()}>{fmt(r.latest)}</time>
          {expanded ? <ChevronDown /> : <ChevronRight />}
        </button>
        {expanded && <RecordDetails {...{ row: r, data, open, change }} />}
      </div>;
    })}
  </div>;
}
