# COMP-ROOM-LEARNING · Learning and self-improvement

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md) · [Work and handoff control](../COMP-ROOM-ACCEPTANCE/control.md)

Follow process trends and rework through the evidence, compare guidance and outcomes, then decide whether to keep, revise or retire a change.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 2 Monitor (024, 064, 065, 066).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Compare the Learning cohort with the selected unit in Learning loop. Preserve the source of a proposed follow-up.

**V2 functional example** · `learning/index.html#lessons/pair/18/21` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 024, 064, 065, 066

**Inspect first** · `src/components/cockpit/process/DetailsDrawer.jsx` (existing), `src/components/cockpit/process/FlowDag.jsx` (existing), `src/components/cockpit/ProcessView.jsx` (existing)

## Process evidence

- [x] Reconcile the [local evidence pages](../../../server/process-evidence.js) (new) with the [existing time split](../../../lib/process-metrics.js). Check duplicate IDs, stale revisions, malformed and reversed timestamps, missing boundaries and remote mode in the [route tests](../../../test/process-evidence.test.js) (new).
- [x] Open [time evidence](../../../src/components/cockpit/process/TimeEvidence.jsx) (new) by lane, filter an exclusion and search a unit. Verify the same readings on desktop and phone.
- [x] Inspect all seven stages and eight connections in the diagram and [source rows](../../../src/components/cockpit/process/FlowSources.jsx) (new). Exercise the rework loop, a derived figure, zero and missing values in [UI tests](../../../test/ui/process-evidence.test.jsx) (new).
- [ ] Verify causal and cohort limits with the original delivery receipts before accepting outcome attribution. Review invalid times with each source owner. No queue edits are authorized by this display.

