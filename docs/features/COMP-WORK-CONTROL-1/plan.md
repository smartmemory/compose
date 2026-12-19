# COMP-WORK-CONTROL-1 · One owner for the next action

**Related documents** · [Local operations](local-operations.md) · [API and MCP](api-mcp.md) · [Roadmap](../../../ROADMAP.md) · [Feature](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/control.md) · [Assignment contract](assignment-contract.json) · [Work links](../COMP-WORK-LINKS-1/plan.md) · [Recovery](../COMP-WORK-RECOVERY-1/plan.md)

Proposed implementation. Compose owns the request throughout. One assignment covers one deliverable. Separate eligible steps may run simultaneously. A routing change or a notification alone creates no assignment. The first usable slice is a read-only peer review with a verifiable return.

## Implementation and acceptance

- [ ] Register [assignment-contract.json](assignment-contract.json) (new) as the shared draft-07 schema. Validate requests and receipts separately at the appropriate boundary. Bind the actor to the authenticated participant and current route. Reject unknown workspace, unauthorized role, stale route, mismatched digest, unapproved scope or malformed input. A transport cannot grant permission.
- [ ] Add lib/work-control.js (new) as the single operation used by UI, CLI, automation and conversations. Under one workspace lock append one durable event including its receipt, prior version, submitted operation, next check and any pending delivery before sending. Rebuild indexes from that journal. Reuse locking patterns from [records.js](../../../lib/records.js) (existing, lines 6–17). Refuse corrupt history. Keep evidence separate from decisions.
- [ ] Within the same authenticated scope resolve a repeated key before checking for a stale version. Identical input returns the original receipt. Changed input with the same key conflicts. Apply optimistic version checks per work record plus the current assignment revision and attempt. Reject concurrent claims on the same deliverable. Keep rejected late evidence for inspection without changing active ownership.
- [ ] Revalidate any attached plan through [work-plan.js](../../../lib/work-plan.js) (existing, applyChange and readPlan) and [work-plan schema](../../../contracts/work-plan.schema.json) (existing). Preserve plan versions independently from the work journal. A detached review may omit a plan. Execution requires a bound plan and fresh launch checks. Outbound effects use durable requests and reconciled receipts across stores.
- [ ] Exercise the transitions below in test/work-control.test.js (new) against a disposable real workspace. Compete two claims, kill the process between record and delivery, reopen and replay. Verify one current assignment, original receipt on retry, no lost check, no build and no second effect.
- [ ] Confirm review can finish under a build hold. Respect [owner-gates.js](../../../lib/owner-gates.js) (existing, lines 12–18) and the [owner gate contract](../../../contracts/owner-gate.schema.json) (existing). Keep the existing owner decision writer. Unreadable decisions block dependent effects. Neither a review nor a timeout answers an owner question.

## Shared validation and the first peer review

Load the assignment schema by its declared identifier `urn:compose:assignment:1` before the other two schemas. Resolve their references from the local registry only. Validate each endpoint against its own branch. A receipt, recovery view or observation batch submitted as a command must fail. Match plan ID and step constraints to the current work-plan schema in a parity test. The journal version governs the work. Only the plan writer updates the plan version.

For the initial read-only review, require the worker to accept the current offer through an authenticated Compose operation. The response is a durable receipt. Message collection and free-text replies remain supporting evidence. Generate the next check from Compose policy and revalidate it on restart. Keep the external deadline tracker for unmanaged work during transition. Release the requester only after independent verification or an explicit disposition of the request.

## Transition rules

| Operation | Eligible condition | Next responsibility |
| --- | --- | --- |
| Offer | Eligible new work or reconciled, retired attempt | Compose delivers and checks acceptance. |
| Delivery report | Same offer | Record delivery time only. Allow delayed transport receipts without regressing state. |
| Accept | Current participant, current offer before expiry | Worker owes first evidence. Compose checks the policy deadline. |
| Progress | Accepted or active, or a verified unblock | Record attributable progress and next check. Heartbeats cannot renew work. |
| Block | Nonterminal attempt | Persist the reason, named resolver, check time and resume condition. Restore prior responsibility only after revalidation. |
| Submit | Accepted or active, including a first response containing the result | Requester verifies the exact output. Keep submission separate from verification. |
| Verify | Submitted revision, authorized verifier | Acceptance closes this deliverable. Correction retires the completed review attempt and issues a scoped successor with retained evidence. No automatic land. |

Compose computes deadlines from versioned policy and validates supplied times against its own clock. A receipt records the command outcome. Pending external actions stay pending until a separate, attributed outcome arrives. The [recovery plan](../COMP-WORK-RECOVERY-1/plan.md) covers missed checks and restart reconciliation.
