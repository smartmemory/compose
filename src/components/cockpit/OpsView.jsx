import React, { useState } from 'react';
import { useOpsStatusIndexState } from './useOpsStatusIndex.js';
import useOpsData from './ops/useOpsData.js';
import ProgressCard from './ops/ProgressCard.jsx';
import OpsDag from './ops/OpsDag.jsx';
import LandedList from './ops/LandedList.jsx';
import OpsNotices from './ops/OpsNotices.jsx';
import PaneSwitcher from './PaneSwitcher.jsx';
import LiveWorkView from './ops/LiveWorkView.jsx';

const KEY = 'compose:opsPage';
/** COMP-PLAN-LOOK-1: the Live work pane, first and the default when no lane page was picked before. */
export const LIVE_PANE = 'live-work';

function Skeleton() {
  return <div className="space-y-3 animate-pulse" data-testid="ops-skeleton"><div className="h-24 rounded-md bg-muted" /><div className="h-64 rounded-md bg-muted" /></div>;
}

/** Fleet › Ops: the builder's facts rendered natively per lane (COMP-COCKPIT-INIT-VIEW-1); the static page stays one click away. */
export default function OpsView() {
  const { pages, availability, warning } = useOpsStatusIndexState();
  const [page, setPage] = useState(() => {
    try { return globalThis.localStorage?.getItem(KEY) || ''; } catch { return ''; }
  });
  // A stored lane waits for the index (null = nothing drawn yet) instead of flashing Live work first.
  const live = !page || page === LIVE_PANE;
  const current = live ? LIVE_PANE : (pages.includes(page) ? page : null);
  const ops = useOpsData(live ? null : current);
  const pick = (name) => {
    setPage(name);
    try { globalThis.localStorage?.setItem(KEY, name); } catch { /* ignore */ }
  };
  const nodes = ops.data?.progress?.nodes ?? [];
  return (
    <div className="flex flex-col h-full min-h-0">
      <PaneSwitcher
        panes={[{ key: LIVE_PANE, label: 'Live work', testId: `ops-pane-${LIVE_PANE}` }, ...pages.map((n) => ({ key: n, label: n, testId: `ops-pane-${n}` }))]}
        active={current}
        onChange={pick}
        label="Ops status pages"
        trailing={!live && current && <a className="ml-auto text-xs underline" href={`/ops-status/${encodeURIComponent(current)}/status.html`} target="_blank" rel="noopener noreferrer">Builder page ↗</a>}
      />
      {warning && <p role="status" data-testid="ops-pages-warning" className="px-3 pt-3 text-sm">{warning}</p>}
      {live && <div className="flex-1 min-h-0 overflow-hidden p-3"><LiveWorkView /></div>}
      {!live && !current && availability === 'no' && <div className="p-6 text-sm text-muted-foreground">No Ops status pages available.</div>}
      {!live && !current && availability !== 'no' && <p role="status" className="p-3 text-sm">
        {availability === 'unknown' ? 'Lane index pending or unavailable.' : 'Saved lane '+page+' is unavailable. Choose another lane.'}
      </p>}
      {!live && current && <div key={current} className="flex-1 min-h-0 overflow-auto p-3 space-y-4">
        {ops.status === 'loading' && <Skeleton />}
        {ops.status === 'missing' && <div className="text-sm text-muted-foreground">{ops.message}. Use the Builder page link meanwhile.</div>}
        {ops.status === 'error' && <div className="text-sm text-muted-foreground">The data route failed: {ops.message}. Use the Builder page link meanwhile.</div>}
        {ops.status === 'ok' && (
          <>
            <div data-testid="ops-source" className="flex flex-wrap gap-2 text-xs text-muted-foreground">
              <strong>{current}</strong>
              <span>Plan · {ops.data.asOf || 'time unknown'}</span>
              <span>Stamps · {ops.data.stampsAsOf || 'time unknown'}</span>
            </div>
            <ProgressCard data={ops.data} fetchedAt={ops.fetchedAt} source={ops} />
            {nodes.length > 0 && <OpsDag nodes={nodes} lane={current} />}
            {nodes.length > 0 && <LandedList nodes={nodes} lane={current} />}
            <OpsNotices details={ops.data.noticeDetails} count={ops.data.notices} lane={current} />
          </>
        )}
      </div>}
    </div>
  );
}