See [design and recovery](design.md) and the [real data check](../COMP-ROOM-ACCEPTANCE/work-views.md#process-time-evidence).

## Acceptance criteria

- [ ] [Flow 118](../COMP-ROOM-ROADMAP/plan.md#roadmap-history) · Return from outcome trends to the relevant dated roadmap change. Preserve the source and distinguish later observations from proven effect.

- [x] Separate time to acceptance, first evidence and verification. Compare late handoffs and recovered attempts over matched periods. Drill down from the flow to receipts. Count a retried delivery once and show missing observations separately. Require review before changing the workflow. (`lib/work-handoff-comparison.js` (new), `src/components/cockpit/process/HandoffComparison.jsx` (new), `handoff-comparison-contract.json` (new), `test/work-handoff-comparison.test.js` (new), `test/ui/handoff-comparison.test.jsx` (new))
- [x] Stack trend cards at 320 and 390 px. Keep the weighted flow readable in a pannable viewport with keyboard source details and matching rows. Preserve counts, denominators, freshness and derived values. [Candidate review](../COMP-ROOM-ACCEPTANCE/verification.md)

- [ ] Keep the visual trend cards and sparklines for waiting share, first-pass quality, review rounds, gate time and reporting coverage. Inspect sample size, denominator, freshness, time range and source behind each value.
- [x] Follow work through the weighted flow diagram, including the return to review. Explain edge widths and distinguish recorded, derived and unknown counts. Expose the same information by keyboard and as rows. Missing timing stays unknown.
- [ ] Compare lanes on matched windows and filters, then drill to individual observations. Trace a recurring failure through the proposed guidance, revision, offer, observed use and later result. An offer alone cannot demonstrate adoption.
- [ ] Compare a passing and failing run at the same step. Trace one to its original evidence and return. Separate open or missing results from known outcomes and avoid a causal claim from a small comparison.
- [ ] Preview a bounded trial with a review date and success measure. Revisit its observations and record a reason to retain, revise or stop. Preserve prior guidance, decision history and required approvals. No automatic policy changes.
- [ ] Feed a product observation back to Research with its source intact. Keep operational guidance separate from product ideas and retain the link to the original run.

## Lesson history

- [x] Validate the [Stratum read contract](design.md#workspace-lesson-history) through lib/lesson-evidence.js and server/lesson-evidence.js (new), CLI and MCP (existing). Reject a foreign workspace or an offer without its revision.
- [x] Inspect guidance, receipt, origins and the three observed results in src/components/cockpit/process/LessonHistory.jsx (new). Keep standalone decisions visible and reset history on failure or scope change.
- [x] Run test/lesson-evidence.test.js and test/ui/lesson-history.test.jsx (new) against a disposable engine store. Check actual workspace snapshots separately.
- [x] Link reported use to the attempt that reported it and to the text that was offered. Show runs of the same step and period without the text, and what is still missing (test/lesson-actions.test.js, test/ui/lesson-review.test.jsx, new).
- [x] Record a proposal, its decision, its review and a withdrawal separately through the [change route](design.md#proposal-use-comparison-and-review) (new). Show a review that is due or overdue without starting anything.

## User observations

- [x] A dated observation is stored with who saw it, the release and the feature, apart from technical checks (`lib/product-observation.js` (new), `test/product-observation.test.js` (new)). Contract: `observation-contract.json`.
- [x] A correction keeps the earlier text. A release Compose cannot confirm is said to be so.
- [x] It is written, read, filtered by release and corrected in Process and on the feature's page (`src/components/cockpit/process/ProductFeedback.jsx` (new), `test/ui/product-feedback.test.jsx` (new)).

## Compare lanes

- [x] Match two lane samples by UTC landing date and preserve source warnings, unknown counts and observation identity in [Process evidence](../../../server/process-evidence.js) (existing).
- [x] Show paired means, exclusions, full screen and dated row inspection in [Compare lanes](../../../src/components/cockpit/process/LaneComparison.jsx) (new). Test stale revisions and invalid dates in [browser component tests](../../../test/ui/lane-comparison.test.jsx) (new) and [route tests](../../../test/process-evidence.test.js) (existing).
- [x] Recompute date membership, counts, exclusion rules and minutes on every page using [the reconciliation script](../../../scripts/check-process-evidence.mjs) (existing).
- [x] Show quality, rework and gate time of both lanes over the same dates, each with its sample and its missing values, and no share or typical value below five known items (`lib/lane-measures.js` (new), `src/components/cockpit/process/LaneMeasures.jsx` (new), `test/lane-measures.test.js` (new), `test/ui/lane-measures.test.jsx` (new)). Count the recorded author models, the one input the lane records carry.
- [x] Open the results of a model comparison on a page of their own: problem and version, models, quality, cost, time, sample size and missing values. Name a side only from five known runs on each side. Change no routing. (`lib/experiment-comparison.js` (new), `server/model-comparisons.js` (new), `src/components/cockpit/process/ModelComparisons.jsx` (new), `model-comparison-contract.json` (new), `test/experiment-comparison.test.js` (new), `test/ui/model-comparisons.test.jsx` (new))
- [x] Compare equivalent work populations: only items of the same recorded kind of work, with unknown ones apart and never guessed. The producer writes `work_kind` (`unit_stamps.py` of smart-memory-ops). (`lib/lane-measures.js` (existing), `server/process-evidence.js` (existing), `src/components/cockpit/process/LaneComparison.jsx` (existing), `lane-comparison-contract.json` (new), `test/process-evidence.test.js` (existing), `test/ui/lane-comparison.test.jsx` (existing))

## Measured delivery and outcomes

December 20, 2026. Local checks from `d06978d3` on `codex/delivery-outcomes`.

- [x] 065. The SmartMemory process view showed all five sparklines and 21 lanes. Open the fix loop with Enter and compare its source with all 15 data rows. Move to the final mark with Space, enter full screen and return. Check 1,440, 390 and 320 px. The flow canvas scrolls independently.
- [x] 066. Compare main and wiki for October 1 through December 19 UTC. Inspect the named Wiki rows under the same landing range, open full screen and return at desktop and phone widths. Keep the [earlier source checks](../COMP-ROOM-ACCEPTANCE/work-views.md#process-time-evidence) for exclusions. Lane comparisons describe the included observations and cannot establish the effect of guidance.
- [x] [Review intervals](../../../src/overview/Handoffs.jsx) use only the current attempt. Delivery to acceptance, acceptance to first recorded progress and return to verification stay unknown when either timestamp is absent or reversed. A submission cannot supply a missing progress event.
- [x] [Compare runs](../../../src/components/cockpit/process/RunComparison.jsx) within one step and guidance revision. In a disposable Stratum workspace Chrome showed one successful run, one recurrence and one separate unknown at 1,440, 390 and 320 px. Verify by run ID using the [engine test](../../../test/ui/lesson-history.test.jsx). Source observations stay separate. The [shared reader](../../../lib/lesson-evidence.js) rejects duplicate evidence for a revision, run and step.
- [ ] Obtain actual adoption evidence and review a bounded trial before attributing any outcome. Neither a delivery receipt nor a guidance offer establishes use. The visual checks above do not prove production deployment.
