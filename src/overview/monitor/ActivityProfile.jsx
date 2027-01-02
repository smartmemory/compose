// Monitor owns a time selection. Flow opens its own receipts for those instants.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, RotateCcw, X } from 'lucide-react';
import { monitorLocation, monitorScope, withMonitor } from '../../../lib/monitor-location.js';
import { useUnitIndex, refreshUnitIndex } from '../../lib/useUnitIndex.js';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { monitorVisit, newsAfter } from '../../components/cockpit/what/whatRules.js';
import { useVisit } from '../../components/cockpit/what/useVisit.js';
import ExpandVisual from '../../components/ExpandVisual.jsx';
import { useSuiteSearch } from '../destinations.js';
import { visitFlow } from '../activity/visit.js';
import { dayKey, daysEnding, inspectIndex, kinds, labels, profile, recentChanges } from './profile.js';
import { LaneGrid, StateBoard, TimeGrid } from './MonitorCharts.jsx';
import { MonitorRecords } from './MonitorRecords.jsx';
import { QueueHold } from './QueueHold.jsx';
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

function Period({ read, change, end, days }) {
  const today = dayKey(new Date(read.asOf));
  const dates = patch => change({ from: null, until: null, ...patch });
  const shift = n => {
    const date = new Date(end + 'T00:00:00');
    date.setDate(date.getDate() + n * days);
    dates({ end: dayKey(date) < today ? dayKey(date) : today });
  };
  return <div className="pm-period" role="group" aria-label="Dates for all views">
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
  </div>;
}

function Filters({ read, selection: s, change, reset, showMatches }) {
  const lanes = useMemo(() => list(read.records, 'lane'), [read]);
  const repos = useMemo(() => list(read.records, 'repo'), [read]);
  return <div className="mon-filter">
    <input type="search" aria-label="Find work records" maxLength={180} placeholder="Find work or feature" value={s.find ?? ''}
      onKeyDown={e => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || !s.find?.trim()) return;
        e.preventDefault();
        showMatches();
      }}
      onChange={e => change({ find: e.target.value })} />
    <select aria-label="Repository" value={s.repo ?? ''} onChange={e => change({ repo: e.target.value })}>
      <option value="">All repositories</option>{repos.map(r => <option key={r}>{r}</option>)}<option value="?">Unrecorded</option>
    </select>
    <select aria-label="Monitor lane" value={s.lane ?? ''} onChange={e => change({ lane: e.target.value })}>
      <option value="">All lanes</option>{lanes.map(l => <option key={l}>{l}</option>)}
    </select>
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

