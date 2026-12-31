// Three presentations of one selection. A drill-down resolves its key again
// on every poll so a departed or ambiguous record cannot open another task.
import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Layers, Boxes, Workflow } from 'lucide-react';
import { RecordDetails } from './MonitorRecords.jsx';
import { labels } from './profile.js';

const sum = a => a.reduce((n, v) => n + v, 0);
const stamp = n => new Date(n).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const description = day => day.title + ' · ' + day.mix.map((n, i) => labels[i] + ' ' + n).join(' · ');
const tone = s => ({ landed: 'done', review: 'next', held: 'held', ready: 'blue', fix: 'held' })[s] || 'muted';
const latest = (a, b) => b.latest - a.latest || a.key.localeCompare(b.key);

function Skyline({ group, peak, inspect }) {
  return <div className="pm-sky">{group.days.map(day =>
    <button key={day.from} type="button" title={description(day)} aria-label={description(day)}
      onClick={() => inspect({ group: group.key, day: day.from })}>
      {day.mix.map((n, i) => n > 0 && <i key={i} style={{ height: (n / peak * 68) + '%', background: 'var(--m' + i + ')' }} />)}
      <small>{new Date(day.from).getDate()}</small>
    </button>)}</div>;
}

function Project({ group: g, peak, inspect }) {
  const landed = g.rows.filter(r => r.status === 'landed').length;
  const Icon = g.project === 'Core' ? Boxes : g.project === 'Studio' ? Layers : Workflow;
  const versions = [...new Set(g.rows.map(r => r.unit.sourceVersion).filter(Boolean))];
  return <div className="pm-project">
    <div className="pm-id"><Icon aria-hidden="true" /><div>
      <small>{g.product}{g.suggested && ' *'}</small><h3>{g.project}</h3>
    </div><small>{versions.length === 1 && 'Source ' + versions[0]}</small></div>
    <p>{g.purpose}</p>
    <div className="pm-rate">{sum(g.days.map(d => sum(d.mix)))} events
      <span>{landed} of {g.rows.length} landed</span></div>
    <div className="pm-track"><i style={{ width: 100 * landed / g.rows.length + '%' }} /></div>
    <Skyline {...{ group: g, peak, inspect }} />
  </div>;
}

function Work({ row, group, inspect, table }) {
  const title = row.unit.title;
  const generic = /^(?:author report|land(?:ing)? note|review report|brief|report)$/i.test(title?.trim());
  const text = row.feature?.title || (!generic && title) || (generic ? row.unit.id.replace(/^(BUG-|DEPLOY-)?(STUDIO|COMPOSE|CORE|COMP)-/, '')
    .replace(/-\d+$/, '').replaceAll('-', ' ').toLowerCase() : row.unit.id) || row.unit.id;
  return <button className="pm-row" type="button" title={text + ' · ' + row.unit.id}
    onClick={() => inspect({ group: group.key, key: row.key })}>
    {table && <span>{group.product === group.project ? group.project : group.product + " / " + group.project}</span>}
    <span className="pm-title">{text}{!table && row.target && ' · ' + row.target}</span>
    {table && <><span>{row.target || 'Unknown'}</span><span>{row.unit.authorModel || 'Unknown'}</span></>}
    <span style={{ color: 'var(--' + tone(row.status) + ')' }}>{row.status}</span>
    {table && <time>{stamp(row.latest)}</time>}
  </button>;
}

function Pages({ total, page, size, set }) {
  if (total <= size) return null;
  return <div className="pm-pages">
    <button type="button" aria-label="Previous items" disabled={!page} onClick={() => set(page - 1)}><ChevronLeft /></button>
    {page * size + 1}–{Math.min(total, (page + 1) * size)} of {total}
    <button type="button" aria-label="Next items" disabled={(page + 1) * size >= total} onClick={() => set(page + 1)}><ChevronRight /></button>
  </div>;
}

