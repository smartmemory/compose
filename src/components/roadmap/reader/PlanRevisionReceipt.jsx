// The saved record, as the server returned it.
import React from 'react';
import { stamp } from './model.js';
import { workName } from './proposalApi.js';

export function PlanReceipt({ revision, current }) {
  const { receipt, scope, version, pendingOwners, planDigest } = revision;
  const project = scope.owner.project;
  return <section className="rv-receipt" aria-label={'Approval receipt for ' + project}>
    <h4>{project} · Version {version} approved</h4>
    <small>Target {workName(scope.target)}</small>
    <p>{receipt.actor} · {stamp(receipt.at)}</p>
    <p>Reason · {receipt.reason}</p>
    <p>This approval started no work.</p>
    <p>Pending when approved · {ownerList(pendingOwners)}</p>
    {current !== undefined && <p>Pending now · {current === null ? 'Unknown. The current reading could not be established.' : ownerList(current)}</p>}
    <details><summary>Receipt details</summary>
      <small>Request {receipt.request}</small>
      <small>Event {receipt.event}</small>
      <small>Plan {planDigest}</small>
    </details>
  </section>;
}

const ownerList = owners => owners.length ? owners.map(owner => owner.project).join(', ') : 'None';
