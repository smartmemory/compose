# 1.2 · Outcomes, evidence and human stops

[Phase 1](README.md) · [Requires 1.1](01-history.md) · [Scope and provenance](../execution.md#scope-and-provenance-checks) · [Next, review](03-review.md)

**Goal** · Preserve what the tool reported, what the author delivered and what a person stopped as independent facts. Use [execution definitions](../execution-contract.json) `control`, `scope`, `provenance`, `activity` and `result`. The only authority to dispatch comes later in 1.5.

## First failing test

In `test/work-execution-evidence.test.js` (new), extend the real assignment setup from `test/work-recovery.test.js:123–148`. Record a tool refusal and author evidence, then two overlapping stops. Reopen through a second project in the same workspace. Clear just the narrower stop. Verify both earlier facts remain visible and the broader stop still blocks the matching repository, including on a new attempt. Repeat with filter order reversed.

## Build sequence

1. **Bind the source.** Extend `lib/work-control-host.js` (existing, lines 13–39, 103–123, 134–166) to derive execution identities and allowed scopes from private host configuration and authenticated sessions. Check the registered real root, project, participant, route revision and role before accepting evidence. Keep the signed review relay confined to its existing commands. Missing credentials, an unrecognized route or an unverified owner role confer no execution authority.
2. **Verify authorship.** Add `lib/work-execution-evidence.js` (new), following `lib/work-control-host.js:149–166` for scoped file reads and `lib/work-contracts.js:56–60` for digests. For `record_authorship` resolve the covered commit in each registered repository. Verify the actor, session, applicable job and model against trusted build records or authenticated proof. Join multiple records to cover all contributors. Keep recorder and reported author separate. Preserve pinned bytes or durable immutable references and verify them on reread. A shared Git account, report path or self-asserted identity cannot prove independence. Missing, conflicting or unverified coverage holds the dependent decision.
3. **Validate outcomes.** In `lib/work-execution.js` (introduced in 1.1) resolve every reference through the bound subject, request, assignment revision, execution attempt, step and repository. Validate `observe_outcome` against the request in host-selected shadow mode. For `report_outcome` require a real claim and assigned executor. Keep live writes inaccessible until 1.5 supplies claims. Record status, code, reason and evidence. Verify merge success against the approved object and registered remote evidence. Reject success fields on other statuses. Keep observed time when supplied and service recording time distinct. A refusal before dispatch is a service decision, never a fabricated claim.
4. **Index stops.** Add `lib/work-execution-stops.js` (new), called from `lib/work-control.js:63–74` (existing). Replay the entire workspace journal under its single lock before subject filtering. Bind workspace controls to one stable, host-reserved control subject per workspace across project switches, with its own version and idempotency scope. Prevent ordinary filing or assignment on that subject. Work controls use the actual work subject. Rebuild the active index from stop events minus authorized clearances on every reopen. Project only relevant stop metadata back to a caller.
5. **Match precisely.** A work stop matches its exact workspace, project and work, optionally step and repositories. A workspace stop may additionally filter lane and class. Filters intersect, a repository list matches any listed member, absent filters cover all. Reject empty, unknown or out-of-scope repository filters. Preserve issuer, reason, full normalized scope and event ID. A workspace stop without filters covers all lanes. Accept a stop even if policy evaluation is unavailable or a claim is outstanding.
6. **Separate clearances.** `clear_stop` requires the issuer or authenticated owner, named active event, equal complete scope and explicit reason. Canonicalize set order only. `clear_refusal` requires an authorized non-author lead or owner, matching tool refusal event and reason. It affects only that refusal. Retain all prior events. Invalidate cached decisions on either operation, including when the work version did not change. Re-evaluation can never itself clear a stop.

## Acceptance and handoff

- [ ] A1. A later READY report remains visible beside the tool refusal. A sticky refusal stays unresolved until its named clearance. A failed mandatory test stays failed.
- [ ] A2. Exercise work, step, repository, lane, class, workspace and intersecting filters. Prove positive and negative matches across projects and attempts. Unknown issuer, caller-selected owner, wrong scope, expired session, stale clearance and wrong event all fail. Exact retries replay.
- [ ] Prove a stop survives restart, disabled writes and policy outage. A human stop, tool refusal and assignment `block` retain independent histories. No inferred stop from wording.
- [ ] Reject substituted model, wrong job, missing authors, escaped evidence path, edited bytes and cross-attempt result. Keep uncertain results unresolved. A late result can settle its original claim only.
- [ ] Hand 1.3 the verified contributor set per commit and 1.4 the active scopes and evidence event IDs. Hand 1.5 the same locked stop check for every dispatch.

```sh
phase_one_check node --test --test-concurrency=2 test/work-execution-evidence.test.js \
  test/work-control-host.test.js test/work-handoff.test.js
```

**Astra recheck** · open the second project independently and try to defeat the workspace stop with an authorized lead action. **Rollback** · keep stop reads and unconfirmed claims effective. If the index cannot be rebuilt, hold all affected dispatch.
