# Execution attempts and merge decisions

[Work control](plan.md#execution-history-and-the-transition-from-claude-ops) · [Service](api-mcp.md) · [Shared types](assignment-contract.json) · [Execution contract](execution-contract.json) · [Schema checks](check-execution.mjs)

**Preparation only. Build held.** The design below covers T0(a) of `OPS-LAND-STRUCTURED-ATTEMPT-RECORDS-1`. The companion brief is `smart-memory-ops/units/OPS-LAND-STRUCTURED-ATTEMPT-RECORDS-1/brief-build.md` at `cb18dfad01`. Its A1–A14 and these checks are one acceptance set. No part of this document registers a live command, changes policy or authorizes a merge.

## One contract for each direction

Load [assignment-contract.json](assignment-contract.json) (existing) first and [execution-contract.json](execution-contract.json) (new) second into the local draft-07 registry. Validate against the named definition for the direction below. The root union is for inspection only. Reject extra fields. Never pass a record, policy or verdict to a command endpoint.

| Direction | Definition | Responsibility |
| --- | --- | --- |
| UI, CLI, MCP or temporary adapter → Compose | `command` | Submit one authenticated change. The service checks the supplied identity against the session and host role. |
| Stratum configuration → Compose | `rule` | Resolve exactly one class and step in a pinned workflow. Bind to the registered project and immutable policy evidence. |
| Compose → Stratum → Compose | `evaluation` → `decision` | Evaluate one immutable work version. Compose verifies the returned references against the input before persisting the decision. |
| Compose → callers | `record` | Return the accepted command or service decision with its durable receipt. A receipt for recording an outcome says nothing about whether it succeeded. |

### Future bindings to the existing work service

Use [work-service.js](../../../lib/work-service.js), [work-control.js](../../../lib/work-control.js), [work-contracts.js](../../../lib/work-contracts.js) and [work-journal.js](../../../lib/work-journal.js) (existing). Extend the existing operations in [API and MCP](api-mcp.md#first-service-boundary) in T0(b). Today's dispatcher reads the change discriminator. Register `execution`, `stop` and `clear_stop` only with a complete execution handler. Do not widen the existing assignment transition union or let an execution fall through to the review handler.

| Operation | Proposed behavior |
| --- | --- |
| `work_prepare` | Preview the scoped draft and digest of the exact inputs, repository mapping, identity, policy and version. No write or permission to dispatch. |
| `work_submit` | Submit the command in the existing wrapper. Require the reviewed preview digest for decisions by people. Authenticate executor callbacks against the original assignment. Return the stored record. Persist the receipt before replying. |
| `work_status` | Read a bound work ID and original idempotency key for one receipt. Without the key, include ordered attempts, current holds, per-repository results, outstanding follow-ups and latest decision. No dispatch on reads. |

Map to `POST /api/work-control/{prepare,submit,status}` and `compose work-control {prepare,submit,status}`. The same controller validates all ingress. Remote or unbound writers stay disabled. UI closure cannot suspend local recovery.

## Attempt lifecycle

1. Resolve workspace, project and work through the existing registry. Authenticate actor, check membership and role on each call. A lane or file path grants no authority. Allocate a distinct attempt for each real try, even with identical inputs. Use a new key for each distinct command under that work, including each repository result.
2. Under the workspace lock, check prior keys before the version check. An identical authenticated replay returns the original receipt. A different payload with the same key conflicts. Reject stale versions and assignment mismatches. Verify event links within scope, including the originating attempt for claims and results. No cross-work references. A delayed result may settle its original claim but cannot change a successor's approval.
3. Append `request_execution` before dispatch. Pin the input digest, class, step and exact targets. For merges include the destination refs, expected base commits and registered repository identities in the immutable input. Derive authors from authenticated work history. Resolve every repository once. Unknown identity, missing evidence or an ambiguous binding holds the request.
4. Re-evaluate after a request, new evidence, policy change or hold change. Persist the evaluation result with a service receipt. Record refusals even when no executor starts. When policy cannot be read, record a hold against the request with the failure evidence, never invent a policy version or an allow. A service outage leaves work unconfirmed until reconciliation. No cached permission can authorize new work.
5. For each remaining repository, `claim_dispatch` consumes a current allow once. Immediately before irreversible work, serialize the check and dispatch handoff with stop processing. Recheck policy, work version, pending claims, targets, base, evidence and active stops. A new stop before dispatch cancels any unused permission. Between repositories re-evaluate against the latest record. Halt remaining work on any hold. Do not undo confirmed pushes. Never use a preview, comparison result or replayed claim receipt as a second dispatch.
6. `report_outcome` answers exactly one claim. Require the observed landed commit and verified remote evidence for merge success. Verify repository and commit against the approved result. Keep failed and refused results distinct. A lost answer, crash or uncertain remote state leaves that repository unconfirmed. Query the original request and remote before any new attempt. `reconcile` links to the latest unresolved event, including the claim itself if no reply exists. Only verified outstanding repositories may be retried. Compute partial success from individual receipts. A merge never implies deployment.
7. `correct_outcome` appends a reason and replacement evidence bound to the same claim and current result. It cannot edit history, create permission, clear a stop or turn a confirmed push into an automatic retry. Distinguish event time from the service recording time. Include the journal in existing backup and recovery checks. The record is a wire projection. Keep journal command context, operation digest, version chain and checksums, including for service-generated decisions. Preserve existing receipts on replay.

## Stratum evaluation

This is a proposed binding to Stratum's `PolicyBundle` and `RuleVerdict` in `stratum/ts/src/policy/types.ts` (existing). The execution rule is a configuration of the workflow. Use the source bundle ID, workflow revision and policy digest together. Do not add a second rule engine to an adapter. Cadence owns seats, quotas and session switching.

Apply the following precedence. A lower row cannot defeat a higher one. Compose enforces identity, version and stop invariants again at dispatch regardless of the policy result.

| Order | Evidence | Decision |
| --- | --- | --- |
| 1 | Invalid authority, corrupt history, unknown class, missing or conflicting rule, changed input or stale evaluation | Hold. Discard stale responses and obtain a fresh evaluation. |
| 2 | Any active stop on this work or step, or unresolved dispatch | Hold. Only the issuer or owner may append `clear_stop` naming the exact stop and scope. Clearing one leaves all others intact. |
| 3 | Required review missing, changed or outside the approved commit set | Hold. A filename, text, patch similarity or timestamp never establishes approval. |
| 4 | Failed mandatory checks, applicable sticky refusal or unknown outcome code | Refuse a proven failure. Hold unknown or sticky results. Only an authorized non-author lead or owner may clear a specific tool refusal with a reason. This cannot clear a stop. |
| 5 | Known transient failure with retries remaining | Return retry eligibility only. Count distinct attempts for this work, step and target set. Require a fresh attempt and evaluation. At the limit, hold. |
| 6 | All required evidence verified, every exception independently eligible | Allow only the bound target set and evaluated version. The executor cannot grant itself an exception. |

Require disjoint retryable and sticky classes. Default to hold when a condition cannot be resolved. Verify references against immutable snapshots and capture the contributing event IDs. Invalidate decisions when the snapshot changes. No retry on unknown remote state.

### Evidence and exceptions

- `record_review` binds the authenticated reviewer's verdict, report bytes and complete repository-to-commit mapping. For a replay require proof of identical trees in every mapped repository. A changed tree requires a new review or `accept_change` for the exact reviewed and proposed sets. Match the review event and current report digest. The original reviewer may serve as lead if authorized and not an author of the change. Reject self-approval, changed repository membership, reused acceptance on a different set and implicit inheritance.
- `owner_instruction` covers only the explicitly named outstanding findings on the recorded target. Verify the owner's identity, immutable exact words and merged-result tests. It cannot replace required review, override a failed mandatory test or clear a human stop.
- `paperwork_due` assigns missing administrative follow-up to a responsible party. Preserve it until resolved. Never downgrade an actual failure or a missing review to paperwork.
- `urgent_security` requires an eligible urgent security class, proof that only tooling blocks, one logged passing local run and one matching pre-merge security review. Validate all against the same target. Exceptions require explicit enablement by the resolved rule. Do not combine exceptions to bypass a mandatory check.

## Delivery and verification gates

- [ ] **T0(b)** Implement opt-in service support after build release. Prove scope, replay, restart, review changes, exception handling, stop precedence and outage behavior against a real isolated service. Verify existing work journals still replay. Schema examples do not satisfy these tests.
- [ ] **T1–T3** Observe with a distinct server-selected shadow mode. Only today's tool executes. Submit `observe_outcome` for each repository under the request. Shadow identities can never claim live dispatch or settle a live result. A missing observation invalidates comparison evidence. Quarantine ambiguous legacy stops and preserve originals. Record and explain differences with Compose. No decisions by report text or modification time.
- [ ] **T4** Require ten consecutive representative decisions per lane with zero unexplained differences, tested intentional corrections, A1–A14 and explicit owner approval before switching. One authority at a time. Hold when unavailable. Rollback must preserve stops, consumed permissions, receipts and uncertainty before a single executor resumes.
- [ ] **T5** Remove duplicate decision code, then retire adapters after native execution, independent history access and recovery pass. No open work may rely on old paperwork.

Run `node docs/features/COMP-WORK-CONTROL-1/check-execution.mjs` from the Compose root to verify the proposed schemas, rejection examples and registry isolation. Behavioral cases remain implementation gates.
