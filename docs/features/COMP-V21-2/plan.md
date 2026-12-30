# COMP-V21-2 · Monitoring, planning and execution

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.1.md#release-sequence)

**IN_PROGRESS** · Starts after · [COMP-V21-1](../COMP-V21-1/plan.md)

Carry one selected project, feature, unit and attempt across Monitor, planning and execution.

## Acceptance

- [ ] Trace a Skyline interval through Flow to lanes, agents, worktrees and machines. Distinguish stale readings from idle capacity.
- [ ] Inspect the dependency map, critical paths and parallel work. Follow a handoff and retry without losing the original attempt or repeating completed work.

## Build order

[Roadmap planning and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) runs in parallel. Keep the existing 2A–2D flow IDs. Use current read paths for independent UI work. The new approval and launch journey joins here through [COMP-V21-REPLAN](../COMP-V21-REPLAN/plan.md).

Use the [implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md) (existing), [parity register](../COMP-ROOM-ACCEPTANCE/v21-parity.csv) (existing) and [panel checks](../COMP-ROOM-ACCEPTANCE/v21-panels.csv) (existing). Work in order. File paths are relative to Compose at the guide’s baseline. Recheck against the accepted release before editing.

### 2A · Monitor and Decisions

- [x] [Match active steps](../../../lib/decision-place.js) (existing). Leave finished and retired steps out of question matching. When multiple active tasks share a unit, show the question in their areas and in Flow. Keep them out of Plan next, retain an existing draft with a warning and open the request without selecting an attempt. Verify with [Plan next](../../../test/ui/overview-plan-next.test.jsx) (existing) and the [packaged queue journey](../../../e2e/decision-queue.spec.js) (existing).
- [x] Keep a [distinct question](../../../lib/decision-questions.js) (existing) visible when a queue identifier and queue mark coincide but both the recorded author and words disagree. Explain the conflict on both rows. Preserve same-author reposts even if the wording and unit change.

- [x] Open a task with a confirmed question from [Monitor](../../../src/overview/TaskDecision.jsx) (new). Retain the workspace, step and recorded attempt on the round trip to [Decisions](../COMP-V21-DECISIONS/plan.md).
- [x] Read the saved answer and the current status separately. A second question, a failed step or a waiting successor remains visible. Verify both Ready and Held in [browser checks](../../../e2e/decisions.spec.js) (new) without starting work.
- [ ] Verify on the installed app with an isolated writable project and inspect live project data read-only. Track the interval and replay work separately below.

### 2A · Monitor, Flow and Fleet

Build alongside [Activity Replay](../COMP-V21-REPLAY/plan.md). Share the selected interval, project, attempt and return location with Flow. The replay owns journeys 123–125. The existing charts, board and lane list remain available.

- [ ] Select a Skyline interval, switch from Flow to Live or Replay, inspect a confirmed handoff and return from its lane or attempt. Restore the chart, filter, time and focus. A missing event opens an explanation without substituting a different project.

- [x] Build the [Monitor profile](../../../src/overview/monitor/ActivityProfile.jsx) with the [scoped event index](../../../lib/unit-milestones.js) and [range selection](../../../lib/monitor-location.js). Preserve the selection across Skyline, Trend, Calendar, Board, individual records and lane cells. Share only the project and time interval with Flow. Queue rows alone cannot prove a transfer.
- [x] Verify [interval membership](../../../test/monitor-interval.test.js), including repeated hours and late events. Run the [packaged Monitor journeys](../../../e2e/monitor-activity.spec.js) across midnight and through refresh, Back, an unreadable lane and a different workspace. On a narrow screen, check the visible times against the labels and navigate with the keyboard.
- [ ] Repeat with the installed application and compare current real project counts with the underlying records. Verify the other 2A flows individually before marking the group complete.

Link Skyline, Trend, Calendar, Board and the lane heatmap through one interval. Keep the count and its rows together. Show what changed on Project Home before advancing the visit marker.

