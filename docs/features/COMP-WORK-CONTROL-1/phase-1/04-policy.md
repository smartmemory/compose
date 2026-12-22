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

## Rules as built

These settle what the sequence above left open. Agent defaults, for review with the candidate.

- **Where the rules live.** `ts/src/policy/execution.ts` in Stratum resolves the rule and decides. Compose proves the facts, checks the answer and stores it. Compose holds no copy of the rules.
- **Disabled by default.** The host sets `execution.policy` with `enabled`, `source`, `bundle`, `workflowRevision` and an optional `timeoutMs` (default 5000). Without `enabled: true` an evaluation refuses and writes nothing. The published Stratum package has no evaluator yet, so an enabled host gets an unavailable hold with `evaluator_missing`.
- **Service only.** `evaluateExecution({ work, attempt })` runs for the controller. No public command reaches it.
- **Own thread.** The evaluator runs in a worker thread with plain data, no environment variables and no journal. A crash, a loop past the timeout or a missing export is an unavailable hold. This bounds a faulty package. It is not a sandbox for a hostile one.
- **Proved again.** Each capture repeats the request, review, authorship and evidence checks. A failed one is passed on as unproven and always holds. An observer's verdict is never a fact.
- **Snapshot.** The digest covers the facts, proofs, policy settings, repository registration, evaluator entry file and every matching stop or clearance. A stop that came and went therefore ends the earlier decision. The answer is discarded when the version or digest moved, at most three times, then `unstable_inputs` holds.
- **One row per snapshot.** A repeated question returns the stored decision. An unavailable hold is always tried again and stored once per failure and snapshot.
- **Answer check.** Every binding must equal the input. An allow must cite every fact and is refused over an active stop or a missing proof.
- **Checks and retries.** A failure of a `build` or `test` step that the rule does not list is a proven failure and refuses. Failed checks, sticky refusals and unknown results follow their repository and commit into every target set that contains it. A failed check that names no commits holds with `check_unbound`, because nothing shows which change it judged. A failure is retired when the same step later succeeds on the same named targets, or on exactly the requested targets. A success on fewer targets does not retire it. A success that names no commits retires only a `build` failure, or counts when the request names none either. No success retires a sticky refusal. With `retryLimit` n, the first n failed attempts may be retried. Retries are counted per exact target set.
- **Who is an author.** An author is matched by name or by login session, everywhere. Another name on an author's session cannot review independently, accept, clear a refusal or record an exception.
- **Bundle fit.** A bundle for a domain is unavailable, because a policy source names no domain. So is an `ensure` rule whose step selector matches no step in the policy source.
- **Two review policies.** The host `execution.reviewPolicy` limits what a lead may accept. The rule's own `reviewPolicy` decides what blocks. Both apply.
- **Exceptions.** The recorder cannot be the executor or an author. `owner_instruction` needs the `owner` or `workspace_owner` role, or the `record` role for a relayed one, which counts only when the rule names that relay. The other two need `lead` or an owner role. `paperwork_due` covers named LOW findings only. `urgent_security` lifts one named retryable tool failure on class `security` or `security-*`. All are proved again for each decision.
- **Trusted checks.** `execution.checks` on the host lists `{ kind, status, proof, work, project, targets }` for `merged_tests`, `local_pass`, `tool_failure` and `correction`. A file that claims a result proves nothing without its line.
- **Comparison.** `compareExecution` pairs an observed decision with the last decision stored before it. Compose records a private digest of the policy, supporting facts and repository settings at each point. Both digests must be present and equal. A later policy change cannot retroactively change the pair. Older rows without this proof remain readable but ineligible. Any intervening relevant journal change, missing outcome of an allow or missing evidence also excludes the pair. No comparison is written for excluded pairs.
- **Finding evidence.** When a new lead replaces a disqualified acceptance, only the effective decision event contributes to the policy evaluation. Both decisions remain in work history.

**Known gaps**

- Nothing resolves a `paperwork_due` obligation yet. `status().controls.obligations` keeps listing it.
- Compose has no source of proved `RuleVerdict` rows. A bundle rule that applies to the step holds with `rule_unproven`.
- Review debt after a merge is visible only as the reason `requirements_met_followup_owed`.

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
