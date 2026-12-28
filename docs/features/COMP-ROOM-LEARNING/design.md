# Inspect delivery evidence

[Feature](feature.json) · [Plan](plan.md) · [Acceptance](../COMP-ROOM-ACCEPTANCE/readiness.md) · [Roadmap](../../../ROADMAP.md)

## Flow of work

In **Fleet → Process**, choose a lane in the comparison grid. The five trend cards and weighted flow use that lane’s published summary. The pace comes from the corresponding rollup cell. The number of units returning for review after a fix is a separate observation from the number that needed a fix on first review.

Pan the flow or open it full screen. Select a box or line by touch, click, Enter or Space. The explanation shows the value and how it was obtained. **View flow as rows and check sources** lists all seven stages and eight connections. Both views read the [same model](../../../src/components/cockpit/process/FlowDag.jsx). Recorded zero, a derived count and an unknown value have distinct labels. The return loop stays dashed if the builder has no count for it.

These are observations at different stages. A gate count measures runs. Landings per day is a rate. A stage count alone cannot identify the corresponding execution attempt or demonstrate that a process change caused a result.

## Time evidence

**Time split per lane → Inspect** starts with unknown times where available. Filter by the first exclusion rule or search a unit ID. Each row represents one observation in one queue source. The same ID may appear in several sources. The summary warns about possible duplicates. The separate coverage line uses the unit index’s last 48 hours of landings. The bar uses all available observations in the lane’s stamp files.

- **Included** shows the ready and landed times and six buckets in minutes. Intervals are clipped to the ready-to-landed window. Jobs can overlap. Waiting excludes occupied time. Totals use the original precision.
- **Unknown time** identifies the affected stage and shows the recorded boundaries in UTC. Review, fix, gate and owner entries use their position in the source array, starting at one. The [calculation](../../../lib/process-metrics.js) selects one reason per observation, in order of invalid or reversed times, missing author finish, missing start, missing finish and legacy fixes without timed runs. Another problem can surface after correcting the first.
- **Outside the split** identifies missing ready or landing boundaries. Active work may legitimately have no landing time. Unknown and outside observations contribute no minutes. Skipped non-row values appear separately in warnings.

The local [Process service](../../../server/process-routes.js) adds a revision to each readable stamp lane. The [evidence route](../../../server/process-evidence.js) serves ten observations at a time from the same cached reading. Send GET to `/api/process/evidence` with `lane` and `revision` from `/api/process`. Optional parameters are `page` starting at one, `q` for a unit ID substring and `filter` for all, known, unknown, outside or a rule from U-a through U-e. With `list=ids` and no other parameter than `lane` and `revision` it answers `{lane, revision, ts, stale, unitIds, unnamed}`: every work item of the lane once, and the count of observations without a name. A different revision requires a fresh summary. Failure to read the source leaves the split unavailable. The client never selects a file path. The endpoint excludes raw queue objects, private text and absolute paths. It is absent in remote mode.

## Repeat the check

Run `node scripts/check-process-evidence.mjs 4001` against the local API. Save its output privately if comparing a migration. Each line reports one lane, its revision, observation counts, reversals by stage, freshness and warning count. The [check](../../../scripts/check-process-evidence.mjs) reconciles every page with each lane’s rule counts and all six unrounded bucket totals. It continues across other lanes after a failure and returns a failing exit code. Append a lane name to check only that lane. Review stale readings and warnings separately even if totals agree.

For cleanup, locate the observation in the named source. Compare both boundaries with the original job or gate receipt, including timezone and attempt. Preserve the original source and its revision. Keep disputed values out of the totals. Never swap reversed times automatically or supply an estimated landing time. Have the responsible source owner correct confirmed errors through its normal reviewed writer, then recheck that lane after the cache refresh. Preserve both readings. A successful reconciliation demonstrates arithmetic agreement, not accuracy of the original timestamps.

## Workspace lesson history

