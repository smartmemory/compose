# V2.1 suite continuity · Pass 4 · Measurable learning

**Related documents** · [Approved design](v2.1.md) · [Walkthrough](suite-continuity.md) · [Delivery assurance](delivery-assurance.md) · [Learning plan](../COMP-V21-3/plan.md#3b--learning-and-lessons) · [Production checklist](readiness.md)

Design walkthrough. From Assurance open **Outcomes**, select a signal, inspect the original evidence and compare attempts. A successful correction on a known example answers one question. Whether later work improved after using the guidance requires a separate observation.

## Repeat for each proposed change

1. **Observe.** Name one accountable verifier and the next check time. Pin the workspace, work, attempt, workflow revision, step, repositories, artifact, environment, source fingerprints and observation times. Before comparison, specify the user-visible result, baseline dates, eligible population, denominator, exclusions and missing evidence. Reconcile queue entries with Git, delivery and destination receipts. Keep first attempts and retries visible under the same work.
2. **Diagnose.** Compare like inputs. Distinguish recurrence, recovery after retry, mismatched environments and a defective task or grader. Read the original result before inferring failure from a process exit. Record disagreement and unknowns. Return to the exact run from Wiki.
3. **Change.** Version the proposed correction and cite its evidence. Name the reviewer, sample size, metric, threshold, cost ceiling, deadline, stop conditions and rollback revision. Preview the difference. Obtain explicit approval for the bounded trial. Approval to edit guidance grants no permission to run paid work, distribute it, change routing or enable live controls.
4. **Measure.** Distinguish proposed, approved, offered, demonstrably used and measured. Require evidence that the relevant step used the exact guidance revision. Match later work on task class, workflow, stage, build inputs and environment, recording the intended difference. Separate unmatched observations, retries, failures and unknowns. Show raw counts and denominators alongside rates. Treat a small or uncontrolled comparison as descriptive.
5. **Decide.** At the deadline or a stop condition, compare the result with the predeclared threshold and guardrails. Record keep, revise, retire, dismiss or reopen with reviewer, reason, date, evidence and prior version. Retain the prior decision on correction. An approved rollback restores the last eligible revision and requires verification. Reopen on recurrence or missing proof.

Compose owns work, decisions and history. Stratum supplies the workflow, offer and evidence of use. Cadence records placement, capacity and measured cost. Wiki versions the problem, expected outcome, guidance and sources. Extend the [execution contract](../COMP-WORK-CONTROL-1/execution-contract.json), [observations](observation-contract.json) and [lesson history](../COMP-ROOM-LEARNING/design.md#workspace-lesson-history) through their shared services. The prototype stores recommendations only in the current tab.

## Verify one handoff end to end

Use the following interruptions on one work item in isolation. Start with the request and follow queueing, acceptance, the observed effect and user verification separately. Keep one current owner, one due time and the original operation identity. Verify the actor, revision and destination before crediting an effect. A second reading of the same report cannot confirm the destination.

| Interruption | Expected recovery | Evidence to retain |
| --- | --- | --- |
| Crash after dispatch | Reconcile the existing claim at its destination before any new attempt. Leave uncertain work open. | Original request and destination observation, with no duplicate effect |
| Lost acknowledgement | Restore the complete unread input, including anything hidden by a preview. Check downstream receipts before replay. | Separate capture, handling acknowledgement and user result |
| Changed owner | Transfer open work, unread messages and deadlines together. Keep the existing owner until the successor accepts. | Both identities, timestamps and one active obligation after restart |
| Stale scope | Check the latest instruction on the topic and its applicable policy before dispatch. Hold on conflict or human stop. | Superseded instruction and dated facts kept separately. A newer observation cannot revoke an order |
| Successful push, refused ledger entry | Validate inputs, group repeated invalid calls and stop automatic retries. Look for an equivalent entry. Repair only the missing write. | One push and one confirmed matching entry, with the original refusal preserved |
| Missed review | Use one eligibility decision by change and revision across immediate and batch routes. Record a permitted later review before releasing a small change. Escalate overdue work once. | One obligation across both routes. Major changes retain review before launch |

Watch receipts and deadlines outside the model. Wake it for new work, changed blockers, ambiguous decisions or missed deadlines. Preserve the raw evidence for inspection. Compare matched windows by elapsed time, model calls, cache writes and output tokens per verified outcome. Report unresolved work, missed messages, duplicates, reopens and overdue reviews alongside savings. Keep zero verified outcomes explicit. A shorter command or high cache reuse cannot establish savings.

## Illustrative cases

| Example | Limit and next check |
| --- | --- |
| A merge lacks a corresponding completion event. | Preserve both readings. Look for separate release and acceptance evidence. |
| A replacement rule succeeds on replay. | Keep the former rationale. Test a fresh case inside and outside the new scope. |
| A cold start fails and a warm retry passes. | Retain the first attempt. Measure fresh starts and include readiness timeouts. |
| A passing test used different dependencies from the release. | Repeat the user journey on the shipped artifact. |
| Every model misses a requirement absent from the prompt. | Version the problem and grader. Retain original results. Compare held-out cases with equivalent tools, effort and budget. See the [experiment design](../COMP-MODEL-AB/design.md). |
| Lesson delivery is enabled in one workspace. | Check offers, acceptance, later use and matched outcomes in that workspace before claiming improvement. |

## Acceptance

- [x] In the design study, inspect evidence and return from Wiki to the held delivery. Test fullscreen and Escape.
- [x] Preview recommendations, revisit decisions, reload, switch cases and follow links to the exact benchmark and job.
- [x] Rehearse handoff interruptions, direct links and unresolved verification on narrow and wide screens.

- [ ] Run the [production checks](../COMP-V21-3/plan.md#3b--learning-and-lessons) with durable receipts and a later matched population. No readiness count, policy, routing, deployment or activation changes in this pass.
