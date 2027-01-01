# COMP-V21-3 · Delivery assurance and measurable learning

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.1.md#release-sequence)

**Release assignment · January 1, 2027.** V2.1 keeps delivery evidence and existing saved comparisons. [Publication and package lists](../COMP-ROOM-ACCEPTANCE/release-scope.md#delivery) and [forecasts and trial controls](../COMP-ROOM-ACCEPTANCE/release-scope.md#learning) belong to V2.2B.

**PLANNED** · Starts after · [COMP-V21-REPLAN](../COMP-V21-REPLAN/plan.md)

Connect each revision to its review and each released artifact to its observed outcome. Follow the [learning contract](../COMP-ROOM-ACCEPTANCE/measurable-learning.md).

## Acceptance

- [ ] Trace approval, merge, release, deployment, verification and rollback separately. Missing evidence cannot imply success.
- [ ] Follow a recurring failure into a corrective action and a later comparable cohort. Disclose exclusions and separate production observations from controlled benchmarks.

## Build order

Use the [implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md) (existing), [parity register](../COMP-ROOM-ACCEPTANCE/v21-parity.csv) (existing) and [panel checks](../COMP-ROOM-ACCEPTANCE/v21-panels.csv) (existing). Work in order. File paths are relative to Compose at the guide’s baseline. Recheck against the accepted release before editing.

### 3A · Delivery and Review

Keep pending and decided approvals separately reachable. Expose the same revision-bound actions in [Decisions](../COMP-V21-DECISIONS/plan.md), with no extra trip through Alerts. Verify flow 127 and P84. Open a milestone strip as a chronological timeline. Follow reviewed commits, merge parents, release artifact, target environment, verification and recovery independently.

- Trace or reuse `src/overview/Approvals.jsx` (existing)
- Trace or reuse `src/components/GatePage.jsx` (existing)
- Trace or reuse `src/components/vision/ReviewEvidence.jsx` (existing)
- Trace or reuse `server/review-evidence-routes.js` (existing)
- Extend checks in `test/ui/review-evidence.test.jsx` (existing)

Flows · 007, 030, 059, 061, 062, 063, 069, 093, 097, 101, 114

- [ ] Reopen a decided approval after refresh. Change the reviewed revision, require renewed evidence or the explicit non-author lead exception for the difference. Preserve a human stop. Verify failed landing, partial deploy and rollback without implying restored service.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

### 3B · Learning and Lessons

- [ ] Compare the original and revised wave forecasts to actual starts, retries, accepted outputs and resource use. Show the sample size, missing observations and uncertainty. Keep observed delays separate from binding links. See [Roadmap planning and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md).

Freeze the selected cohort across outcomes, failure evidence, corrective action and later observations. Keep controlled model comparisons separate from production. A recommendation cannot change routing.

- Trace or reuse `src/components/cockpit/ProcessView.jsx` (existing)
- Trace or reuse `src/components/cockpit/process/LaneComparison.jsx` (existing)
- Trace or reuse `src/components/cockpit/process/LessonHistory.jsx` (existing)
- Trace or reuse `server/process-routes.js` (existing)
- Extend checks in `test/ui/lane-comparison.test.jsx` (existing)

Flows · 024, 064, 065, 066

- [ ] Remove one incomparable attempt, account for the denominator and reason, open the original report and draft a linked lesson. Without subsequent comparable work show insufficient evidence. A retry of the original case is not a new sample.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

## References

- [Design contract](../COMP-ROOM-ACCEPTANCE/delivery-assurance.md) (existing)
- [Feature record](feature.json) (existing)
