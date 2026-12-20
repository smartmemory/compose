# Compose visual review · 17 December 2026

[Shared navigation](../COMP-OVERVIEW-2/plan.md) · [UX direction](design.md) · [117 interactions](flows.md) · [Acceptance plan](plan.md)

**Accept the shared navigation design at `2301d2970b14a4dc138e8bb38dd56700dc06f2fa`.** The persistent frame makes rooms discoverable, reserves space for the work and keeps a way back on a phone. This verdict covers the frame only. The room redesigns, product checks below, merge and release remain separate.

## Navigation decisions

- **N7 and N8** · Keep a requested tool visible when unavailable. Both `?view=docs` and `?view=wiki` should resolve to Wiki. With Wiki missing, keep the name, explain why and offer Retry and a way back. The old silent fallback to Overview loses the user's destination. Test both addresses with the tool installed and absent.
- **N15** · Clearing a feature removes its filter but drops keyboard focus to the page body. Move focus to the adjacent selection control or room heading. Tab must continue in that room.
- **Documentation** · When the frame lands, update `docs/cockpit.md` and `docs/e2e-checklist.md` together with the new navigation and saved link examples. The present review applies to the candidate.

## What was checked

Reviewed the candidate captures and measurements for 18 rooms at five combinations of width and theme. Dark at 1440 and 768 px, light at 1440, 390 and 320 px. The frame fit across all 90 cases. The build team's return journeys showed feature continuity, row focus, filters and scroll restored on Back, plus isolation during delayed workspace switches. The narrow room contents need further work.

- [Roadmap](../COMP-ROOM-ROADMAP/plan.md) · At 390 px Status overlaps Title. Stack secondary details on the row and retain access to the graph, list, filters and selected item.
- [Learning](../COMP-ROOM-LEARNING/plan.md) · At 320 and 390 px the Process trend cards clip and the flow is hard to read. Stack the cards. Give the weighted flow a pannable area, keyboard access to sources and an equivalent table. Keep trends, denominators, freshness and derived values.
- [Ideas](../COMP-ROOM-IDEAS/plan.md) · On narrow screens let a person read one full column and move between columns without losing the selected idea.

Built the packaged candidate separately and exercised it in Chrome on loopback with confined writes, temporary state, example records and locally installed tools. No live work, approvals or provider requests were submitted. Targeted checks passed in 17 UI test files (167 tests) and 59 Node tests. React and bundle size warnings remain. Full release testing, assistive technology and real device coverage remain open.

## Ten product checks

Each row records partial evidence and the remaining test. The [interaction register](flows.md) keeps these ten open.

| ID | Observed on the candidate | Still needed |
| --- | --- | --- |
| 015 | First visit showed no history. On return the initial count and drawer showed zero while a follow-up index read included the new landing. A fresh server with the same saved visit mark showed one and the correct row. Escape restored focus. | Label an older count as updating and reconcile the drawer promptly. Retest without restarting the service. |
| 022 | Lanes timeline → lane drawer → lane page → Back showed owner wait, review, unknown time and landing on dated examples. | Reconcile a connected Cadence lane with recorded waits and actual seat capacity. |
| 051 | A locally created item opened Feature and Bug fix choices in Tree. Cancel closed the popover without a start request. | Confirm eligibility, plan holds and a receipt through an authorized execution path. |
| 059 | A saved failure in Build history showed 1m 32s, two steps, a reason and Retry. | Establish what restarts before the user confirms. Follow the new attempt and previous evidence. No retry was launched. |
| 070 | Stratum opened New pipeline and an existing run in the builder from a local trace. | Verify save, launch, failure and return to the same workflow version. |
| 094 | Status showed agent idle, Fleet unknown and missing dependencies in Health. | Compare status against a connected source and check recovery after disconnect. |
| 099 | Build all advertised PLANNED. Confirmation included PARTIAL too. Cancel made no build request. | Show the exact scope, order, holds and external dependencies before confirmation. Match receipts to the reviewed set. |
| 104 | The optional colleague was absent in this installation. | Exercise an installed colleague, access limits, scope changes and return to source. |
| 107 | Interrupt the first Wiki Graph import, reconnect and press Retry. The panel crashes again. Reload restores Graph and then explains the missing access. | Recover the module on Retry or provide a safe reload that preserves context. Exercise outer recovery separately. |
| 115 | A temporary phone browser paired, opened Agents and was revoked. A separate code after 304 seconds returned CodeInvalid with new-code instructions and stayed on Pair. | Explain expiry or invalidity in plain language. Check physical device reconnect after revocation and re-pairing. |

## Implementation handoff

Prioritize incorrect return counts, failed recovery and misleading launch scope. For 015 leave Day, add a landing two seconds later and return after 123 seconds. Compare the first count with the unit index and the open drawer. The cache can return its previous entry during a refresh (`server/fleet-routes.js:305–310`). The index route omits the stale flag (`server/unit-index-routes.js:62–73`) and the client polls every 120 seconds (`src/lib/useUnitIndex.js:14`). Check that timing before attributing a cause.

