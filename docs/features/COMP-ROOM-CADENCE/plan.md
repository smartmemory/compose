# COMP-ROOM-CADENCE · Cadence as an operations tool

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Follow handoffs, dependencies, queues and activity across teams. Support independent operations and preserve the link from a Compose record to its unit.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 2 Monitor (047, 071, 072, 073, 074, 075).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Use embedded Cadence. Check capacity age and follow a linked launch back to its work.

**V2 functional example** · `modules/index.html#cadence/chains/0/1700` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 047, 071, 072, 073, 074, 075

**Inspect first** · `../cadence/ui/src/components/UnitBelt.tsx` (existing), `../cadence/ui/src/components/ChainDags.tsx` (existing), `../cadence/ui/src/components/DiaryFeed.tsx` (existing)

## Acceptance criteria

- [x] Without a Compose project, follow a handoff across a terminal, CI and a review queue. Filter by source and status, inspect a unit and return to the same board. Also walk a non-build example such as editorial review across writing, approval and publication. Proof: Cadence `ui/tests/other-boards.test.tsx`, on sample boards.
- [ ] Select a plan and inspect its chain by dependency level. From the final blocked unit, trace each prerequisite to the original decision. Show the reason for the wait and what it holds up.
- [ ] Replay how the wait spread at successive recorded times. Mark earlier unknown states explicitly. Compute durations from recorded timestamps and label the full snapshot separately from playback.
- [ ] Open the diary, filter events and return to a unit. Inspect active lanes and quiet periods at the selected time. Distinguish missing seat information from idle capacity.
- [ ] In Compose, follow a report to its unit, session, job, seat or owner question. Restore the originating view on return. Preserve independent unit, source and history views when no host is present.
  - [x] 075 · [Fleet and Board handoffs](../COMP-ROOM-ACCEPTANCE/verification.md#fleet-and-board-on-december-20). Independent report history remains part of the parent check.