- [x] A02-N1 · Verify [Project Home](../../../src/components/cockpit/what/ProjectNews.jsx) (new) with [packaged browser journeys](../../../e2e/project-news.spec.js) (new). Cover empty trackers, same-second arrivals, retries, repeated IDs, keyboard return and searching past the first page. The [landing report](../../../src/components/cockpit/what/landingReport.js) (new) uses one project reading for both the summary and the list.
- [x] Check that returning from another browser tab keeps the Projects count and list. Verify separate Projects and Day visits with [mixed lane coverage](../../../test/ui/last-visit.test.jsx) (existing) and the [packaged app](../../../e2e/project-news.spec.js) (existing).
- [ ] Confirm the installed view against a connected queue. Check that leaving one project keeps another project’s visit unchanged.

- Trace or reuse `src/components/ribbon/DayView.jsx` (existing)
- Trace or reuse `src/components/cockpit/ops/looks/SkylineLook.jsx` (existing)
- Trace or reuse `src/components/cockpit/ops/looks/FlowLook.jsx` (existing)
- Trace or reuse `src/components/cockpit/ops/looks/BoardLook.jsx` (existing)
- Trace or reuse `src/overview/LatestChange.jsx` (existing)
- Trace or reuse `server/activity-routes.js` (existing)
- Trace or reuse `server/fleet-routes.js` (existing)
- Extend checks in `test/ui/day-trend-lane.test.jsx` (existing)

Flows · 001, 002, 003, 008, 009, 012, 015, 016, 017, 018, 019, 021, 022, 023, 025, 026, 027, 028, 040, 074, 076, 077, 078, 079, 080, 081, 094, 103, 110

- [ ] Select a mark spanning midnight, change charts and drill to the same units. Recompute membership from events. Test an empty day, late arrival, failed refresh and stale seat. Check A02-N1 on two visits.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

### 2B · Projects, Research and promotion

Start from an empty project or existing idea. Keep evidence, uncertainty and alternatives through a reopened draft. Distinguish a mention from confirmed promotion.

- Trace or reuse `src/components/first/FirstScreen.jsx` (existing)
- Trace or reuse `src/components/vision/ResearchTab.jsx` (existing)
- Trace or reuse `src/components/roadmap/reader/ResearchDrafts.jsx` (existing)
- Trace or reuse `server/research.js` (existing)
- Trace or reuse `server/ideabox-routes.js` (existing)
- Extend checks in `test/research-question.test.js` (existing)
- Extend checks in `test/ui/research-drafts.test.jsx` (existing)

Flows · 015, 020, 029, 031, 032, 033, 034, 036, 037, 038, 044, 048, 113

- [x] R02 and R03 · In [packaged browser checks](../../../e2e/research-placement.spec.js) (new) at 1280, 390 and 320 px, capture a question, evidence with its limits and two linked ideas. Edit and reopen the draft. Check the [placement preview](../../../src/components/roadmap/reader/PlaceInPlan.jsx) (existing) and its [layout](../../../src/components/roadmap/reader/placement.css) (new). Cancel without a write, resume by keyboard, confirm once and follow both saved links through reload. A lost reply still uses the existing retry path.
- [ ] R02 and R03 · Repeat on the installed package with an isolated project. Distinguish a narrow local window from a remote connection, where research writes remain unavailable.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

### 2C · Planning, Roadmap, History and Graph

- [ ] Consume the validated graph from [COMP-V21-GRAPH](../COMP-V21-GRAPH/plan.md) when available. Compare targets and show their outside prerequisites. Preserve the existing visual and keyboard views. Label a draft clearly and disable dispatch from it. The final cross-surface proof belongs to [COMP-V21-REPLAN](../COMP-V21-REPLAN/plan.md).

Keep commitment independent of progress. Preserve bulk preview, approval, undo and graphical relationship editing. Use one selection for groups, subgraphs, critical paths, parallel lanes and rows. Show time and change first in History.