In the candidate inspect the lazy graph in `src/components/cockpit/WikiView.jsx` and the panel boundary in `src/App.jsx`. Distinguish a load error from missing document access. Check `src/components/cockpit/buildAllGsdControlState.js` for the selection wording and `src/components/vision/PastBuildsView.jsx` for retry scope. These observations establish behavior on this build. Attribution to a specific change requires a baseline comparison.

## Offline design checks

The local study uses generated data. Browser checks followed 117 paired links to 100 distinct study destinations, exercised 13 entry pages and restored selection after three project graphs. Six journeys cover starting work, evidence, settings, phone, windows and recovery. Separate checks exercised Stratum, Cadence and Wiki embedded and from standalone files, a round trip from Learning through all three tools, and Learning comparisons, trials, rework, feedback and saved views. The study has 107 mapped examples and 10 product checks. These counts describe interaction coverage only.

## Room recovery on December 20

**107 · Failed graph load.** Build Compose with the sibling packages and serve the output on loopback. Start the Wiki API with its sample corpus, graph, search and features queries, a disposable workspace configuration and an ephemeral local token. Open Wiki through the Compose proxy and interrupt the first JavaScript request for the graph entry only. The graph showed a load error. Search remained available. Return to Graph and choose **Reload Compose**. Chrome returned to the same Wiki Graph address and the graph overlay rendered after a successful graph query. Feature and identity reads succeeded. No persistent Wiki configuration or owner documents were used. This closes the failed import case in the earlier review. Reload restores the pane, not an unsaved graph layout.

For the other failure paths, use a disposable development server with a test-only render interruption in Cadence. Leave the room header intact. Clear the interruption, retry the panel, then repeat and switch directly to Stratum. Both paths recovered without reloading. Interrupt the outer application separately, remove the interruption and retry from safe mode. The selected Stratum pane returned. [Panel isolation test](../../../test/ui/panel-recovery.test.jsx) covers a healthy sibling and preserved input. No fault injection is shipped.

**108 · Keyboard navigation.** With a production build and local SmartMemory API, use brackets to move between Board and Chains. Switch to Stratum and type brackets into the run search. Open the 390 px Navigation drawer and press a bracket, then Escape. The pane stayed on Runs and focus returned to Navigation. Switch to Cadence and use browser Back to return to Stratum. The [switcher checks](../../../test/ui/pane-switcher.test.jsx) also cover hidden dialogs, menus, inactive surfaces and typing with an input method. Clearing a feature filter returns focus to the other chip or the room heading.

**Limits.** On the SmartMemory workspace the Wiki probe returned disabled and the saved URL kept Wiki selected with a retry and return path. This is separate from the isolated Wiki check. The compact run list fit at 320, 390, 770 and 1360 px in Compose. Standalone package styling remains independent. The production build still warns about large JavaScript chunks. No production deployment or live workflow submission was part of these checks.

## Overview journeys on December 20

December 20, 2026 · `codex/overview-journeys` from `f1c9234e`. Desktop Chrome used the SmartMemory service locally. The production bundle was also served on a temporary preview port for the held count, citations, step links, exclusions and paired initiative checks. The browser disallowed writes. The journal matched before and after each completed check.

- **003 and 012**. Followed a recorded wave-order step to its successor, verified the reverse prerequisite and returned to the original heading and keyboard focus. All three unplaced references retained their IDs and citations. There were no cross-effort edges in this reading, so [cross-area navigation](../../../test/ui/overview-links.test.jsx) was checked separately. Eight history moments matched descending source timestamps and opened eight source bodies. These are ledger dates, which cannot establish when an event actually occurred.
- **004 and 006**. Held a single initiative reading. The same 33 entries, selected step and timestamp survived Lanes, List, Graph and a reload, followed by a return to live. All three pair summaries matched independently computed unions of 27, 16 and 37 steps. Live intersections were empty. The [overlap check](../../../test/overview-model.test.js) includes a repeated member and counts a shared step once.
- **008 and 009**. The slot reading was out of date. Capacity displayed an unconfirmed result independently of Cadence eligibility. Compared 465 queue records with 288 blocked, 152 launchable and 25 unclassified. Expanded a blocked record and matched all four hold reasons. Its next evaluation was unavailable. The [capacity checks](../../../test/ui/overview-capacity.test.jsx) also cover a zero reading, a source failure, recovery and searching by a secondary hold.
- **011**. Keyboard activation opened the legend with work and fleet times, comparison coverage and missing readings. Escape restored focus. The legend explains that gaps in the recent ledger can include unrecorded work.
- **014**. One effort offered seven steps. Adding a step, clearing scope and restoring the effort restored only its own draft. Removing the step returned the seven offers. Another effort showed reasons for two exclusions. No launch or persistence request was made.

**Open**. The four held efforts matched the Home filter. Flows 001 and 002 still need a common observation across work, decisions and resources and an immutable attempt behind the count. The current scheduler reading supplies no next evaluation time. This check establishes what the user can inspect, leaving scheduler assessment, dispatch authority, and installed behavior open.

## Sub-app handoffs on December 20

