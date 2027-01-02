// Workspace-scoped product orientation. Keep historical Monitor links on
// their original activity view and reuse the existing record-to-task handoff.
import React, { useLayoutEffect, useMemo, useState } from 'react';
import { monitorScope, withMonitor } from '../../../lib/monitor-location.js';
import ExpandVisual from '../../components/ExpandVisual.jsx';
import { openHistory, pathUrl } from '../../components/roadmap/reader/historyLinks.js';
import { pushUrl } from '../place.js';
import { MonitorRoadmap } from './MonitorRecords.jsx';
import { briefOf } from './brief.js';
import { holdPlace } from './holdPlace.js';
import { useProductScope } from './useProductScope.js';
import { ProductViews, Evidence } from './ProductViews.jsx';
import './products.css';
import { ReadingProject } from '../ReadingProject.jsx';
import './projectCard.css';

const layouts = { portfolio: 'Portfolio', landscape: 'Landscape', command: 'Command center', activity: 'Activity' };
const all = list => [...new Set(list)].sort();

function select(workspace, next) {
  holdPlace();
  const url = withMonitor(location.search, workspace, next);
  history.replaceState(history.state, '', url || location.pathname);
  window.dispatchEvent(new Event('compose:reader-place'));
}

function Filters({ groups, scope, update, filter }) {
  const { products, ambiguous } = filter;
  const states = all(groups.flatMap(g => g.rows.map(r => r.status)));
  if (scope.status && !states.includes(scope.status)) states.push(scope.status);
  return <>
    <select aria-label="Product" value={scope.product || ''} onChange={e => update({ product: e.target.value })}>
      {ambiguous && <option disabled value={scope.product}>Choose a product</option>}
      <option value="">All products</option>{[...products].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
    <select aria-label="Queue state" value={scope.status || ''} onChange={e => update({ status: e.target.value })}>
      <option value="">All states</option>{states.map(s => <option key={s}>{s}</option>)}
    </select>
  </>;
}

// Use the existing queue reading as the clock. Polling History would evict
// snapshots held by other open views.
function LinkTime({ roadmap, asOf }) {
  const at = roadmap?.linksReadAt;
  if (!Number.isFinite(at)) return null;
  const time = new Date(at);
  const behind = asOf - at >= 60_000;
  return <span className="pm-link-time">Roadmap links read{' '}
    <time dateTime={time.toISOString()}>{time.toLocaleString('en-US', { month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', second: '2-digit' })}</time>
    {behind && ' · Queue is newer'}
    {(behind || roadmap.error) && roadmap.refresh &&
      <button type="button" onClick={roadmap.refresh}>Refresh links</button>}
  </span>;
}

// Closing the old workspace also closes any detail tied to its queue.
export function ProductMonitor(props) {
  return <WorkspaceProducts key={props.workspaceId} {...props} />;
}

function WorkspaceProducts(props) {
  const { read, roadmap, selection, workspaceId, data, open, dates, period, children, renderHold, decide, replay } = props;
  const { features, error, status } = roadmap ?? {};
  const model = useProductScope(props);
  const { groups, filter, blocked, loading, pending, unavailable, visible, gaps } = model;
  const chosenGaps = model.product ? gaps.filter(g => g.product === model.product) : [];
  const brief = useMemo(() => briefOf(visible, period, read.asOf), [visible, period, read.asOf]);
  const scope = { ...selection, product: model.product };
  const { layout } = monitorScope(selection);
  // The return place belongs to the chart history entry. A copied Flow URL
  // contains only the workspace and interval, never the queue or popup search.
  const [detail, inspect] = useState(() => {
    const prior = history.state?.monitorEvidence;
    if (prior?.workspace === workspaceId && prior.layout === layout) return prior.detail;
    const marker = history.state?.replayReturn;
    if (!replay || marker?.origin !== 'Monitor' || marker.workspace !== workspaceId || marker.layout !== layout ||
      !period?.some(day => day.from === marker.from && day.until === marker.until)) return null;
    return { group: marker.group, day: marker.from, choices: marker.choices, find: marker.find, page: marker.page, returning: true };
  });
  useLayoutEffect(() => {
    const { monitorEvidence, replayReturn, ...state } = history.state ?? {};
    if (monitorEvidence || replayReturn?.origin === 'Monitor') history.replaceState(state, '');
  }, []);
  const replayDay = replay && (({ from, until }) => {
    const { group, choices, find, page } = detail;
    const replayReturn = { origin: 'Monitor', workspace: workspaceId, layout, group, choices, from, until, find, page };
    history.replaceState({ ...history.state, replayReturn }, '');
    replay(workspaceId, { from, until }, { origin: 'Monitor' });
  });
  const update = patch => {
    const narrowed = 'product' in patch || 'status' in patch;
    select(workspaceId, { ...scope, layout, ...(narrowed && { page: null, record: null, listPage: null }), ...patch });
  };
  // Use the project-qualified link. An older plan change can predate this Monitor interval.
  const leave = url => pushUrl(url, detail && { monitorEvidence: { workspace: workspaceId, layout, detail } });
  const visit = props.onNavigate && workspaceId && status === 'ready' && !error && !read.stale ? {
    features,
    history: feature => openHistory({ workspace: workspaceId, feature }, props.onNavigate, leave),
    path: target => {
      leave(pathUrl(window.location.search, workspaceId, target));
      props.onNavigate('roadmap-map');
    },
  } : null;
  const activity = layout === 'activity';
  const early = loading && !pending && !activity;
  return <MonitorRoadmap.Provider value={visit}>
    <div className="pm" data-visual="panel">
      <div className="pm-top">
        <div className="pm-layout" role="group" aria-label="Monitor layout">
          {Object.entries(layouts).map(([id, label]) =>
            <button key={id} type="button" aria-pressed={layout === id}
              onClick={() => id !== layout && update({ layout: id })}>{label}</button>)}
        </div>
        {dates}
        <div className="pm-scope">
          <ReadingProject id={workspaceId} />
          <Filters {...{ groups, scope, filter, update }} />
          {!activity && <ExpandVisual name="product overview" />}
        </div>
      </div>
      {error && features && <p className="caution" role="status">Showing last known roadmap links. Refresh failed.</p>}
      {pending && <p role="status">Reading roadmap links for this product…</p>}
      {early && <p role="status">Reading roadmap links…</p>}
      {unavailable && <p className="caution" role="alert">
        Could not load roadmap links. {selection.product ? 'The product count is unknown.' : 'Product groups may be incomplete.'}{' '}
        {roadmap.refresh && <button type="button" onClick={roadmap.refresh}>Retry</button>}
      </p>}
      {chosenGaps.map(({ label, why }) => <p className="caution" role="status" key={label}>
        {label} is listed, but {why}. Its planned work is unknown here, not zero.
      </p>)}
      {filter.ambiguous && <p className="caution" role="alert">
        “{selection.product}” matches more than one product. Choose the product by ID to see its records.
      </p>}
      {!activity && !blocked && !early && <ProductViews savedChoices={detail?.choices} key={JSON.stringify([layout, model.product, selection.status, period?.[0]?.from])}
        {...{ groups: visible, layout, inspect, selection: scope, read, update, period, brief }} />}
      {detail && !loading && <Evidence {...{ detail, replayDay, groups: visible, inspect, data, open, renderHold, decide, asOf: read.asOf, brief, read, selection: scope }}
        change={patch => select(workspaceId, { ...scope, ...patch, layout: 'activity', page: null, record: null })} />}
      <small className="pm-foot">
        <LinkTime roadmap={roadmap} asOf={read.asOf} />
        {!activity && !early && visible.some(g => g.suggested) && <span>* Suggested by work ID</span>}
        {!!gaps.length && !chosenGaps.length && <span>Listed without a roadmap: {gaps.map(g => g.label).join(', ')}. Not counted as empty.</span>}
        {read.partial && ' Partial coverage.'}{read.stale && ' Last known reading.'}
        {!pending && !early && status === 'reading' && ' Reading roadmap links…'}
      </small>
      {!activity && !blocked && <h2 className="pm-all">Activity details</h2>}
    </div>
    {!blocked && children?.(model)}
  </MonitorRoadmap.Provider>;
}