- Trace or reuse `src/components/roadmap/reader/RoadmapRoom.jsx` (existing)
- Trace or reuse `src/components/roadmap/reader/Grooming.jsx` (existing)
- Trace or reuse `src/components/roadmap/reader/PathPair.jsx` (existing)
- Trace or reuse `src/components/roadmap/reader/DecisionScenario.jsx` (existing)
- Trace or reuse `src/components/roadmap/reader/HistoryFilters.jsx` (existing)
- Trace or reuse `server/roadmap-map-routes.js` (existing)
- Extend checks in `test/ui/roadmap-path-pair.test.jsx` (existing)
- Extend checks in `test/ui/roadmap-decision-scenario.test.jsx` (existing)

Flows · 004, 005, 006, 013, 014, 038, 039, 041, 042, 043, 045, 046, 072, 100, 101, 111, 118

- [ ] R04 and R05. Compare two targets sharing one prerequisite and an external blocker. Count shared effort once, label unknown effort, simulate clearing a decision and verify zero writes. Filter History by date and feature, reload and return to the exact group.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

### 2D · Agent workspace and execution

Follow a unit to lane, checkout, worker, machine, workflow version and attempt. Keep the Agent draft separate from launch. Preserve existing Ask tools. New conversation and provider activation remain outside this increment.

- [x] Inspect a selected wave task in [Monitor](../../../src/overview/TaskExecution.jsx) (new). Match the workspace, run, wave, step and unit before showing jobs. Mark a recorded result only when one attempt and finish time match. Keep earlier attempts selectable. A missing selection stays missing on refresh. The [packaged task journey](../../../e2e/task-execution.spec.js) (new) exercises this at desktop and phone widths.
- [x] Report only [observed placement](../../../lib/attempt-placement.js) (new) and [checkout history](../../../server/attempt-checkouts.js) (new). The unit activity request reads the last 256 KiB for each exact job label and selects the matching launch mark. Show up to five dated checkouts with their initial revision. Removal, elapsed time and the last known machine are observations. They do not prove a current assignment, tested revision, billed usage or merge.
- [ ] Connect historical jobs outside the active Monitor window, effective workflow versions, dated machine evidence, handoff and recovery. Prove the full [execution journey](../COMP-ROOM-ACCEPTANCE/execution-visibility.md) after integration.

- Trace or reuse `src/components/LaunchReview.jsx` (existing)
- Trace or reuse `src/components/cockpit/ContextStepDetail.jsx` (existing)
- Trace or reuse `src/overview/Handoffs.jsx` (existing)
- Trace or reuse `server/work-control-routes.js` (existing)
- Trace or reuse `server/build-routes.js` (existing)
- Trace or reuse `lib/build.js` (existing)
- Extend checks in `test/ui/launch-recovery.test.jsx` (existing)

Flows · 047, 049, 051, 053, 055, 056, 059, 060, 071, 073, 075, 097, 098, 099, 104, 112, 114, 119, 120, 121, 122

- [x] P78. [Review the selection](../../../src/components/cockpit/BuildAllReview.jsx) (new) and preserve the order of each code and its source revision. [Browser checks](../../../e2e/build-all-review.spec.js) (new) compare the CLI, hold dependents and reconcile a hand-edited hold, a delayed request and a lost reply. The [receipt](../../../contracts/build-start-receipt.schema.json) (existing) keeps each skip reason.
- [ ] P78 installed verification. The isolated exercises used existing claims to keep workers offline. Check the supervised run separately. Follow the [hold guidance](../../../README.md#what-a-code-build-uses) when a batch is running.
- [ ] Verify the [V2.0 release additions](../COMP-ROOM-ACCEPTANCE/v21-build.md#v20-release-additions) with separate evidence for merging and discarding a retained private build, Build all and the cost ceiling. Exercise each failure and recovery in P76–P79. Use disposable copies for destructive cases.
- [ ] Extend the existing checks in `test/build-work-actions.test.js`, `test/build-all-gsd-routes.test.js`, `test/feature-budget-routes.test.js` and `test/feature-budget-stop.test.js`.

- [ ] Change a prerequisite after preview, lose a reply, reconnect and transfer. Confirm the same request has one writer, no duplicate start and no replay of completed work. Retain human stop on restart. Verify A07-X1 and E-1 before showing success.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

## References

- [Design contract](../COMP-ROOM-ACCEPTANCE/execution-visibility.md) (existing)
- [Feature record](feature.json) (existing)