December 20, 2026 · Compose `codex/subapp-handoffs` from `857ef764`, local linked packages. Chrome read the local SmartMemory services. No writes or approval requests were sent. The journal stayed unchanged.

- **069**. Stratum returned 20 waiting gates. An unmatched step on a selected run showed the scoped fallback with the requested step and only one matching run in the results. [Selection checks](../../../test/notify-attention-fu2.test.js) reject missing, repeated, superseded and disconnected records. The app also requires a published row in the same project. [Drawer checks](../../../test/ui/gates-in-drawer-r1.test.jsx) cover focus. No live decision was made.
- **071**. From 836 Cadence units the room opened the requested lane and unit, including all four reported hold reasons. The same ID requested in a different lane showed absent. The evidence is what Cadence recorded for that lane, independent of whether a blocking dependency has since cleared.
- **073**. The 200 returned diary rows matched the source order and event kinds. Expanded the newest and oldest timestamps, checked a family filter against the response and returned to Live. The source marked this page capped. It cannot establish a complete event history.
- **109**. [Host selection checks](../../../test/ui/subapp-host.test.jsx) exercised feature, lane and unit scope, clear, restore and changed selection. Stratum kept keyboard focus on the same control through both transitions. [Workspace tests](../../../test/ui/subapp-host-workspace.test.jsx) checked isolation on switch. Wiki coverage here is the adapter fixture only. The service remains deferred.
- **074 remains open**. All 310 live lane rows matched the source, 308 matched the quiet filter and none carried a job. No stale progress example was present. A recorded work state alone cannot establish that a process is running.

## Cadence Live on December 20

**074 and CL** · Cadence `aae6394` and Compose `588303ab`. The previous 310-row reading verified quiet filtering, with no job to inspect. For a positive and a stale case the Cadence HTTP handler read two isolated queue records, a dated gate event, a job registry, real process starts and log mtimes. With the observation clock advanced 40 minutes, Chrome displayed a one-minute write as running and a 39-minute write as quiet. Only the unit with a recorded gate had a milestone. Both the built standalone app and the Compose room opened and closed event details at 1360, 390 and 320 px. No API writes, browser errors or journal changes.

The source tests cover duplicate units across lanes, conflicting paths, competing jobs, activity before launch, future times, a milestone outside the visible tail and missing process proof. Cadence keeps the older file timestamp for compatibility. Process identity, evidence of a write and a recorded gate or delivery event have separate fields. This is a local integration check. Production deployment and independent release acceptance remain open.

## Day and status on December 20

Compose `codex/monitor-context` from `1ea5a440`. Chrome used local SmartMemory Fleet, health, seats, usage, lane and process sources. No repair, session launch, API mutation or journal change. The observations below establish local integration only.

- **023**. At 1360, 390 and 320 px, opened seat and spend cards with Enter, followed both links to Usage, checked the original stamp against the seat response and inspected the quota, absolute reset and spend. Cleared each comparison and used Back to return to Day. The comparison is local to the visit and survives switching usage scopes. [Reading tests](../../../test/ui/day-reading.test.jsx) include changing the underlying seat.
- **024**. From the lane timeline and phone list opened lane 2.0. All five figures matched the December 20 daily row among 30 observations. Checked all three widths, including narrow screen captures. The daily reading stays separate from the current totals. When viewing an earlier window the center date is selected. Missing, duplicate and filtered-out readings stay unresolved.
- **094 and HE**. The local health response reported an error. Chrome showed the same warnings, retained the dated last success on a failed refresh, suppressed repair and recovered on reconnection. Escape returned focus, and the explicit close action worked at 390 and 320 px. [Panel checks](../../../test/ui/env-health-panel.test.jsx) include a late response from another workspace.
- The running desktop returned 401 on the agent status request. Verified the access warning separately. A disposable Compose agent service and its actual HTTP proxy answered the positive check in a temporary workspace. Chrome dropped and restored the agent and local Fleet connections independently. Each retained its last successful observation without reporting it as current. The agent service was reachable with no active session. This does not verify a running production job or an authorized production session. [Phone checks](../../../test/ui/session-recovery.test.jsx) also preserve an unsent draft and suppress sends while the session is unknown.

## Lane and session identity on December 20

Compose `codex/lane-sessions` from `2e71b3d7` · local Chrome, isolated Compose routes and unmodified SmartMemory sources. Read-only checks, no change to work or approvals.

- **077 and OP**. The index listed 16 lanes. In 2.0 the first 20 landed rows matched the response, with 82 of 93 landed and two builder notes. Cadence showed 45 of 45 landed with no notes. Returning to 2.0 restored the right rows and notices. The graph and list use the same recorded titles. The plan and stamp times are separate. A missing saved lane and a wrong-lane response both fail visibly.
- With all 93 nodes enabled, narrowing the canvas from 1129 to 331 px used to put every node outside the viewport. After the fix Chrome measured all 93 centers inside the canvas at 390 and 320 px screen widths. Zoom and center survived manual navigation and resizing. Fit and full-screen return restored the graph. [Ops checks](../../../test/ui/ops-view.test.jsx) include full titles, missing references and keyboard-accessible prerequisites.
- **079**. The live SmartMemory workspace reported 2,362 items and zero sessions. An isolated session manager produced one bound session and one unbound history row. In Chrome the actual Sessions component selected the recorded ID among two same-code items with Enter, showed the ID in details and refused the link after a disconnect or deletion. [Session tests](../../../test/session-binding.test.js) verified the ID in current and completed records. [Link checks](../../../test/ui/session-feature.test.js) cover conflicting aliases, missing IDs, exact legacy matches and ambiguity. No populated live session, deployment or full attempt lineage is claimed.

