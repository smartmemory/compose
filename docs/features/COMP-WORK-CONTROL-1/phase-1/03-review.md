# 1.3 · Review binding and explicit approvals

[Phase 1](README.md) · [Requires 1.2](02-evidence.md) · [Review rules](../execution.md#review-policy-and-findings) · [Next, policy](04-policy.md)

**Goal** · Answer which commits were reviewed, which differences a non-author lead accepted, and which findings remain open. Use [shared targets](../assignment-contract.json) and [execution definitions](../execution-contract.json) `merge`, `activity`, `provenance`, `finding`, `findings` and `reviewPolicy`. See the [examples](../check-execution.mjs) at lines 19–36.

## First failing test

Create `test/work-execution-review.test.js` (new) with the scoped setup in `test/work-control-host.test.js:33–78` and two real local repositories. Review client A and core A. Propose client A and core B. Verify a hold until the original reviewer, authenticated as a lead who contributed none of the change, accepts that precise difference. Advance core to C. The previous acceptance must cease to qualify. Run the author and unknown-author negative cases before implementing the positive path.

## Build sequence

1. **Resolve exact objects.** Add `lib/work-execution-targets.js` (new), using `lib/work-control-host.js:134–155` for containment and the `merge` schema at `execution-contract.json:384–398` in the parent feature. Resolve host-registered repository IDs to canonical roots and registered destinations. Reject aliases for one repository, extra or missing keys, unknown roots and invalid full destination refs. Require exact full commit IDs using each repository's object format. Read the actual commit, tree and expected base via argument-array Git calls, verify the target's relationship to the base and pin the registration. Never take a branch, working tree or caller-provided tree as proof.
2. **Bind the report.** Add `lib/work-execution-review.js` (new), following the source checks in `lib/work-control-host.js:157–166`. Verify `record_review` against the reviewer session, actual reviewed commits and recomputed trees. Preserve report digest, provenance, structured verdict and findings on the original review event. Check the report contents by digest. Only structured verified facts decide. Replacing the file, even with a similar report, invalidates reliance on that file until verified. Timestamps cannot restore it.
3. **Handle replay.** Require equal repository key sets for reviewed, proposed and tree maps. Exact unchanged commits qualify for content matching. A new commit qualifies as the same contents only with verified replay onto the new base, stable repository mapping and identical recomputed trees in every repository. Recheck the new base, destination, tests and policy separately. Matching patch IDs, messages or just one equal tree are insufficient.
4. **Accept a delta.** In `lib/work-execution.js` (introduced in 1.1) handle `accept_change` against the named review in the same attempt. Pin the report, full reviewed and accepted maps, verified approver, time and reason. Resolve the union of authors for every changed commit. Reject unknown coverage and self-approval. The original reviewer may approve as an authorized non-author lead. Require a fresh decision for each further content change. Preserve the original verdict. A new attempt needs its own verified bindings.
5. **Check findings independently.** Require one unique ID per review even when duplicate IDs use different severities. Recompute HIGH, MEDIUM and LOW counts from items. Reject contradictions such as a pass with open findings. Keep the attempt held on invalid counts or contradictory evidence and ensure an older allow cannot be reused. An invalid submission cannot mutate an unrelated review. A request for changes remains blocking pending the applicable resolution. Scope each finding by review event and ID.
6. **Record finding decisions.** `accept_findings` must name the review, exact current targets, eligible unresolved IDs and reason. Require a verified independent lead, enforce the configured severity ceiling and reject blocking severities. For the agreed merge profile HIGH blocks ordinary acceptance and MEDIUM needs explicit acceptance. Finding acceptance cannot approve a delta. Change acceptance cannot close findings. Hand verified facts to Stratum for final eligibility. Only the owner exception in 1.4 can cover expressly named outstanding blocking findings.
7. **Bind intent.** Derive preview inputs using the digest pattern in `lib/work-service.js:67–82` (existing). Include the command, subject version, caller identity, relevant stops, pinned policy, mapping, evidence and current target set. Before a new decision require the matching reviewed digest and independently authenticated decision maker. The digest alone is insufficient. Use the same verifier when 1.5 connects all transports.

## Rules as built

These settle what the sequence above left open. Agent defaults, for review with the candidate.

- **Roles.** `review` records a review. Only `lead` decides. Both need the attempt's lane. Actor, session, job and model must match the authenticated session.
- **Rejected reviews.** A signed-in reviewer whose submission fails a check gets a stored `record_review` row with outcome `rejected` and its reason. The work version moves, so no older allow can be reused. The attempt holds with `review_rejected` until the same reviewer records a valid review. No other review changes.
- **Authors.** The set covers every unlanded commit behind both the proposed and the reviewed commits, in every repository. It joins the current host builds, recorded authorship and the authors stored on earlier decisions. A contributor added after recording counts, also after an acceptance. A removed build record erases nobody. The assigned executor and anyone on an author's session count as authors. Unknown or conflicting coverage refuses.
- **Decisions.** `accept_change` and `accept_findings` need the digest from `previewExecution`. The submit proves every fact again under the writer lock. The targets must equal the attempt's own. HIGH is never accepted by a lead. A missing or contradictory `execution.reviewPolicy` refuses.
- **Standing.** `reviewFacts` proves each review and decision again on every read. When contributor evidence disqualifies an approver, another independent lead can preview and accept the reopened finding. The journal retains both decisions and their evidence. A still-effective acceptance cannot be duplicated.
- **Replacement.** Only the same reviewer replaces their own earlier review, by reviewing the current contents. A request for changes stays blocking through an accepted difference. Always check authorship of the proposal and every active review. Missing proof specific to a superseded review stays in history without blocking the current revision.
- **Open findings.** MEDIUM and HIGH hold. LOW holds only when the host lists it as blocking.
- **Holds.** Codes are `policy_unavailable`, `targets_unproven`, `base_moved`, `authorship_unknown`, `review_unproven`, `review_rejected`, `review_missing`, `changes_requested` and `findings_open`. An empty list is evidence for 1.4, never an allow.
- **Registration.** Each repository needs a registered local remote and a `destinations` list. Every proposed commit must differ from its expected base.

## Acceptance and handoff

- [ ] A3. Original reviewer as eligible lead succeeds. Another eligible lead succeeds. An author of just one contributing commit, a different actor using the same account, missing contributor or changed target fails. Verify both maps and decision provenance on readback.
- [ ] A3b and A3c. Build an actual replay with identical trees and another with a similar patch but a changed tree. Exercise a moved base, repository swap, missing repository, report substitution and forged tree. Record the Git object IDs for independent reproduction.
- [ ] A5. Independently verified reports with different prose and trailing whitespace yield the same policy facts. Touching a report has no effect. A digest mismatch holds. Never parse READY or a last line for authority.
- [ ] Reject wrong counts, duplicate IDs, wrong review event, stale preview and acceptance above ceiling. Re-run with one accepted finding and a separate changed tree. Both decisions are required. No approval clears a stop or records a landing.

```sh
phase_one_check node --test --test-concurrency=2 test/work-execution-review.test.js \
  test/work-execution-evidence.test.js
```

**Astra recheck** · recompute both proposed trees and the changed-commit author set independently before testing acceptance reuse. **Rollback** · keep review and acceptance receipts readable and hold any target whose current proof cannot be reproduced.
