# COMP-V21-5 · Stratum, Cadence and Wiki integration

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.1.md#release-sequence)

**Release assignment · January 1, 2027.** V2.1 covers existing entry, return and unavailable services. The [historical extensions and full Wiki exercise](../COMP-ROOM-ACCEPTANCE/release-scope.md#history) below belong to V2.2A.

**PLANNED** · Starts after [delivery evidence](../COMP-V21-3/plan.md) and [Decisions](../COMP-V21-DECISIONS/plan.md).

Finish suite journeys before standalone redesigns. Preserve the independent entry points of all three apps.

## Acceptance

- [ ] Trace an approved target through dated Cadence admission, Stratum attempt and immutable Wiki reference. Return to the same plan revision, even after a replan. See [Roadmap planning and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md).

- [ ] Open the recorded Stratum workflow, Cadence allocation and dated Wiki source from the same unit. Return to the original context.
- [ ] Exercise each direct entry without Compose context and verify the integrated path handles unavailable services without fabricated data.

## Build order

Use the [implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md) (existing), [parity register](../COMP-ROOM-ACCEPTANCE/v21-parity.csv) (existing) and [panel checks](../COMP-ROOM-ACCEPTANCE/v21-panels.csv) (existing). Work in order. File paths are relative to Compose at the guide’s baseline. Recheck against the accepted release before editing.

### 5A · Stratum

Open the recorded run and its immutable definition beside the current workflow. Preserve both authoring paths and standalone entry. Keep workflow choices configurable.

- Trace or reuse `src/components/cockpit/StratumView.jsx` (existing)
- Trace or reuse `server/stratum-ui-routes.js` (existing)
- Trace or reuse `server/stratum-spec-routes.js` (existing)
- Extend checks in `test/ui/stratum-view.test.jsx` (existing)

Flows · 052, 057, 058, 067, 068, 069, 070

- [ ] Compare equivalent structured API and YAML input including invalid references. Revisit an old run after editing the definition. Verify project attribution and masking on a clean install under E-2.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

### 5B · Cadence

Separate current samples and forecasts from historical assignment. Distinguish missing adapter, empty queue, stale sample and failed read. Explain reserve risk at the next reading.

- Trace or reuse `src/components/cockpit/CadenceView.jsx` (existing)
- Trace or reuse `server/cadence-ui-routes.js` (existing)
- Extend checks in `test/ui/cadence-view.test.jsx` (existing)

Flows · 047, 052, 071, 072, 073, 074, 075

- [ ] Recheck A06 G1 and the empty tab in a clean profile. Inspect two provider sources and a missing reading. Return to the exact attempt. No lease, provisioning or forced exit from inspection.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

### 5C · Wiki and suite return

Open dated research, plan, runbook, review and lesson sources. Keep browse, graph and search available independently. A moved or unavailable version keeps its original citation.

- Trace or reuse `src/components/cockpit/WikiView.jsx` (existing)
- Trace or reuse `server/wiki-routes.js` (existing)
- Extend checks in `test/ui/wiki-view.test.jsx` (existing)

Flows · 050, 052, 082, 083, 084, 085, 086, 087, 088, 089, 090, 102, 109

- [ ] From one feature visit all three apps and return after refresh. Open each standalone without Compose state. Check disabled Wiki separately from enabled test access. Never enable production Wiki for this test.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

## References

- [Design contract](../COMP-ROOM-ACCEPTANCE/suite-continuity.md) (existing)
- [Feature record](feature.json) (existing)
