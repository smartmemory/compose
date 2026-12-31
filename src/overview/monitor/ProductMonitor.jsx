// Workspace-scoped product orientation. Keep historical Monitor links on
// their original activity view and reuse the existing record-to-task handoff.
import React, { useMemo, useState } from 'react';
import { monitorScope, withMonitor } from '../../../lib/monitor-location.js';
import { noRoadmapYet } from '../../lib/roadmapStart.js';
import ExpandVisual from '../../components/ExpandVisual.jsx';
import { portfolio } from './portfolio.js';
import { ProductViews, Evidence } from './ProductViews.jsx';
import './products.css';

const layouts = { portfolio: 'Portfolio', landscape: 'Landscape', command: 'Command center', activity: 'Activity' };
const all = list => [...new Set(list)].sort();

function select(workspace, next) {
  const url = withMonitor(location.search, workspace, next);
  history.replaceState(history.state, '', url || location.pathname);
  window.dispatchEvent(new Event('compose:reader-place'));
}

function Filters({ groups, scope, update }) {
  const products = new Map(groups.map(g => [g.productId, g.product]));
  const states = all(groups.flatMap(g => g.rows.map(r => r.status)));
  if (scope.product && !products.has(scope.product)) products.set(scope.product, scope.product);
  if (scope.status && !states.includes(scope.status)) states.push(scope.status);
  return <>
    <select aria-label="Product" value={scope.product || ''} onChange={e => update({ product: e.target.value })}>
      <option value="">All products</option>{[...products].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
    <select aria-label="Queue state" value={scope.status || ''} onChange={e => update({ status: e.target.value })}>
      <option value="">All states</option>{states.map(s => <option key={s}>{s}</option>)}
    </select>
  </>;
}

export function ProductMonitor({ read, roadmap, selection, workspaceId, data, open }) {
  // useHistory retains the last reading only for the same workspace and scope.
  const { features, portfolio: registry, error, status } = roadmap ?? {};
  const groups = useMemo(() => portfolio(read, features, workspaceId, registry), [read, features, workspaceId, registry]);
  // Existing shared links may name a product by its former display label.
  const match = groups.find(g => g.productId === selection.product) ||
    groups.find(g => g.product === selection.product);
  // Even a matching queue label can represent only part of a product until the links arrive.
  const pending = selection.product && !features && status === 'reading';
  const unavailable = !features && status === 'unread' && !noRoadmapYet(error);
  const scope = match ? { ...selection, product: match.productId } : selection;
  const { layout } = monitorScope(selection);
  const [detail, inspect] = useState(null);
  const update = patch => select(workspaceId, { ...scope, layout, ...patch });
  const activity = layout === 'activity';
  return <div className="pm" data-visual="panel">
    <div className="pm-top" role="group" aria-label="Monitor layout">
      {Object.entries(layouts).map(([id, label]) =>
        <button key={id} type="button" aria-pressed={layout === id}
          onClick={() => id !== layout && update({ layout: id })}>{label}</button>)}
      {!activity && <><Filters scope={scope} {...{ groups, update }} /><ExpandVisual name="product overview" /></>}
    </div>
    {!activity && <>
      {error && features && <p className="caution" role="status">Showing last known roadmap links. Refresh failed.</p>}
      {pending && <p role="status">Reading roadmap links for this product…</p>}
      {unavailable && <p className="caution" role="alert">
        Could not load roadmap links. {selection.product ? 'The product count is unknown.' : 'Product groups may be incomplete.'}{' '}
        {roadmap.refresh && <button type="button" onClick={roadmap.refresh}>Retry</button>}
      </p>}
      {!pending && !(unavailable && selection.product) &&
        <ProductViews key={JSON.stringify([layout, selection.product, selection.status])}
          {...{ groups, layout, inspect, selection: scope, read, update }} />}
      {detail && <Evidence {...{ detail, groups, inspect, data, open }}
        change={patch => select(workspaceId, patch)} />}
      <small className="pm-foot">* Suggested by work ID · Progress counts queue records, not releases.
        {read.partial && ' Partial coverage.'}{read.stale && ' Last known reading.'}
        {!pending && status === 'reading' && ' Reading roadmap links…'}</small>
      <h2 className="pm-all">Workspace activity · separate filters</h2>
    </>}
  </div>;
}