## Local services on December 20

Local Compose `13a54323`, Cadence `aae6394`, ports 4001, 4002 and 5195. The earlier API and agent ran from the same checkout with different startup times. The first browser check found agent status 401, missing plan notes and zero contact fields among 310 Cadence rows. After confirming the three local processes, no active build or agent work and the same workspace, restarted the three services together. Use the same per-launch configuration for the API and agent. Keep the running UI matched to its API. Never copy credentials into a receipt.

- **AS**. The browser read HTTP 200, idle from the interactive session status and HTTP 200 with a connected event stream. Closed the read-only stream. This supersedes the earlier access failure on this machine. No prompt, job, repair or approval was submitted.
- **AV and CV**. Both Stratum and Cadence availability endpoints returned true. The running Ops API returned the plan notices. Cadence Live had separate contact fields on 310 of 310 rows. The sessions source still warned about an unknown context reading. The remaining partial-source checks stay open. Wiki activation remains deferred.
- This is a local service read-back. It does not certify the installed release, a remote device or a production run. Local execution trace `3f40fb32-7ef3-4d7b-ae97-6ea5d9a1481d` completed the three checks.

## Unit files on December 20

**027 and UF** · Compose `codex/unit-evidence` from `13a54323`. A separate local HTTP instance read the real SmartMemory unit folders. Chrome exercised the actual record component at 1360 and 320 px. COMP-OVERVIEW-1 listed 17 files and TEARDOWN-CORE-RED-BOARD-1 listed five. Brief and report requests carried the matching file digest in both cases. The viewer started at the top, then returned focus and scroll to the file control. Changing a temporary brief after listing it produced a conflict without the replacement text. Explicit refresh allowed the new version.

The [route checks](../../../test/unit-record.test.js) changed a byte after the 256 KiB preview and checked missing, denied, binary and truncated results. A review link requires the current project, unit ID, exact locator and whole-file digest. The first 200 legacy job records sampled had file paths but no corresponding artifact digest. These files show their observed revision and no verified attempt link. Historical file recovery and complete execution lineage remain outside this check.

## Fleet and Board on December 20

**075 and 078** · Compose `codex/fleet-evidence` from `3f5c3441`, Cadence `b901d85` and `76974b6`. With the local SmartMemory workspace, Chrome opened the Fleet pane, read six launch gates, compared five seats, filtered sessions by a selected seat and inspected a session with zero matching jobs. A ready unit opened on its own Board lane. The filed brief matched the source file by SHA-256. The detail had equal scroll and client widths at 1360 and 320 pixels. The browser made no writes. A refused seat refresh at 320 pixels retained the reading, labeled it unverified and withheld the recommendation. Eligibility and quota do not prove a free slot.

Back from Board restored Fleet with the selected session and capacity comparison. The reverse trip originally lost the unit because the seat link dismissed it on mouse down. After the Cadence correction in `76974b6`, Back from a seat restored the same unit. [Room checks](../../../test/ui/comp-ui-links.test.jsx) cover question, session and job selection, clear, unavailable seats and workspace boundaries. Cadence's standalone shell and shared panels passed 371 tests with 12 conditional skips, then 86 focused checks and 24 link checks on the final change. Compose passed 44 link and history checks. One session feed had a partial source error. A selected session without matching jobs is not a fleet-wide zero. No claim about live job assignment or approval follows from these reads.

## Dispatch costs on December 20

**080, 081 and UD** · Compose `codex/dispatch-coverage` from `701ac469`. A local HTTP server used the installed Compose and SmartMemory workspace roots in separate reads. Chrome showed a missing ledger for SmartMemory. Compose had 78 dispatches across 10 days and 64 groups. All 70 priced dispatches reconciled with the raw ledger (about $64.51). Eight were unpriced. No historical row supplied a seat or session ID. No portion can be assigned to a particular chat. The browser matched 28 dispatches for a selected day and model, showed the seat remainder alongside five real quota readings and distinguished a failed quota request. At 1360 and 320 pixels the breakdown and Usage view fit the available width. No writes.

[Route checks](../../../test/usage-stats.test.js) exercise inclusive start, exclusive end, torn rows, missing file, measured zero, estimated and unknown costs and two attempts. [UI checks](../../../test/ui/usage-view.test.jsx) cover absent and duplicate account matches. The [dispatch writer](../../../lib/stratum-mcp-client.js) accepts explicit seat and session IDs. Historical data remains unchanged. Automatic identity delivery from every provider and matching to the external operations feed remain open under UA. The unmatched amount is the dispatch subtotal that lacks a unique matching seat. Fleet-wide totals include other work and use different time windows.

