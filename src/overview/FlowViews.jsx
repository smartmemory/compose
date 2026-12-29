import './activity/flow-views.css';
// Flow shares a location with its live activity and historical readings.
import React, { lazy, Suspense } from 'react';
import { Activity, Layers, ArrowLeft } from 'lucide-react';
import { readFlow, writeFlow } from '../../lib/flow-location.js';
import { useSuiteSearch } from './destinations.js';
import { isRemoteMode } from '../lib/wsUrl.js';
import { pushUrl } from './place.js';
import { recent, visitFlow } from './activity/visit.js';

const Replay = lazy(() => import('./ActivityReplay.jsx'));

export function FlowViews({ workspaceId, children, ...props }) {
  const search = useSuiteSearch();
  const visit = readFlow(search);
  if (!workspaceId || isRemoteMode()) return children;
  const leave = () => {
    pushUrl(writeFlow(location.search, null));
    window.dispatchEvent(new Event('compose:reader-place'));
  };
  // Ticks update the copyable URL. Only an explicit visit starts a different reading.
  const interval = history.state?.flowView?.interval ?? [visit?.from, visit?.until];
  const invalid = visit && (visit.invalid || visit.workspace !== workspaceId);
  return <>
    <div className="flow-views" role="group" aria-label="Flow views">
      <button aria-pressed={!visit} onClick={() => visit && leave()}><Layers /> Work</button>
      <button aria-pressed={!!visit} data-focus="flow-activity" onClick={() => {
        if (!visit || invalid) visitFlow(workspaceId, recent(), { live: true });
      }}><Activity /> Activity</button>
      {visit && history.state?.flowView?.origin && !visit.inspect &&
        <button onClick={() => history.back()}><ArrowLeft /> Return to {history.state.flowView.origin}</button>}
    </div>
    {!visit ? children : invalid ?
      <p role="alert" className="caution">This activity link is incomplete or belongs to a different workspace.
        <button onClick={leave}>Return to work</button></p> :
      <Suspense fallback={<p role="status">Opening activity…</p>}>
        <Replay key={[workspaceId, ...interval].join(':')} {...props} visit={visit} />
      </Suspense>}
  </>;
}
