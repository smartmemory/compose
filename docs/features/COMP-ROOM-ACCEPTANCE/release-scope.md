# Compose release boundaries

[Roadmap](../../../ROADMAP.md) · [V2.1 design](v2.1.md) · [Delivery graph](roadmap-2a.md#build-sequence) · [V2.2 and beyond](v2.2.md)

On January 1, 2027 the owner selected the smaller operational V2.1, followed by a pause for UX work. This allocation supersedes earlier release assignments in individual plans. Preserve the full design, existing behavior and evidence. A future target is not permission to remove working controls, undo implementation or count an untested path as passing.

## V2.1 · Operational workspace

Can the owner find a real blocker, resolve it, verify what changed and return to the same work? This must work in the installed candidate.

| Area | What stays in the release | Acceptance evidence |
|---|---|---|
| Home and Monitor | Shared navigation, project and product context, Portfolio, Landscape, Command Center, time filters, Flow, Fleet and Replay | Match counts to the underlying records on a dated reading. Distinguish unknown, queued, running, held, landed and shipped. Show a missing project or stale source. Preserve selection, time and focus. |
| Decisions | In-place answers, confirmation, history, current status and approval scope | Resolve a held task, recover a lost reply, restart and verify one receipt and the exact remaining holds. Check another project with the same code. No inferred start. |
| Planning | Ideas, proposal filing, maps and graphs, wave simulation, comparison and authorized plan approval | Verify map and graph membership agree. Label simulated capacity and stale readings. Show what a changed prerequisite affects. Without permission explain the hold. State plainly that approving a revision does not start it. |
| Execution and delivery | Existing authorized start paths, monitoring and recovery, delivery stages, partial package proof, withdrawn approvals and saved learning comparisons | Trace a known attempt and its revision. Leave missing machine, deployment or release evidence unknown. Preserve failed attempts and protect private material. A normal start cannot claim a plan link without evidence. |
| Suite | Existing embedded and independent entry, navigation, handoff and return, including offline or unavailable destinations | Follow a selected unit into an available app and back without losing filters. Offer a local document or clear recovery when Wiki is unavailable. Keep original saved links working. |

### Release checks

- [ ] Resolve the open status-page correction and verify prior safeguards. Freeze the candidate, perform one independent review with a consolidated fix round, then verify the final revision with the release suite and package checks. Report setup failures, skips and unverified results separately.
- [ ] Rehearse the installed [V2.1 paths](v21-build.md#release-rehearsal) and recovery on the exact candidate. Compare cold and warm performance to V2.0. Keep the desktop, keyboard and phone journeys. An installed claim requires evidence from the installed build.
- [ ] Account for every [flow](v21-parity.csv), [panel](v21-panels.csv) and service dependency. Keep the original IDs even when scope splits. Record revision, observed behavior and evidence separately for each part. Only an explicit extension below may move. For example, 052 keeps entry and return while dated source navigation goes to V2.2. A missing test on retained functionality is still a gap.

## After V2.1 · UX pause

Pause feature implementation before V2.2. Review ordinary usage and first-time attempts with the owner. Start with the first screen, finding yesterday's changes, identifying a blocker and its owner, available capacity, applicable guidance and readiness for release. Compare the unaided first click, detours, scrolling, repeated information and the accuracy of the answer. Reuse existing traces. Separate missing data from confusing navigation. Decide what to remove, expose directly or put in a focused inspection dialog before designing more screens.

## V2.2A · Product knowledge and vision

[Scope](../COMP-PRODUCT-KNOWLEDGE/scope.md) · [First requirement](../COMP-PRODUCT-KNOWLEDGE-1/feature.json)

### Decision context

[COMP-V21-4](../COMP-V21-4/plan.md) keeps its original ID for history. Its target is now V2.2. The existing Decisions page and answers remain in V2.1.

- [ ] Show the decision that applied on the plan, attempt and review, including superseded rationale and unaffected scope. Verify a handoff preview matches the copied text and refreshes on a scope change. Extend flows 049, 054, 063 and 086 without losing their current paths.

### History

[COMP-V22-SUITE-HISTORY](../COMP-V22-SUITE-HISTORY/feature.json) continues [suite integration](../COMP-V21-5/plan.md).

- [ ] Return to an exact run, step and document revision after a replan. Compare the workflow used with the current definition. Never present today's document as historical evidence.
- [ ] Verify the full Wiki journeys with an authorized source, including 050, 052, 082–090 and 102. Until then, record the unavailable portions explicitly. Wiki activation remains separate.

## V2.2B · Test management and measurable learning

[Scope](../COMP-TEST-MANAGEMENT/scope.md) · [First release inspection](../COMP-TEST-MANAGEMENT-1/feature.json)

### Delivery

[COMP-V22-DELIVERY](../COMP-V22-DELIVERY/feature.json) continues [delivery assurance](../COMP-V21-3/plan.md).

- [ ] Extend per-package change lists beyond Compose. Distinguish registry publication, installation and verification. Trace signed-in and restored outcomes to a revision and environment, preserving negative and partial evidence. V2.1 still needs its own package and recovery checks.

### Learning

[COMP-V22-LEARNING](../COMP-V22-LEARNING/feature.json) continues [measurable learning](measurable-learning.md).

- [ ] Compare the original forecast with actual time and cost. Inspect exclusions, retries and missing observations. Tie a lesson to the exact guidance version, including after a revert. Show the baseline, correction trial, approval, actual use and later comparable outcome separately. Approving a trial grants no execution authority.

## Execution

[COMP-REVIEWED-START](../COMP-REVIEWED-START/feature.json) is a separate readiness milestone following [plan approval](../COMP-V21-REPLAN/plan.md). No activation date or permission is implied.

- [ ] In isolation, bind an authorized start to the approved revision, current prerequisites and fresh Cadence admission. Recheck holds, executor identity, retries, recovery and completion. Reconcile a missing reply before another worker can start. Keep live starts from reviewed plans off pending explicit authorization.

## Later proposals

[V2.3](v2.2.md#v23--agent-workspace-and-conversational-planning-proposed) covers working with agents and negotiating a plan. [V2.4](v2.2.md#v24--guided-handoffs-and-proactive-maya-proposed) covers guided transfers and Maya. [V2.5](v2.2.md#v25--adaptive-planning-and-delegated-execution-proposed) considers learned forecasts and bounded delegation. Measuring a forecast in V2.2 does not authorize automatic replanning.
