# Monitor implementation checks

[Plan](plan.md) · [Design](design.md)

The existing local Monitor route now starts with the product overview when it has a queue reading. Explicit activity links go to the original analysis. Activity below the cards keeps independent filters. The overview never widens the workspace lane selection.

- 48 Node checks passed across monitor, unit index, overview model and source scope.
- 14 UI checks passed across monitor products and overview header, host and workspace.
- Vite production build passed with bundle size warnings.
- Chromium at 1280 × 720 showed all three first pages above the fold. Checked product and state continuity, fullscreen, day and record evidence, Escape and reload of a filtered record link. Checked narrower reflow at 760 pixels. Read-only browser session, no approval or queue writes.

The grouping uses unambiguous roadmap links and recorded product labels. For legacy SmartMemory and Forge work, known work ID prefixes suggest display groups. Unassigned covers unresolved work. The project registry can group records under the broader product. The queue does not consistently carry target releases or model names. Missing values stay unknown. Product group suggestions do not modify project membership.

Trace 28f3af13-14af-4724-a305-b9c68a79ca7d completed scope, implementation and review.

## Filter continuity

Changing duration used to erase the layout and product filters. The reverse transition also dropped activity criteria. The two sets of filters now share a workspace-scoped URL and retain independent periods. Reset in Workspace activity clears only its own selection. Links created before Portfolio still open Activity.

Verified in local Chromium at 1280 × 720. With SmartMemory and review selected in Command center, 14 → 7 → 1 day kept the duration control at the same viewport position. Also checked switching layouts, resetting, reloading and opening an older activity link. Covered by test/ui/monitor-products.test.jsx.

## Grouping and refresh

The existing roadmap reading now supplies the portfolio directory. Monitor resolves IDs, unique display labels and qualified feature aliases. Ambiguous evidence stays unassigned. Product filters use stable IDs. The last known workspace reading remains visible with a warning if refresh fails. A selected product awaiting its first reading no longer reports zero records prematurely.

Regressions cover linked and label-only work, a renamed code, conflicting names and aliases, pending reads, failed refresh and loss of a previous reading. The duration and URL checks also passed after this change.

## Opening a product before the first roadmap reading

A slow first read used to count label-only rows too soon. An unsuccessful first read could turn a selected product into zero records. Monitor now waits even if the label already matches some queue rows. A failed reading offers Retry without a product count. With all products selected, the queue remains accessible with a warning. A project with no roadmap uses the queue alone. After a successful reading the previous grouping remains available on refresh failure.

Verified in Chromium against a temporary project and the Compose roadmap reader. Failed the first roadmap call in Portfolio and Landscape and the history call in Command center. Each retry restored the selected review record with the same product and state. Removing the temporary roadmap preserved the queue-only view. The eight Monitor UI checks include both initial and subsequent failures.

Follow-up from the grouping review

- Indicate how old the product links are when the queue refreshes independently.
- Check differences in capitalization against the registry and distinguish ambiguous former display names from empty products.
- Preserve an open record when its group changes during the first reading.
- Extend integration coverage for registry propagation, conflicting labels, and workspace changes.

## Grouping review follow-up

The product selector accepts a unique registered name regardless of capitalization. A shared name needs a choice by stable ID, including registered products with no recent work. Unverified queue labels stay separate. A product link cannot override conflicting evidence.

The time shown for roadmap links comes from the snapshot, falling back to the local read time for older responses. The queue can refresh independently. If it advances by at least one minute beyond the links, the page offers Refresh links. A failed refresh keeps the last successful time. Returning after an unsuccessful reading of another workspace now requests the original directory again.

Record details follow the unique lane and unit within their workspace across grouping changes. Closing the dialog restores the matching row if visible. A missing or ambiguous record stays unavailable. Day selections stay with their original group.

The [identity checks](../../../test/monitor-identity.test.js) and [selector checks](../../../test/ui/monitor-grouping.test.jsx) exercise clashes separately. The [HTTP check](../../../test/ui/monitor-reader.test.jsx) reads a temporary portfolio through the application route. The [browser check](../../../e2e/monitor-activity.spec.js) holds the request until the queue row is open, then lets the actual reader respond. The earlier midnight selection check now distinguishes the product legend from activity counts.

Targeted local checks passed in development. 34 Node tests, 48 UI tests, five Chromium scenarios across the initial run and focused fixes. The production bundle built with the existing large chunk warning. These checks do not establish installed or deployed behavior.

## Shared period and project inspection, local candidate

This supersedes the independent periods in the earlier duration check. A bare Monitor starts with the existing 14-day Activity window. Existing links that specify activity criteria without a layout still open Activity. Moving between views keeps the dates, product and current state. The lower search, lane and repository criteria apply to milestone analysis. Scoped and partial views do not advance the workspace visit through the product or state filter.

Portfolio flows vertically. Landscape keeps recorded release choices separate from the action to view evidence. Only explicit targets can form a series. Command center hides the entire target column if the selection has no targets. A task's own title takes priority over a shared feature description. Longer descriptions remain available inside the detail. Search, version selection, paging and keyboard focus survive a return from a record.

A ready time can put a record in the project list without adding a chart event. Dated dispatch, review, fix and landing events drive the plots. At the top of each plot the number on the left scale is that project's peak. A landing before or after the selected window does not add to the window's landing total. A current landed state with a confirmed date outside the period retains that date in the record.

