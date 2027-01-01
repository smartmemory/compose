// Review one project's part of a target's plan. Nothing here starts, promotes or releases work.
import React, { useState } from 'react';
import { isRemoteMode } from '../../../lib/wsUrl.js';
import { ownersOf } from './planRevision.js';
import { PlanRevisionPreview } from './PlanRevisionPreview.jsx';
import { ApproveControls, PendingApproval, StartsNothing } from './PlanRevisionApproval.jsx';
import { PlanHistory } from './PlanHistory.jsx';
import { usePlanApproval } from './usePlanApproval.js';
import { usePlanCompare } from './usePlanCompare.js';
import { workName } from './proposalApi.js';
import './planRevision.css';

export function PlanRevision({ data, target, proposal, proposalRevision, route, go, blocked }) {
  const { workspace } = data;
  if (isRemoteMode() || !data.portfolio || target.workspace !== workspace) return null;
  const owners = ownersOf(data, target);
  // A linked receipt stays readable after its project leaves the current plan.
  const linked = route.planVersion ? route.planOwner : '';
  if (!owners.length && !linked) return null;
  const open = owners.includes(route.planOwner) ? route.planOwner : linked;
  const choose = owner => go({ planOwner: owner === open ? '' : owner, planVersion: '' }, true);
  return <section className="rr-panel rr-pad rv" aria-label="Plan review">
    <h3>Review the plan change</h3>
    <small>Target {workName(target)}. Each project's plan is approved separately. Approving never starts work.</small>
    <div className="rr-line">{owners.map(owner =>
      <button key={owner} data-rm={'plan-owner-' + owner} aria-pressed={owner === open} onClick={() => choose(owner)}>
        Plan for {owner}</button>)}
    </div>
    {open && <OwnerPlan key={JSON.stringify([workspace, target, open])} {...{ data, target, proposal, proposalRevision, blocked, route, go }} owner={open} />}
  </section>;
}

function OwnerPlan({ data, target, owner, proposal, proposalRevision, blocked, route, go }) {
  const { workspace, cut } = data;
  const subject = { workspace, owner, target, proposal, proposalRevision };
  const compare = usePlanCompare(subject, cut);
  const [saved, setSaved] = useState(null);
  const approval = usePlanApproval(subject, revision => {
    compare.drop();
    setSaved(revision);
    if (route.planVersion) go({ planVersion: '' }, true);
  });
  const readable = data.writableProjects?.includes(owner);
  const approver = data.revisionApprovers?.includes(owner);
  if (!readable) return <div className="rr-inset rv-owner">
    <p>Read only. {data.writableProjects?.length
      ? 'This computer has no permission for ' + owner : 'This computer has no roadmap permission for any project here'}, so the plan for {owner} cannot be compared or approved on it.</p>
    <StartsNothing />
  </div>;
  return <div className="rr-inset rv-owner">
    {!approver && <>
      <p>Read only. You can compare the plan for {owner}, but this computer is not permitted to approve it.</p>
      <StartsNothing />
    </>}
    {approval.pending ? <PendingApproval owner={owner} approval={approval} />
      : blocked ? <p className="rr-warn">{blocked}</p> : <CompareForm owner={owner} compare={compare} onCompare={() => setSaved(null)} />}
    {approval.error && <p className="rr-warn" role="alert">{approval.error}</p>}
    {compare.stale && <p className="rr-warn" role="status">The plan or reason changed. Compare again before approving.</p>}
    {compare.error && <p className="rr-warn" role="alert">{compare.error}</p>}
    {compare.review && !approval.pending && <>
      <PlanRevisionPreview preview={compare.review.preview} owners={ownersOf(data, target)} />
      {approver && <ApproveControls owner={owner} review={compare.review} approval={approval} />}
    </>}
    {/* Hidden while a request is unanswered: a receipt beside "not confirmed" would read as a yes. */}
    {!approval.pending && <PlanHistory {...{ data, target, owner, saved, route, go }} />}
  </div>;
}

function CompareForm({ owner, compare, onCompare }) {
  const { reason, setReason, busy } = compare;
  return <form className="rv-form" onSubmit={event => { event.preventDefault(); onCompare(); compare.compare(); }}>
    <label>Reason for this review
      <textarea rows={2} maxLength={800} value={reason} onChange={event => setReason(event.target.value)} />
    </label>
    <div className="rr-line">
      <button className="rr-primary" type="submit" disabled={busy || !reason.trim()}>Compare the plan for {owner}</button>
      {busy && <span role="status">Comparing…</span>}
    </div>
    <small>Compares the recorded roadmap and any filed proposal. Simulated workers and machine slots are not included.</small>
  </form>;
}
