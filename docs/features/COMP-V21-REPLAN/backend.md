# Change an approved plan without losing work

[Parent plan](plan.md) · [Dependency and ownership decisions](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md#extend-existing-responsibilities) · [Draft contract](replan-contract.json) · [Worked example](example.json) · [Delivery checks](../COMP-V21-3/plan.md#itemized-release-evidence) · [Recovery boundaries](../COMP-WORK-RECOVERY-1/plan.md)

**Private implementation and acceptance checks, January 1, 2027.** A person can revise a target during a build. Completed work keeps its evidence, running work keeps its claim, and human stops remain in force. The person can find out which decisions still apply and, after a restart, whether a particular start reached a worker. Reviewing a change must never itself start, retry, merge or publish anything.

The chosen design extends the existing Compose writers and readers. Compose owns enrollment, claims, plan revisions, approvals and retries. Cadence decides admission and placement. Stratum executes a separately authorized workflow. A feature can require another feature and contain many workflow steps. Keep both relationships explicit. A product, project, workflow, lane, session and executor are distinct.

## First acceptance case

The [example](example.json) (new) gives four **synthetic** service values in order. The example locators, event IDs and hashes illustrate binding. They confer no authority. An approval example and an attempt example are separated by an independent authorization.

| Work in the shop project | Before the change | After the change |
| --- | --- | --- |
| BASE-1 | Completed and independently checked | Keep its proof. No new work. |
| API-1 | Running | Keep the worker, attempt, inputs and original start revision. |
| EXPORT-1 | Scheduled | Keep the human stop. It remains a plan member. |
| DOCS-1 | Needs only BASE-1 | Preserve its plan decision. Check permission and resources again at start. |
| SHIP-1 | Needs API-1, EXPORT-1 and DOCS-1 | Wait for EXPORT-1 and all other required results. |

1. A reviewer accepts the comparison from revision 7 to 8. The reply is lost. Retrying the identical approval returns revision 8 and the original receipt. An edit, an omitted owner or another use of that key with changed inputs cannot create revision 9.
2. Separate authorization admits DOCS-1. Compose saves the claim, the executor reserves its request, then the reply disappears. Restart before Compose learns the job mark. Reconcile using the original request on the same executor.
3. If the worker exists, attach its mark and Stratum run to the original attempt once. If proof is absent or contradictory, keep the claim unresolved. A delayed reply cannot start another worker. An expired seat prohibits another start and does not erase evidence of the first.
4. Measure **one owner revision, one durable start claim, one executor reservation, at most one worker and no new start from recovery**. The old API-1 run, completed proof and export stop survive. Check those counts in their owning journals after a process restart.

## What we can reuse

The January 1 source review identified these reusable parts. The acceptance checks below remain open.

| Boundary | Existing behavior | Work still needed |
| --- | --- | --- |
| Membership | [Graph projection](../../../lib/roadmap-reader/plan-projection.js#L26) and [checked links](../../../lib/roadmap-reader/plan-contract.js#L22) qualify work and retain missing paths. | Compare the entire selection. [Wave comparison](../../../src/components/roadmap/reader/waveScenario.js#L77) compares placed rows only. A held member can disappear from that list. |
| Filing | [Proposal receipts](../../../lib/roadmap-proposal.js#L27) recover projects already written. [Roadmap commitment](../../../lib/roadmap-service.js#L165) is a separate act. | Bind each owner's reviewed revision to the exact filing results and source. Keep pending owners visible. |
| Revision | [Plan journal](../../../lib/work-plan.js#L437) serializes changes. [Started-step checks](../../../lib/work-plan.js#L194) protect running and completed work. [Ordinary state changes](../../../lib/work-plan.js#L269) can clear hold metadata. | Commit a single revision with replay evidence. Protect active holds on every enrolled writer. Preserve prior decisions by scope without copying execution permission. |
| Start | [Host approval](../../../lib/work-control-host.js#L21) binds the entire plan. [Preflight](../../../server/launch-admission.js#L81) checks eligibility. [Cadence reader](../../../server/cadence-start.js#L71) copies evaluation dates. | Check exact prerequisite evidence, current authorization and dated capacity at the point of dispatch. An observed queue position is insufficient. |
| Recovery | [Claim](../../../lib/roadmap-launch-receipts.js#L152) is persisted before the launcher is called. [Arguments](../../../lib/launch-scope.js#L257) omit the Compose request identity. [Executor proof](../../../lib/work-recovery-receipts.js#L9) already checks the scoped sequence and mark. | Carry the request across the boundary. An absent local process cannot prove nonexecution on another host. |
| Other paths | [Direct starts](../../../lib/build-start-receipts.js#L60) and [merge claims](../../../lib/work-execution-dispatch.js#L23) have different responsibilities. | Link the existing records to the approved revision. Keep direct builds, filed starts, assignment attempts, execution attempts and merge retries distinguishable. Never turn a merge allowance into a start. |

## Contracts and storage

Use [the G4 draft](replan-contract.json) (new), [G1 graph](../COMP-V21-GRAPH/plan-contract.json), [G2 filing](../COMP-V21-PROPOSAL/filing-contract.json), [work plan](../../../contracts/work-plan.schema.json), [assignment](../COMP-WORK-CONTROL-1/assignment-contract.json), [execution](../COMP-WORK-CONTROL-1/execution-contract.json), [recovery](../COMP-WORK-RECOVERY-1/recovery-contract.json) and [direct start receipts](../../../contracts/build-start-receipt.schema.json) (all existing). Compile internal projections with [the shared validator](../../../lib/work-contracts.js#L59) (existing). Only accept the command definition on the approval input. Reject projected records, actor assertions, client-supplied proof and unknown fields there. Validation alone establishes neither permission nor freshness.

The owner in a comparison is the registered writing project. The reviewer comes from the host. A target may depend on several projects. Use the existing canonical identity at every join, including two projects with the same short code. Resolve the actual project root before a write or a lookup. Reject ambiguous names and mismatched bindings. The user does not have to create another planning document to revise existing work.

- The roadmap remains authoritative for the feature, commitment, hard links, owner and evidence. G2 preserves draft and filing history. A plan revision references those sources and their digests. Avoid a second editable feature store.
- Extend the existing per-project plan log with a single reviewed change. Persist the server-checked comparison or its immutable reference, the operation digest and the host receipt in that event. Compute the resulting plan digest on read from the committed prefix. Never hash a result into itself. Freeze the original pending-owner list in the receipt. Derive current remaining owners separately.
- Only the existing start authority writes the claim for an enrolled attempt. Join a launch to its approved revision by the immutable binding in the draft. The executor owns reservation and process facts. The plan job link, Monitor and learning history project those facts. A missing projection can be repaired without another dispatch.
- Preserve all historical events. Before a new event type can be enabled, verify every active reader can fold it and the prior release has a compatible read path. Until then allow comparisons only. Keep the older mode for unenrolled projects.

### Rules to verify across records

1. Validate each [draft definition](replan-contract.json) (new) on its own boundary. Normalize new UUIDs to lowercase before validation and fingerprinting. Keep case in workspace and project IDs. Retain the original request key for older records.
2. Require one entry per qualified work identity from the union of both selections, including completed inputs. Resolve every reference against immutable evidence. Distinguish an unavailable source from confirmed absence. Missing proof cannot preserve an affected decision or authorize a release.
3. Use [the execution digest](../../../lib/work-execution.js#L18) (existing) over the complete prior journal prefix. For an initial comparison only, a confirmed new plan uses version zero and the same digest over an empty prefix. Never infer a new plan from unreadable records or use its empty prefix to authorize execution.
4. Recompute the preview digest without the digest field. Match the command scope, target and digest to the trusted preview. Bind the saved operation digest to the entire normalized command. Match the receipt to the command request, reviewer, project, target and resulting version. Advance by one from the reviewed base. Read a historical digest from that exact journal prefix even after later changes.
5. Bind the subject to a retained or added eligible member in the writing project. Match the target, event, plan version, digest and approved step. Verify a distinct request, a real service-issued attempt and a separate start grant. Check the frozen executor inputs, claimed identity, exact prerequisites and, for a wave, the existing run and step. Use the executor's clock policy and verify admission is valid at handoff. Expiry prevents a new dispatch without invalidating historical proof.
6. Test both sides. Change one identity, approval, dependency or admission fact at a time. Reject the affected operation, keep earlier results readable and check for zero side effects. Two well-formed examples can still disagree.

## Build order

The first work is a read-only comparison and a recovery rehearsal. They can proceed independently using the same examples. Plan writers depend on the comparison. Connecting a real start waits for both, plus fresh admission. The [recorded integration prerequisites](feature.json) remain in force. No work here depends on a new screen or a usability study.

### A. Compare full selections

- [ ] Extend [the projection](../../../lib/roadmap-reader/plan-projection.js) and [selection tests](../../../test/roadmap-plan-selection.test.js) (existing) with `lib/replan-comparison.js` (new). Reconstruct both selections by qualified owner and target. Walk accepted hard edges, count shared prerequisites once and preserve unknown endpoints. Keep advisory edges, resource conflicts and priority out of dependency closure.
- [ ] Compare membership before placement. Include unplaced, completed, running, blocked, held and unreadable members. Only an explicit absence from a complete owner snapshot can establish removal. Separate the reason for a delay from the work that moved. Report lost capacity as a changed assumption.
- [ ] Compute affected decisions on the union of the prior and proposed hard-edge graphs. Start at changed obligations, inputs, outputs, hard links, evidence or stops. Follow consumers in both graphs. Preserve an independent plan decision only when its scope and evidence still match. An unchanged external status cannot substitute for an unchanged result. Released stops require their own recorded action. Never reset a hold by reordering a table.
- [ ] Fingerprint the reviewed server projection using [the existing canonical digest](../../../lib/work-contracts.js#L107) (existing), excluding its own digest. Sort unordered sets by qualified identity. Preserve meaningful order. Bind source versions, scope, current claims and holds, decision evidence and dated forecast. Tolerate previously approved cosmetic row edits only when the underlying facts match [the existing writer rules](../COMP-V21-GRAPH/plan.md) (existing).
- [ ] Reuse [the portable graph example](../COMP-V21-GRAPH/check-order.mjs) (existing) in `test/replan-comparison.test.js` (new). For DEMO-122 hold DEMO-103. The comparison must retain all 22 open items and 34 live links. Report exactly 103, 107, 119, 120 and 122 affected, zero removed, 118 still schedulable. Change a prerequisite and remove a machine in separate runs. Repeat for swapped display order, rejected inferred edges and an unavailable project with a reused code.

### B. Approve one owner's revision

- [ ] Extend [the plan contract](../../../contracts/work-plan.schema.json), [writer](../../../lib/work-plan.js) and [graph validation](../../../lib/work-plan-graph.js) (existing) behind a host-only operation. A generic change, import, CLI `by` value or pasted quote cannot create the approval. Recheck current project permission, then compare an existing key and body before checking the current base. Return the saved answer for an identical replay, including after a later revision. Refuse a conflicting key, a stale comparison and a competing approval of that base without a write.
- [ ] Under the existing write locks, re-read the exact source and step versions and check the reviewed digest before appending. Validate the whole change once. Reject edits that drop completed evidence, move or replace running jobs, clear explicit stops or change a protected input. Verify every path including import, state replacement and omission. A dependency change affecting a running attempt holds future consumption for review and leaves its historical inputs intact.
- [ ] Treat filing, commitment, revision approval and start as separate receipts. No implicit filing, active selection, hold release or assignment. For a partial multi-project result retain durable owner receipts. On recovery only propose the remainder against the current sources, keeping the first project's results as prerequisites. Hold affected consumers until all their owner evidence agrees.
- [ ] Use one service from [HTTP](../../../server/roadmap-changes.js), [CLI](../../../bin/compose.js) and [MCP](../../../server/compose-mcp.js) (existing), following the [filing interface tests](../../../test/proposal-filing-interfaces.test.js) (existing). Preview and lookup are read-only. Use the existing preview/apply path for the new operation. Keep unavailable writes disabled. A historical receipt never regenerates an expired permission.
- [ ] Extend [real-use](../../../test/work-plan-real-use.test.js) and [concurrency](../../../test/work-plan-review-r2.test.js) checks (existing). Race two owners and two approval keys, crash after the append and before the response, reopen the previous version and verify unchanged files on every refusal. A changed project binding or unreadable journal blocks that owner. No start or filing side effects.

### Reviewing a revision

[Command line instructions](../../../README.md) · [Shared service](../../../lib/replan-service.js) · [Interface checks](../../../test/replan-interfaces.test.js) · [Hold checks](../../../test/replan-protection.test.js)

The project that owns the steps can differ from the project containing the target. Use the routes for roadmap preview and apply, the corresponding CLI commands, or MCP roadmap tools. The same service checks each operation. To compare one owner's steps, send a preview like this, substituting the actual identifiers, a new UUID v4 and a reason.

~~~json
{
  "workspace": "test-filing",
  "project": "data",
  "code": "SHOW-1",
  "operation": "approve-revision",
  "request": "d4102244-e65b-49f5-bf4f-7ec4d75706a4",
  "reason": "Keep the completed base and review the new dependency",
  "values": { "targetProject": "app" }
}
~~~

With a saved proposal, include both its ID as "proposal" and its revision as "proposalRevision" in values. Finish filing each owner before reviewing. The preview shows the union of the two selections. A changed or unavailable dependency can affect a feature without changing its proposed wave.

Apply the same command with the exact scope and digest from the reviewed response. Only projects whose host policy grants replan.approve can accept it. The roadmap response lists their IDs under revisionApprovers. The service reads the actor from the current host. It refuses a changed comparison. Retry a lost reply with precisely the same approved request, including its reason. Each owner has a separate plan and receipt. A saved decision does not commit work to a build or grant permission to run it.

For history send a preview containing workspace, project, code, operation "plan-history" and values containing targetProject and optionally the positive integer version. The original revision.pendingOwners never changes. The top-level pendingOwners reports the owners that still need review now. Null means the current reading could not be established. Keep the old receipt visible in that case.

The journal stays in the existing work-plans directory. Older readers can display its create and import steps. Keep previous writers away from reviewed plans. A table import or ordinary step update cannot replace an approved plan. A manual hold needs a separate release with current project permission. Clearing a feature's release hold also needs its recorded roadmap action. The APIs above never create a job or deliver a release.

### C. Recover a start without repeating it

- [ ] Begin independently with [launch receipts](../../../lib/roadmap-launch-receipts.js), [status](../../../server/roadmap-dispatch.js) and [reconciliation](../../../lib/work-recovery.js) (existing). Include the reviewed binding in the request digest before a claim. Keep plan version, assignment revision, issued attempt and request distinct. Normalize a new UUID v4 once for executor-bound starts. Preserve exact legacy keys on old records. Authenticate and scope lookups, then check the entire original input before reusing a receipt.
- [ ] Adapt [the launcher arguments](../../../lib/launch-scope.js) (existing) using [the temporary executor contract below](#temporary-executor). Hold an unconfirmed claim across timeouts, restarts and browser dismissal. A lost reply is a lookup, never a new start. Bind the original mark, Stratum run, step and dispatch evidence from trusted results once. Keep raw dispatch tokens inside the engine.
- [ ] Keep [direct builds](../../../lib/build.js), [job links](../../../lib/work-plan-job.js), [assignment receipts](../../../lib/work-recovery-receipts.js) and [merge recovery](../../../lib/work-execution-recovery.js) (existing) on their own paths. Recover missing links using exact receipts. Check that a claim on an earlier revision cannot be hidden behind a later assignment. Retire a canceled assignment after an interrupted merge claim, then accept a new revision. Expose the outstanding result before suggesting a start. Never combine unrelated tool refusals.
- [ ] Run the [crash matrix](#crash-and-retry-matrix) with [execution](../../../test/roadmap-execution.test.js), [retry](../../../test/launch-retry.test.js) and [recovery](../../../test/work-recovery.test.js) tests (existing). Use disposable processes and count actual starts. Never send a job to a shared queue.

### D. Connect admission and verify end to end

- [ ] Extend [delivery holds](../../../lib/roadmap-dispatch.js), [admission](../../../server/launch-admission.js) and [Cadence readings](../../../server/cadence-start.js) (existing). Require a current approved revision, active selection, eligible step, valid assignment, fresh separate start permission and the exact verified prerequisites. A producer's frozen inputs and accepted positive and negative examples must match the current requirements. A green command, status or prior result alone cannot release a consumer.
- [ ] Require dated admission for the actual worker, host, lane, quota and requested capacity. Verify the resource still exists and the reservation is usable at dispatch. Expired, future-dated, missing or contradictory proof holds that start. An offline forecast, cached overview or missing estimate is never a reservation. A manual quota reserve limits new starts under the agreed next-reading policy. Keep running attempts and display the overshoot risk independently.
- [ ] Serialize the last check of stops, plan, evidence, permission and admission with the dispatch handoff. A stop observed before the handoff wins. A later stop acts on that exact attempt. No check may resurrect an expired grant. Reconcile unused or ambiguous reservations by identity, never by freeing another job's slot.
- [ ] Verify [admission](../../../test/roadmap-plan-admission.test.js), [last-moment edits](../../../test/launch-changed-after-preview.test.js) and [capacity](../../../test/cadence-project-readiness.test.js) (existing) through the same service on every supported entry point. Save observed placements and outcomes against the dated forecast for [delivery and learning](../COMP-V21-3/plan.md#itemized-release-evidence) (existing). Measure elapsed time, failures and missing evidence independently.

### Checked starts on a disposable host

[Work permission](../../../lib/work-build-grant.js) · [Capacity and input proof](../../../lib/reviewed-admission.js) · [Integration](../../../lib/reviewed-start.js) · [HTTP checks](../../../test/reviewed-routes.test.js)

Only isolated test hosts use this path. They must register one reviewed host for the project through `attachLaunchScopeRoutes`, set the host project's `replan.start` permission and use the existing `authoritative_test` mode. A registered host without permission or an opted-in project without its adapter cannot fall back to an ordinary start. No real project, application preference or installed launcher is switched on by this change.

The existing start preview and start call accept their original fields. The approval digest now includes the host's owner revision, grant, prerequisites, launch inputs, dated estimate and reservation for enrolled work. The approved worker must be the only dispatch participant. The active command must be for a build. A permission to merge is separate. Timing, lane, input, policy, current grant and human stops are checked again under the work writer lock. A project cannot consume another project's work just because their short names match.

The resource host supplies one private reservation file under its writer lock. The file covers the worker, issued attempt, actual machine, local and provider accounts, unit, model, lane, capacity and quota reading. The host supplies the number of requested slots. Used slots include other reservations. The earlier of the reservation deadline and the next scheduled reading limits the permission. The estimate covers only the next reading. Running work can still cross the reserve. The [disposable fixture](../../../test/helpers/reviewed-start.js) gives the exact shape. Production Cadence issuance, retirement and distributed scheduling remain gated.

For each hard dependency, the host's `execution.acceptedOutputs` points to exactly one checked record for producer and consumer, with a registered verifier. The record carries the producer's approved revision and frozen obligations. Every declared output needs matching named criteria, an immutable output digest and distinct passing positive and negative examples. A link without a named output uses the producer code and the check `dependency`. See [the proof cases](../../../test/reviewed-admission.test.js). This host verifies the approved examples and the bytes they concern. It does not run arbitrary commands from a proposal.

After a lost reply, use the status reader to inspect the original ID. A guarded POST to `/api/roadmap/execution/recover` takes only workspace and original request. It checks the original executor and can finish an outstanding link. A verified reply can add one job link to the same approved step. A later stop remains in force. The public response distinguishes a checked start from a verified worker and a link that still needs reconciliation. An accepted start says nothing about work completion, publication or deployment. An unknown answer is still pending. Keep the current executor and its receipts available until all pending work is accounted for.

The [single-request status reader](../../../lib/roadmap-launch-receipts.js) can return an optional [origin](../../../lib/launch-origin.js) for a verified start. HTTP, CLI and MCP read the same saved result. The launch list never carries the origin. Details require the original workspace and folder, current authority over the feature, an exact worker match and the approved workflow revision, run and step as plain identifiers. A missing or incompatible field leaves the receipt intact without the extra details. The two project-scoped display references are hashes. The popup abbreviates each to twelve characters. Use the full original request and mark for matching.

The approved workflow revision and the recorded engine run come from separate evidence. The reservation time and executor reference describe admission only. These fields cannot establish the effective engine definition, later movement, current progress or success. See [cross-interface checks](../../../test/work-control-mcp.test.js) and [restart test](../../../test/reviewed-history.test.js).

The [interruption checks](../../../test/reviewed-handoff.test.js) use the actual work journal, packaged Stratum evaluator, local fleet adapter and a disposable Python worker. They do not exercise a live provider, remote machine or installed app.

### Recording how a reviewed job ended

A host running the private checked-start adapter can add a final result to its existing numbered [assignment receipt](../../../lib/work-recovery-receipts.js). The receipt has the original assignment request, assignment attempt, subject, participant, plan, plan hash and job mark. Its optional `result` contains the issued execution `attempt`, the exact verified `execution` object from the start, a UTC `at` time in ISO format with milliseconds and a `state`. A returned receipt uses `succeeded` or `failed`. A cancelled receipt uses `cancelled`. The execution proof includes the start request, mark, run, step and dispatch digest. Neither the browser nor a roadmap edit can supply this proof. The installed executor has not been activated for this path.

The [status reader](../../../lib/reviewed-job.js) reports a missing plan link with `planLinkPending`. It exposes a confirmed outcome and time, whether it has been recorded and whether a cancellation has been retired, under `jobResult`. An inconsistent outcome or changed receipt reports `jobResultUnavailable`. These reads never append a link or an end. **Reconnect plan step** and **Record job result** both call the existing recovery route with only the workspace and original request ID. The host checks the original assignment and dispatch. A repeated check is idempotent. A late response can resolve a generated wait for its own unchanged request. An outstanding human hold cannot be cleared this way.

A successful end completes the plan job. The feature keeps its own status. Its consumer still needs current approval, independently checked outputs, an execution grant and a new reservation. A failed or cancelled job retains the unsuccessful end and exact worker. A cancelled attempt needs a separate controller reconciliation and retirement with the same proof before a separately approved replacement. No one can close an ambiguous start from elapsed time or an absent reading. The [disposable acceptance cases](../../../test/reviewed-result.test.js) exercise these boundaries, including a complete producer-to-consumer handoff.

## Temporary executor

The current launcher already advertises version 1 unit and wave request IDs, lookup, expected brief digest and job marks. The read-only command is `python3 -B ~/.claude/scripts/detach_job.py capabilities --json`. See `detach_job.py:6749–6754,6766–6774,7207–7210`, `wave_plan.py:418–420,435–466` and `launch_request.py:115–139,201–217,281–298,322–352` (existing external adapter). Verify the configured executable at use time. Existing availability on one machine does not establish support on another.

- Require the designated executor account and actual canonical project path. Pass the full `--request-id` and `--request-workspace` to the unit launcher directly. For a wave, put both flags after the argument separator. The installed wave launcher reads those arguments in its passthrough list before launching the unit (wave_plan.py lines 416–421, 434–445 and 779–808). Retain the expected brief digest. Bind the plan to the request in Compose. The adapter does not attest a plan revision on its own.
- Look up `request show` on that same executor, with both flags, `--cwd` and `--json`. Match request, exact workspace, canonical path, unit, wave, step, brief, input identity and original mark where available. A duplicate refers to the original outcome. Parse the returned state even on exit 0. A conflict or unreadable result cannot settle a launch.
- Interpret the [existing claim](../../../lib/roadmap-launch-receipts.js#L152) (existing) alongside `launch_request.py:44–51,281–298,322–352` (existing external adapter). Unknown and pending results stay unresolved. Dispatched already has a possible worker and remains held. Verify acceptance and the original mark before linking. For a duplicate inspect the original result. Only a matching terminal refusal with proof that no work remains can support a separately approved retry. Invalid arguments or an identity conflict cannot settle a previous claim.
- The temporary host reservation is local. Never reroute an unresolved request to another machine. A remote or unsupported executor needs equivalent durable reservation and lookup before enrolled dispatch there. Keep unenrolled operations separate. Only one launch authority may act on the same work. No backend activation or ops-tool replacement is authorized by this plan.

## Crash and retry matrix

| Interruption | First action after restart | Required observation |
| --- | --- | --- |
| Filing saved for A, B incomplete | Read owner receipts and verify outputs | A stays filed exactly once. B needs its own review. No worker. |
| Revision appended, reply lost | Look up the same authorized request | Same immutable event and version, even after a later change. |
| Claim saved, no executor response | Read the original request on the original executor | Pending, absent, offline or inconsistent evidence stays held. No launch on lookup. |
| Reservation exists, process unknown | Wait for conclusive executor evidence | No replacement, including on another host. |
| Worker started, response lost | Match its original mark and run, repair only the missing link | One worker. Repeated recovery has no new effect. |
| Worker returned, plan link missing | Verify scoped sequence, result, inputs and evidence | Link once and resume review. No fresh work and no silent acceptance. |
| Human stop or changed prerequisite during recovery | Record facts, withhold further effects | Late success cannot clear a human stop or validate a changed deliverable. |
| Conclusive refusal or cancellation | Require a separately authorized retry tied to the old request | New request and attempt, new admission, old receipts preserved. |
| Earlier result and new assignment disagree | Read whole-work claims before giving an action | Keep the unresolved claim visible until that claim has a terminal result. |

## Delivery and optional generators

- [ ] Give [delivery](../COMP-V21-3/plan.md#itemized-release-evidence) (existing plan) the qualified work, approved revision, exact attempt, workflow revision, accepted inputs and outputs. Keep attempts, review, tested merge, archive, publication, installation and verification separate. A recovered start proves none of the later stages. Delivery checks follow G4.
- [ ] For a future Choir workflow use the existing assignment evidence references. Bind the approved draft bytes and decision to the pinned generator, policy, expectations, target, verification and compared output. A changed choice requires renewed review. This is an optional consumer of the evidence path, independent of G4 acceptance. No new dependency, launcher, installation or deployment is part of this plan.

## Rollout and reversal

Record the failing comparison first. Verify the proposed reader against frozen Compose and SmartMemory copies. Keep all writes disabled for the comparison and shadow recovery checks. Verify new and prior readers using a copied journal, then run the isolated end-to-end case with actual process interruption. Confirm the same results from API, CLI and MCP before an installed-app rehearsal.

Stop new enrolled starts on a discrepancy, keep the journal and pending claims, and return the adapter to observation only. Reconcile each claim before handing back authority. Never run two movers. Restore the last compatible reader if necessary. Use a new reviewed revision to reverse a plan change. Preserve approval history and completed results. Publication, live activation and the usability retest remain separate decisions.