The scoped checks included 38 Node cases, 56 UI cases across the initial and focused runs and six Chromium scenarios with a disposable project and real server. The duration, release and hold scenario was extended and rerun for an older landing, in-dialog search and Escape. Two offline browser engines independently matched the rendered counts to the dated queue snapshot, including the year boundary. Four layouts were exercised at seven widths from 320 to 1440 CSS pixels. Real readings had no recorded release targets. The release selector was tested using explicit targets in the isolated project. Private data stays outside this repository. These checks cover the local candidate, with installation and deployment still separate.

## Inspect a hold and return from Decisions

The popup and expanded Activity record read the queue explanation on demand. A note must match the unit, lane and state. Disputed filings and duplicate IDs cannot supply an explanation or a shortcut to a question. A partial stamp reading labels the note. In the local reading an older patch was deliberately kept unpublished even though a later release closed the issue. A queue hold alone establishes no pending decision.

Opening a specific question requires a unique current task and a readable question source. Decisions uses the existing writer. Returning early used to read the old open row before the writer replied. Monitor now waits for that request and checks the receipt, task status and remaining questions independently.

- 72 Node and 74 UI cases passed across the focused suites. Added a failing case for partial questions and rechecked the five context and eight window cases after the correction.
- 16 Chromium scenarios passed across the isolated server runs. Two initial failures involved removing a sandbox while the writer was finishing its follow-up work. The fixture now runs those follow-ups inline. Both affected scenarios passed on rerun.
- Delayed the real local writer in a disposable project, chose PDF and returned immediately. The same second attempt still had one open question and the source queue file was unchanged. Duplicate IDs in two lanes exposed neither note nor action. No answers were sent to the real workspace.
- Production build passed with the existing large chunk warning. Chromium and WebKit checked the local capture, including hold inspection, focus return and Activity on narrow screens. The capture excludes live decisions. No deployment or installation was tested.

## Check a day from Monitor

The dated count opens a local list in Portfolio, Landscape and Command center. The latest complete local date in the selected range is the default. The picker keeps the current product, state and project when the date changes, including on a quiet day. The list counts lane records and flags repeated IDs, suggested assignments, incomplete coverage and stale data. The separate hold shortcut is limited to visible records.

- 16 relevant model tests and 30 Monitor component tests passed, including nine new cases. One caught a project selector that widened to other projects on a quiet day.
- In a disposable project, the packaged browser journey separated three landing records from a fourth in another product. A later fix left the landing time and order intact. Verified keyboard return to the same record, product and address. Three packaged scenarios passed across runs, including the Decisions return. Rechecked both list journeys after sharing the search control.
- Chromium and WebKit each matched the order and identity of all 261 dated landings across seven calendar days in a private reading. Verified the UTC year boundary in Singapore time, the current partial day, quiet projects, narrower dates, full record drill-down and six widths. No live data or sample records are bundled.
- Production build with the local Cadence UI passed with the existing bundle warning. This check did not install or publish the build.

## Follow a project interval into Flow

The [packaged browser checks](../../../e2e/monitor-flow.spec.js) start at a Portfolio hour or a Landscape day. Replay opens paused at the same calendar bounds for the workspace. A queue dispatch is not evidence of a transfer. Monitor retains the product, state, release selections, popup search and page on the originating history entry. New intervals within this replay keep a direct return to the chart. The recent time shortcuts stay clear for a historical date.

- The first regression case failed because the project popup had no replay action. The next two exposed a lost release choice and a misleading recent-hour highlight. All three cases passed after correction.
- A controlled assignment went through offer, delivery, acceptance and progress in a disposable workspace. Live, Replay, the exact attempt and the current handoff agreed on the participant and evidence reference. The evidence reference alone cannot prove what the finding says. The journal stayed byte-identical during the browser visits.
- A phone-width case followed a queue mark with no handoff, widened the interval, then used Back to return to the same project hour. The desktop case returned to page two and the same search, release choice and keyboard focus.
- 35 Monitor component tests and 17 packaged browser scenarios passed across runs, including 11 existing replay cases and three existing Monitor cases. The build with the local Cadence UI retained the existing large bundle warning. Chromium and WebKit each checked the read-only private rendering for charts, holds and responsive sizes. That rendering has no connected replay.

This is local evidence. Installed application acceptance, an independent first-use study and any production rollout remain separate.

## Identify personal requests

The personal total on Monitor and the sidebar use the same project-scoped calculation. Alert, step, effort and queue counts are independent. Team reviews and approvals outside the project stay available without increasing the total. A task with several questions shows the first two, with a disclosure for the remainder. View task opens the inspector. Each versioned, uniquely linked question can open its own Decisions form. No answer travels in the link.

- 77 UI cases passed, including 10 new cases and a calculation with one personal approval, 24 team reviews and an unrelated approval. A missing reading cannot clear the count. A partial source or another active match suppresses the direct shortcut.
- Ten packaged journeys passed on a disposable project. A keyboard user followed the second question directly, chose PDF and sent it once. The personal total changed from two to one. The return showed the original second attempt with the cutoff question still open. The run file stayed byte-identical. The separate delayed-send and conflicting-lane cases also passed.
- Checked the question list at 1280, 390 and 320 CSS pixels and the form at 1280 and 390. This checks layout and navigation in a packaged local build. The sample is separate from private project data. Installed use and unaided first-use testing remain open.

## Review a project approval

