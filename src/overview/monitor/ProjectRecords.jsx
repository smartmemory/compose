// Long results are paged only after explicit drill-down or in Command center.
import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { projectName } from './brief.js';
import { stamp } from './projectActivity.js';

const tone = s => ({ landed: 'done', review: 'next', held: 'held', ready: 'blue', fix: 'held' })[s] || 'muted';
export function Work({ row, group, inspect, table, targets, brief, at }) {
  const title = row.unit.title?.trim();
  const feature = row.feature?.title?.trim();
  // Several jobs can share a feature whose title is an entire planning note.
  const shortName = feature && feature.length <= 160 ? feature : null;
  const generic = /^(?:author report|land(?:ing)? note|review report|brief|report)$/i.test(title?.trim());
  const text = (!generic && title) || shortName || (generic ? row.unit.id.replace(/^(BUG-|DEPLOY-)?(STUDIO|COMPOSE|CORE|COMP)-/, '')
    .replace(/-\d+$/, '').replaceAll('-', ' ').toLowerCase() : row.unit.id) || row.unit.id;
  return <button className="pm-row" type="button" data-record={row.key} data-brief={brief} title={text + ' · ' + row.unit.id}
    onClick={() => inspect({ group: group.key, key: row.key })}>
    {(table || brief) && <span className="pm-owner">{projectName(group)}{row.suggested && <sup>*</sup>}</span>}
    <span className="pm-title">{text}{!table && row.target && ' · ' + row.target}</span>
    {targets && <span className="pm-target">{row.target || 'Unknown'}</span>}
    {table && <span className="pm-model">{row.unit.authorModel || 'Unknown'}</span>}
    {brief === 'landings' ? <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleTimeString('en-US',
      { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}</time> :
      <span className="pm-state" style={{ color: 'var(--' + tone(row.status) + ')' }}>{row.status}</span>}
    {table && <time>{stamp(row.latest)}</time>}
  </button>;
}

export function RecordSearch({ total, value, change, label, placeholder }) {
  if (total <= 4 && !value) return null;
  return <input className="pm-find" type="search" maxLength={180} placeholder={placeholder} aria-label={label}
    value={value ?? ''} onChange={e => change(e.target.value)}
    onKeyDown={e => {
      if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.closest('dialog').close();
    }} />;
}

function Pages({ total, page, size, set }) {
  if (total <= size) return null;
  return <div className="pm-pages">
    <button type="button" aria-label="Previous items" disabled={!page} onClick={() => set(page - 1)}><ChevronLeft /></button>
    {page * size + 1}–{Math.min(total, (page + 1) * size)} of {total}
    <button type="button" aria-label="Next items" disabled={(page + 1) * size >= total} onClick={() => set(page + 1)}><ChevronRight /></button>
  </div>;
}

// `place` = {page, sort, set} keeps the page and the order outside, as Command center does in the address.
export function WorkList({ entries, inspect, table = false, start = 0, onPage, place }) {
  const [kept, keep] = useState({ page: start, sort: false });
  const { page: offset, sort, set = keep } = place ?? kept;
  const targets = table && entries.some(entry => entry.row.target);
  const size = table ? 8 : 12;
  const page = Math.min(offset, Math.max(0, Math.ceil(entries.length / size) - 1));
  const rows = sort ? [...entries].sort((a, b) => a.row.status.localeCompare(b.row.status)) : entries;
  return <div className={table ? 'pm-table' : 'pm-list'} data-targets={targets || undefined}>
    {table && <div className="pm-head"><span>Project</span><span>Work</span>{targets && <span>Target</span>}<span>Model</span>
      <button type="button" aria-pressed={sort} onClick={() => set({ page: 0, sort: !sort })}>State ↕</button><span>Latest</span></div>}
    {rows.slice(page * size, (page + 1) * size).map(entry =>
      <Work key={entry.row.key} {...entry} table={table} targets={targets} inspect={next => inspect(next, page)} />)}
    {!rows.length && <small>No matching work in this project</small>}
    <Pages total={entries.length} {...{ page, size }} set={n => { set({ page: n, sort }); onPage?.(n); }} />
  </div>;
}
