# COMP-V21-4 · SmartMemory across the lifecycle

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.1.md#release-sequence)

**Release assignment · January 1, 2027.** [V2.2A · Product knowledge](../COMP-ROOM-ACCEPTANCE/release-scope.md#decision-context) owns this entire increment. Keep the original identifier. V2.1 retains Decisions and its recorded history.

**PLANNED** · Starts after · [COMP-V21-3](../COMP-V21-3/plan.md) and [COMP-V21-DECISIONS](../COMP-V21-DECISIONS/plan.md)

Use the locked [decision interactions](../COMP-ROOM-ACCEPTANCE/v2.1.md#decision-context) in existing work views.

## Acceptance

- [ ] Use the decision that applied at the approved revision and preserve superseded rationale. Treat suggested dependencies from memory as proposals until reviewed. See [Roadmap planning and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md).

- [ ] Follow a scoped replacement through planning, execution and review. Inspect dated sources, previous rationale, unaffected scope and Wiki return.
- [ ] Verify the handoff preview and copied text agree. Test unrelated projects, drafts, missing memory and stale decisions without creating approvals or rules.

## Build order

Use the [implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md) (existing), [parity register](../COMP-ROOM-ACCEPTANCE/v21-parity.csv) (existing) and [panel checks](../COMP-ROOM-ACCEPTANCE/v21-panels.csv) (existing). Work in order. File paths are relative to Compose at the guide’s baseline. Recheck against the accepted release before editing.

### 4A · Decision context and source

Use the same applicable record and replacement chain in Decisions, flow 128 and P85. Place the same compact strip on pinned work, planning, execution and review. Expand to scope, effective date, timeline, previous reasoning and dated Wiki source. Keep recall suggestions separate from authority.

- Trace or reuse `src/components/cockpit/RecallTab.jsx` (existing)
- Trace or reuse `src/components/vision/DecisionTimelineStrip.jsx` (existing)
- Trace or reuse `server/smartmemory-routes.js` (existing)
- Trace or reuse `server/decisions-routes.js` (existing)
- Extend checks in `test/ui/decision-timeline-strip.test.jsx` (existing)

Flows · 007, 054, 063, 086, 109

- [ ] Use an approved replacement affecting one repo, an unaffected sibling, a later draft and conflicting dates. Verify the applicable decision at each stage, unknown on ambiguity and disabled or unavailable recall without blocking work.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

### 4B · Handoff preview

Build preview and copy from the same reviewed selection. Invalidate preview on project, revision or decision change. Preserve an unsent draft on copy failure.

- Trace or reuse `src/overview/Handoffs.jsx` (existing)
- Trace or reuse `src/components/cockpit/wikiHandoff.js` (existing)

Flows · 049

- [ ] Compare preview with clipboard byte for byte. Change scope before copy and require a new preview. Check no approval, memory write, agent invocation or rule creation. Record actual downstream behavior separately.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

## References

- [Design contract](../COMP-ROOM-ACCEPTANCE/work-continuity.md) (existing)
- [Feature record](feature.json) (existing)
