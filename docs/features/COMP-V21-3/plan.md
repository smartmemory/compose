# COMP-V21-3 · Delivery assurance and measurable learning

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.1.md#release-sequence)

**Release assignment · January 1, 2027.** V2.1 keeps delivery evidence and existing saved comparisons. [Publication and package lists](../COMP-ROOM-ACCEPTANCE/release-scope.md#delivery) and [forecasts and trial controls](../COMP-ROOM-ACCEPTANCE/release-scope.md#learning) belong to V2.3B.

**PLANNED** · Starts after · [COMP-V21-REPLAN](../COMP-V21-REPLAN/plan.md)

Connect each revision to its review and each released artifact to its observed outcome. Follow the [learning contract](../COMP-ROOM-ACCEPTANCE/measurable-learning.md).

Private implementation includes per-item archive inspection in `4724ed2` and saved learning baselines in `4924984`. A baseline alone cannot establish improvement. Deployment, verification and rollback need their own evidence.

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

#### Itemized release evidence

[Monitor T03](../COMP-V21-2/plan.md) compares planned groups and recorded releases. [Replanning](../COMP-V21-REPLAN/backend.md#delivery-and-optional-generators) (new) supplies the source of an approved change. [Delivery assurance](../COMP-ROOM-ACCEPTANCE/delivery-assurance.md) (existing) defines what each subsequent observation proves.

- [ ] Start with a reviewed extension of the [release record contract](../COMP-ROOM-REVIEW/release-record-contract.json) and [review evidence contract](../COMP-ROOM-REVIEW/review-evidence-contract.json) (existing). Bind the qualified feature and source revision to the reviewed and landed changes in each repository. Require evidence of inclusion in the particular build. Exercise a duplicate short code, an omitted change and a revert.
- [ ] Bind the item list to the exact archive and unpacked fingerprint using [suite checks](../../../.github/release/suite.mjs), [identity](../../../lib/release-identity.js) and [release receipts](../../../lib/release-record.js) (existing). Keep the existing manifest readable. Verify a separate publication receipt for each archive. For two builds with the same version, only the build containing a verified change may claim it.
- [ ] In the [release projection](../../../lib/release-view.js) and [record route](../../../server/release-record.js) (existing), separate attempts and destinations. Observe installation, running process, served assets and the signed-in workflow independently. A matching health check cannot erase a failed journey. Keep unproved inclusion unknown for older records.
- [ ] Extend [suite checks](../../../.github/release/suite.test.mjs), [release history](../../../test/release-record.test.js) and [Monitor lookup](../../../e2e/monitor-releases.spec.js) (existing). Check a stale process, two environments with different outcomes, a failed deployment and a retry. Restore a compatible backup in isolation, then verify the restored artifact and workflow again.

##### Observed on 2027-01-01

- A failed sign-in followed by a passing health check used to read as recorded at its destination. Each kind of check is now judged alone (`test/release-view-destinations.test.js`, commit `ad801e1`).
- A rollback names the exact restored build. It reads as restored only after a later check of the workflow in the same place (same test, `ad801e1`). The restored build is then the one in use (`6cebdd3`).
- Publication is a separate receipt for each archive, compared by checksum. Another build of the same version is refused (`ad801e1`).
- The contents of Compose MCP and Wiki components can be matched with their commits. Stratum and Stratum UI ship generated files, so their contents stay unknown until a build record binds them to their source (`cc9caca`).
- Not observed: a real publication, a real sign-in, a real workflow and a real restore. They need a live system. The release workflow does not hand in its own receipts yet.

### 3B · Learning and Lessons

- [ ] Compare the original and revised wave forecasts to actual starts, retries, accepted outputs and resource use. Show the sample size, missing observations and uncertainty. Keep observed delays separate from binding links. See [Roadmap planning and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md).

See [reproducible learning](learning.md) for the saved comparison and its limitations. Freeze the selected cohort across outcomes, failure evidence, corrective action and later observations. Keep controlled model comparisons separate from production. A recommendation cannot change routing.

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
