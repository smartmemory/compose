// Monitor owns a time selection. Flow opens its own receipts for those instants.
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, RotateCcw, X } from 'lucide-react';
import { monitorLocation, monitorScope, withMonitor } from '../../../lib/monitor-location.js';
import { useUnitIndex, refreshUnitIndex } from '../../lib/useUnitIndex.js';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { newsAfter } from '../../components/cockpit/what/whatRules.js';
import { useVisit } from '../../components/cockpit/what/useVisit.js';
import ExpandVisual from '../../components/ExpandVisual.jsx';
import { useSuiteSearch } from '../destinations.js';
import { visitFlow } from '../activity/visit.js';
import { dayKey, daysEnding, inspectIndex, kinds, labels, profile, recentChanges } from './profile.js';
import { LaneGrid, StateBoard, TimeGrid } from './MonitorCharts.jsx';
import { MonitorRecords } from './MonitorRecords.jsx';
import './monitor.css';
import { ProductMonitor } from './ProductMonitor.jsx';

const fmt = n => n.toLocaleString('en-US');
const charts = { skyline: 'Skyline', trend: 'Trend', calendar: 'Calendar', board: 'Board' };
const totals = ['Lane records', 'Dispatched', 'Reviewed', 'With fixes', 'Landed'];
const hints = ['Dated activity', 'With start time', 'With review time', 'Dated fix entries', 'With landing time'];
const list = (records, key) => [...new Set(records.map(r => r.unit[key]).filter(Boolean))].sort();
const reset = (id, scope = {}) => {
  history.replaceState(history.state, '', withMonitor(location.search, id, scope) || location.pathname);
  window.dispatchEvent(new Event('compose:reader-place'));
};

function Filters({ read, selection: s, change, end, days, reset }) {
  const lanes = useMemo(() => list(read.records, 'lane'), [read]);
  const repos = useMemo(() => list(read.records, 'repo'), [read]);
  const today = dayKey(new Date(read.asOf));
  const dates = patch => change({ from: null, until: null, ...patch });
  const shift = n => {
    const date = new Date(end + 'T00:00:00');
    date.setDate(date.getDate() + n * days);
    dates({ end: dayKey(date) < today ? dayKey(date) : today });
  };
  return <div className="mon-filter">
    <input type="search" aria-label="Find work records" maxLength={180} placeholder="Find work or feature" value={s.find ?? ''}
      onChange={e => change({ find: e.target.value })} />
    <select aria-label="Repository" value={s.repo ?? ''} onChange={e => change({ repo: e.target.value })}>
      <option value="">All repositories</option>{repos.map(r => <option key={r}>{r}</option>)}<option value="?">Unrecorded</option>
    </select>
    <select aria-label="Monitor lane" value={s.lane ?? ''} onChange={e => change({ lane: e.target.value })}>
      <option value="">All lanes</option>{lanes.map(l => <option key={l}>{l}</option>)}
    </select>
    <select aria-label="Monitor period" value={days} onChange={e => dates({ days: +e.target.value })}>
      {[1, 7, 14, 28].map(n => <option value={n} key={n}>{n === 1 ? 'One day' : n + ' days'}</option>)}
    </select>
    <span className="mon-dates">
      <button type="button" aria-label="Previous period" onClick={() => shift(-1)}><ChevronLeft /></button>
      <input type="date" aria-label="Period ending" value={end} max={today} onChange={e => {
        if (e.target.value && e.target.validity.valid) dates({ end: e.target.value });
      }} />
      <button type="button" aria-label="Next period" disabled={end >= today} onClick={() => shift(1)}><ChevronRight /></button>
    </span>
    <button type="button" onClick={reset}><RotateCcw /> Reset</button>
  </div>;
}

function Metrics({ result, selection, change }) {
  return <div role="group" aria-label="Records with activity" className="mon-metrics">
    {[null, ...kinds].map((k, i) => <button type="button" key={totals[i]} aria-pressed={(selection.kind ?? null) === k}
      onClick={() => change({ kind: selection.kind === k ? null : k })} style={{ '--tone': i ? 'var(--m' + (i - 1) + ')' : 'var(--accent)' }}>
      <span><i className="mon-dot" />{totals[i]}</span><b>{fmt(result.totals[k ?? 'all'])}</b>
      <small>{hints[i]}</small>
    </button>)}
  </div>;
}

