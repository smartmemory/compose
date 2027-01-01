# COMP-WORK-RECOVERY-1 · Recover handoffs without duplicate starts

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/control.md) · [Control](../COMP-WORK-CONTROL-1/plan.md) · [Link prerequisite](../COMP-WORK-LINKS-1/plan.md) · [Recovery contract](recovery-contract.json) · [Final checks](../COMP-ROOM-ACCEPTANCE/plan.md)

Recover work through the same Compose controller. Use the [assignment contract](../COMP-WORK-CONTROL-1/assignment-contract.json) and [recovery contract](recovery-contract.json) (new). The prerequisite is scoped work identity with visible conflicts. Historical cleanup may remain pending.

## Implementation and acceptance

- [ ] Add lib/work-recovery.js (new) to reclaim due checks from the durable journal at startup and on wake. Serialize claims by assignment and work version. Before sending, reconcile existing attempts, expired offers, delayed results, holds, participant routes, owner decisions and unresolved delivery effects. Never treat a worker heartbeat or a silent mailbox as progress.
- [ ] Recheck scope and capacity before every permitted execution. Preserve [launch-scope.js](../../../lib/launch-scope.js) (existing) and [launch-scope-routes.js](../../../server/launch-scope-routes.js) (existing, lines 148–195), including remote restrictions and plan hash validation. A process-local in-flight flag cannot settle an uncertain start. Require a stable executor lookup or idempotent receipt. If neither is available, hold for reconciliation.
- [ ] Bind the original mark through [work-plan-job.js](../../../lib/work-plan-job.js) (existing, lines 1–21). A plan update conflict after launch triggers reconciliation of that run. Never relaunch to fix a failed plan write. Use [dispatch-ledger.js](../../../lib/dispatch-ledger.js) (existing) for telemetry alone. Preserve the original mark and independent verification on correction.
- [ ] Expose the same work view in [Overview.jsx](../../../src/overview/Overview.jsx) (existing), Delivery, the record inspector and conversation. Show the next actor, concrete action, last evidence, due time with zone, holds and source age. Open the exact attempt from Monitor and return with context intact. Provide a keyboard-accessible timeline. Separate available, waiting for acceptance, work progressing, held and uncertain.
- [ ] In test/work-recovery.test.js (new) exercise the cases below with isolated storage, real executor receipts and a second workflow. Compare start counts and restored state after restart. Prove that an existing timer and Compose cannot independently dispatch. Stop legacy checks only after the replacement has been read back.
- [ ] Carry verified evidence into the [acceptance walkthrough](../COMP-ROOM-ACCEPTANCE/control.md#acceptance-walkthrough). Record the controller revision, scope, receipts and unresolved cases. Keep review, launch, landing, deployment and live verification distinct.

## Operations handover

Use the [shared contract registry](../COMP-WORK-CONTROL-1/plan.md#shared-validation-and-the-first-peer-review) for all three schemas. These are proposals for integration with operations. The first read-only review can proceed without enabling execution.

1. Compare the read-only observation export with the work journal. Confirm project, lane and attempt. Resolve discrepancies before any affected dispatch.
2. Verify the configured executor using [the temporary adapter contract](../COMP-V21-REPLAN/backend.md#temporary-executor) (new). The local version 1 launcher advertises request reservation and lookup for units and waves (`launch_request.py:44–51,281–298` in operations, existing). Connect the original Compose request in [the launcher arguments](../../../lib/launch-scope.js#L257) (existing). Verify the designated executor account, exact workspace and project folder. Reconcile terminal and active requests across a restart. A local reservation covers only that executor. Do not move an unresolved request. Keep new starts on hold without a single authority across eligible executors.
3. Verify worker acceptance receipts and scheduled checks survive restart. For managed attempts transfer authority under one revision. Make dead_job_sweep.py, chain_tick.py, batch_review.py, job_watch.py and outage_watch.py (existing in operations) report observations instead of independently launching or rerouting. Keep their existing behavior for unmanaged work. Block takeover when any launch path can bypass the claim.
4. Allow the [relationship adapter](../COMP-WORK-LINKS-1/plan.md#operations-adapter) to project verified changes only after recovery checks pass. Remove superseded timers only after read-back. Test a return to observation mode with a pending attempt. Avoid two active launch authorities during either transfer.

| Observation | Required recovery |
| --- | --- |
| Message read, no acceptance | Check the target. Retire the expired unaccepted offer under lock before a new revision. Reject late acceptance. |
| Accepted, no first finding | Inspect the existing attempt. A timeout alone cannot revoke it or authorize another start. |
| Start reply lost | Hold dependent effects until the original run is found, conclusively refused or confirmed cancelled. Bind a discovered run once. |
| Offline or contradictory sources | Keep the last verified state visible. Revalidate after reconnect. Escalate unresolved risk once to its decision owner. |
| Submission survives restart | Return it to the verifier. A completed job awaiting review remains visible and cannot release gated successors. |
