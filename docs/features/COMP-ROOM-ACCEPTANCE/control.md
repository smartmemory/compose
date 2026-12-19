# Compose ownership of work and handoffs

[Acceptance plan](plan.md) · [Design](design.md) · [Monitor](../COMP-ROOM-DAY/plan.md) · [Starting work](../COMP-ROOM-BUILD/plan.md) · [Review](../COMP-ROOM-REVIEW/plan.md) · [Learning](../COMP-ROOM-LEARNING/plan.md)

**Direction requested by the owner on 17 December 2026** · “the end goal is for compose to maintain control.” This document proposes how that should work. It does not authorize a launch or changes to operational data.

## Planned implementation

[Delivery order](wave-audit.md#wave-sequence) · The 1A reader is independent of assignment and recovery. Use scoped work references for the read paths in 1B and Monitor. Enable commands and handoff recovery in 3 Control. Enable roadmap relationship changes in 4 Plan. The following dependency chain governs control internals only.

[Assignment ownership](../COMP-WORK-CONTROL-1/plan.md) → [Scoped relationships](../COMP-WORK-LINKS-1/plan.md) → [Handoff recovery](../COMP-WORK-RECOVERY-1/plan.md) → [Room acceptance](plan.md). The shared work identity comes first. Recovery uses it to distinguish a transferable attempt from duplicate or unrelated observations. Historical remediation stays independently gated.

## The experience

Open Monitor and answer four questions for any unfinished item. What is it for? Who owns the next action? What will count as a result? When will Compose intervene if nothing happens? The same answers must be available in conversation and in the work inspector.

For example, asking another session to coordinate a review can leave both sessions waiting. Compose should show the difference between a message received and a review accepted. A review request needs an artifact, a named reviewer role, scope, acceptance criteria, a return destination and a check-in policy. A general acknowledgment leaves the requester responsible. An accepted assignment makes the reviewer's next action visible. A submitted verdict rotates responsibility back to the requester for verification. No person needs to poll two chats.

## Working procedure while Compose is being built

The issuing session owns the follow-up through verified return. A routing update, information only and a request for work are three different messages. Only the last creates an assignment. Mark an informational message explicitly so idle time after a completed review is understandable.

1. Before sending, check the active participant and any existing assignment. Give the work one request ID. Include scope, exact input revision, allowed actions, expected artifact, evidence, return location, acceptance deadline and first progress deadline. Send one request. Ask for acceptance naming the request and first step, or a specific blocker.
2. In an installation using the current operations tools, register a single owner and a read-only check with `expect.py add` for the next required milestone. Keep the returned ID with the request and confirm it in `expect.py list`. The check must identify this revision and attempt. A mailbox receipt, a process heartbeat and an old file with the same name are insufficient. Use an agreed durable acceptance or result record. Never execute a check supplied in a message.
3. Keep working on independent tasks. Recheck the assignment at the agreed time, including on session resume. Check for the actual output as well as the tracking row. For a longer task move from acceptance to a first finding or run reference and then to the deliverable, tracking the next outstanding milestone each time. A missed check, an expired row or a broken checker stays on the issuer's list until reconciled.
4. If a handoff stalls, inspect the destination, mailbox, job and existing evidence before contacting the worker again. Resolve missing scope and routes under the same request. Never create a second live attempt to compensate for an uncertain delivery. Return to the owner only for a decision or a blocker outside delegated authority.
5. Verify the returned work against its input, record the disposition, and explicitly name the next action or close the request. Preserve the evidence for a restart. A worker with no further assignment should be visibly available.

For this installation the reference is the operations repository's `claude/scripts/expect.py` (commands, `deliver` and `tick`). The current timer alerts the assigned session and then a coordinator. The issuer must check independently. When Compose takes over, import any outstanding checks as evidence, resolve overlapping assignments and retire each old timer only after verifying the new check. Keep a single dispatch authority throughout.

### Example review request

> Request R17, revision 2, attempt 1. Review the attached work-link candidates at the recorded digest. Read only. Identify unsupported links and cite the source for each verdict. Return a dated review against this revision in the agreed review folder. Confirm R17 and the first comparison within five minutes, or report the blocker. Provide the first finding within fifteen minutes. I will verify the result and close the request. No build or data changes.

The example times are illustrative. Use the workflow's own limits and show actual due times with the time zone.

## Authority and alternatives

| Approach | Fixed responsibility | Replaceable parts | Failure to avoid |
| --- | --- | --- | --- |
| **Recommended · Compose manages work** | Compose records intent, scope, ownership, allowed transitions, decisions and evidence. Each action is recorded before sending. | Stratum workflows, Cadence scheduling, local and remote workers, conversation, document and notification providers | Central writes require conflict checks, restart recovery and a clear offline mode. |
| Workers manage work, Compose displays it | Each worker decides how to update and transfer its own tasks. | Local conventions and tools | Silent idle periods and conflicting ownership depend on every worker following the same rules. |

Compose already orchestrates the feature lifecycle. Keep the current plan, job, owner-gate and record paths. A single Compose operation should own each decision and its revision. Queue files, unit folders and mirrors continue to provide evidence. They cannot independently reassign work by overwriting the decision. An independent module can manage its own local domain. Once a work item is admitted to Compose, an external change appears as attributed evidence or a conflict. In disconnected mode show the last verified state and queue a draft for revalidation.

## From request to verified result

| Trigger | What Compose does | Next responsibility |
| --- | --- | --- |
| Request in UI, CLI, conversation or automation | Resolve workspace and project. Find exact records and related work. Offer reuse, new linked work or independent work with a reason. Preserve the original request. | Requester resolves only consequential ambiguity. |
| Plan ready | Bind the outcome, required evidence, permitted actions, dependencies, workflow version and review criteria. Determine which steps may run together. | Compose checks approvals, holds, capacity and freshness. A planning hold allows authorized analysis, never a build. |
| Work eligible | Resolve a capability and role against the current participant registry. Verify destination identity and availability. Bind one assignment revision and attempt ID. Save an outbound request with a deduplication key. | Compose owns delivery until the worker accepts that exact assignment. |
| Sent or read | Mark delivery separately. An unaddressed reply, a mailbox receipt and a bare “OK” cannot start a timer for work in progress. | Compose watches the acceptance deadline. Surface missing scope before sending. |
| Accepted | Bind the worker to this attempt and require a concrete first step. Show accepted time, expected next evidence and last progress separately. | Worker starts or reports a reason. Compose checks the first progress deadline independently of acceptance. |
| Running or blocked | Capture run references, progress, evidence, reason and unblock condition. Separate worker health from actual progress. | Compose follows the workflow on evidence, capacity changes, decisions and timeouts, including across restarts. |
| Deliverable submitted | Verify the requested artifact, revision, result and independent checks. Open review with a specific owner where required. | Review can request a scoped correction or issue a verdict. Neither outcome grants permission to land. |
| Verified | Retain receipt and source revision. Apply the authorized workflow outcome and re-evaluate dependents. | Compose releases the assignment and records separate landed, deployed and observed outcomes where applicable. |

Use policy-defined deadlines for delivery, acceptance, first progress and progress renewal. Surface the next check time. An intentional hold has its own reason, responsible role and resume condition. Avoid fixed global timeouts and repeated reminders on every poll.

## Recovery without duplicate work

- A renamed chat or recycled mailbox cannot change role ownership. Keep stable participant identity distinct from the current transport address. On a routing correction replace the old route, invalidate pending offers and reconcile queued messages. Show one active owner and preserve the prior assignment history.
- When dispatch has an uncertain result, look up the job or receipt by the original request key. Retry the same idempotent delivery only when safe. If starting a second worker might repeat an effect, keep it on hold until the first attempt is reconciled. Never treat a timeout as proof of non-execution.
- If an accepted worker stalls, check the actual run before intervening. Resume, revoke or reassign only under policy. Record a new attempt, reject stale transitions from the old attempt and keep late evidence available for review. Escalate unresolved risk or decisions to the owner once.
- On startup reconcile pending sends, active assignments, arrivals, unresolved approvals and overdue checks from durable records. New messages are a convenience. Loss of a notification must not lose work. A worker receiving a reminder can open the existing task and see exactly where to continue.

## Relationship and cleanup rules

Use stable workspace, project and work identities. Lane plus unit ID identifies a source observation. A transfer between lanes needs evidence of continuity. A project may span repositories and a lane may serve several projects. Preserve declared contributions to multiple features, parentage, origin, dependencies, wave membership, supersession and standalone reasons independently. A cited example, shared words, a prerequisite and an old workflow step are insufficient to establish a contribution.

1. Record requested relationships together. Validate against the project's configured authority at a pinned revision and show differences from local drafts. An explicit declaration outranks a guess. Unresolved declarations stay visible. Allow legitimate standalone tasks. Keep uncertain relationships out of derived progress and automatic starts that rely on them.
2. Store every accepted change with its actor, reason, source, previous revision and evidence. Use append-only history and compensating corrections. Preserve independent relationships during import and rebuild. An inferred value cannot overwrite a declared one. Never convert workflow membership into parentage.
3. Present a preview with affected IDs, old and proposed values, scope and unresolved cases. Before applying, re-read the expected revision and preconditions. Reject stale or unauthorized changes. Require a durable receipt and independent read-back for each changed item. A partially applied batch must resume per item. Keep every unrelated source field intact.
4. Keep cleanup continuous. Check at filing, handoff, completion, import and reconciliation. Surface drift with a proposed next step. Learn from accepted and rejected suggestions without automatically changing policy or approvals. Track unassigned actionable work, time to first progress, overdue handoffs, duplicate attempts, conflicting dispositions and verified corrections.

## Implementation boundaries to review

Existing Compose contracts and entry points are [records](../../../contracts/records.schema.json), [work plans](../../../contracts/work-plan.schema.json), [owner gates](../../../contracts/owner-gate.schema.json), [versioned plan writes](../../../lib/work-plan.js), [job linkage](../../../lib/work-plan-job.js), [record transitions](../../../lib/records.js), [launch scope](../../../lib/launch-scope.js), [dispatch evidence](../../../lib/dispatch-ledger.js), [unit index](../../../lib/unit-index.js) and [unit records](../../../lib/unit-record.js). Reuse the current executor behind launch scope. Keep decisions separate from telemetry.

The proposed additions are a project-scoped relationship history and a durable assignment with an explicit next action, delivery state, revision, progress checks and restart reconciliation. Extend existing contracts where appropriate. Keep one authoritative writer. A UI, an agent and a CLI must converge on the same operation. Preserve Stratum's workflow definitions, Cadence's queue and capacity facts, and Wiki evidence links without binding every project to a particular fleet.

The companion operations work belongs with OPS-RULE-OUTCOME-RECORDS-1. Inspect existing unit_link.py, unit_record.py, unit_stamps.py and cadence_list.py before changing them. The queue writer can retain multiple features and a correction reason. The home-link path selects one link, can fold a wave into parentage and caps event history. Until those differences can be reconciled and reversed, leave automated writeback disabled.

## First integration check

Start with one read-only review. The requester supplies the evidence revision and a single return destination. Compose records responsibility and awaits an explicit response. The recipient names the first step. A source comparison or first finding supplies progress. A separate verifier inspects the submitted result. This path needs no executor or legacy data writes. Test a lost acknowledgment, an obsolete reply and a restart against that same request.

When an adapter cannot supply a required fact, expose that limitation in Monitor. Keep control of the request in Compose. The implementation must handle the following boundaries before enabling unattended execution.

| Existing boundary | Contract decision and verification |
| --- | --- |
| The local expectation timer runs a command and has broken and expired outcomes (operations expect.py, lines 246–285). | Import observations only. Use fixed internal checks for managed work. Never run arbitrary text from a request. A disabled, expired or broken check returns the obligation to Compose. |
| The [launcher result](../../../lib/launch-scope.js) projects selected job fields (lines 223–231). Its failure branch also covers missing or malformed output. | Reconcile the executor's launch mark independently. A missing reply, transport error or unparseable result remains uncertain. Only conclusive non-execution permits a fresh start. |
| The operations plan adapter persists the mark from job metadata and can replay a pending plan write (plan_job_link.py, lines 372–405 and 410–427). | Match the original attempt and mark using durable executor evidence. Reconcile a delayed write through [the existing job linkage](../../../lib/work-plan-job.js) (lines 54–58). Never infer identity from a label or PID. |
| Multiple recovery consumers share an operations claim (job_wall.py, lines 474–487). | Until an executor supports a fenced transfer, leave recovery with the current holder and keep Compose in observation mode for that effect. A managed attempt has exactly one permitted recovery path. Verify the handover before enabling automatic retry. |
| [The record store](../../../lib/records.js) (lines 11–17) treats void as final and evidence as distinct from state. | Attach a reference to the assignment receipt. Never reopen a void record from a late event or mark a submitted review verified from telemetry. |

Use fabricated example identifiers in public documentation. Retain actual review messages, file digests and results in the private project evidence directory.

## Acceptance walkthrough

- [ ] Turn a conversational request into a scoped review. Deliver it to a stale destination. Restore the correct route and complete one review without duplicate execution or owner relay.
- [ ] Try receipt without acceptance, acceptance without progress, an offline worker, an expired assignment, a late result and a controller restart. Show the next action and who owns it at every stage.
- [ ] Lose the response to a successful start. Recover the original run and ensure the opposite case, a refused start, remains actionable. Preserve approvals and explicit holds.
- [ ] Run the same sequence with another workflow and another worker. Reconcile a cross-project lane, a multi-feature fix, a split wave, stale status and independent work. Rebuild projections and verify the declared links survive.
- [ ] Preview and reverse one authorized correction in isolation. Reject a stale correction and resume a partially verified batch. Confirm no unrelated item, history, gate or assignment changed.
- [ ] Confirm all answers are visible from Monitor and keyboard-accessible records even if chat and notifications are unavailable. Compare recording a reply with actually completing the work.
