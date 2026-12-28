# COMP-ROOM-PROJECT · Navigate a large project

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Orient by project and initiative, then reveal repositories, modules and lanes. Show quiet work and preserve return context across maps.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 1B Understand the current state (031, 029, 035, 044) · 2 Monitor (020).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Open Projects and filter Monitor by repository. Preserve project scope independently of the lane.

**V2 functional example** · `projects/index.html#northwind/map/all/0` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 020, 029, 031, 035, 044

**Inspect first** · `src/components/cockpit/ops/LiveWorkView.jsx` (existing), `src/components/vision/DashboardView.jsx` (existing), `src/components/vision/ProjectGraphView.jsx` (existing)

## Acceptance criteria

- [ ] **1B · Portfolio and Current activity.** Reuse the 1A record selection. Follow project → repository → module → feature → active attempt and back. Check cross-project collisions, unmapped work, stale data and recovery before counting work. A live read failure leaves the roadmap available.

- [ ] Start with the project goal, current activity and next decision. Drill through an initiative to a repository, module, lane and unit. Show cross-repository work once with links to its other contexts. Keep a way back to each level.
- [ ] Explore multiple related subgraphs side by side. Follow one edge into a focused map and return without changing the other maps. Keep a searchable row view and keyboard path for dense graphs.
- [ ] Expand quiet work beyond today's activity. Distinguish an inactive lane, a filtered result and a missing feed. Open an older item and return to the same range.
- [ ] Preview a project switch, then cancel and confirm separately. Distinguish the selected project from the working module. Keep reordering and removal in management controls. Prevent late responses from the old workspace appearing in the new one.

## Product checks illustrated in the study

- [ ] 020 · Try `projects/index.html?inspect=quiet` in the local study. Filter activity by project, lane and date. Expand open work without a stamp, inspect the unit and return to the same date and lane.