## Fleet warnings and owner questions on December 20

**092, 095, OA and NS** · Compose `codex/fleet-alerts` from `951267cc`. Chrome followed both source warnings through the actual Fleet route with the repository’s fixture readers. Space opened disk space at 1360 pixels and session context at 320. The threshold and corresponding reading appeared. Escape returned focus to the original control. Opening an ask at 320 left it pending. Tests distinguished acknowledgement, local clear, restore, answers and the first answer winning a conflict.

At 390 pixels, Chrome opened a disposable queue through the real API. Replacing the question under the same ID and retaining both choice keys caused the old submission to be refused. After refresh, the accepted answer matched the only appended closure. No live answer was submitted. [Route regression](../../../test/fleet-routes.test.js) uses the installed writer with a scratch queue, explicit outbox and notification paths. It also exercises the trailing decimal in the version and rejects unversioned answers to reused IDs. [UI checks](../../../test/ui/notify-actions.test.jsx) withhold acceptance on a mismatched receipt. 51 initial server checks, 100 interface checks and 42 targeted backend checks after the final guard passed. These sets overlap.

**007 remains open** for a separate work authorization check. A linked unit and an answered request alone cannot establish whether execution can proceed. A new producer must supply the stable question version. A first posting still accepts legacy clients without one.

## Breadth check on December 20

Compose `6830022f` and Cadence `76974b6` in local development. The first pass covers the whole interface before investigating exceptions. Each remaining journey is assigned once in the [current pass](readiness.md). The priority change has no effect on approvals or the evidence required for release.

A read-only Chrome session requested 18 rooms at 1360 pixels against local port 5195. Sixteen captures kept their requested room and fit the viewport. No browser exceptions or writes were observed. Results below describe only the sampled screens. No journey received a checkmark from this sweep.

| Observation | Rooms |
| --- | --- |
| Content or explicit empty state appeared | Day, Project home, Ideas, Pipeline, Build history, Pipeline editor |
| Usage correctly reported the missing SmartMemory dispatch ledger | Usage |
| A loading or availability message was still present at capture | Overview, Sessions, Validate, QA scope, Decisions, Process, Stratum, Journal, Settings |
| Capture exceeded 4.8 seconds | Cadence, Design |

**Second pass** · Treat the two capture timeouts and the delayed local API as one initial check. After the sweep, direct read requests to port 4001 exceeded five seconds. The proxy had several clients. Causation is unverified. Recheck one client and one room before attempting another batch. Preserve the previous successful isolated Cadence checks. A screen that was still loading needs a completed response before acceptance.

## Project switching and search

December 20, Compose branch `codex/project-continuity` from `f98de9d6`. Chrome ran the app against the production server entry point on disposable ports with a temporary home, separate project stores and no agent launches. The additional local check used the running API read-only. These checks cover the UI journeys and the two read contracts below. Release acceptance remains open.

- **031** · Give Atlas and Beacon the same item ID and feature code with different titles. Search, switch by path, search again and switch back. Each result belonged to the current project. The [shell test](../../../test/ui/projects-tab.test.jsx) covers refusal, a switch still awaiting records, clearing old focus, and a late snapshot containing the same item ID. The new project’s results returned when its own snapshot arrived.
- **035** · Use distinct feature codes for the two modules of Field Lab. Project home opened two items. The shipping lane selected Beacon’s one item while Atlas remained the working project. Whole project restored both. Explicitly choosing the Beacon module, then Atlas, switched the working project and cleared the graph focus. An earlier check with a shared feature code displayed one item under the [collision rule](../../../server/project-graph.js). A merged graph count cannot establish how many stores contain a record.
- **091** · Search grouped project items and all-lane units separately. At 1360 and 390 px the running API returned ten visible choices across those groups. The input kept keyboard focus and the dialog fit horizontally. Escape closed it. No writes, page errors or journal changes. [Search checks](../../../test/ui/command-palette-default.test.jsx) also exercise an effort still published for the previous workspace and pending gates.
- **096** · In Atlas choose New, Item, type a title and press Enter on Decision. No request until Create. One POST returned 201 with the Atlas workspace header on the request. Opened the saved decision, reloaded, found it with global search and opened it with Enter. Its returned ID and title occurred once on disk in Atlas and zero times in Beacon. [Draft checks](../../../test/ui/empty-state-cta.test.jsx) cover switching away and returning. The separate scaffold path was left alone.
- **PJ and PCU** · The project catalog retained Field Lab and both modules across the switch. Independent project and workspace reads returned the active name, root and ID before and after. [Model](../../../test/project-model.test.js) and [roots](../../../test/fleet-roots-routes.test.js) checks passed all 20 cases, including lane-to-module resolution.