Monitor lists two direct links and expands the rest on request. The [approval selector](../../../src/overview/ProjectApprovals.jsx) uses the scoped rows supplied by the existing inbox. A handoff from Monitor puts the chosen report ahead of unrelated questions and approvals. Opening Decisions normally retains its previous ordering. The shortcut is local to this window and carries no approval text or permission in the URL.

- [Component checks](../../../test/ui/monitor-approval.test.jsx) cover equal titles, project changes, unread and ambiguous entries, a different round, changed evidence, switching focus, typing and Back to a longer list. A duplicate in a constructed reading initially caused a React key collision. Duplicate rows now have distinct rendering keys and no direct shortcut. This does not establish that a live source returned duplicates.
- The [packaged journey](../../../e2e/monitor-approval.spec.js) uses a disposable project, two questions and two reports with the same workflow step. Going Back before answering preserves the selected link. Approving the reviewed copy of one report leaves the other pending and both question records byte-identical. In the second case a revision draft survives opening and stopping a different gate. A reason is required to stop it. The server records each outcome with its own version and comment.
- Checked 1280, 390 and 320 CSS pixels in the packaged app. The first layout could place an unrelated report above the chosen one on a phone. The revised placement puts the selected name first, raises action contrast and leaves the original version and confirmation checks in control. This exercise does not grant approval or prove deployment in an installed workspace.

## Inspect held steps

The header counts workflow steps independently from efforts, decisions, alerts and queue records in a chart period. The [held step inspector](../../../src/overview/HeldSteps.jsx) opens one step directly. With multiple steps the person can search by task, effort, ID, run or reason. The task keeps its existing sources, questions, last attempt and execution inspector. A changed attempt, changed workspace or ambiguous identity cannot substitute another record. A return to the same task restores the search locally. Bookmarks carry no search text.

- The [packaged checks](../../../e2e/monitor-held-steps.spec.js) first reproduced two breaks. The count had no action and an answered question lost the filtered list. The revised journey shows the failed effort step, selects the correct run among identically named workflow steps and returns from Decisions with the matching attempt, remaining question, filter and keyboard focus. Inspecting work left the question and run files unchanged. The answer case recorded only the chosen question and preserved the run file.
- All 226 Monitor and Overview component checks passed in 27 files. Seven packaged tests passed against disposable services across held steps, lane holds, direct questions and execution inspection. These overlap earlier checks. This is local acceptance, with no installer or live project changes.
- Inspected the step popup at 1280 and 390 CSS pixels, plus the surrounding Monitor and approval screen at 320. No horizontal overflow in the checked elements across 14 captures. This does not measure unaided discovery.

## Find a handoff

The [shortcut](../../../src/overview/HandoffLookup.jsx) uses the existing workspace reading. Its scope is independent of the chart and product filters. Search uses the visible fields. An internal assignment name reused on a different task initially produced a false result. The [new packaged tests](../../../e2e/monitor-handoffs.spec.js) verify this distinction. Details identify one workspace, project, work item, assignment, revision and attempt. The [timeline](../../../src/overview/Handoffs.jsx) separates the offer, acceptance and last progress event. It never infers acceptance from the intended participant or progress from a later inspection.

