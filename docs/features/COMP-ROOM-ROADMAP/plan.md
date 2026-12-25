# COMP-ROOM-ROADMAP · Product Planning and dependency maps

**Related documents** · [Canonical model and migration](model.md) · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Drill from project to initiative, module and record. Keep Map, Graph, tracker List, parallel paths and shareable views. Show why work is excluded from a shortlist.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 1A Understand the plan (039, 045, 041, 050, 042, 013, 005, 118) · 2 Monitor (100, 101) · 4 Plan (004, 006, 014, 043, 046).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Compare Product planning, Roadmap, Dependencies and History when this work resumes. Keep preview and commitment separate.

**V2 functional example** · `planning/index.html#map` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 004, 005, 006, 013, 014, 039, 041, 042, 043, 045, 046, 050, 100, 101, 118

**Inspect first** · `src/overview/Initiatives.jsx` (existing), `src/overview/PlanNext.jsx` (existing), `src/components/roadmap/RoadmapMapView.jsx` (existing), `lib/feature-events.js` (existing), `lib/feature-writer.js` (existing)

## Map and Graph

Converge on [one Map with Overview and Dependencies](model.md#one-map-two-modes). First reconcile relationships, then converge navigation and preserve tools. Treat HTML as export only after migration. Existing routes remain until their replacements pass the same checks.

## First delivery · 1A

[First-pass checks and limits](reader-checks.md) · [Scoped history contract](history-contract.json)

- [ ] On one dated SmartMemory cut, find a feature by ID or title (039, 045), inspect its recorded evidence and files (041, 050), trace dependencies and the limiting chain in graph and rows (042, 013, 005), then inspect the dated timeline (118). Record the [experiment results](../COMP-ROOM-ACCEPTANCE/wave-audit.md#1a--understand-the-plan).
- [ ] Preserve the same record and filters across views. Demonstrate the walk with no fleet service, live activity, launch, graph writes or roadmap edits. Mark missing durations and gaps in evidence explicitly. Defer scenario comparisons and changes to wave 4.

## Acceptance criteria

- [x] Compare [graph and row dependencies](../COMP-ROOM-ACCEPTANCE/dependency-graph.md#dependency-topology) for the whole project and a filtered group. Follow either endpoint, inspect a neighborhood and return. Retain the workspace graph and its overlays.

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

## Roadmap history

**Flow 118** · [Register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Monitor](../COMP-ROOM-DAY/plan.md) · [Learning](../COMP-ROOM-LEARNING/plan.md) · Study `planning/index.html#changes`

- [ ] **1A · Dated reads.** Document the scoped history read contract in `docs/features/COMP-ROOM-ROADMAP/history-contract.json` (existing) against `lib/feature-events.js` (existing) and `roadmap_diff` in `lib/feature-writer.js` (existing). Check event coverage for each writer and record gaps including direct file edits. Preserve original time during import. Distinguish effective, recorded and imported times.
- [ ] **2 · Monitor.** Show the most recent consequential change in Monitor with its time and affected work. Open the same dated scope from the feature or Planning. Show date, time, zone and change before actor and reason. Leave attribution collapsed.
- [ ] **1A · Read-only Planning.** Offer History beside Graph and List and on each feature. Group events by date. Filter by project, initiative, feature and date. Compare two revisions at the same scope and positions only when both cuts are available and trustworthy. Keep the timeline accessible otherwise. Show added and removed work, priority, phase, status and prerequisites in a visual comparison and equivalent rows. A placement change alone cannot change a dependency.
- [ ] **Evidence.** Expand an event for before and after, the source, recorded reason, proposer, writer and separate approval where supported. Generic agent labels stay unknown. An unobserved interval is never zero activity. Never reconstruct a complete earlier plan from an incomplete event log.
- [ ] **Return.** Preserve selection, comparison range and focus through a detail round trip, keyboard navigation and narrow layouts. Keep local drafts distinct. Link later outcomes in Learning without implying causation or rewriting the plan.

## Finding records in a combined roadmap

- [x] Walk the [Map and Records paths](../COMP-ROOM-ACCEPTANCE/reader-continuity.md) at 320, 390 and 1,360 px. Follow a title to a task and back. Keep the selected item, query, type, status and group through History and Graph. Verify a planning-only comparison remains separate from the current project. [Navigation checks](../../../test/roadmap-navigation.test.js) (existing) and [pagination checks](../../../test/roadmap-record-tree.test.js) (new).

A combined Portfolio searches the parent and each included workspace once. Open a result by workspace and ID, then use Back to return to the same result, including in the expanded view. In Records, an ambiguous alias opens a choice of projects. Select canonical items by their qualified IDs, including children with a declared task level. Task evidence, archived prerequisites and excluded lines have their own sections. A possible task assignment remains a suggestion.

See the [read checks](../COMP-ROOM-ACCEPTANCE/readiness.md#roadmap-search) for flow 039. [Catalog route tests](../../../test/roadmap-map-workspaces.test.js) (new) cover standalone feature folders and qualified projects alongside the enrolled workspace. [Group display checks](../../../test/ui/roadmap-map-progress.test.jsx) (new) distinguish completion counts from recorded status. Multi-workspace membership still requires its own review before activation.

## Feature documents

- [x] Follow a feature to its plan and unit. Restore the feature on Back. Verify [the tracker Files tab and direct read](../COMP-ROOM-ACCEPTANCE/feature-documents.md) at phone and desktop widths with the [HTTP contract](../../../test/feature-documents.test.js) (new). Keep Wiki and file reads independent.
- [ ] Verify live Wiki matches and access changes against the same workspace and index revision.

## Planning factors and scenarios

The [PF contract](../COMP-ROOM-ACCEPTANCE/wave-audit.md#backend-inventory) uses the [feature schema](../../../contracts/feature-json.schema.json) (existing). Keep independent work in its owning project. Review a draft at one revision, then use the existing command and receipt. See [work views](../COMP-ROOM-ACCEPTANCE/work-views.md#planning-factors) and the [release checklist](../COMP-ROOM-ACCEPTANCE/readiness.md).

- [x] Validate the version, original estimate, remaining work, risk, people, product-relative files, release state and calendar window in [the model](../../../lib/roadmap-model.js) (existing). Check unchanged bytes on preview, exact undo, stale revisions and receipt replay via HTTP, CLI and MCP in [service tests](../../../test/roadmap-service.test.js) (existing).
- [x] Compare drafts and recorded values in [Planning](../../../src/components/roadmap/reader/PlanningFactors.jsx) (new). Show overlaps, reset, inspect one date, keep proposals out of dispatch and preserve the chosen path measure across reloads. Exercise [UI tests](../../../test/ui/roadmap-planning-factors.test.jsx) (new).
- [x] Check all tied paths by unfinished steps or remaining minutes in [scheduling tests](../../../test/roadmap-schedule.test.js) (existing). Separate conflicts in proposed waves without changing launcher permissions.
- [ ] Carry one revision across comparison of two initiatives, shortlist, lanes and the full map. Keep dated estimates distinct from measured time and verify a real planning decision followed by a completed attempt.

## Initiative reading and comparison

- [x] Follow [limiting chains](../COMP-ROOM-ACCEPTANCE/dependency-graph.md#limiting-chains) across the initiative and record views. Retain missing inputs for inspection and withhold a stage for unresolved work.
- [x] Compare [effort rows](../COMP-ROOM-ACCEPTANCE/dependency-graph.md#effort-rows) and diagram links at phone and desktop sizes. Keep the step selected and visible through a change of view.

[Design](design.md) · [Checks and limits](../COMP-ROOM-ACCEPTANCE/work-views.md#held-initiative-readings)

- [x] Preserve the exact source reading across graph, list, lanes and target selection in [Dependencies](../../../src/overview/Initiatives.jsx) (existing). A missing reading must be explicit.
- [x] Follow configured targets beyond their root to recorded links and external conditions. Keep context-only work out of start candidates. Check [the path calculation](../../../lib/initiative-paths.js) (existing) against inherited cases.
- [x] Compare two initiatives with distinct and shared counts. Inspect both paths in a narrow layout and return from the evidence drawer.
- [x] Match the exact feature record and its embedded planning inputs before carrying a [held selection into Portfolio](../COMP-ROOM-ACCEPTANCE/work-views.md#initiative-review-in-portfolio).
- [x] Verify external plans, people and file scope again at the approval boundary ([both start routes](../../../test/launch-changed-after-preview.test.js) (new), with a stand-in launcher).

## Shared capacity

- [x] Compare the first proposed wave with one fleet reading in [Readiness](../../../src/components/roadmap/reader/WaveSeats.jsx) (new). Verify holds, missing evidence, reservations and empty selection in [seat checks](../../../test/ui/roadmap-wave-seats.test.jsx) (new).
- [x] Prove a [combined roadmap](../COMP-ROADMAP-COMPOSE/design.md) shortlist with a shared descendant, two equal codes and one common fleet. See [reader checks](../COMP-ROOM-ACCEPTANCE/work-views.md#combined-shortlists).
- [x] Verify owning-workspace dependencies and actual slot assignments at the point of launch ([both start routes](../../../test/launch-changed-after-preview.test.js) (new), with a stand-in launcher). The private preview carries no permission.