**Open evidence.** PSW needs a server generation, PG a common graph revision, and IT3 and IC a recoverable creation receipt after response loss. For 029, the live home was still empty at the observation point and the isolated home lacked a real review revision. For 103, [agent dispatch and result](../../../server/agent-spawn.js) identify sender and recipient, and the [relay feed](../../../src/components/vision/shared/AgentRelayFeed.jsx) filters by agent. Neither establishes the work attempt for a matching error. Recheck with recorded work and attempt identifiers. No agent was launched to manufacture evidence.

## Template review and execution controls

December 20, Compose branch `codex/template-review` from `58346f24`. Tests ran with disposable stores, including a copy of SmartMemory’s Quick Feature Build. No live draft, approval, workflow, workspace data or job was changed.

- **055, PT, DR1 and DR2** · The [catalog and draft routes](../../../server/pipeline-routes.js) read ordinary YAML metadata and the leading comment block used by nine shipped templates. In Chrome the isolated server returned nine. Feature Build reported the declared entry’s 24 steps starting at explore_design. The static header said 19 and the first helper had one. Expanded a step, inspected the full YAML, reloaded and recovered the draft. The UI submits the selected source revision. A changed source, duplicate ID or existing draft prevents a silent replacement. Older API callers may still omit the version. The [route checks](../../../test/pipeline-routes.test.js) compare the steps and original bytes, verify the file and revision on read-back and exercise stale requests.
- **DA1 and DA2** · At 390 px both review controls remained reachable. Rejected Feature Build, opened Bug Fix and approved that copy. The approved file matched the template byte for byte. Two draft creations, one rejection and one approval were the only pipeline writes. The pending draft cleared and no run started. Wrong draft IDs and stale revisions return conflicts. Approval saves a specification. It does not certify the runner or authorize execution.
- **Compatibility** · The SmartMemory copy names its workflow rather than providing a version 1 entry. Chrome displayed 11 main steps and the incompatible engine notice. Rejection sent the displayed revision. The three flows in the Compose build file and the editor YAML pane were visible. The editor still needs the cross-representation and runner checks in 057.
- **Pass two** · 99 targeted UI checks passed across the [gate](../../../test/ui/gates-in-drawer-r3.test.jsx), [launch](../../../test/ui/launch-units-panel.test.jsx), [recovery](../../../test/ui/launch-recovery.test.jsx) and [editor](../../../test/ui/pipeline-editor-store.test.jsx) suites. These include switch refusals and lost-reply handling. They do not establish artifact deltas and current authority (030, 093), a live step’s complete attempt trail (056), runner equivalence (057), or the accepted file revision against the launcher receipt (098). Keep these journeys open.

## Delivery evidence and learning

December 20, Compose branch `codex/delivery-evidence` from `8500b341`. Chrome and the production entry point used a temporary project for each write. The separate checks against the running SmartMemory workspace permitted reads only. The targeted suites passed 51 backend and 56 UI checks.

- **062** · With two changed files, [QA Scope](../../../src/components/vision/QaScopeView.jsx) showed the affected routes, adjacent routes and unmapped files separately. The page distinguishes route suggestions from executed tests. The [feature-switch check](../../../test/ui/qa-scope-view.test.jsx) confirms a failed response replaces the previous result with an error. The compared-revisions contract stays open.
- **090, JR** · An empty project without a journal index refused the first note. Keep that case for setup and recovery. In an initialized project with a dated changelog and journal index, saved a feature note, found the seeded change separately, verified that Changelog had no note or write action, and reloaded to retrieve the journal entry. The [route checks](../../../test/journal-routes.test.js) cover the separate source reads and feature filters. Lost-response recovery stays open under JW.
- **102** · Resolved an open question with a reason, reloaded, expanded Resolved loops and found the saved reason. The gate list remained empty. The [history test](../../../test/ui/open-loops-panel.test.jsx) also checks the recorded time and changing the selected feature. Resolution versioning and discussion references remain open.
- **Second pass** · SmartMemory displayed the Flow of work and five trend cards. The [metric checks](../../../test/ui/process-view-u5.test.jsx) exercise recorded counts, unavailable splits, shares and trend history. A link to a measured trial is still unverified (064). Decisions loaded, but the original and superseding lines were not confirmed (063). Validate was loading at 7.5 seconds (061). The remaining investigations need a recorded attempt tied to checks, item-specific failures and actual revision evidence (060, 100, 101).

### Launcher dependency

Checked `smart-memory-ops` commit `c05257813b37` against its remote tracking branch and the as-built report for `OPS-EXECUTOR-BRIEF-DIGEST-1`, lines 35–50. The launcher accepts the digest of the reviewed brief bytes, emits a mark and digest, and can refuse a changed brief. Compose’s [argument hash](../../../lib/launch-scope.js) alone cannot verify those bytes. The ops report flags late admission and test limits. Keep launch activation off. Before resuming 098, bind direct and wave previews to the reviewed bytes and reconcile the returned identity. For 059, 097 and 099, check `OPS-EXECUTOR-REQUEST-ID-1` for repeat submissions and receipt lookup separately. No jobs were started.

## Display and separate windows

December 20, Compose branch `codex/window-checks` from `c9c7fced`. Chrome used an isolated server, project, browser storage and device store. No real phone was enrolled.

