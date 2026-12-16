# COMP-ROOM-ROADMAP · Product Planning and dependency maps

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Drill from project to initiative, module and record. Keep Map, Graph, tracker List, parallel paths and shareable views. Show why work is excluded from a shortlist.

**Study reference** · `planning/index.html#map` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 004, 005, 006, 013, 014, 039, 041, 042, 043, 045, 046, 050, 100, 101

**Inspect first** · `src/overview/Initiatives.jsx` (existing), `src/overview/PlanNext.jsx` (existing), `src/components/roadmap/RoadmapMapView.jsx` (existing)

## Acceptance criteria

- [ ] At 320 and 390 px, separate Status and Title in Map. Check the selected item stays readable when switching between Map, Graph and List. [Candidate review](../COMP-ROOM-ACCEPTANCE/verification.md)

- [ ] Start on Map. Switch to Graph and tracker List without losing scope. Search across a large project, reveal ancestors and show the counts hidden by filters. Let a selected node open its own subgraph while the parent remains reachable.
- [ ] Compare parallel initiatives, highlight shared prerequisites and the limiting chain, then inspect the same relationships as rows. Identify missing edges, cycles and unknown durations. Keep dependency readiness separate from live seat capacity.
- [ ] In Plan next, select a scope and trace every included or excluded candidate to its reason. Add and remove work in a draft without dispatch. Do not infer that every graph node can run at once.
- [ ] Preserve graph grouping, overlays, legend, fit, zoom, layout changes, export and standalone HTML. Reload a saved layout, confirm that moving a node did not change its dependencies, and repeat with keyboard controls.
- [ ] Inspect documents and revisions beside a record. Compare branch lineage and original file changes. Keep the source revision visible, show a conflict if it moved and let the user discard a draft without overwriting the original.
- [ ] Coordinate the existing Map entry with COMP-ROADMAP-SCREEN-MAP-FINISH-1. Keep the earlier initiative path work available when opening an effort from Monitor.

## Product checks illustrated in the study

- [ ] 014 · Try `delivery/index.html#start/plan` in the local study. Select an effort or area. Inspect both parallel steps and each hold, remove a step, switch scope and return to the same shortlist.

## Product checks illustrated in the study

- [ ] 101 · Try `monitor/index.html?inspect=lineage` in the local study. Select a revision pair and file. Distinguish changed lines, identical content and missing evidence. Keep proposals separate from recorded outcomes.
