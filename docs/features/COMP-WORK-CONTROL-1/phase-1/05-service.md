# 1.5 · Dispatch, recovery and client bindings

[Phase 1](README.md) · [Requires 1.4](04-policy.md) · [Service boundary](../api-mcp.md#first-service-boundary) · [Adapter protocol](../execution.md#adapter-protocol) · [Execution contract](../execution-contract.json)

**Goal** · Demonstrate the complete opt-in service against disposable repositories with no browser running. No production executor or ops integration is enabled by this slice.

## First failing test

Add `test/work-execution-dispatch.test.js` (new). In a disposable root create two local Git repositories and two temporary bare remotes. Seed an eligible assignment using `test/work-recovery.test.js:123–148`. Run two controller processes and a real local-only test executor. Insert a stop after allow but before claim, then in a separate run after the first confirmed push but before the second claim. Expect zero and one changed remote refs respectively. Use explicit barriers and inspect the remote objects directly. Never rely on sleeps or real workspace remotes.

## One dispatch per repository

1. **Host capability.** Extend `lib/work-control-host.js:13–39,63–76` (existing). Define and validate private opt-in settings for workflow, lane, mode, permitted identities, repository bindings and the single executor. Default disabled. Use a host-selected shadow mode and an isolated authoritative test mode. Reject conflicting authorities, caller-selected mode or repository paths, changed workspace, missing identity and unbound writers. Preserve status and reconciliation evidence when new dispatch is disabled. Keep `lib/work-service.js:40–47` review-only offer restrictions. Use existing authorized controller setup for the execute assignment, never open a public offer shortcut.
2. **Gate the start.** Add `lib/work-execution-dispatch.js` (new), following `lib/work-control.js:63–105` and `lib/work-journal.js:15–24`. Accept `claim_dispatch` only from the bound executor for one named, still-pending repository. Resolve its decision and request. Recheck actor, active assignment, plan readiness, current allow, lane mode, policy digest, evidence, approved commits, trees, repository mapping, destination tip, open claims and both stop scopes. Use the decision receipt version from 1.4. A changed base or stale snapshot requires reevaluation.
3. **Serialize the irreversible boundary.** Resolve expensive inputs before taking the lock. Under the same lock used for stops, recheck their freshness and current state, durably consume the allow, confirm the claim append and initiate exactly one immediate local handoff. For the isolated proof use a host-owned synchronous start of the actual Git child constrained to the temporary remote, exact source SHA and destination with an expected-base lease. Never overwrite divergent history. Release once started, wait for completion outside the lock. Do not await a promise in `workJournal.locked`. A claim response is a receipt only. A caller cannot save it and push later. If execution cannot start atomically with this check, hold. A crash after claim leaves an unresolved effect even if start was never observed.
4. **Record the result.** Bind `report_outcome` to one original claim and executor. Verify success against the registered remote and approved landed commit. Persist failure, refusal or uncertainty distinctly. Derive partial success from individual repositories. Re-evaluate before each remaining repository. Reject a duplicate claim even under a fresh command key. A consumed permission cannot cover a second repository. A stop after a start permits recording what happened, never a further start.
5. **Recover headlessly.** Add `lib/work-execution-recovery.js` (new), called by `lib/work-handoff.js:53–86` and `server/work-control-routes.js:62–77` (existing). Scan for unevaluated requests, stale decisions and unresolved claims on startup and scheduled wake. Check the original key, claim, current remote and evidence. Append `reconcile` naming the latest unresolved event, including the claim itself when no reply exists. Unknown or conflicting remote state stays unconfirmed. Only a verified outstanding repository can enter a newly approved try. A later tip alone cannot prove a previous push failed. Never auto-dispatch on wake.
6. **Correct without rewriting.** Require `correct_outcome` to reference the original claim and latest applicable result, with new proof, reason and authority. Reject stale corrections. Preserve every prior entry and confirmed effect. No correction grants a retry, clears a stop or establishes deployment. A late callback cannot authorize the successor.

## Connect the three clients last

**Recovery compatibility.** Keep the assignment recovery at `lib/work-handoff.js:72–78` and `lib/work-recovery.js:59–84` (existing) working for already managed runs. For a bound execution attempt choose one recovery path from the durable assignment and request, including on restart. Never let a missing legacy receipt turn a confirmed service result into an uncertain legacy run. Exercise a mixed workspace with both kinds due on the same wake. Preserve unrelated review delivery when either path fails.

Use `lib/work-service.js:12–52` (existing) as the sole ingress. Keep the existing review, intake, link and launch lookups intact. Extend [the service documentation](../api-mcp.md) (existing) with the locked wrapper examples as part of the eventual build. Validate the same direction-specific schema for all transports.

| Operation | Required behavior |
| --- | --- |
| `prepare` | Add a discriminated execution draft using the existing command and preview digest convention. Derive actor and binding at the host. Return exact proposed command, missing evidence and digest. No allocation, mutation or permission. |
| `submit` | Receive the existing command wrapper. Authenticate first. Resolve exact replay before rechecking mutable preview inputs. Require current preview and independent authority for human decisions. Bind callbacks to the executor. Persist and verify the record before replying. |
| `status` | Bound work plus original key returns the stored receipt and record. Without a key include attempts, decisions, active stops, repo results, uncertainty and follow-ups in order. Preserve legacy fields and restrict sensitive evidence. Reads cannot trigger delivery. |

- [ ] In `lib/work-contracts.js:10–39` and `lib/work-control.js:63–74,125–145` (existing) register `execution`, `stop` and `clear_stop` only now. Route them to the completed handler. Guard direct controller, CLI apply, system wake and relay paths too. Replace the draft-only assertion at `check-execution.mjs:57–60` with positive recognition plus negative disabled-host and unauthorized write tests. Retain all invalid cases and internal-direction exclusions.
- [ ] HTTP uses `POST /api/work-control/{prepare,submit,status}` in `server/work-control-routes.js:8–10,25–40` (existing). Keep local-only registration, token, no-store and startup workspace checks. Preserve 400 invalid, 403 denied, 409 conflict and 503 unavailable behavior. Distinguish an explicit stale-before-write refusal from unknown delivery.
- [ ] CLI uses `compose work-control {prepare,submit,status} --root DIR` in `lib/work-control-cli.js:42–53` (existing). MCP uses `work_prepare`, `work_submit` and `work_status` in `server/compose-mcp.js:203–209` and `server/mcp-tool-defs.js:417–504` (existing). Make the description requirement specific to older draft modes. Keep `server/mcp-tool-policy.js:27,67` (existing) profile restrictions. Never introduce a privileged generic relay.
- [ ] If the service returns a promise for execution, await it at all transport boundaries before serialization and error handling. Preserve synchronous legacy callers or migrate and test each affected call site. Perform policy work outside the synchronous journal lock. Never route a failed execution call into assignment recovery.

## End-to-end proof

In `test/work-execution-service.test.js` (new), follow `test/work-control-mcp.test.js:1–30` and `test/work-control-host.test.js:33–78`. Use the actual CLI, a local HTTP listener on an ephemeral port, real stdio MCP, the packaged Stratum evaluator and private test identities. Close listeners and children and remove disposable roots on every exit path.

- [ ] A10, A12. Prepare over MCP, submit by CLI, look up over HTTP, restart, replay in reverse order. Identical receipt and attempt across transports. Same key with changed payload conflicts. Verify the stale and uncertain response paths separately. Close all UI clients and show that wake and reconciliation still run.
- [ ] A6, A9, A13. Remove the evaluator or interrupt service availability. One warning per incident, zero live starts. Shadow observation gaps cannot count or settle a live result. Contradictory derived views cannot change canonical status.
- [ ] A7, A11. Race two claimants, stop before start and between repositories, kill after durable claim, lose the response after remote success and move a remote base. Inspect actual remote refs, event sequence and child start count. No duplicate push. Unknown state remains held after restart. Verify stale, forged and out-of-order callbacks fail.
- [ ] A14. Disable dispatch with one uncertain repository, restore a private backup to a separate disposable root and rebuild the stop and consumed-claim indexes. Reconcile before permitting any further start. Prove exactly one executor remains eligible. Never resume from an older journal that omits a subsequent stop or claim.
- [ ] Run the [whole acceptance matrix](README.md#acceptance-coverage) and attach the 1.1–1.4 receipts at the integrated tips. Verify the default installation remains inert and the existing UI, deep links and review behavior remain unchanged.

```sh
phase_one_check node docs/features/COMP-WORK-CONTROL-1/check-execution.mjs
phase_one_check node --test --test-concurrency=2 test/work-execution-*.test.js \
  test/work-control.test.js test/work-control-host.test.js test/work-control-mcp.test.js \
  test/work-intake.test.js test/work-relationships.test.js test/work-recovery.test.js \
  test/work-handoff.test.js test/roadmap-durability.test.js
```

**Astra recheck** · reconstruct the two-repository interruption from the exact tips, compare independent remote evidence and replay the same request across clients. **Exit** · submit the isolated proof and residual risks. Stop at T0(b). No live cutover, adapter launch, production migration or UX change.