- **105** · Changed the font from 13 to 14 and switched to light mode. Both persisted across reload without a pairing request. Choosing Pair phone initialized pairing once. Escape originally left the dialog open. With the shared dialog primitive, Escape dismissed it and returned focus to the persistent header button. The [dialog check](../../../test/ui/pair-device-modal.test.jsx) also covers keyboard focus on open.
- **PA and PDV** · The [route suite](../../../test/auth-routes.test.js) passed 25 tests including initialization, pending state, completing a disposable pairing, device listing, renewal, rejected reuse and revocation. The [mobile checks](../../../test/ui/mobile-pair.test.jsx) passed 19 tests. The invalid-code message now explains how to get a fresh code. Connected expiry, reconnect and revocation on one device remain part of 115.
- **116 and 117** · In one window, opened a missing Markdown file, created the file in the isolated project and used Retry. In another, opened an empty file. The first still showed its heading and the second showed the empty state. Tracker and graph selection and recent-entry removal remain unverified.
- **068, 070, 106, 110 and 114** · The nine targeted UI suites passed 169 checks before the new keyboard regression test. The display and pairing rerun passed 25. These component checks do not prove that the same version, attempt, effective policy, gate or dated totals survive the connected journeys. The second pass lists each missing comparison.

## Design and Cadence recheck

December 20, Compose `6b823d28`, local SmartMemory workspace. The health request returned 200. In a single Chrome client at 1360 × 950, both previously missed screens rendered. Timings below include navigation, a 700 ms settling delay and screenshot capture. The initial timeout affected capture and its cause remains unknown. Neither check issued an API write or changed the journal.

- **053 and 054**. [Design](../../../src/components/vision/DesignView.jsx) took 1.18 seconds. The session read returned 200 and the empty view offered Product Design and Feature Design with an empty document. No conversation was started. A saved session is still needed to compare the draft, decisions, replaced alternatives and supporting research on the same revision.
- **072**. [Cadence](../../../src/components/cockpit/CadenceView.jsx) through Chains took 9.95 seconds. The list matched all 35 returned chains. The selected plan was labeled as a typed table. All 30 step names and dependency levels matched the response. From its nine recorded edges, a separate traversal found one upstream and one downstream step for the focused node. Keyboard focus highlighted those three nodes and dimmed the other 27. Historical replay still needs a plan version, observation time and evidence of which prerequisites had finished at a join. The table alone cannot establish live capacity.

## Second pass results

December 20, 2026. Compose branch `codex/second-pass` from `33617a52`. The revision containing this report includes the changes tested here. Each check below names its boundary. Live deployments and checks requiring an external producer stay open in the [release checklist](readiness.md).

### Second pass monitoring

- **103**. The [agent routes test](../../../test/agent-registry.test.js) deliberately failed a local process start in an absent working directory. The spawn, relay, error, persisted record, completion and HTTP read retained one attempt ID. Stopping an older attempt returned 409. The [client regression](../../../test/ui/agent-attempt.test.jsx) exercised the same agent name with a late completion. Errors with no identified attempt stay separate. Registry and activity suites passed 40 checks.
- The [effort reader](../../../lib/efforts.js) reports a dated, unambiguous recorded step attempt. A historical attempt does not establish what is running. The effort and Overview suites passed 49 checks. Cross-source freshness and actual seat allowances remain open.

### Second pass execution control