[Record](feature.json) · [Checks](plan.md) · [Acceptance](../COMP-ROOM-ACCEPTANCE/work-views.md#lesson-history)

The local [Process panel](../../../src/components/cockpit/process/LessonHistory.jsx) requests history only on demand. Its scope is the active workspace, independent of the selected fleet lane or portfolio membership. Use the owning main checkout. A child or linked root that resolves to another checkout fails closed.

The [HTTP route](../../../server/lesson-evidence.js), CLI and MCP use the [same service](../../../lib/lesson-evidence.js). Stratum STRAT-LEARN-EVIDENCE-1 supplies `stratum.lesson-evidence.v1`. The service checks root, schema, unique revisions and offer references and removes private fields. Local guidance and decisions can still contain sensitive material. Do not publish snapshots. The API adds the observation time and workspace ID. Refresh replaces the prior snapshot, including on failure.

An active receipt is current selection evidence. A decision belongs to a lesson group and can survive a missing revision. The outcome describes the run and step after the first matching offer. A matching repeated failure takes precedence over success on a retry. The date is the deciding event, or the offer when the result is unknown. Compose handles ship internally. Adoption, effectiveness and the reason for a change in trend require additional evidence.

## Proposal, use, comparison and review

One lesson stands in [one place](../../../src/components/cockpit/process/LessonView.jsx): what is still missing, the proposal with its decision and review, whether the guidance was used, the runs without it, every text it has had, and what happened. Stratum owns all of these records. The fields are described in Stratum's STRAT-LEARN-EVIDENCE-1.

`POST /api/process/lessons` records one change by a person. It takes the desktop token, never a paired phone, and does not exist in remote mode. The header `X-Compose-Workspace-Id` must name the open workspace. Every body carries `seen`, the lesson's `version` from the reading the person looked at (`lessons[]`).

| `action` | Other fields | What is recorded |
| --- | --- | --- |
| `propose` | `revisionId`, `reason`, `measure`, `reviewOn` (YYYY-MM-DD), optional `lane` | A proposal. It changes and offers nothing. |
| `decide` | `proposalId`, `decision` (`approved` or `declined`), `reason` | One decision for one proposal. The text is offered only after it is applied in Stratum, whose approval is unchanged. |
| `keep` | `clusterId`, `proposalId`, `reason` | The review is done and the lesson stays. |
| `withdraw` | `clusterId`, `reason` | Nothing more is offered. The history stays. |
| `resume` | `clusterId`, `reason` | The lesson is open again. |

Answers: 200 `{saved: true}`. 400 for a missing or impossible value. 401 without the token. 409 for another workspace or a lesson that has changed since `seen`. 501 when the installed Stratum cannot record proposals. 503 when the record cannot be read or it is not known whether the change was saved. Every error is `{error}` in plain words. The change is refused before writing when the folder's record belongs to another checkout.

- `offers[].reportedUse` is set only when the step's own answer named the text it was offered. `null` is not known and an offer never counts as use.
- `groups[]` counts runs of the same step in the same period without the text. Below five known results on either side it says too few. It does not show that a lesson caused a result.
- `proposals`, `groups`, `lessons` and `reportedUse` are absent, not empty, when Stratum is too old. The screen then says what cannot be recorded and offers no action.
- The review state (due, overdue, done) is worked out on every read. An overdue review starts nothing.
- Offers go by step, not by lane. A lane on a proposal says whom it is meant for. On a lane's page the comparison counts that lane's runs only.

## What users saw

A [user observation](../../../lib/product-observation.js) says who saw it (a role is enough), on which day, what was expected, what happened, in which release, for which feature, and optionally which file of the project it comes from. It is a record of kind `observation` in the project's records store, beside the decisions. It carries no evidence receipt, so no check, gate or count of tests reads it.

It is found under **User observations** in Process, with a filter by release and by feature, and on the feature's own page. The routes do not exist in remote mode. The exact fields are in [observation-contract.json](observation-contract.json).

| Route | What it does |
| --- | --- |
| `GET /api/process/observations` | Every observation, the latest seen first, each with its earlier texts. |
| `GET /api/process/observations/choices` | Features and text files the form offers. |
| `GET /api/process/observations/source?id=` | The words of the file an observation names, and whether it changed since. The observation is named, never a path. |
| `POST /api/process/observations` | `add` or `correct`, by a person with the desktop token. A paired phone may not. |

Answers: 400 for a missing or impossible value, a feature the Roadmap does not have, or a source file that is not there or may hold keys. 401 without the token. 409 for another project, or an observation that was corrected since it was opened. 503 when the record or the roadmap cannot be read. Every error is `{error}` in plain words.

- A correction opens a new record and closes the earlier one with its reason. The earlier text stays readable. An observation is never edited in place, so its id is also its version.
- `mark` is made once per form. Sending again after a lost answer saves once.
- The release is what the person wrote. On every read it is compared with the project's commits, its version tags and the version in `package.json`. Without a match the screen says Compose cannot confirm it. There is no release record.
- With the records mirror on (`smartmemory.records_mirror`), an observation is queued for SmartMemory as decisions are, stored there as an event (`episodic`) and never as a decision. Without it nothing leaves the project.

## From a trend to the lessons and runs of its lane

Each of the five trend tiles leads to **Lessons and runs** of the lane it shows. The address carries the lane and the trend (`lessonsLane`, `lessonsTrend`), so Back, Forward and a copied link work, and Back returns to the same scroll position and the pressed tile.

The [join](../../../src/lib/laneLessons.js) uses the one recorded tie: a run belongs to the lane when the work item it names is exactly one of the lane's stamped units. A lesson belongs to the lane when it came from, or was offered to, such a run, and only that lane's sources and offers are shown. Runs and lessons that name no work item are counted as such and never assigned. A lane with no lesson says so. A failed read says that it failed, not that there is none. The [page](../../../src/components/cockpit/process/LaneLessons.jsx) reads the existing lesson history, Stratum's runs list and the evidence route. It is absent in remote mode.

## Compare two lanes

Use [Compare lanes](../../../src/components/cockpit/process/LaneComparison.jsx) in Fleet → Process. Pick two available stamp lanes and inclusive UTC landing dates. The initial range covers today and the previous 29 days. Lane choices stay fixed while inspecting. A missing or changed reading prevents mixed results. Expand the chart for more room.

The [evidence endpoint](../../../server/process-evidence.js) accepts paired `from` and `through` dates in YYYY-MM-DD form. An optional `kind` narrows that range to one kind of work ([contract](lane-comparison-contract.json)). The window precedes search, exclusion filters and pagination. Each revision covers all observations, sources and warnings for one lane. Refresh either revision to invalidate the comparison. A cached reading stays labeled. A row without a usable landing date cannot enter any range.

Each stage is the sum of minutes divided by included observations. Within a stage the two bars share a scale. Durations can overlap. Do not add stages or treat unknown as zero. Repeated observations count separately. Same dates alone cannot control for differences in work or establish improvement.

### Quality, rework and gate time

Below the minutes the same two samples are read for [three more figures](../../../lib/lane-measures.js). They count every item landed in the range, also one whose time split cannot be read. The evidence route answers them as `window.measures` for the range and as `measures` on each row.

| Figure | What counts | What stays unknown |
| --- | --- | --- |
| Right at the first review | The first round 1 entry of `reviews` with a verdict: CLEAN, or sent back (NOT CLEAN, CHANGES REQUIRED, NEEDS FIX) | No such entry is `none`. Any other verdict is `unreadable`. |
| Fix rounds per item | Rounds in `fix_runs`, each round once, or else entries in `fixes` | Nothing recorded, unless the first review was clean. Then it is 0. |
| Gate time per item | Minutes covered by `gates` up to landing, overlapping runs once | No run is `none`. One run with a missing, invalid or reversed time is `unreadable`. |

Each figure carries `known`, `none` and `unreadable`. A share or a typical value (the median) is given from `minKnown` known items on, five, as for lessons. Below that the screen shows the counts and says it is too few. An empty range answers `null`, never 0. `models` counts the recorded models of the authors and `modelMissing` the items without one, so a change of model between two periods can be seen.

### Only the same kind of work

The launcher writes the kind of work it was given on the lane record, as `work_kind` with the first dispatch of a unit. Nothing else sets it, so a record without it, or with a word outside the list, is unknown. Compare lanes takes the kind both lanes have the most of and compares only those items. The choice lists the other kinds in common. Items without a kind are a group of their own. They are never mixed with a known kind, and the screen says that they may not be like work. "Other work" does not say what was done, so it is not a kind in common. Without any kind in common the lanes show their counts and nothing is compared. Each lane always shows how many items of each kind, and how many unknown ones, landed in the range. No lane is ranked.

Use `node scripts/check-process-evidence.mjs 4001 '*' 2026-10-01 2026-12-19` to check all available lane pages. Retry an expired lane by replacing the asterisk with its name. The check prints counts, revision and warning information without the unit IDs.

## Compare handoffs

[Compare handoffs](../../../src/components/cockpit/process/HandoffComparison.jsx) stands below the lanes in Process. It reads the work journal through [one reader](../../../lib/work-handoff-comparison.js) and `GET /api/work-control/comparison` ([contract](handoff-comparison-contract.json)). Nothing is stored for it.

One item is one attempt, so a repeated delivery counts once. The period is the UTC day of the offer, the same for all three groups.

| Group | Rule |
| --- | --- |
| On time | No check missed so far |
| Late | A check time passed while somebody was expected to act, and no step of the work followed |
| Recovered | Late, then accepted, reported on, returned or verified, or a new attempt of the same assignment that took over from a late one |

Three times are read per attempt: delivered to accepted, accepted to first evidence, returned to verified. A missing step is `none`, a reversed time `unreadable`. The typical value needs `minKnown` known items, five. A handoff bound to a run has its own checks and is counted apart, as is one whose offer time cannot be read. Each attempt opens to its receipts: step, time, who, and whether evidence is on file. The section changes no workflow.

## Model comparisons

[Model comparisons](../../../src/components/cockpit/process/ModelComparisons.jsx) opens from Process on a page of its own. Its place is in the address, so Back and a copied link work. It reads what `compose experiment` stored, through [one reader](../../../lib/experiment-comparison.js) and `GET /api/process/comparisons` ([contract](model-comparison-contract.json)). It is absent in remote mode. It starts no comparison and has no control that changes which model does which work.

Comparisons are folders ending in `-exp`, beside a feature (`<feature>/experiments/` or the feature folder) or in `experiments/` at the top of the project. A comparison run with an output folder elsewhere is not found. Links are not followed.

The run records are the source, not `results.json`, which holds only the sides of the last start. Runs on two versions of a problem are two comparisons. Where only the summary is left, a value without its number of runs is not shown.

| Shown | Rule |
| --- | --- |
| Typical value | The median, from `minKnown` runs that recorded it, five. Below that only the range |
| Not recorded | The run did not finish or stored no value. A cost with unpriced calls in it, and 0 tokens or 0 time, count here too |
| Not usable | The run finished, but the checks of its answer did not hold, so its quality says nothing |
| A side named | Every run of every side finished, five known values on each side, and one typical value ahead of the others. Else the reason stands there. Overlapping ranges are said. Never for tokens, which providers count differently |

A named side describes these runs. No model is recommended.