function Activity({ result, selection, change, workspaceId, asOf }) {
  const { chart = 'skyline' } = selection;
  const from = selection.from ?? result.buckets[0].from, until = selection.until ?? result.buckets.at(-1).until;
  const [extending, setExtending] = useState(false);
  const selected = result.buckets.filter(b => b.from < until && b.until > from);
  const label = selected.length === 1 ? selected[0].title : selected[0].label + ' to ' + selected.at(-1).label;
  const select = (bucket, lane = selection.lane, shift = false) => {
    const extend = (extending || shift) && selection.from != null;
    const clear = !extend && bucket.from === from && bucket.until === until && lane === selection.lane;
    setExtending(false);
    change({ lane, from: clear ? null : extend ? Math.min(from, bucket.from) : bucket.from,
      until: clear ? null : extend ? Math.max(until, bucket.until) : bucket.until });
  };
  useEffect(() => { setExtending(false); }, [selection.from, selection.until, chart]);
  return <div data-visual="panel" className="mon-visual">
    <div className="mon-section">
      <h2>Activity profile</h2><span aria-live="polite">{fmt(result.events.length)} events</span>
      <button type="button" data-focus="monitor-flow" title="Open workspace handoffs for this interval"
        onClick={() => visitFlow(workspaceId, { from, until }, { origin: 'Monitor' })}>Flow <ArrowRight /></button>
      <ExpandVisual name="activity profile" />
    </div>
    <div className="mon-plot">
      <div>
        <div className="mon-switch" role="group" aria-label="Activity view">
          {Object.entries(charts).map(([id, text]) => <button key={id} type="button"
            onClick={() => change({ chart: id }, true)} aria-pressed={chart === id}>{text}</button>)}
          {selection.from != null && chart !== 'board' && <button type="button" aria-pressed={extending}
            onClick={() => setExtending(!extending)}>Extend interval</button>}
          {selection.from != null && <button type="button" className="mon-clear" aria-label={'Clear interval · ' + label} onClick={() => change({ from: null, until: null })}>
            {label} <X /></button>}
        </div>
        {extending && <p role="status">Choose a second time to include everything between the two marks.</p>}
        <div className="mon-key">
          {labels.map((l, i) => <span key={l}><i className="mon-dot" style={{ background: 'var(--m' + i + ')' }} />{l} · {fmt(result.mix[i])}</span>)}
        </div>
        {chart === 'board' ? <StateBoard {...{ result, selection, change }} /> : <TimeGrid {...{ result, selection, select, asOf }} />}
      </div>
      <LaneGrid {...{ result, selection, change, select }} />
    </div>
  </div>;
}

export function Dashboard({ read, roadmap, selection, workspaceId, data, open, source, since, shown }) {
  const days = selection.days ?? 14;
  const end = selection.end ?? dayKey(new Date(read.asOf));
  const period = useMemo(() => daysEnding(end, days), [end, days]);
  const result = useMemo(() => {
    if (!period.length) return null;
    const next = profile(read.records, period, selection);
    if (selection.sort === 'oldest') next.records.reverse();
    if (selection.sort === 'lane') next.records.sort((a, b) => a.unit.lane.localeCompare(b.unit.lane));
    return next;
  }, [read, period, selection]);
  const change = (patch, keepRecord = false) => {
    const next = { ...selection, ...monitorScope(selection), end, days, ...(!keepRecord && { page: null, record: null }), ...patch };
    history.replaceState(history.state, '', withMonitor(location.search, workspaceId, next));
    window.dispatchEvent(new Event('compose:reader-place'));
  };
  const invalid = !result || selection.invalid || (selection.from != null &&
    (selection.from < period[0].from || selection.until > period.at(-1).until));
  useEffect(() => {
    if (invalid || read.partial || read.stale || !shown) return;
    const cover = () => { if (document.visibilityState !== 'hidden') shown(read.asOf); };
    cover();
    document.addEventListener('visibilitychange', cover);
    return () => document.removeEventListener('visibilitychange', cover);
  }, [invalid, read, shown]);
  if (invalid) {
    return <p className="caution" role="alert">This Monitor selection is outside the current project or period.
      <button type="button" onClick={() => reset(workspaceId)}>Reset selection</button></p>;
  }
  const shared = { selection, result, change, workspaceId, reset: () => reset(workspaceId, monitorScope(selection)) };
  return <section className="mon-profile" aria-label="Project activity">
    <ProductMonitor {...{ read, roadmap, selection, workspaceId, data, open }} />
    <Filters {...{ ...shared, read, end, days }} />
    <div className="mon-caption">
      <span>Queue milestones · {Intl.DateTimeFormat().resolvedOptions().timeZone} · Read {new Date(read.asOf).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>
      {since != null && <strong>{fmt(since)} {since === 1 ? 'record' : 'records'} changed since your last visit</strong>}
      {source.stale && <strong>Last known reading</strong>}{read.partial && <strong>Partial coverage · counts may be incomplete or repeated</strong>}
      {(source.stale || read.partial) && <button type="button" onClick={() => refreshUnitIndex(Date.now())}>Retry</button>}
    </div>
    <Metrics {...shared} />
    <Activity {...shared} asOf={read.asOf} />
    <MonitorRecords {...{ ...shared, data, open }} />
  </section>;
}

export function ActivityProfile({ workspaceId, ...props }) {
  const source = useUnitIndex(workspaceId);
  const { workspace } = useWorkspace();
  const project = workspace?.id === workspaceId ? workspace.root : null;
  const visit = useVisit(project, { again: true });
  const search = useSuiteSearch();
  const selection = useMemo(() => monitorLocation(search, workspaceId), [search, workspaceId]);
  const index = source.project === workspaceId ? source.data : null;
  const read = useMemo(() => inspectIndex(index, source.stale), [index, source.stale]);
  const since = recentChanges(read, visit.after == null ? null : newsAfter(visit.after));
  useEffect(() => {
    if (index && visit.after && document.visibilityState !== 'hidden' && read.asOf <= visit.after) refreshUnitIndex(visit.after);
  }, [workspaceId, visit.after, Boolean(index)]);
  const shown = project && (visit.after == null || (since != null && read.asOf > visit.after)) ? visit.shown : null;
  if (source.error && !index) return <p className="caution">Activity could not be read.
    <button type="button" onClick={() => refreshUnitIndex(Date.now())}>Retry</button></p>;
  if (!read.available) {
    if (index && Object.keys(selection).length) return <p className="caution" role="alert">
      This project has no matching activity source. <button type="button" onClick={() => reset(workspaceId)}>Reset selection</button>
    </p>;
    return null;
  }
  if (!read.records.length && !read.partial && !read.stale && !Object.keys(selection).length) return null;
  return <Dashboard {...{ ...props, read, source, workspaceId, selection, since, shown }} />;
}