- **098**. [Filed unit tests](../../../test/launch-scope.test.js) covered direct and wave arguments, malformed UTF-8, byte order marks, line endings and the accepted brief digest. The test launcher returned evidence to Compose. A missing or different digest left the receipt unconfirmed. Historical receipts remain readable. Launch and recovery suites passed 45 checks.
- The installed ops helper read an unchanged temporary brief and rejected changed bytes. The ops correction at `90550d669cac` supersedes the earlier helper finding in [Launcher dependency](#launcher-dependency). See the ops unit `OPS-EXECUTOR-BRIEF-DIGEST-1/report-fix-r2.md`, lines 15–20. The request ID unit `OPS-EXECUTOR-REQUEST-ID-1` was still ready in the ops queue. No live jobs were launched. Lost responses, duplicate prevention at the producer and partial batch recovery remain open.

### Second pass review and delivery

- **093 and GT1**. The [gate suite](../../../test/gate-routes.test.js) checked the pending list and individual record, a workspace mismatch, a changed artifact and policy, then a fresh decision and read-back. A stale review could not decide the changed gate. The stored version and time matched the receipt. The drawer suites passed 30 checks. Earlier callers can omit the revision. A version of the gate record alone cannot prove the current contents of an external file or the release commit.
- **061**. The [validator](../../../lib/feature-validator.js) now shares one context per project read and yields between batches. On the local read, Compose took 2.32 seconds and SmartMemory 2.39 seconds. The [screen](../../../src/components/vision/ValidateView.jsx) separates failures from an empty result, pages each severity and searches the complete response. Required checks at a particular head still need independent evidence.

### Second pass learning

- **064**. The [history checks](../../../test/ui/lesson-history.test.jsx) exercised the Stratum process and the comparison calculation. [Step success over time](../../../src/components/cockpit/process/OutcomeTrend.jsx) compares equal sized earlier and later groups for one step under one guidance revision. It links the runs and reports missing dates, unknown outcomes and skipped middle results. A tied time boundary does not split observations. Guidance offered does not establish guidance used. The five process measures still need links to recorded trials.

### Second pass independent apps

- **SV2 and 070**. The [spec route checks](../../../test/stratum-spec-routes.test.js) used the built Stratum validator. A fresh read returned the definition with its content revision. Concurrent edits based on that same version returned one success and one conflict. Reopening returned the winning content and revision. Saving the other edit under a new name retained both. Older clients can still omit the version. Returning from a run to its exact saved version remains open.
- **068 and 072**. The [earlier Cadence comparison](#design-and-cadence-recheck) covers the chain list and keyboard trace. Replay at a historical time and matching standalone and embedded branch and join evidence remain open. Wiki activation stayed off.

### Second pass UX and continuity

- **106**. Chrome in a disposable workspace showed a default PRD phase mode of skip alongside a matching step policy of gate. Saving a project override returned 200. Reload showed the override and the step policy. The [settings tests](../../../test/settings-store.test.js) compare the inherited and saved settings. A workflow using a different step key or output can still make a different decision.
- **116 and 117**. Two temporary projects used the same item ID. In Chrome a selected tree item remained current on reload, a different workspace in the URL produced a refusal, and Pipeline, Sessions, Settings and an unsupported view falling back to Graph preserved the item in the URL. Two product graphs held different selections across refresh. Removing one Markdown visit kept the second link and both source files. See [earlier retry and empty-file checks](#display-and-separate-windows).
- **110, 114 and 115**. Reconnect invalidates earlier agent and gate reads. Mobile submissions carry the reviewed version and check the returned decision. The mobile, registry, policy and permission suites exercised component and server behavior. Independent device pairing, reconnect, totals and revocation in the same session still need verification.

### Second pass production acceptance

- The optimized Vite bundle built with a large chunk warning. Chrome loaded it on loopback with the real validation route reading SmartMemory, unrelated API routes unavailable, writes blocked and a lightweight health probe. Validation took 3.13 seconds. The concurrent probe took 0.01 seconds. The response included 1,714 errors, 1,231 warnings and 472 informational records. These describe source records, not a count of product defects. Search found the final record among 3,417 results. Viewport and document widths matched at 1,360 and 390 pixels.
- Nine backend suites covering idea lifecycle, intake, real-use planning, handoff, control, CLI, MCP, lifecycle guards and workflow edits passed 66 checks on the first run. The MCP sibling workspace test failed to discover the second project under the nested temporary root. The same test passed alone with a fresh system temporary directory. Keep this environment difference visible.
- These isolated checks leave the installed production revision, backup and rollback, a real approved launch through delivery, and the follow-up measurement unverified. No customer data was migrated or live authority changed for this check.

### Packaged server and compatibility recheck

December 20, 2026. First push of `6cc983c3` stopped on the existing stale-findings test and a tree scroll exception. The correction keeps nonempty legacy project findings visible with an unconfirmed scope. A missing scope cannot establish a clean result. Tree scrolling uses the selected row inside its own tree and cancels obsolete frames. All 36 checks across the three affected suites passed, followed by four new response identity cases.

Built the corrected UI and served it with the Compose packaged server from an archive of `6cc983c3` and disposable projects. Chrome reached the API health endpoint, restored the selected tracker row, read the inherited matching step mode, opened Sessions and loaded the mobile shell. The separate read-only SmartMemory check returned 3,417 findings in 2.98 seconds. This is local packaged evidence only.

## Completion review and launch evidence

- [x] [Historical completion](../COMP-ROOM-ROADMAP/model.md#record-previously-landed-work) on a disposable enrolled project. The packaged server refused an unauthenticated preview. With a temporary local token, preview left the journal untouched and fit 1360 and 390 pixel widths. Approval wrote one completion and History showed the commit.
- [x] [Durability tests](../../../test/roadmap-durability.test.js) cover named commits in two real Git repositories, empty commits, wrong identity, changed tips, preview-only authority and exact retries through HTTP, MCP and CLI. Verified backup and restore preserve the launch mark and approved brief. Mismatched jobs and brief versions fail validation.
- [x] [Execution checks](../../../test/roadmap-execution.test.js) and [receipt recovery](../../../test/ui/launch-recovery.test.jsx) cover planned people, files, prerequisite states and advisory overlaps. The server recomputes the plan before launch. An isolated queue and Stratum fleet preview rejected a changed brief before any claim or dispatch.
- [ ] Verify request lookup and duplicate prevention for the temporary executor under one designated OS account. The owner approved this limit for the temporary integration. Check every unit, wave, resume and lookup path across workspaces. Confirm that a second account or an unverifiable account cannot dispatch. Keep activation off until the installed version and these checks are verified. A launch receipt alone cannot establish a running attempt. No live launch, historical sweep or host permission change was part of these checks.
