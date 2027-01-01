// The person's own press. A lost reply is shown as unconfirmed, never as approved.
import React from 'react';

/** Said wherever the approval is given, held or missing, so nobody takes an approved plan for started work. */
export const StartsNothing = () => <small>Approving records the plan. It starts no work: work is started separately.</small>;

export function ApproveControls({ owner, review, approval }) {
  return <div className="rv-decide">
    <p>Reason to be recorded: {review.command.reason}</p>
    <div className="rr-line">
      <button className="rr-primary" disabled={approval.busy} onClick={() => approval.approve(review)}>
        Approve the plan for {owner}</button>
    </div>
    <StartsNothing />
    <small>Your approval is recorded under this computer's roadmap identity. Nothing is released or promoted.</small>
  </div>;
}

export function PendingApproval({ owner, approval }) {
  const { pending, busy } = approval;
  return <div className="rv-decide" role="group" aria-label={'Unconfirmed approval for ' + owner}>
    <p className="rr-warn">Approval for {owner} is not confirmed. Do not treat it as approved.</p>
    <small>Reason sent: {pending.reason}</small>
    <small>Request {pending.request}</small>
    <div className="rr-line">
      <button className="rr-primary" disabled={busy} onClick={approval.retry}>Retry the same approval</button>
      <button disabled={busy} onClick={approval.check}>Check the saved history</button>
      <button disabled={busy} onClick={approval.discard}>Stop checking this request</button>
    </div>
    <StartsNothing />
    {busy && <span role="status">Checking the approval…</span>}
  </div>;
}
