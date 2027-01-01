// Approved versions of one project's plan, and a link that reopens the chosen receipt.
import React from 'react';
import { stamp } from './model.js';
import { ownersOf } from './planRevision.js';
import { PlanReceipt } from './PlanRevisionReceipt.jsx';
import { PlanRevisionPreview } from './PlanRevisionPreview.jsx';
import { usePlanHistory } from './usePlanHistory.js';

export function PlanHistory({ data, target, owner, saved, route, go }) {
  const version = route.planVersion;
  const history = usePlanHistory({ workspace: data.workspace, owner, target }, version, [data.cut, saved?.receipt.request].join());
  const { result } = history;
  const just = saved && (!version || version === String(saved.version)) ? saved : null;
  const revision = result?.revision ?? just;
  return <div className="rv-history">
    {history.busy && <span role="status">Reading saved history…</span>}
    {history.none && !just && <p>{version ? 'Version ' + version + " is not in this plan's history." : 'No approved version yet.'}</p>}
    {history.error && <p className="rr-warn" role="alert">{history.error}</p>}
    {result && <Versions result={result} go={go} />}
    {revision && <>
      <PlanReceipt revision={revision} current={result ? result.pendingOwners : undefined} />
      {result?.notice && <small>{result.notice}</small>}
      <VersionLink owner={owner} version={revision.version} go={go} />
    </>}
    {result && <details><summary>Approved comparison</summary>
      <PlanRevisionPreview preview={result.preview} owners={ownersOf(data, target)} earlier />
    </details>}
  </div>;
}

function Versions({ result, go }) {
  return <div className="rv-versions" role="group" aria-label="Approved versions">
    <h4>Approved versions</h4>
    {result.revisions.map(row => <div className="rv-item" key={row.version}>
      <div className="rr-line">
        <button aria-pressed={row.version === result.revision.version}
          onClick={() => go({ planVersion: String(row.version) }, true)}>Version {row.version}</button>
      </div>
      <small>{row.actor} · {stamp(row.at)} · {row.reason}</small>
    </div>)}
  </div>;
}

function VersionLink({ owner, version, go }) {
  const url = new URL(window.location.href);
  url.searchParams.set('rm_planOwner', owner);
  url.searchParams.set('rm_planVersion', String(version));
  return <a href={url.href} onClick={event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    go({ planVersion: String(version) }, true);
  }}>Link to version {version}</a>;
}