- Three packaged journeys passed with a disposable controller. A search found the right two of three assignments, opened the selected attempt and returned with query and focus intact. A single offer opened directly without showing acceptance. An unreadable source showed unknown on first read, retained a visibly stale prior reading on refresh and reflected acceptance after recovery. The browser issued no work commands. The existing chart to Flow to current handoff path also passed.
- Checked 1280, 390 and 320 px layouts and 39 component checks in six files. The full timeline and the assignment sources remain available. The [server projection](../../../lib/work-control.js) supplies a progress reference, actor and timestamp. It does not supply the contents of a supporting file. The [subsequent local check](#read-a-recorded-progress-note) covers the contents for first-use goal T09.

## Distinguish workflow and build failures

The [step drawer](../../../src/overview/Work.jsx) keeps the workflow source, specific job inspector, decisions and dependencies. Its [build lookup](../../../src/overview/WorkspaceBuilds.jsx) reads the workspace history only after a deliberate selection. The [build reader](../../../server/build-routes.js) filters by exact feature ID before limiting. Each view shows at most 50 records, six at first. Each build has its own date, status, steps and recorded cause. Where available, a single current roadmap name helps search. Ambiguous codes and a retained older name have explicit labels. A title or equal attempt number never links a job. The build view has no retry or launch operation.

- [Packaged tests](../../../e2e/monitor-build-evidence.spec.js) found an older record outside the initial 50, differentiated an empty lookup, damaged records and an unavailable file, and kept a separate export out of a search. Closing the build history left both questions intact. An additional real background poll reproduced a silent switch to the next workflow attempt. The fix rejects the changed attempt on return. Opening the task again shows the new attempt. A status change within the same attempt updates normally.
- A separate disposable three-product replay exercised the two recorded build failures in the original first-use scenario. It showed the expected and observed counts on the right attempt, the older storage error and the other product's missing media separately. Selecting the earlier job in the placement case did not inherit a machine from a later one. Inspected 1280, 390 and 320 px layouts. No active workspace data was changed and no build was retried.
- 37 service, projection and history checks, three targeted route checks, 232 Monitor and Overview UI checks in 28 files and the six packaged journeys plus the changed-attempt regression passed. The latter was checked on the real polling interval. Checks overlap earlier runs. Existing build-view component tests also passed with React test scheduling warnings. No installed application claim.

## Read a recorded progress note

[Work control](../../../lib/work-control.js) projects the saved version beside each progress reference. The journal and monitoring response contain no new file text. The [reader](../../../src/overview/ProgressNote.jsx) waits for a request and uses the [project file service](../../../server/project-files.js) in the selected local workspace. The latest progress event on that attempt must identify the exact path and version. Unavailable and changed files are distinguished. A stale assignment, remote session or older record without a version keeps the reference alone.

- 44 service checks including [successive reports using the same path](../../../test/work-control.test.js), 27 interface checks including [scope and missing evidence](../../../test/ui/monitor-progress-note.test.jsx), and five packaged journeys passed. These runs overlap earlier checks. The [note journey](../../../e2e/monitor-progress-note.spec.js) observed no file read until requested. A changed file, a missing file and the restored original produced three different results. The work journal remained identical.
- The December 15 first-use case was replayed in a disposable workspace. The offer, acceptance, time and text were verified against the second attempt, with the earlier attempt separate. The active user's task list and project files were untouched. Checked at 1280, 390 and 320 px. This demonstrates the last recorded update and its author for T09 and T11. It cannot establish a live session, unaided success or installation.

## Switch projects without moving the selection

The [packaged journeys](../../../e2e/monitor-project-switch.spec.js) use two disposable projects with different work called TEST-1. Previously the selected record followed the switch, a project with its own activity lost the panel when the workflow feed belonged elsewhere, and a question could take its task name from the first matching ID in either project.

- Browser Back offers the original project and leaves the active project alone until the user chooses. Reopening restores the seven-day period, expanded record and keyboard focus. Forward, separate tabs, independent last visits and a new landing while away were checked against the local server.
- Monitor and the navigation count only questions and approvals for the selected project. Decisions keeps both sources visible and separates them in the heading. A local name requires a unique match in this project's lanes. A repeated ID cannot open an ambiguous record. Source citations remain available. Answer permissions did not change.
- All four project journeys passed, including the corrected question case. Fourteen related activity, personal count and last-visit journeys passed. The targeted reruns also covered the answer receipt, the roadmap read failure fallback and the mixed question, approval and team review case. Six views were checked at widths of 1280, 390 and 320 pixels. These checks cover the local package. They do not establish installed behavior or a return from a Wiki document.

## Find work by linked feature

The original [packaged case](../../../e2e/monitor-activity.spec.js) found zero records for a feature title even though the roadmap linked two dated work records inside the selected week. Activity used raw records by default and searched only queue text. The other lists used the roadmap title but did not share the same matching rules.

- [One search](../../../src/overview/monitor/workSearch.js) uses the work record and its confirmed link for all three lists. It accepts exact feature IDs and recorded aliases. A conflicting or ambiguous link cannot supply the name. An explicitly recorded code remains searchable. A shared title is shown only when every result points to the same feature.
- A [ready match](../../../test/monitor-identity.test.js) has its own timestamp. A record without any milestones adds no events, does not count as dispatched, and stays out of a search restricted to a particular milestone. Idle typing leaves focus and scroll alone. Enter or the results button moves to the first visible match.
- Nine packaged journeys passed across search, project switching, dated records, replay and return. The [interface checks](../../../test/ui/monitor-window.test.jsx) cover partial reads, unavailable links and a single heading for shared results. A separate private replay at 1280, 390 and 320 pixels verified both browsers against the same time window and independently checked the membership and order of every dated landing. This establishes a queue reading. Release contents and deployment still require separate evidence.

## Save an idea and find it after leaving

- The [Monitor to Research journey](../../../e2e/monitor-idea-return.spec.js) opens the regular navigation on a phone. The same project already has an idea about exports. One new idea survives leaving for Monitor, a browser reset and a server restart. A title fragment in uppercase and the exact ID each find just that record.
- Closing the panel originally left keyboard focus on the page at all three widths. The [panel](../../../src/components/vision/IdeaboxView.jsx) now focuses its close button and returns to the selected idea or the search field if the result is gone. Escape in a comment keeps the editor and the unsent text. The flow records a single submission, two ideas in storage including the original and no promotion or plan.
- The separate [placement journey](../../../e2e/research-placement.spec.js) checks the boundary between a draft and planned work. Cancel keeps the draft. Resuming and explicitly adding the work creates one feature with its links. Both checks use disposable local projects. A restart is not an installation or a first-use observation.

## Follow the dependencies of one feature

- The [Dependencies page](../../../src/overview/Paths.jsx) originally reported no dependencies in a project that had roadmap prerequisites and no execution steps. It now names that scope and opens the roadmap’s Parallel paths. Initiatives and Effort still switch in place. A named path shows its own stages. Other open work remains available via Browse all stages.
- The [real browser check](../../../e2e/monitor-roadmap-paths.spec.js) follows all three edges on a four-item path, excluding another feature with the same code and an unrelated chain. The two independent first-stage items remain visible at narrow widths. Critical only hides a necessary shorter input. Rows retains all recorded prerequisites when the filter is off. Back restores the chosen result and scroll even after expanding a list of 26 matches.
- At 390 px the original diagram needed an additional 127 px of horizontal scrolling. The [compact layout](../../../src/components/roadmap/reader/laneGeometry.js) uses the same nodes and links in a vertical arrangement when the width is constrained and there are at most ten links. Longer diagrams retain panning and the text view. At 1280, 390 and 320 px the packaged browser checks passed, including reload and a return from Rows. Reading issued no project changes. No capacity, scheduling, release or approval state was inferred.

## Compare targets and preview a decision

- A [five-record combined plan](../../../e2e/roadmap-target-comparison.spec.js) counts a shared 20-minute storage task once. Monthly reporting has a 35-minute longest path and 45 minutes of work. Annual reporting lacks a retention estimate. The combined lower bound is 50 minutes. A recording without an estimate omits that field.
- The initial graph called the held input critical without saying it was held. A scoped first-step list could suggest it even when nothing was free. [Parallel paths](../../../src/components/roadmap/reader/ParallelPaths.jsx) now uses the [wave hold calculation](../../../src/components/roadmap/reader/waves.js). The held item and the target waiting for it stay visible. The independent translation task remains in the proposed wave.
- Clearing the storage decision in the preview leaves the annual report waiting for a separate block. The chart still describes the recorded plan. Returning restores both holds. At three packaged widths the browser made no project writes and the five files and portfolio were unchanged. No project permission, actual approval or dispatch rule changed.

## Follow a feature into History

- A task can be recent even when its plan changed months ago. Both the [Portfolio popup and Activity row](../../../e2e/monitor-activity.spec.js) now open the exact feature across all dates. A display name, a suggestion, a duplicate code in two projects or a failed reading cannot grant that shortcut. An existing record search stays on Monitor.
- The [dated project](../../../e2e/monitor-feature-history.spec.js) uses two products with the same feature code, four Git revisions and three changes. Selecting one group and feature leaves a status change and a title change. Selecting December 9 leaves only the latter. The event time and the dates in the title have different meanings.
- A second disposable project recorded a status change on December 7, a date change on December 9 at 16:20 Singapore time and a priority change on December 10. The December 9 receipt moved availability from December 18 to January 8. Its recorded reason was three additional weeks of checks. This establishes the written plan only.
- Back initially put keyboard focus on the document body. The selected change now restores the exact Open button. A narrow view also offers Return to timeline. No roadmap writes or changes to the underlying plan are needed.

## Read repeat failures

- The collapsed lesson led with the observations that motivated the guidance. Comparing subsequent results required opening two texts and finding the groups under each. With one comparable lesson the [new comparison](../../../src/components/cockpit/process/RevisionOutcomes.jsx) appears on load. With several, open the lesson of interest. The chart uses project history only and does not substitute project totals for a lane.
- A [real Stratum fixture](../../../e2e/learning-repeat-failures.spec.js) verifies a small sample, reported use, an empty comparison cell, both offered and other runs, nested return and a failed step. The [matching checks](../../../test/lesson-comparison.test.js) cover mismatched steps, missing versions, overlap, duplicate runs and conflicting counts. The time boundary is the first recorded offer, independent of when someone approved the text.
- In a second disposable exercise, repeat failures occurred on 4 of 8 offered steps in the earlier period and 1 of 9 later, with one unknown later result. The corresponding counts without an offer were 5 of 7 and 3 of 6. Wording was identical. None of 17 offers recorded use. The numbers do not establish a cause.
- The results opened the exact Stratum attempt. Escape returned to its row and then the comparison. At 320 px the older table exceeded the lesson width by 17 px. Its labels now stack with the values. The comparison, original evidence and both dialogs fit at 1280, 390 and 320 px. No proposal, assignment, approval or lesson was changed by the browser.

## Check capacity before a start

- The [fleet reader](../../../server/fleet-routes.js) read three detached Claude jobs and one Codex job from a disposable registry with inert processes. Stratum's scripts counted only the three Claude jobs. Calling those all the available slots had implied a limit across providers. The [seat response](../../../contracts/efforts.schema.json) now carries the reported provider. Missing labels stay unknown.
- With three of three slots in use, the first Claude seat had 62% and 59% left. A hypothetical 30% and 10% share would leave 32% and 49%. The next seat was short by 30 points and the third was stale. The Codex seat had enough quota but no slot evidence. [Capacity checks](../../../test/initiative-availability.test.js) cover the same distinction when jobs exceed the limit.
- With three of four slots used, [the estimate](../../../test/ui/overview-capacity.test.jsx) reported at most one more job. Without the slot reader it reported unconfirmed. The existing launch checks still own admission. No agent, start, release or reservation was requested.
- The 320 px layout left 24 px for a meter with twenty gaps. It now uses 83 px without gaps and places the seat selector on its own line. The 390 px and desktop layouts retain both window readings. The [queue route tests](../../../test/fleet-routes.test.js) finish the writer's follow-up inline so it cannot race removal of its temporary home.

## What a decision affects

- The [same roadmap reading](../../../src/components/roadmap/reader/useHistory.js) supplied two confirmed inputs to Release notes. Monitor initially showed a hold and its question without identifying the shared target. The compact line beside the question and the [hold detail](../../../src/overview/monitor/RecordImpact.jsx) now use the dependencies from that reading.
- The [dependency checks](../../../test/monitor-dependents.test.js) use the existing path scheduler. A disputed edge, unavailable input, cycle, ambiguous code, related item or common release label cannot establish a direct dependency. The [question checks](../../../test/ui/monitor-attention.test.jsx) also withhold the summary on an uncertain match or failed reading. Absence of a link does not mean all work is clear.
- In a disposable project, one pending question concerned the account move. The search repair was a separate team issue. The Release notes diagram showed both inputs. It excluded the other product’s features with the same codes. The question stayed open. No approval, plan edit or start was required.
- The [browser checks](../../../e2e/monitor-dependency-impact.spec.js) open the diagram and return to the same target, filter and period on desktop and phone. An additional five-target case first lost keyboard focus when the list collapsed. Back now opens the list containing the chosen target.

## Which rule applies

- An approved record could still read as open. [Decisions history](../../../src/overview/DecisionEvidence.jsx) now separates approval, applicability and the saved record state. A verified version can apply to one repository after a replacement takes effect in a different one. Current labels require a matching [server reading](../../../server/decision-context.js) for that project, topic, repository, decision, approval and version. Problems and missing readings suppress those labels.
- In a disposable project a replacement changed the rule in one repository. The exception retained the earlier rule. Changing the files on disk left both approved documents and the original reason intact. A separate tab showed the saved document. Back from the earlier decision returned to the matching result and keyboard focus. The search survived reload in that tab. A new server address retained the repository through the link and started with a fresh search.
- The [scope checks](../../../test/ui/decision-scope-history.test.jsx) cover mismatched evidence. Ten [packaged journeys](../../../e2e/decisions.spec.js) passed, including reply drafts and failures. Local inspection at 1280, 390 and 320 pixels found no horizontal clipping or record writes during browsing. This exercise checked a person reading both versions. Agent behavior needs a separate test.

## Identify the current roadmap screen

- A direct visit to Parallel paths showed Map as selected. The saved entry names the tool that opened the reader. It can stay the same while the visible content changes. The [reader](../../../src/components/roadmap/reader/readerPlace.js) now reports the visible screen to the [header](../../../src/overview/RoomFrame.jsx) and [menu](../../../src/overview/Navigation.jsx). A detail page names the screen and retains all three shortcuts. Returning to the original tool works even when it is already mounted.
- The [suite navigation checks](../../../e2e/suite-navigation.spec.js) cover a trip from Map to the dependency graph and records, History from two entries, Back, Forward and Product planning. Existing map zoom, position, old addresses and project switch checks passed.
- The [Monitor path checks](../../../e2e/monitor-roadmap-paths.spec.js) exercise desktop and both phone widths. At 390 pixels the user could switch from rows to a diagram while the first stage sat partly below the fold. [Parallel paths](../../../src/components/roadmap/reader/ParallelPaths.jsx) now brings the first stage into view when clipped, preserving the saved position on a return visit. A selected target survived Map and Back.

## Return from a build document

- The [Monitor shortcut](../../../src/overview/Overview.jsx) initially failed the [direct search check](../../../e2e/monitor-build-evidence.spec.js). Build history was reachable from a workflow step even when the desired build had no connection to that step. Both entries now open the existing workspace search. One shows a return to the original step. The build result and the associated roadmap status have separate labels. Stale, disputed and ambiguous associations supply no current status.
- [Build messages](../../../src/overview/BuildDocument.jsx) recognize a quoted title following “see”, “read” or “refer to”. The chosen title goes through the existing project-scoped Wiki search. One complete result with that exact title opens its current text. A choice uses the returned document ID and checks the workspace, path and title again. The [component checks](../../../test/ui/monitor-build-documents.test.jsx) cover duplicate names, partial results, changed identity, ordinary quotes and workspace changes. A title supplies no proof of the document version used by the build.
- Local acceptance used the packaged app, a disposable project and five dated Markdown files in an isolated Wiki with MongoDB. Search found the earlier 90-day guidance and the replacement applying from October 1. Both documents name the other. Reload reopened the replacement. No production settings changed.
- A separate visit started from Monitor and found the Studio video export. Its render attempt failed while the roadmap feature was blocked. Opening the named guide showed how to restore a missing sound file. The first Escape after a search originally cleared the field. Escape, Close and Back to build now return to the filtered result, expanded steps and original keyboard focus. The same visit exercised two search results and an empty search. No writes to build history, run or queue. Checked widths of 1280, 390 and 320 pixels. This is a scripted check in an isolated project.

## Read a release from Monitor

- [Releases](../../../src/overview/ReleaseLookup.jsx) opens in place. Its package request is local and runs on demand. A product selection narrows only roadmap changes. Major and minor filters include their patches. An exact patch excludes a tag naming only the minor series.
- The [reader](../../../lib/roadmap-reader/snapshot.js) returns only [version labels](../../../lib/release-label.js) from matched, readable records after calculating the revision. The file hash already covers the label. A before and after comparison on 505 records kept the revision unchanged. The same input now exposed 13 tagged entries. Neither nearby rows nor version numbers in feature descriptions establish membership.
- [Packaged acceptance](../../../e2e/monitor-releases.spec.js) checked two packages with the same version and commit. Only one was in use. Both projects had a change on the next minor line. Selecting the other product left its status separate. No project write occurred. Escape preserved the page and returned focus at phone width.
- A dated example compared two completed changes in a patch group with three entries on the next minor line. The latter had one complete, one in progress and one planned. No package for the minor line appeared. The exact changes in the patch remain unproved because the package receipt has no item list. No deployment or release action was exercised.

## Inspect historical agent jobs

- The [packaged job history check](../../../e2e/monitor-job-history.spec.js) opened a feature with no Compose builds. Three attempts from 35 days earlier were available from the separate workspace activity reader. Selecting a job fetched its checkout records only for that unit and launch mark. The two ended jobs had different agents, sessions, durations and checkouts. One had no machine reading. The third had an old running observation, with no live confirmation.
- At 320 pixels the first walkthrough exposed a checkout created after the attempt's recorded finish. The [server check](../../../test/task-execution.test.js) reproduced both a later creation and path reuse. The [reader](../../../server/attempt-checkouts.js) now keeps late cleanup of the original folder and excludes subsequent creations and their removals. An initial revision does not prove the version built or tested.
- The [inspector](../../../src/overview/AgentJobs.jsx) keeps the selected start and query across refresh. Removing its evidence left the other attempts closed. Escape restored the build search and opener. Verified the scoped data and layout at 1280, 390 and 320 pixels in a disposable project. No start, retry or write came from the page.

## Review a build from its roadmap record

- Workflow 051 originally took six clicks to request review, plus two scrolls and optional typing. In the [packaged exercise](../../../e2e/monitor-feature-review.spec.js), an already visible desktop record took four actions from Monitor. Choose Roadmap, List, the feature and Review build. A narrow screen adds opening Navigation. Search, checking the result and confirmation are separate. Tracker still handles custom input.
- The first visit to List opened Tracker unless a map selection had already set the workspace in the address. [Navigation](../../../lib/url-state.js) now respects a fresh map while keeping plain Tracker links and classic tools separate. The current record has a stripe even when the pointer is over a neighbor.
- The [preview](../../../lib/build-plan-preview.js) quotes the introduction under the heading from the same text whose hash goes into the source revision. A [held start](../../../server/build-routes.js) carries the current prerequisite IDs. Opening an exact match returns through Back to the same review button. The [copy summary](../../../src/components/build/StartCopy.jsx) keeps the branch, revision and uncommitted changes visible. The longer explanation opens on demand.
- With EXPORT-1 in two projects, the control panel opened the correct record but the header and sub-app selection lost the project. The [shell](../../../src/App.jsx) retains the qualified ID when the short one is ambiguous. Both options returned to the same search, control and ID. A portfolio record never opened a local build review.
- Local Chrome checks at 1280, 390 and 320 pixels used separate Git projects, real reads and no launch requests. [Loopback tests](../../../test/ui/single-start-evidence.test.jsx) covered an unanswered request, a workspace switch and a changed blueprint. Only the stale confirmation reached the service, which refused it. No worker ran. This does not establish a live start, merge or recovery.

## Inspect a failure and review the same attempt

- The existing workflow 059 reached the retry preview through Delivery, Builds, Attempt details and Retry. For a failure already visible in the first reading, the [Monitor path](../../../src/overview/WorkspaceBuilds.jsx) takes two actions to see what would repeat. Choose Find a build, then What would run again? Inspecting costs is optional. Review in Builds is a third action. Starting still requires a separate confirmation.
- [New history](../../../lib/build-history.js) preserves labelled prices, combined token counts and positive retry and violation counts per occurrence. [Cost checks](../../../test/build-cost-owner.test.js) cover a recorded zero and mixed prices. The [compact projection](../../../test/build-history.test.js) excludes raw findings. The recorded run total remains independent. Nothing was backfilled. This extends workflow 060 to completed attempts without changing the live step inspector.
- The [packaged checks](../../../e2e/monitor-build-diagnosis.spec.js) read a three-step workflow through the server and local engine. They cover a missing workflow, unknown previous results, a superseding success hidden by search, damaged records and an exact feature beyond the first 50. An uncommitted project held confirmation. A project with a first commit enabled it. Cancel returned to the selected build. Back restored the query, preview and keyboard focus at 1280, 390 and 320 pixels. No start request was sent from the browser.
- [Engine checks](../../../test/build-retry-preview.test.js) exercise continuation after a lost agent, the end of a run, a join and a changed answer on isolated data. The browser exercise stops at review. A supervised retry on an installed package remains separate.

## Cost limits on the reviewed attempt

The [budget response](../../../server/budget-routes.js) follows the selected feature when another build starts. The [meter](../../../src/components/vision/BudgetProgress.jsx) distinguishes a measured amount, a lower bound and an unknown price. A limit change requires the reviewed attempt and the current ledger revision. It does not restart a paused build.

The isolated [service checks](../../../test/feature-budget-routes.test.js) covered an intervening edit, a different run, a neighboring feature, a stop and reopening the project. Three [packaged Chrome journeys](../../../e2e/feature-budget.spec.js) passed. Changing the limit while paused left the build paused. A changed run refused continuation. An unpriced call stayed unknown at 320 pixels. After a lost reply and an edit, reload restored the original pending request. Stopping the lookup restored the action without dispatching it. The fixture held a claim throughout. The installed app has not been checked for this increment.

## Recover a lost start response

The first status lookup can reach the server before the original start. When that happens, the [receipt reader](../../../src/lib/startReceipts.js) keeps the matching request pending. Confirmed refusals and endings can settle the lookup. The explicit stop choice explains the risk of starting twice. It does not cancel the request.

[Seventeen loopback checks](../../../test/ui/single-start-evidence.test.jsx) and [29 receipt checks](../../../test/ui/start-receipts.test.jsx) passed on the combined source. The delayed request reached a disposable project once and was refused after its plan changed. An early missing receipt, another project and an older reply did not clear the pending request. No worker ran. Installed recovery and a live continuation remain separate checks.

## Dependency evidence after a hypothetical decision

An [approval may precede its tracker item](../../../server/vision-routes.js). An isolated workspace with two such approvals, one pending and one answered, reproduced an incorrect warning. [Planning](../../../src/components/roadmap/reader/useOpenDecisions.js) now counts the pending one once and ignores the resolved one. A non-string identifier other than null still makes the reading partial. Thirty [component cases](../../../test/ui/roadmap-decision-scenario.test.jsx) and the [three packaged sizes](../../../e2e/planning-comparison.spec.js) passed with the missing prerequisite still visible and no project changes.

A preview showed no remaining decision holds even when an outside prerequisite was missing. It also offered to remove work while an owner source was unavailable. The [comparison](../../../src/components/roadmap/reader/DecisionScenario.jsx) now checks the same dependency ordering as Parallel paths. It names missing IDs and keeps usable decisions from a [partial reading](../../../src/components/roadmap/reader/useOpenDecisions.js). An absent configuration with no warnings and an invalid configured source have different meanings.

- 26 decision scenarios and 12 path comparisons passed. A missing estimate alone did not block an otherwise clear path.
- Six local Chrome journeys passed at 1280, 390 and 320 pixels. The [portfolio test](../../../e2e/roadmap-target-comparison.spec.js) verifies a readable empty queue before comparing a known release hold with a second independent blocker. The [missing prerequisite test](../../../e2e/planning-comparison.spec.js) covers unavailable owner questions, an invalid initiative file, recovery after reload, and returning from dated history. The fixture files and queue stayed unchanged by the browser.
- These checks verify the recorded outcomes in isolated workspaces. They do not measure first use or exercise a live launch.

## Compare a week of work with the queue today

Day used to group earlier activity under Moving, even for work that later landed. The [weekly summary](../../../src/components/cockpit/ops/looks/DayCounts.jsx) now distinguishes appearances on a day from distinct units, identified by lane and ID. Today’s moving and stuck counts use the currently open rows outside the quiet group. Earlier days keep their recorded activity and show that the past queue is unknown.

On the same synthetic week the two readers found two landings. Day showed six daily rows for four units with one moving today. The [checks](../../../test/ui/day-history-counts.test.jsx) also cover repeated module names in different projects. This fixture does not establish the current queue in an installed workspace.

## Human stops in Handoffs

An accepted assignment can still have an active stop. [Monitor](../../../src/overview/Handoffs.jsx) leads with the human stop and keeps the acceptance, open tool refusals and outstanding execution evidence visible. The [reader](../../../lib/work-control.js) checks current targets and unresolved attempts against the workspace journal. The [response](../../../server/work-control-routes.js) adds only counts, with a next action. It leaves dispatch and clearing authority unchanged.

Thirteen Handoffs checks and five controller checks passed, including a real loopback read after restart. A stop on a sibling lane did not block the target. Clearing one stop left the other evidence visible. These checks did not run a live job.

The [cross-assignment check](../../../test/work-handoff-claims.test.js) reproduces a narrower problem. A controller stopped after recording a merge claim and before the push. When a separate executor receipt canceled the assignment, the next accepted assignment suggested starting even though the original claim was still open. The reader now keeps that result visible across retirement, replacement and timeout. Only a result for the original claim settles it. Current tool refusals and matching human stops remain independent. The test uses a real local Stratum evaluator and disposable Git repositories, with the test clock advanced past the push timeout.

A local packaged browser check read the same two revisions from the workspace API. At 1280, 390 and 320 pixels the handoff showed both acceptance and the unresolved result. Keyboard dismissal returned focus. Reading the handoff did not change the journal. The isolated checks did not activate a launcher, merge code or change any installed app.

## Deferred cost limit gap

On January 1, 2027 the owner deferred changing the edit rules for [P79 and flow 122](../COMP-V21-2/plan.md). Changing or removing a cost limit still relies on the readable build records. If a record cannot be read, Compose can mistake an unidentified run for no run.

Reproduce in a disposable project with a known feature, no active build and a new budget ledger. Read the budget and retain its null attempt and revision 0. Write incomplete JSON to the disposable project's `.compose/data/active-build.json`. Read the budget again and submit a limit of 7 with that original attempt and revision. The second read still returned a null attempt. The service accepted the change with HTTP 200 and advanced the revision to 1. The run was never identified. The fixture was removed. This observation covers the limit edit only.

This gap is distinct from recovery of a continuation. Changing the amount cannot settle a [pending request](../../../src/lib/startReceipts.js). After a missing response, the [budget panel](../../../src/components/vision/BudgetPanel.jsx) uses that same request to hold the action across limit edits and reopening. Stopping the lookup does not cancel the original run.

## Saved build review

[Flows 119 and 120](../COMP-V21-2/plan.md) were checked with a local production build and disposable Git projects. The [browser exercise](../../../e2e/saved-build-review.spec.js) moved the destination after inspection. The first merge was refused, and the second preserved both edits. On restart the delivery commit matched the receiving branch, the test decision was `passed` and the linked item was complete. A separate run stopped a wait for a test slot from the 320-pixel dialog and kept the changes for later. The discard exercise preserved a subsequent edit and a sibling, rejected an active claim and recovered the removal receipt.

[Merge checks](../../../e2e/merge-tests.spec.js) covered one revision approved without tests, a project with no tests and a real failure that still blocked the merge. A development browser without write access showed the pairing link back to Build history. The [longer flow](../../../scripts/flows/build-copies.mjs) uses the actual server for both actions. Its first setup lacked a test command and correctly stopped. After adding a file test, the compact start explanation required opening the details. The focused rerun verified both the visible summary and the full warning.

[Inspection limits](../../private-builds.md) still apply. Ignored files are outside the review, and nested repositories are checked by file metadata. The receipt lock coordinates Compose actions. It cannot prevent an external editor writing after the last check. Recheck the installed app separately.
