# 1.4 · Configurable Stratum decisions

[Phase 1](README.md) · [Requires 1.3](03-review.md) · [Precedence](../execution.md#stratum-evaluation) · [Next, dispatch](05-service.md)

**Goal** · Produce one reproducible, versioned decision from authenticated facts. Persist refusals even when no executor runs. Use [execution definitions](../execution-contract.json) `rule`, `reviewPolicy`, `exception`, `evaluation`, `decision`, `unavailable` and `comparison`. All profiles and trusted identities in this slice are disposable test configuration.

## First failing test

In `test/work-execution-policy.test.js` (new), build a real pinned local bundle and a two-repository request from 1.3. Capture an eligible evaluation at work version N. Insert a workspace stop from a separate controller before recording the answer. Assert the stale allow is discarded even though the subject version stayed N. Resolve again and persist a hold citing that stop. Repeat with a changed policy digest.

## Build sequence

1. **Implement one policy boundary.** The proposed Stratum change is `../stratum/ts/src/policy/execution.ts` (new) with `../stratum/ts/tests/policy/execution.test.ts` (new). Keep it independently reviewable in Stratum. Follow `../stratum/ts/src/policy/bundle.ts:53–75` and `../stratum/ts/src/policy/types.ts:24–52` (existing). Validate the actual bundle ID and workspace. Bind the versioned workflow's execution rule to the selected bundle and immutable policy source. Reuse individual `RuleVerdict` evidence. Do not change existing rule predicate semantics or use a judged text answer for eligibility.
2. **Connect the package.** In `lib/work-execution-policy.js` (new), use the declared `@smartmemory/stratum` dependency in `package.json:101` (existing). Proposed integration is a pure packaged evaluator accepting the validated `evaluation` and returning `decision`. Verify the compiled entry in a locally built package, following `../stratum/ts/tsconfig.build.json:3–11`. Test the two repos at named SHAs. No sibling checkout imports in shipped code, live package publication or clone of the rules in Compose. If the capability is missing, return an unavailable hold. Keep the integration disabled until that package is available.
3. **Pin inputs.** From the host registration resolve exactly one rule for class and step, verify workflow revision, source digest, bundle and workspace, then validate the rule. Reject overlapping retryable and sticky codes, unknown selectors, duplicate matches and inconsistent review settings. Select only verified relevant records including the request, matching stops, outcomes, authors, reviews and exceptions. Pin their IDs and the full snapshot digest privately. Never include an observer's verdict as input to Compose's own decision.
4. **Evaluate outside the lock.** In `lib/work-execution.js` (introduced in 1.1), capture the snapshot under `lib/work-journal.js:15–18`. Release, evaluate with a bounded timeout and reacquire. Recheck the subject, request, current version, active workspace stops, workflow, targets, registration, evidence and policy. Verify every returned binding and evidence event against the input, including required contributors. Discard stale answers. Never allow foreign or invented evidence IDs. Deduplicate service writes by the originating snapshot. Trigger a fresh pass on relevant changes, never recursively on its own decision.
5. **Append the result.** Use the 1.1 private writer. The evaluation reads version N and the decision receipt advances it to N+1. Dispatch must verify that decision is still current at N+1. Any intervening relevant change requires another evaluation. Persist a service-only `unavailable` hold with actual failure evidence if the policy cannot be resolved. If storage itself fails, leave authority unconfirmed and emit one warning for the incident. No cached fallback.
6. **Separate observation from permission.** Host-selected shadow mode accepts `observe_decision` and `observe_outcome` only from its registered observer. Freeze the Compose result first. Pair by request event, issued attempt and the exact frozen version using the journal and verified observation evidence. An unprovable pair is ineligible. Compare verdict and reason code. Only the service appends a `comparison`. An explained discrepancy requires a verified `correctionRef`, otherwise record unexplained. Count neither missing observations nor stale pairs as matches. Flag contradictory derived evidence once, preserving canonical facts. Do not create an adapter or a parallel decision file.

## Rules to exercise in order

| Condition | Expected behavior |
| --- | --- |
| Untrusted authority, ambiguous policy, inconsistent evidence or stale snapshot | Hold or discard stale result and evaluate again. |
| Any matching human stop, kill switch or unresolved claim | Hold all affected work, including each exception. |
| Required pre-merge review invalid, missing, changed or not independent | Hold. Enforce non-author and different-model constraints when configured. Track post-merge obligations separately. |
| Failed mandatory check, sticky refusal, unknown result | Refuse proven failure. Hold sticky or unknown results. A valid named refusal clearance affects only that refusal. |
| Known transient failure | Count distinct attempts for this work, step and target set. Return `retry` only while retries remain. At the limit hold. A retry requires a fresh request. |
| All requirements met | Allow only the evaluated target set and version. A decision grants no offline execution right. |

## Exception proofs

- [ ] `owner_instruction` names every covered outstanding finding and exact target. Verify original words, channel, actual recorder, source and passing merged-result tests. Require authenticated owner confirmation for a relayed instruction unless a separately authorized pinned rule names the authenticated relay. Default `trustedOwnerRelays` is empty. Do not enable one. Reject attribution by pasted quote and ambiguous finding IDs across reviews.
- [ ] `paperwork_due` assigns only missing administrative work to a named party. Retain the obligation on status across restart until verified resolution. No inferred completion, missing review substitution or failed check downgrade.
- [ ] `urgent_security` covers an eligible security class with proof that only tooling blocks, one logged passing local run and a matching pre-merge security review. Bind every proof to the same target.
- [ ] A8. Run each case enabled, disabled, missing one proof, with an unrelated stop and with a matching stop. Combining exceptions cannot bypass a stop, mandatory failure or required review. An executor cannot approve itself.

## Acceptance and handoff

- [ ] A1, A4, A6. Five refused attempts survive. Distinguish refusal, retry, hold and unavailable. Exercise an unreadable bundle, missing package, stale result, overlapping codes, wrong digest and restart. No inferred allow.
- [ ] A9, A13. Verify exact and mismatched observations, missing outcome, missing decision, false correction and contradictory view. No shadow record settles a live claim or authorizes an effect.
- [ ] Provide the Stratum and Compose tips, profile digest, version N input, N+1 receipt, reason codes and negative cases. Document any gap in verified follow-up resolution. Do not add an unreviewed public command.

```sh
(
  cd ../stratum/ts || exit 1
  phase_one_check node_modules/.bin/vitest run tests/policy/execution.test.ts tests/policy/bundle.test.ts
  phase_one_check node_modules/.bin/tsc --noEmit
)
phase_one_check node --test --test-concurrency=2 test/work-execution-policy.test.js \
  test/work-execution-review.test.js
```

**Astra recheck** · rerun the delayed-answer race and verify the evidence chain for all three exceptions against the actual package. **Rollback** · disable evaluation and hold new dispatch. Retain prior decisions, unresolved obligations, reason codes and evidence.