function WorkList({ entries, inspect, table = false }) {
  const [offset, set] = useState(0);
  const [sort, order] = useState(false);
  const size = table ? 8 : 4;
  const page = Math.min(offset, Math.max(0, Math.ceil(entries.length / size) - 1));
  const rows = sort ? [...entries].sort((a, b) => a.row.status.localeCompare(b.row.status)) : entries;
  return <div className={table ? 'pm-table' : 'pm-list'}>
    {table && <div className="pm-head"><span>Project</span><span>Work</span><span>Target</span><span>Model</span>
      <button type="button" aria-pressed={sort} onClick={() => { order(!sort); set(0); }}>State ↕</button><span>Latest</span></div>}
    {rows.slice(page * size, (page + 1) * size).map(entry =>
      <Work key={entry.row.key} {...entry} {...{ inspect, table }} />)}
    {!rows.length && <small>No matching work in this project</small>}
    <Pages total={entries.length} {...{ page, size, set }} />
  </div>;
}

export function ProductViews({ groups, layout, inspect, selection, read, update }) {
  const [offset, set] = useState(0);
  const chosen = groups.filter(g => !selection.product || selection.product === g.productId);

  const entries = chosen.flatMap(group => group.rows.filter(r => !selection.status || r.status === selection.status)
    .map(row => ({ group, row }))).sort((a, b) => latest(a.row, b.row));
  const page = Math.min(offset, Math.max(0, Math.ceil(chosen.length / 3) - 1));
  const visible = chosen.slice(page * 3, page * 3 + 3);
  const peak = Math.max(1, ...visible.flatMap(g => g.days.map(d => sum(d.mix))));
  const table = layout === 'command';
  return <>
    <div className="pm-summary"><b>{entries.length} records{selection.status && ' · ' + selection.status}</b> · {chosen.length} groups · 7 days through {stamp(read.asOf)}
      <Pages total={chosen.length} size={3} {...{ page, set }} />
      <div className="mon-key">{labels.map((l, i) => <span key={l}><i style={{ background: 'var(--m' + i + ')' }} />{l}</span>)}</div>
    </div>
    {!entries.length && <p>No matching records this week. <button type="button" onClick={() => update({ product: '', status: '' })}>All products and states</button></p>}
    {selection.status && <small>State filters the work list. Charts and totals include every state.</small>}
    <div className={'pm-grid pm-' + layout}>{visible.map((g, i) =>
      <div key={g.key} className={['pm-card', visible[i - 1]?.productId === g.productId ? 'pm-child' : '',
        visible[i + 1]?.productId === g.productId ? 'pm-parent' : ''].join(' ')} role="group" aria-label={g.product + ' / ' + g.project}>
        {layout === 'landscape' && <b className="pm-root">{g.product}</b>}
        <Project {...{ group: g, peak, inspect }} />
        {!table && <WorkList entries={entries.filter(e => e.group === g)} inspect={inspect} />}
      </div>)}</div>
    {table && <WorkList {...{ entries, inspect, table }} />}
  </>;
}

export function Evidence({ groups, detail, inspect, data, open, change }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  const g = groups.find(group => group.key === detail.group);
  const day = g?.days.find(d => d.from === detail.day);
  const row = g?.rows.find(r => r.key === detail.key);
  const close = () => inspect(null);
  return <dialog ref={ref} className="pm-detail" aria-label="Monitor evidence" onClose={close}>
    <button type="button" onClick={() => ref.current.close()}>Close ×</button>
    <h2>{g ? g.product + ' / ' + g.project : 'Group unavailable'}</h2>
    {day && <><p>{description(day)}</p><WorkList inspect={inspect} key={day.from}
      entries={g.rows.filter(r => r.events.some(e => e.at >= day.from && e.at < day.until)).map(r => ({ group: g, row: r }))} /></>}
    {row && <><p>{row.status} · Target {row.target || 'unknown'} · Model {row.unit.authorModel || 'unknown'} · {stamp(row.latest)}</p>
      <small>{row.suggested ? 'Suggested by work ID' : row.feature?.title || 'Queue record'} · Last seven days</small>
      <RecordDetails {...{ row, data }} open={(...args) => { close(); open(...args); }} change={patch => { close(); change(patch); }} /></>}
    {!day && !row && <p>This selection is no longer in the current reading.</p>}
  </dialog>;
}
