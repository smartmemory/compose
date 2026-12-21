# COMP-WORK-CONTROL-1 · One owner for the next action

**Related documents** · [Execution interface](execution.md) · [Local operations](local-operations.md) · [API and MCP](api-mcp.md) · [Roadmap](../../../ROADMAP.md) · [Feature](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/control.md) · [Assignment contract](assignment-contract.json) · [Work links](../COMP-WORK-LINKS-1/plan.md) · [Recovery](../COMP-WORK-RECOVERY-1/plan.md)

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

## Execution history and the transition from Claude ops

**Design agreed. Isolated Phase 1 build released.** Ruze confirmed the three requirements below. Compose, Claude and lane-ops agreed on the design for `OPS-LAND-STRUCTURED-ATTEMPT-RECORDS-1`. Ruze separately authorized Claude to start the [Phase 1 build](phase-1/README.md) with Astra reviewing each slice. Cutover and live rule changes remain on hold.

Compose owns one work history across builds, tests, reviews, merges and deployments. Merge is the first application. Stratum defines configurable review, retry and hold rules. Compose records the decision and the rule version used. Cadence owns seats, quotas and session switching. The local Compose service operates independently of the browser.

### Settled requirements

1. **Keep every merge attempt permanently.** Append the request before dispatch and record outcomes per repository, including refusals, failures and partial success. An interrupted attempt remains visible as unconfirmed until reconciled. Append a linked correction to preserve the original evidence.
2. **A human stop always wins within its scope.** Record the issuer, scope and reason separately from tool results. Only the issuer or owner can explicitly clear the named stop in a separate entry. A retry, a lead's acceptance or a general instruction to merge cannot clear it.
3. **Identify exactly what was reviewed.** Bind the review contents to the commits read in every repository. If code changes, the original reviewer or another authorized lead may explicitly accept the difference, provided they did not author the change. No third person is required. Record the reviewed and accepted commit sets, identity, time and reason alongside the original verdict. Each further change needs a new decision.

### Approved exceptions for Stratum

Compose records the applicable rule, decision and evidence on the attempt. A scoped human stop takes precedence over every exception.

- **Owner instruction.** The owner may explicitly authorize a merge despite outstanding findings. Record the exact instruction, findings and target commits. Still run the tests against the merged result.
- **Administrative paperwork.** Record missing paperwork as follow-up work on the attempt. It need not delay the merge. A failed test or missing required review cannot be classified as paperwork.
- **Urgent security fix.** When tooling is the only blocker, one logged passing local test run and one pre-merge security review of the target are sufficient.

### Preparation review

- [x] Extend [assignment-contract.json](assignment-contract.json) with shared target types and reuse its identity and evidence definitions in [execution-contract.json](execution-contract.json). The [schema checks](check-execution.mjs) cover 25 draft commands, six internal shapes, 39 invalid shapes and conflicting policy codes. The draft remains outside the live dispatcher.
- [x] Agree on the [Stratum rules and adapter protocol](execution.md). Claude's lane-ops review of Compose `9c146b5d` identified four blockers and seven additional findings. The recheck of `aa897840` closed F1–F11. Both reviews are in the SmartMemory ops unit at `7442d3ea2d`.
- [x] Review the replacement brief in `smart-memory-ops/units/OPS-LAND-STRUCTURED-ATTEMPT-RECORDS-1/brief-build.md`. Compose requested four revisions to `0faa39b29f` covering attempt identity, service readiness, dispatch races and rollout evidence. Compose verified the fixes at `cb18dfad01` and accepted the aligned brief at `2cf0410f06`, including T0–T5 and A1–A14. Both sides verified the stale-version clarification at `a11827bab6`.

Both reviews cover preparation only. The next step is T0(b), an isolated opt-in service. Claude's adapter work depends on that service.

### Landing as the first example

- [ ] Hold a review when the reported severity counts differ from the actual findings. Verify this at the service boundary.
- [ ] Read the work version before starting. After an explicit stale refusal before any write, check the original key. Only when no reservation or receipt exists may the caller refresh the version under that unused key, revalidate unchanged intent and renew any required approval. For an uncertain reply, look up the original key and replay only the exact original command. Reject changed input for an already used key.
- [ ] Accept the original reviewer's explicit approval of a specific change as a non-author lead. Reject self-approval and reuse of that approval for later changes.
- [ ] Exercise each exception with and without a scoped human stop. Check the recorded evidence and confirm that no exception bypasses or clears the stop.
- [ ] Implement the [reviewed service bindings](execution.md#future-bindings-to-the-existing-work-service) in the [same service](api-mcp.md) (existing) for every client and executor. Keep activation opt-in.
- [ ] Verify that a tool refusal cannot obscure an author report or a human stop. Report wording, trailing whitespace and file timestamps cannot authorize a merge. Show reviewed commits and subsequent lead acceptance distinctly.
- [ ] Hold new merges if Compose cannot confirm authority, a work class is unknown or the applicable Stratum rule is unreadable. Verify that closing the UI leaves the service running.
- [ ] Reconcile a lost reply and a partial multi-repository merge after restart. Never repeat a confirmed success. Approval alone cannot establish that code landed or reached production.

### Removing temporary adapters

- [ ] Treat files as temporary delivery evidence or views rebuilt from Compose. Preserve legacy history and human stops. Flag disagreements and ambiguous records for reconciliation. Compose remains authoritative.
- [ ] Compare decisions per lane. Only the existing tool executes during comparison. Require ten consecutive representative live decisions per lane with zero unexplained differences as initial evidence. Document and test intentional corrections, including lost replies, partial success, human stops and changed commits. Meeting this threshold does not authorize cutover.
- [ ] After an approved switch, Compose decides and the adapter only executes. Remove duplicate decision logic. Retire the adapter itself once the native executor passes the same cases, restart and rollback are verified, no open work depends on it, and history and new attempts work without Claude's tools.
