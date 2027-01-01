# COMP-V21-2 · Monitoring, planning and execution

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Release sequence](../COMP-ROOM-ACCEPTANCE/v2.1.md#release-sequence)

**IN_PROGRESS** · Starts after · [COMP-V21-1](../COMP-V21-1/plan.md)

Carry one selected project, feature, unit and attempt across Monitor, planning and execution.

## Acceptance

- [ ] Trace a Skyline interval through Flow to lanes, agents, worktrees and machines. Distinguish stale readings from idle capacity.
- [ ] Inspect the dependency map, critical paths and parallel work. Follow a handoff and retry without losing the original attempt or repeating completed work.

## Build order

[Roadmap planning and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) runs in parallel. Keep the existing 2A–2D flow IDs. Use current read paths for independent UI work. The new approval and launch journey joins here through [COMP-V21-REPLAN](../COMP-V21-REPLAN/plan.md). Use its [comparison and recovery cases](../COMP-V21-REPLAN/backend.md) (new) to test the service independently of the screens.

Use the [implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md) (existing), [parity register](../COMP-ROOM-ACCEPTANCE/v21-parity.csv) (existing) and [panel checks](../COMP-ROOM-ACCEPTANCE/v21-panels.csv) (existing). Work in order. File paths are relative to Compose at the guide’s baseline. Recheck against the accepted release before editing.

### 2A · Monitor and Decisions

- [x] Resolve [Monitor search](../../../src/overview/monitor/workSearch.js) (new) against the existing product links. Check title, renamed and exact codes, ambiguity, and readiness without milestones. Retain the selected dates, product, state and record on reload. [Packaged checks](../../../e2e/monitor-activity.spec.js) (existing) and [Portfolio evidence](../COMP-V21-PORTFOLIO/report.md#find-work-by-linked-feature).

- [x] Switch between [two projects sharing a task ID](../../../e2e/monitor-project-switch.spec.js) (new). Keep last visits, concurrent tabs and question counts separate. Return to the selected dates and record by explicit choice. Keep the [name and link](../../../src/lib/unitLabel.js) (existing) scoped to the evidence for the question. See the [Portfolio checks](../COMP-V21-PORTFOLIO/report.md#switch-projects-without-moving-the-selection).

- [x] Inspect held steps across efforts from Monitor, including a held step in an effort waiting on its owner. Return through the same decision, step and filter. See the [packaged checks](../../../e2e/monitor-held-steps.spec.js) (new) and [local results](../COMP-V21-PORTFOLIO/report.md#inspect-held-steps).

- [x] [Match active steps](../../../lib/decision-place.js) (existing). Leave finished and retired steps out of question matching. When multiple active tasks share a unit, show the question in their areas and in Flow. Keep them out of Plan next, retain an existing draft with a warning and open the request without selecting an attempt. Verify with [Plan next](../../../test/ui/overview-plan-next.test.jsx) (existing) and the [packaged queue journey](../../../e2e/decision-queue.spec.js) (existing).
- [x] Keep a [distinct question](../../../lib/decision-questions.js) (existing) visible when a queue identifier and queue mark coincide but both the recorded author and words disagree. Explain the conflict on both rows. Preserve same-author reposts even if the wording and unit change.

- [x] Open a task with a confirmed question from [Monitor](../../../src/overview/TaskDecision.jsx) (new). Retain the workspace, step and recorded attempt on the round trip to [Decisions](../COMP-V21-DECISIONS/plan.md).
- [x] Read the saved answer and the current status separately. A second question, a failed step or a waiting successor remains visible. Verify both Ready and Held in [browser checks](../../../e2e/decisions.spec.js) (new) without starting work.
- [ ] Verify on the installed app with an isolated writable project and inspect live project data read-only. Track the interval and replay work separately below.

- [x] T01 · [Follow a pending question to the work that needs it](../../../e2e/monitor-dependency-impact.spec.js) (new). Match the active attempt and [explicit roadmap edges](../../../src/overview/monitor/impact.js) (new) before naming a target. Keep independent team holds visible. [Packaged check](../COMP-V21-PORTFOLIO/report.md#what-a-decision-affects) verifies a shared target, a second product using the same IDs and return from an expanded list.

- [x] T13 · Compare [approved decisions](../../../src/overview/DecisionEvidence.jsx) (existing) across two repositories. Verify the changed rule and the exception, retain the original rationale and open the reviewed version. [Scope tests](../../../test/ui/decision-scope-history.test.jsx) (new) and the [packaged check](../../../e2e/decisions.spec.js) (existing) cover [inspection and return](../COMP-V21-PORTFOLIO/report.md#which-rule-applies). An agent acting on that instruction requires separate evidence.

- [x] T15 · [Inspect the outcome of a repeated failure](../../../e2e/learning-repeat-failures.spec.js) (new) using the current [Stratum reading](../../../lib/lesson-evidence.js) (existing). Match [two periods and their runs](../../../src/lib/lessonComparison.js) (new) before displaying a [comparison](../../../src/components/cockpit/process/RevisionOutcomes.jsx) (new). [Local evidence](../COMP-V21-PORTFOLIO/report.md#read-repeat-failures) covers the existing workflow. Delivery linkage and follow-up actions remain in [COMP-V21-3](../COMP-V21-3/plan.md).

### 2A · Monitor, Flow and Fleet

Build alongside [Activity Replay](../COMP-V21-REPLAY/plan.md). Share the selected interval, project, attempt and return location with Flow. The replay owns journeys 123–125. The existing charts, board and lane list remain available.

- [x] T08 · Keep [slot scope](../../../server/fleet-routes.js) and [seat provider](../../../lib/efforts-sources.js) (existing) through the [capacity estimate](../../../src/overview/initiativeAvailability.js) (existing). Check a full, partly available and unreadable pool, stale quota and seats from different providers. [Local result](../COMP-V21-PORTFOLIO/report.md#check-capacity-before-a-start) covers inspection without admission or a start.

- [x] T11 · Preserve the assignment state and [show matching human stops first](../../../src/overview/Handoffs.jsx) (existing), including after a restart. [Check the journal, route, list, search and detail](../../../test/ui/overview-handoffs.test.jsx) (existing) across clearances and overlapping attempts.
- [x] T11 · [Keep the earlier merge result visible](../../../test/work-handoff-claims.test.js) (new) through cancellation and reassignment. Preserve stop precedence, keep unrelated tool warnings with their original assignment and restore the current action after reconciliation. See [local evidence](../COMP-V21-PORTFOLIO/report.md#human-stops-in-handoffs).
- [x] Inspect the current [handoffs](../../../src/overview/HandoffLookup.jsx) (new) by person or task beside Monitor. Keep the selected attempt and search, distinguish an offer from acceptance, and verify unavailable, stale and restored readings in the [packaged checks](../../../e2e/monitor-handoffs.spec.js) (new). See [local results](../COMP-V21-PORTFOLIO/report.md#find-a-handoff).

- [x] Read the [progress note](../../../src/overview/ProgressNote.jsx) (new) for the selected attempt on request. Use the [recorded version](../../../lib/work-control.js) (existing) and the scoped file reader. Check changed, unavailable and restored files with the [packaged app](../../../e2e/monitor-progress-note.spec.js) (new) and stale and out-of-scope readings with [interface tests](../../../test/ui/monitor-progress-note.test.jsx) (new). See [local results](../COMP-V21-PORTFOLIO/report.md#read-a-recorded-progress-note).

- [x] Local packaged [Monitor to Flow journeys](../../../e2e/monitor-flow.spec.js) (new). Select a Skyline interval, open a paused workspace replay, inspect a recorded handoff and its exact attempt, and return to the original chart. Verify Live, Replay, and current assignment evidence together. Preserve the product, state, release comparisons, date, popup list and keyboard focus. Check a historical hour without a handoff and a [missing event](../../../e2e/activity-replay.spec.js) (existing) without selecting different work. See the [local report](../COMP-V21-PORTFOLIO/report.md#follow-a-project-interval-into-flow).

- [x] Build the [Monitor profile](../../../src/overview/monitor/ActivityProfile.jsx) with the [scoped event index](../../../lib/unit-milestones.js) and [range selection](../../../lib/monitor-location.js). Preserve the selection across Skyline, Trend, Calendar, Board, individual records and lane cells. Share only the project and time interval with Flow. Queue rows alone cannot prove a transfer.
- [x] Verify [interval membership](../../../test/monitor-interval.test.js), including repeated hours and late events. Run the [packaged Monitor journeys](../../../e2e/monitor-activity.spec.js) across midnight and through refresh, Back, an unreadable lane and a different workspace. On a narrow screen, check the visible times against the labels and navigate with the keyboard.
- [ ] Repeat with the installed application and compare current real project counts with the underlying records. Verify the other 2A flows individually before marking the group complete.

Link Skyline, Trend, Calendar, Board and the lane heatmap through one interval. Keep the count and its rows together. Show what changed on Project Home before advancing the visit marker.

- [x] A02-N1 · Verify [Project Home](../../../src/components/cockpit/what/ProjectNews.jsx) (new) with [packaged browser journeys](../../../e2e/project-news.spec.js) (new). Cover empty trackers, same-second arrivals, retries, repeated IDs, keyboard return and searching past the first page. The [landing report](../../../src/components/cockpit/what/landingReport.js) (new) uses one project reading for both the summary and the list.
- [x] T02 · [Separate earlier activity from current work](../../../src/components/cockpit/ops/looks/DayCounts.jsx) (new). Verify [daily rows, distinct units, landings, quiet work and incomplete readings](../../../test/ui/day-history-counts.test.jsx) (new) in Day. Keep the same code in two lanes separate and count repeated days once per unit.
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

- [x] R02 · [Save and find an idea](../../../e2e/monitor-idea-return.spec.js) (new). Leave for Monitor, reopen the same project in a fresh browser and server, find the exact idea by title and ID and verify one new record and no placement. [Restore focus](../../../src/components/vision/useIdeaFocus.js) (new) after Close, Escape or Back. Leave an unsubmitted comment alone. Checked in the local package at 1280, 390 and 320 px.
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

- [x] T01, T06 and T07 · Follow the [current roadmap screen](../../../src/components/roadmap/reader/readerPlace.js) (new) within [the shared header](../../../src/overview/RoomFrame.jsx) (existing). Verify the direct shortcuts from History and Parallel paths, selection, narrow charts, keyboard focus and Back. See the [browser cases](../../../e2e/suite-navigation.spec.js) (existing) and [local evidence](../COMP-V21-PORTFOLIO/report.md#identify-the-current-roadmap-screen).
- [x] T03 · Compare [versioned roadmap groups](../../../src/overview/monitor/releaseReading.js) (new) with [package records](../../../lib/release-view.js) (existing) from [Monitor](../../../src/overview/ReleaseLookup.jsx) (new). Check the [read-only path](../../../e2e/monitor-releases.spec.js) (new) on a major line, a minor line and an exact patch across products. Keep package and work identities separate. Preserve the revision of an unchanged plan.
- [ ] T03 · Itemized release contents remain unproved. Require evidence connecting a feature revision to the exact package before labeling a change shipped. Carry this into [itemized release evidence](../COMP-V21-3/plan.md#itemized-release-evidence).
- [x] T06 · [Follow a target from Monitor](../../../e2e/monitor-roadmap-paths.spec.js) (new). Distinguish execution steps from feature prerequisites, keep project identity on a reused code, show both independent inputs beside the longer chain, compare critical and full views, reload and return to a result beyond the first page. [Responsive lane layout](../../../src/components/roadmap/reader/laneGeometry.js) (new) uses the existing dependency edges. Three packaged widths, no project writes. This checks ordering, leaving resource availability and launch eligibility separate.
- [x] R04 and R05 · [Compare two targets](../../../e2e/roadmap-target-comparison.spec.js) (new) with one shared prerequisite and an external blocker. Count shared effort once, label unknown effort and simulate clearing a decision without a write. The [graph](../../../src/components/roadmap/reader/ParallelPaths.jsx) (existing), first steps and wave preview use the same release holds. A separate block persists after a simulated decision, including after reload. Local packaged checks at 1280, 390 and 320 px.
- [x] R04 and R05 · [Check the decision preview](../../../test/ui/roadmap-decision-scenario.test.jsx) (existing) against outside prerequisites and incomplete approval, owner and initiative readings. Name missing IDs on [both paths](../../../src/components/roadmap/reader/pathPair.js) (existing). Keep valid decisions available without implying a start.
- [x] R04 and R05 · [Compare, recover, then inspect a dated change](../../../e2e/planning-comparison.spec.js) (new) with the packaged app. Check invalid initiative configuration, missing owner questions, return and unchanged data at 1280, 390 and 320 pixels.
- [x] T07 · Filter [History](../../../src/components/roadmap/reader/Changes.jsx) (existing) by group, feature and local date. Reload the [dated change](../../../e2e/monitor-feature-history.spec.js) (new), open the feature and return to the exact group and control. [Monitor](../../../e2e/monitor-activity.spec.js) (existing) links one current match across dates and restores the record or popup. See [local results](../COMP-V21-PORTFOLIO/report.md#follow-a-feature-into-history).
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

- [x] R04 · [Valid approvals without a tracker item](../COMP-V21-PORTFOLIO/report.md#dependency-evidence-after-a-hypothetical-decision) keep the decision reading usable. Count unlinked open questions, ignore resolved ones and retain partial warnings for malformed input.

### 2D · Agent workspace and execution

Follow a unit to lane, checkout, worker, machine, workflow version and attempt. Keep the Agent draft separate from launch. Preserve existing Ask tools. New conversation and provider activation remain outside this increment.

- [x] T12 and T16 · Open [workspace builds](../../../src/overview/WorkspaceBuilds.jsx) (existing) directly from Monitor. Inspect a [named document](../../../src/overview/BuildDocument.jsx) (new) in the connected Wiki, distinguish the current text from a versioned citation and return to the same build. Check [title and project identity](../../../test/ui/monitor-build-documents.test.jsx) (new), [Wiki off](../../../e2e/monitor-build-evidence.spec.js) (existing) and [two dated guides](../COMP-V21-PORTFOLIO/report.md#return-from-a-build-document) in an isolated Wiki.

- [x] Inspect [workspace builds](../../../src/overview/WorkspaceBuilds.jsx) (new) from a workflow step without assuming which build belongs to it. Verify a failed operation, cause, earlier attempt, scoped feature labels and an intervening retry in [packaged journeys](../../../e2e/monitor-build-evidence.spec.js) (new). See [local results](../COMP-V21-PORTFOLIO/report.md#distinguish-workflow-and-build-failures).

- [x] Inspect a selected wave task in [Monitor](../../../src/overview/TaskExecution.jsx) (new). Match the workspace, run, wave, step and unit before showing jobs. Mark a recorded result only when one attempt and finish time match. Keep earlier attempts selectable. A missing selection stays missing on refresh. The [packaged task journey](../../../e2e/task-execution.spec.js) (new) exercises this at desktop and phone widths.
- [x] Report only [observed placement](../../../lib/attempt-placement.js) (new) and [checkout history](../../../server/attempt-checkouts.js) (new). The unit activity request reads the last 256 KiB for each exact job label and selects the matching launch mark. Show up to five dated checkouts with their initial revision. Removal, elapsed time and the last known machine are observations. They do not prove a current assignment, tested revision, billed usage or merge.
- [x] Find [earlier agent jobs](../../../src/overview/AgentJobs.jsx) (new) outside the active Monitor period. Use the [existing scoped reads](../../../server/roadmap-reader.js) (existing) to distinguish workspace history from the [exact checkout](../../../server/attempt-checkouts.js) (existing). Verify an [old start without a task](../../../e2e/monitor-job-history.spec.js) (new), a missing job, later folder reuse and return to the build search.
- [x] Inspect a [verified start](../../../src/components/StartDetails.jsx) (new) through the [original request](../../../test/reviewed-history.test.js) (new). The [browser checks](../../../e2e/reviewed-launch.spec.js) (existing) cover returning to Launch and Roadmap, including missing access and a pending job link. The approved workflow and dated reservation are historical evidence. Actual execution location and a later transfer need their own observations.
- [ ] Connect historical attempts with effective workflow versions, dated machine evidence, handoff and recovery. Prove the full [execution journey](../COMP-ROOM-ACCEPTANCE/execution-visibility.md) after integration.

- Trace or reuse `src/components/LaunchReview.jsx` (existing)
- Trace or reuse `src/components/cockpit/ContextStepDetail.jsx` (existing)
- Trace or reuse `src/overview/Handoffs.jsx` (existing)
- Trace or reuse `server/work-control-routes.js` (existing)
- Trace or reuse `server/build-routes.js` (existing)
- Trace or reuse `lib/build.js` (existing)
- Extend checks in `test/ui/launch-recovery.test.jsx` (existing)

Flows · 047, 049, 051, 053, 055, 056, 059, 060, 071, 073, 075, 097, 098, 099, 104, 112, 114, 119, 120, 121, 122

- [x] 051 and 098 · From the [feature inspector](../../../src/components/roadmap/reader/FeatureBuild.jsx) (new), open the existing [review](../../../src/components/build/BuildReview.jsx) or the selected portfolio’s work controls. Show the [checked introduction](../../../lib/build-plan-preview.js) (new), hold and exact prerequisite. Verify Back, Cancel, a changed project and a stale blueprint in [packaged checks](../../../e2e/monitor-feature-review.spec.js) (new) and [loopback checks](../../../test/ui/single-start-evidence.test.jsx) (existing). [Local evidence](../COMP-V21-PORTFOLIO/report.md#review-a-build-from-its-roadmap-record) ends before a successful start.
- [x] 059 and 060 · Inspect the [archived steps](../../../src/components/build/AttemptSteps.jsx) (new) and [retry preview](../../../src/overview/RetryReading.jsx) (new). Verify the [existing contract](../../../contracts/build-retry-preview.schema.json) for missing results and changed attempts. Carry only the exact identity to [Builds](../../../src/components/build/RetryHandoff.jsx) (new). Check the [return trip](../../../e2e/monitor-build-diagnosis.spec.js) (new), a held start and a committed project. [Local evidence](../COMP-V21-PORTFOLIO/report.md#inspect-a-failure-and-review-the-same-attempt) ends at confirmation.
- [x] [Keep an individual start pending](../../../src/lib/startReceipts.js) (existing) after an early lookup misses. [Delay the original POST](../../../test/ui/single-start-evidence.test.jsx) (existing), verify one request and the eventual refusal. [Stop checking](../../../src/components/LaunchRecovery.jsx) (existing) must explain that the request can still run.
- [x] P78. [Review the selection](../../../src/components/cockpit/BuildAllReview.jsx) (new) and preserve the order of each code and its source revision. [Browser checks](../../../e2e/build-all-review.spec.js) (new) compare the CLI, hold dependents and reconcile a hand-edited hold, a delayed request and a lost reply. The [receipt](../../../contracts/build-start-receipt.schema.json) (existing) keeps each skip reason.
- [ ] P78 installed verification. The isolated exercises used existing claims to keep workers offline. Check the supervised run separately. Follow the [hold guidance](../../../README.md#what-a-code-build-uses) when a batch is running.
- [ ] Verify the [V2.0 release additions](../COMP-ROOM-ACCEPTANCE/v21-build.md#v20-release-additions) with separate evidence for merging and discarding a retained private build, Build all and the cost ceiling. Exercise each failure and recovery in P76–P79. Use disposable copies for destructive cases.
- [x] P76 and 119 · [Review the saved copy](../../../src/components/build/SavedWorkReview.jsx) (new), refuse a changed destination, run the tests on the actual revision and confirm the linked item and receipt after restart. Keep retry, approval and ending a wait separate. See [browser checks](../../../e2e/saved-build-review.spec.js) (new) and [merge rules](../../../e2e/merge-tests.spec.js) (existing).
- [x] P77 and 120 · Inspect the [changed files](../../../lib/build-work/inspection.js) (new). Check that cancellation, a later edit and a competing claim preserve the work. Only a fresh review may discard that inspected copy. Keep the original project and sibling intact.
- [ ] P76 and P77 · Repeat the [isolated scenarios](../COMP-V21-PORTFOLIO/report.md#saved-build-review) using the installed app and disposable repositories. Do not merge or remove a real project copy for acceptance.
- [x] P79 and 122 · Compare the [observed build](../../../contracts/feature-budget.schema.json) (existing) under the build record lock and check the cost limit revision. [Exercise a stale edit and restart](../../../test/feature-budget-routes.test.js) (existing) while another feature has the latest build.
- [x] P79 · A new limit or a reopened panel does not answer a previous start. Check [the original receipt](../../../src/lib/startReceipts.js) (existing) before showing the continuation again. Preserve a second genuine pause on the same run.
- [ ] **Deferred by the owner on January 1, 2027 · P79 and 122 · Cost limits with an unreadable build record.** The [record reader](../../../lib/build-record.js) (existing) can return the same result for an unreadable record and an absent run. The [limit route](../../../server/budget-routes.js) (existing) then accepts a matching empty attempt. A [local reproduction](../COMP-V21-PORTFOLIO/report.md#deferred-cost-limit-gap) saved an edit without identifying the affected run. Keep editing behavior unchanged for this pass. When revisited, distinguish missing from unreadable, keep history visible, and decide how to scope an unidentified record before changing edit behavior. Verify both edits and removals against absent, damaged, unrelated and repaired records.
- [x] P79 · [Check the packaged budget panel](../../../e2e/feature-budget.spec.js) (new). Verify stale continuation refusal, a lost response, reload, unpriced calls and the separate warning and stop policies.
- [ ] P79 · Recheck the installed app with disposable work. Confirm the same attempt resumes after the limit is raised.
- [ ] Extend the existing checks in `test/build-work-actions.test.js`, `test/build-all-gsd-routes.test.js`, `test/feature-budget-routes.test.js` and `test/feature-budget-stop.test.js`.

- [ ] Change a prerequisite after preview, lose a reply, reconnect and transfer. Confirm the same request has one writer, no duplicate start and no replay of completed work. Retain human stop on restart. Verify A07-X1 and E-1 before showing success.
- [ ] Record the observed result and evidence for each assigned path, including its failure and return behavior.

## References

- [Design contract](../COMP-ROOM-ACCEPTANCE/execution-visibility.md) (existing)
- [Feature record](feature.json) (existing)
