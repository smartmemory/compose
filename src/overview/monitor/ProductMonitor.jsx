// Workspace-scoped product orientation. Keep historical Monitor links on
// their original activity view and reuse the existing record-to-task handoff.
import React, { useMemo, useState } from 'react';
import { withMonitor } from '../../../lib/monitor-location.js';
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
  const products = all(groups.map(g => g.product));
  const states = all(groups.flatMap(g => g.rows.map(r => r.status)));
  if (scope.product && !products.includes(scope.product)) products.push(scope.product);
  if (scope.status && !states.includes(scope.status)) states.push(scope.status);
  return <>
    <select aria-label="Product" value={scope.product || ''} onChange={e => update({ product: e.target.value })}>
      <option value="">All products</option>{products.map(p => <option key={p}>{p}</option>)}
    </select>
    <select aria-label="Queue state" value={scope.status || ''} onChange={e => update({ status: e.target.value })}>
      <option value="">All states</option>{states.map(s => <option key={s}>{s}</option>)}
    </select>
  </>;
}

export function ProductMonitor({ read, roadmap, selection, workspaceId, data, open }) {
  const features = roadmap?.status === 'ready' && !roadmap.error ? roadmap.features : null;
  const groups = useMemo(() => portfolio(read, features, workspaceId), [read, features, workspaceId]);
  const layout = selection.layout || (Object.keys(selection).length ? 'activity' : 'portfolio');
  const [detail, inspect] = useState(null);
  const update = patch => select(workspaceId, { layout, product: selection.product, status: selection.status, ...patch });
  const activity = layout === 'activity';
  return <div className="pm" data-visual="panel">
    <div className="pm-top" role="group" aria-label="Monitor layout">
      {Object.entries(layouts).map(([id, label]) =>
        <button key={id} type="button" aria-pressed={layout === id}
          onClick={() => id !== layout && update({ layout: id })}>{label}</button>)}
      {!activity && <><Filters scope={selection} {...{ groups, update }} /><ExpandVisual name="product overview" /></>}
    </div>
    {!activity && <>
      <ProductViews key={JSON.stringify([layout, selection.product, selection.status])}
        {...{ groups, layout, inspect, selection, read, update }} />
      {detail && <Evidence {...{ detail, groups, inspect, data, open }}
        change={patch => select(workspaceId, patch)} />}
      <small className="pm-foot">* Suggested by work ID · Progress counts queue records, not releases.
        {read.partial && ' Partial coverage.'}{read.stale && ' Last known reading.'}
        {roadmap?.status === 'reading' && ' Reading roadmap links…'}
        {(roadmap?.error || roadmap?.status === 'unread') && ' Roadmap links unavailable.'}</small>
      <h2 className="pm-all">Workspace activity · separate filters</h2>
    </>}
  </div>;
}