function Activity({ result, selection, change, workspaceId, asOf, workElsewhere }) {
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
      {!workElsewhere && <button type="button" data-focus="monitor-flow" title="Open workspace handoffs for this interval"
        onClick={() => visitFlow(workspaceId, { from, until }, { origin: 'Monitor' })}>Flow <ArrowRight /></button>}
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

export function Dashboard({ read, roadmap, selection, workspaceId, data, open, source, since, shown, renderHold, decide, replay, onNavigate }) {
  const days = selection.days ?? 14;
  const end = selection.end ?? dayKey(new Date(read.asOf));
  const period = useMemo(() => daysEnding(end, days), [end, days]);
  const change = (patch, keepRecord = false) => {
    const moved = 'days' in patch || 'end' in patch; // another period is another table, read from its first page
    const next = { ...selection, ...monitorScope(selection), end, days, ...(!keepRecord && { page: null, record: null }),
      ...(moved && { listPage: null }), ...patch };
    history.replaceState(history.state, '', withMonitor(location.search, workspaceId, next));
    window.dispatchEvent(new Event('compose:reader-place'));
  };
  const invalid = !period.length || selection.invalid || (selection.from != null &&
    (selection.from < period[0].from || selection.until > period.at(-1).until));
  if (invalid) {
    return <p className="caution" role="alert">This Monitor selection is outside the current project or period.
      <button type="button" onClick={() => reset(workspaceId)}>Reset selection</button></p>;
  }
  return <section className="mon-profile" aria-label="Project activity">
    {data.workElsewhere && <small>Project records only. The workflow feed belongs to a different project.</small>}
    <ProductMonitor {...{ read, roadmap, selection, workspaceId, onNavigate, data, open, period, renderHold, decide }}
      replay={data.workElsewhere ? null : replay}
      dates={<Period {...{ read, change, end, days }} />}>
      {({ records }) => <ActivityDetails {...{ records, read, selection, period, change, workspaceId, data, open, source, since, shown, renderHold, decide }} />}
    </ProductMonitor>
  </section>;
}

function ActivityDetails({ records, read, selection, period, change, workspaceId, data, open, source, since, shown, renderHold, decide }) {
  const result = useMemo(() => {
    const next = profile(records, period, selection);
    if (selection.sort === 'oldest') next.records.reverse();
    if (selection.sort === 'lane') next.records.sort((a, b) => a.unit.lane.localeCompare(b.unit.lane));
    return next;
  }, [records, period, selection]);
  useEffect(() => {
    if (selection.product || selection.status || read.partial || read.stale || !shown) return;
    const cover = () => { if (document.visibilityState !== 'hidden') shown(read.asOf); };
    cover();
    document.addEventListener('visibilitychange', cover);
    return () => document.removeEventListener('visibilitychange', cover);
  }, [selection.product, selection.status, read, shown]);
  const results = useRef(null);
  const matches = result.records.length;
  const showMatches = () => results.current?.querySelector('button.mon-row')?.focus();
  const shared = { selection, result, change, workspaceId, reset: () => reset(workspaceId, monitorScope(selection)) };
  return <>
    <Filters {...{ ...shared, read, showMatches }} />
    <div className="mon-caption">
      {selection.find?.trim() && <div aria-live="polite">
        {matches ? <button type="button" onClick={showMatches}>Show {fmt(matches)} matching {matches === 1 ? 'record' : 'records'}</button>
          : 'No matching milestones in this view'}
      </div>}
      {result.readyOnly > 0 && <small>{result.readyOnly} ready without milestones in this interval</small>}
      <span>Queue milestones · {Intl.DateTimeFormat().resolvedOptions().timeZone} · Read {new Date(read.asOf).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>
      {since != null && !selection.product && !selection.status && <strong>{fmt(since)} {since === 1 ? 'record' : 'records'} changed since your last visit</strong>}
      {source.stale && <strong>Last known reading</strong>}{read.partial && <strong>Partial coverage · counts may be incomplete or repeated</strong>}
      {(source.stale || read.partial) && <button type="button" onClick={() => refreshUnitIndex(Date.now())}>Retry</button>}
    </div>
    <Metrics {...shared} />
    <Activity {...shared} asOf={read.asOf} workElsewhere={data.workElsewhere} />
    <MonitorRecords {...{ ...shared, results, data, open, renderHold, decide }} />
  </>;
}

// Without records of its own a project has no views here, and the page says so instead of leaving them out silently.
function ViewsAbsent({ workElsewhere, empty, selected, workspaceId }) {
  const why = empty ? 'The work lists of this project hold no records yet' : 'This project has no matching activity source';
  return <p className={selected ? 'caution' : 'muted'} role={selected ? 'alert' : 'status'} data-testid="monitor-views-absent">
    {why}, so Portfolio, Landscape, Command center and Activity are not shown.{' '}
    {workElsewhere && 'The work read here is recorded in another project. Open that project’s Monitor to see its records.'}
    {selected && <> <button type="button" onClick={() => reset(workspaceId)}>Reset selection</button></>}
  </p>;
}

// Questions and charts share one project-scoped reading. Attention remains
// available when there is no queue or the chart selection cannot load.
export function ActivityProfile({ workspaceId, renderAttention, ...props }) {
  const source = useUnitIndex(workspaceId);
  const index = source.project === workspaceId ? source.data : null;
  const read = useMemo(() => inspectIndex(index, source.stale), [index, source.stale]);
  return <>
    {renderAttention?.(read)}
    <ActivityBody {...props} {...{ workspaceId, source, index, read }} />
  </>;
}

function ActivityBody({ workspaceId, openProject, source, index, read, ...props }) {
  const { workspace } = useWorkspace();
  const project = workspace?.id === workspaceId ? workspace.root : null;
  const visit = useVisit(monitorVisit(project), { again: true });
  const search = useSuiteSearch();
  const selection = useMemo(() => monitorLocation(search, workspaceId), [search, workspaceId]);
  const since = recentChanges(read, visit.after == null ? null : newsAfter(visit.after));
  useEffect(() => {
    if (index && visit.after && document.visibilityState !== 'hidden' && read.asOf <= visit.after) refreshUnitIndex(visit.after);
  }, [workspaceId, visit.after, Boolean(index)]);
  const shown = project && (visit.after == null || (since != null && read.asOf > visit.after)) ? visit.shown : null;
  // Even if the new project has no records, the original selection can
  // still be opened in the workspace named on its own history entry.
  const original = selection.invalid && new URLSearchParams(search).get('monitorWorkspace');
  if (original && original !== workspaceId && !monitorLocation(search, original).invalid) {
    return <p className="caution" role="alert">
      This Monitor selection is outside the current project. It belongs to <strong>{original}</strong>.{' '}
      {openProject && <button type="button" onClick={() => openProject(original)}>Open original project</button>}
      <button type="button" onClick={() => reset(workspaceId)}>Reset selection</button>
    </p>;
  }
  if (source.error && !index) return <p className="caution">Activity could not be read.
    <button type="button" onClick={() => refreshUnitIndex(Date.now())}>Retry</button></p>;
  const selected = Object.keys(selection).length > 0;
  const absent = { workElsewhere: props.data?.workElsewhere, selected, workspaceId };
  if (!read.available) return index ? <ViewsAbsent {...absent} /> : null;
  if (!read.records.length && !read.partial && !read.stale && !selected) return <ViewsAbsent {...absent} empty />;
  // A project can own lanes in the index even when the workflow feed
  // belongs elsewhere. Use only those lanes and keep workflow links off.
  return <Dashboard replay={visitFlow} {...{ ...props, read, source, workspaceId, selection, since, shown }}
    renderHold={row => <QueueHold row={row} workspace={workspaceId} />}
    decide={props.error || read.stale || props.data.workElsewhere ? null : props.decide} />;
}
