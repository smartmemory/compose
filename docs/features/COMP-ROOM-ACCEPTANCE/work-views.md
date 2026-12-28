# Follow one roadmap item through work

[Backend plan](backend-plan.md) · [Portfolio and activity](activity.md) · [Project model](../COMP-ROOM-ROADMAP/model.md) · [Work controls](../COMP-WORK-CONTROL-1/local-operations.md)

Open **Roadmap → Work**. Choose a project or search across projects. Selecting a feature keeps its qualified ID in the address through Monitoring, Planning and Control. Reload restores the selection. Changing project clears it. **Focus network** opens the same feature in the graph. Existing Map tools, Graph tools and their deep links remain available.

## Work views

- **Monitoring** shows the latest verified attempts by state. Select a column to filter, or include earlier attempts for context. A dash means the reader cannot establish a current count. The coverage summary covers the entire workspace. Check the evidence time before acting. Handoffs have their own reading and can be stale independently.
- **Planning** follows required roadmap links across project boundaries before filtering the resulting stages. A stage is one unfinished prerequisite step deeper than the preceding stage. Blocked paths and unresolved paths have their own columns. Priority orders peers within a stage. Time, available seats, build requirements and approvals remain separate decisions.
- **Control** shows declared requirements, linked work and the next recorded handoff action. A configured participant can preview a filing against the selected feature, check the deliverable and acceptance criteria, then file it unassigned. A separate review request needs the request role and a permitted reviewer. Automatic delivery requires the host's explicit monitor setting. The existing launcher and approval process still govern starts.

- **Readiness & waves** stages the active plan, backlog, all open work or a [grooming selection](enrollment.md#plan-a-selection). Each card opens Control for one feature.
- **Learning** shows verified attempt outcomes and the timing samples used for estimates. Retries and recovered records can overlap the outcome categories. A finished attempt alone cannot prove delivery.

## Review a wave

1. From Planning choose **Preview waves**. Set a parallel limit between 1 and 32. The initial value of three is a planning assumption. Waves follow hard prerequisites, include outside inputs and separate known shared repositories, lanes and units. Review held work separately. Missing assignments can hide conflicts.
2. Compare the proposed limit with free Stratum slots. A slot count cannot establish which seat has quota. Cadence and the launcher still decide whether an author job can start. **Monitor wave** follows the selected feature IDs. Check coverage and timestamps before interpreting an empty result.
3. Open a card to inspect the active plan decision, declared requirements and work links. File work or request a handoff if necessary. To start a locally filed unit, choose **Preview launch**, review the exact unit, model, session, report and destination, then **Approve and launch**. This can spend agent quota. A new preview is required after two minutes or when the approved inputs change.
4. If a response is lost, choose **Check receipts**. A pending receipt blocks another start of the unit, feature or lane. Investigate the original job before any manual recovery. A confirmed refusal allows a fresh preview after the hold clears. An accepted receipt proves launcher acceptance only. Verify the attempt in Monitoring.
5. Check **Learning** for elapsed time from verified ops jobs with a zero exit code. Estimates use the median of at least three timed jobs for the same project and work class. When that sample is too small the card labels the project baseline, also requiring three samples. These estimates never reorder dependencies.

The local server reads launch choices and receipts at `GET /api/roadmap/execution`. Its token-protected `POST` routes under that address are `preview` and `start`. They require the bound workspace, current roadmap revision, project write access and an unambiguous unit link. Start rechecks the launcher inputs and stores a claim under `.compose/data/roadmap-starts` before calling the existing launcher. Preserve this local operational state across restarts. It is separate from the roadmap edit journal.

The original Launch panel uses the same checks and claim ledger. A preview expires after two minutes or when the server restarts. Check the receipt after a lost reply. A changed brief, wave step or link requires a new preview. A mismatched job or session stays pending. A duplicate ID remains unavailable until only one source row remains, even when all copies show the same state.

### Changing the plan

With a feature selected, try changing priority or adding or removing one prerequisite. Compare the current and proposed path lengths. Drafts stay local. Changing graph layout never edits the plan. An enrolled project with a [host write policy](../COMP-ROOM-ROADMAP/model.md#controlled-changes) also offers a server preview. Review the before and after values and rationale, then confirm the exact request. Keep its receipt. Reload to see the new revision in History. Preview undo from the receipt before leaving, or use its request ID with the same service later.

A lost response may follow a successful change. Retry the same request, or inspect History and work status before preparing another. Reload after a revision conflict. Keep the same evidence and approvals when recovering a handoff. Submission to a different project requires a new preview.

## Repeatable checks

1. Inventory product roots and project records. Follow the [migration rehearsal](../COMP-ROOM-ROADMAP/model.md#rehearse-the-entire-roadmap) in a disposable workspace. Save the input revision and exceptions privately. Leave ambiguous project membership unassigned.
2. Verify a cross-project prerequisite with identical feature codes in two projects. Run `node_modules/.bin/playwright test --config e2e/playwright.config.js e2e/roadmap-work.spec.js`. This starts an isolated workspace, server and cockpit. Check selection, reload, project switch, disabled filing and zero roadmap or work mutations.
3. Run `node --test test/roadmap-schedule.test.js test/roadmap-activity.test.js test/roadmap-service.test.js`. Check stale edits, unrelated link preservation, HTTP and MCP retry, rollback, duplicate events, incomplete coverage and cross-project order.
4. In a disposable enrolled project, preview and confirm a priority edit. Check the receipt and History, reverse it, reload and verify the original record. File linked work, then request review with an isolated participant. Leave notification delivery off. Repeat on a read-only source and verify the write actions are unavailable.
5. Check a scoped launch against an independent unit receipt and Stratum run using the [observation contract](observation-contract.json). Complete the step and read again without another launch event. The same attempt should move from requested to ended. A finished step alone cannot establish shipment.

## Local evidence and rollout limits

The December 19 checks exercised editing, undo, history, filing and a review request in isolation. A separate temporary run used the Stratum engine with test job data and confirmed the same attempt before and after step completion. A read-only SmartMemory snapshot showed 1,751 open planning items. Its 14,010 legacy launch events lacked scope. The live reader could not confirm running jobs or free seats from them.

Production enrollment still needs reconciliation of held links and a fresh backup and comparison. Check the actual producer and clock before relying on live activity. Work monitor activation, launcher replacement, the broader Learning walkthrough and deployment have separate acceptance criteria in the [backend plan](backend-plan.md).

## Reconcile queue identities

Open **Readiness & waves → Review duplicate unit IDs**. The first view shows IDs with at least one ready, undispatched row on the host. Compare each lane, recorded state, dispatch or landing evidence and declared roadmap links. Use **All duplicates** and search for a unit, lane or feature to review older records. The counts describe host queues across projects.

A ready row can coexist with a previous dispatch or landing. Verify that record with its queue maintainer before changing anything. Compose retains the evidence and excludes every copy from launch choices. Correct the authoritative queue, then choose **Check again**. A single surviving row must still pass normal approval and launch checks. When a queue cannot be read, Compose cannot rule out another copy and holds new starts. See the [release checklist](readiness.md).

## Seat allowance evidence

Open **Readiness & waves → Seat allowances**. Compare the five-hour and weekly windows for each account. Each reading shows when the source observed it. A reset in the past, a stale flag, an invalid sample time or a sample older than ten minutes prevents the reading from confirming capacity. A report can contain samples of different ages. Legacy windows without a sample time cannot confirm a start. The view preserves disagreement between a poll and a job stream. Source categories replace private log paths. An idle window can lack a reset. A non-idle window with no reset, a negative sample age, a rate limit or a reservation leaves capacity unconfirmed.

The selected width remains editable. The plan uses the smaller of that width and the launcher’s configured concurrency limit. With a missing or invalid configuration the launcher defaults to three. Verify a specific launch separately. A width limit is a ceiling and running claims may occupy places. A fresh launcher decision is still required for the day budget, individual seat limits and reservations.

On December 20 the seat readings branch based on `58299cee` served `GET /api/usage/seats` on a temporary loopback server using the installed usage reader. HTTP 200 returned five distinct account rows with nine timed readings, one window without a reading and one flagged old. Private account names and percentages are omitted here. A Chromium check of the disclosure with those local sources at 1080 and 390 pixels showed nine meters, the missing reading and stale warnings. Keyboard activation worked without horizontal overflow.

Repeat with `node --test test/usage-seats-route.test.js test/efforts.test.js test/initiative-availability.test.js` and the Overview capacity, seats, initiatives and Roadmap quota detail UI tests. Include retirement, uncertainty, conflicting slot bindings, clock skew and unavailable readers. Compare the response against the source at the same observation time. These checks cover the read contract. They do not establish permission or the number of jobs that can run. The current launcher counts running jobs without mapping each free slot to a seat. Keep parallel starts unconfirmed until that mapping is available.

After independent review, a December 20 recheck on the corrections to `7b0db3cf` found a configured cap of 12, five accounts and nine timed windows. Six of ten windows carried warnings in the later sample, including differences between poll and stream. The set changes over time. The isolated tests cover contradictory slot counts, negative ages, missing reset times, independent admission and unknown capacity. Repeat the phone and desktop checks after deployment.

On December 20 the ops maintainer confirmed that the current producer has no common reading for running wave claims, seat distribution and admission before launch. Since the fifth acceptance round the screens show an upper bound: at most as many starts as there are free slots and pieces clear of holds, with the unknown seat of a slot said beside the number. The bound is unknown only when the slots or the holds could not be read. The what-if schedule remains available for future planning. In the isolated checks, a request for 32 with a cap of 12 and zero slots showed zero current places. With an unavailable claim count it could not confirm a positive width. A future snapshot was rejected on both screens. Missing percentages retained their source, warning and observation time.

## Planning factors

From Roadmap → Work → Planning select a feature and expand **Planning factors**. Enter the original estimate and remaining work separately, in whole minutes. An empty field means unknown. A recorded zero is valid. The dependency graph can highlight all chains tied by remaining minutes or by unfinished steps. A completed prerequisite ends a branch. Missing remaining effort on any unfinished branch disables the minutes comparison. Neither measure includes queue time.

Use the calendar to see recorded planning windows, inclusive of both dates. Select a day to see the records in scope and shared people or files. Names are workspace-wide and case insensitive. Files are product-relative, with exact path matching. The proposed waves keep shared resources apart. Dates, risk and release state are advisory. A release marked clear does not authorize an action. Drafts stay on the current page until you preview and approve an edit. Reset restores the recorded inputs. Inspect History to compare the values after approval.

The optional `planningFactors` object on a [feature](../../../contracts/feature-json.schema.json) has version 1. An edit replaces this whole object. Keep unchanged fields, omit unknowns and use null to clear the whole object. Never infer minutes from priority, size or a historical median. Scope and revision checks are shared with [other edits](../../../lib/roadmap-service.js). Approved decisions and prior values use the existing journal.

On December 20 a disposable four-feature workspace exercised the full app in Chrome. Changing remaining work from 30 to 45 minutes changed the longest effort from 120 to 135 minutes while the longest step count stayed at three. A preview made no change. Applying and undoing restored the original bytes. The calendar surfaced four concurrent windows and a shared file and person. At 390 pixels the graph retained its 120-minute selection through reload. [Service checks](../../../test/roadmap-service.test.js) also compared HTTP and MCP previews with CLI approval and replay. The real SmartMemory and Compose read checks found no recorded version 1 remaining times among 1,865 and 213 non-completed records respectively. Both kept effort unknown. Those counts include inactive records. This check did not alter either project or start a job.

In a read-only SmartMemory check, a target and its 18 prerequisites had nine joins and tied paths of six unfinished steps. The graph highlighted ten records. Fourteen lacked verified remaining effort. Opening the last of those fourteen in Planning and returning with Back restored keyboard focus. The 390-pixel view reopened the same path as rows. The journal stayed unchanged. The [path tests](../../../test/roadmap-schedule.test.js) distinguish unresolved history behind completed work from an active dependency gap. The [source checks](../../../test/roadmap-reader.test.js) cover valid and invalid planning factors on a record referenced by a narrative roadmap.

## Held initiative readings

Open Dependencies → Initiatives and choose **Hold reading**. Choose a target, then compare Lanes, Graph and List. **Target and prerequisites only** isolates its subgraph. **Center target** brings it back into view. Select an entry to see source records, file overlaps, people and external gates. Check whether a condition applies to the start or to a later slice. The comparison counts each shared step once. **Return to live** requests current evidence.

The [HTTP route](../../../server/initiative-paths-routes.js) returns an opaque 32-character lowercase hexadecimal ID in `X-Compose-Initiative-Revision` on retained ready answers. Replay with `GET /api/initiative-paths?revision=<id>`. The [JSON contract](../../../contracts/initiative-paths.schema.json) stays the same as the command line. Requests cannot supply a Git ref, repository or path. Invalid queries return 400. Missing, expired and other-workspace readings return 410. The server holds at most 128 readings and 32 MiB total for up to one hour in memory. A restart or eviction ends replay. Oversized responses remain available live. A held link keeps the reading, initiative, target, selected step, graph scope and layout. No automatic substitution of current data occurs.

The December 20 SmartMemory Chrome check exercised a configured target outside its root hierarchy. Previously two external conditions appeared in the details and neither appeared in Graph. Tracing the target's own prerequisites added a recorded dependency. All three tied chains then appeared with the same four nodes in the focused diagram. The 390-pixel check followed Back and reload, opened the target, verified both timing descriptions, restored focus on Escape, checked an expired link and returned to current data. No write requests were made. A source warning about overlapping plans remained visible.

[Replay checks](../../../test/initiative-paths-routes.test.js) change the underlying configuration, compare exact responses and check workspace isolation. [Dependency tests](../../../test/initiative-paths.test.js) cover external targets and ties. [View checks](../../../test/ui/overview-initiatives.test.jsx) exercise the graph filter, capacity suppression and shared selection. This verifies contract IP. Full flow acceptance still needs the wider roadmap, planning factors and shortlist to use consistent evidence across their different sources.

On December 20 a second pass against candidate `ef89ced4` checked SmartMemory with a light theme and the keyboard. All three initiative pairs were present. Lanes, List and the accessible graph rows exposed the same 33 step labels, including dependency, file and people evidence. Full screen and the drawer returned focus on Escape. Dark mode at 390 pixels showed the four-card focused graph without horizontal overflow. No writes occurred. These browser checks do not establish assistive technology acceptance.

Pausing the live request exposed a brief reuse of the pre-hold capacity answer. The [HTTP transition check](../../../test/ui/initiative-replay.test.jsx) now changes the source during Hold, releases the held view and delays the next request. The page waits without showing a prior start answer. The current source error appears once received. Chrome also verified the delayed transition with the real SmartMemory reading.

## Shared fleet evidence

In **Roadmap → Work → Readiness & waves**, choose All open and expand the first wave. Compare its held items with the queue, review work moved for conflicts and expand the quota windows. Check again after a registration changes. [Seat evidence](../../../src/components/roadmap/reader/WaveSeats.jsx) comes from one Cadence reading. Count the same workspace and record once. Equal codes in separate workspaces remain distinct.

CS was exercised on December 20 with the local Cadence F68 branch, real registry and process readings and the SmartMemory roadmap at 1440 and 390 pixels. Five seat IDs and an unmatched group appeared. The first sample had 2,059 inactive registrations and 103 unverified jobs. A later sample had a confirmed job. The browser refreshed without writes or horizontal overflow in the panel. Compare the registry sample start with the separate quota decision time. An open quota window is insufficient evidence for dispatch. A confirmed local process can still be stalled.

The first-wave assessment is partial evidence for QE. It combines demand after work holds, conflicts, reservations, source times and a refresh interval. The next check is a poll, not a promised start. Proving a common scheduling instant, owning-workspace eligibility and a binding from a particular seat to a specific approved attempt remains open. [Contract audit](wave-audit.md#backend-inventory) · [Checks](../../../test/ui/roadmap-wave-seats.test.jsx)

The follow-up check used a disposable parent with Cadence referenced directly and through a second parent. It counted the 94 Cadence rows once. An exact ID shared by two workspaces produced two records. A third title included that ID and remained a search result. These are test counts. No live membership changed. The [readiness regression](../../../test/ui/roadmap-wave-seats.test.jsx) also checks an occupied lane and a registry with jobs but no identifiable account.

The ops maintainer reconfirmed on December 20 that seat selection occurs at launch. Wave claims, credit accounting and approval records have different scopes. No published reading assigns a slot and an admission decision to an individual attempt. Ops owns that missing source and reconciliation of the old open registrations. Cadence leaves the registry intact.

## Combined shortlists

The December 20 check used the [Portfolio reader](../COMP-ROADMAP-COMPOSE/design.md#compare-work-across-owners) with a disposable parent, the local Compose and Cadence checkouts and an extra parent referencing Cadence. Two records had the same local code. One declared a dependency on a real Cadence calendar item. The private preview showed three distinct cards across two stages. Filtering the critical path kept the prerequisite and its dependent. A parallel limit of one produced three waves.

Chrome followed the prerequisite to its owner, returned with Back, expanded the view, changed to rows and waves, closed with Escape, refreshed, restored the limit, removed a selection and read the real Cadence seat strip. The preview fit at 1390 and 390 pixels. No API writes were observed. The [scheduler checks](../../../test/roadmap-shortlist.test.js) and [tab restoration checks](../../../test/ui/roadmap-shortlist.test.jsx) cover holds and changing sources. No membership file was published. This verifies part of flow 014. It leaves the initiative handoff, actual admission and owner-side recovery open.

### Archive and planning comparison

On December 20 the first SmartMemory comparison found 137 items requiring review in Portfolio and 11 locally. Keeping 70 archived completions as evidence restored 109 prerequisite links. The last three extra holds came from treating reviewed enrollment explanations as disagreements. Preserve the explanations, and keep a hold on conflicting source statuses.

Run [the read-only comparison](../../../scripts/check-roadmap-combination.mjs) with independent workspace roots as arguments. It builds one shared index, reads each owner again and requires an unchanged revision. It compares dependency levels and the identities of blocked items and items needing review. The December 20 result had zero differences.

| Workspace | Levels compared | Blocked | Review |
| --- | ---: | ---: | ---: |
| SmartMemory | 1761 | 3 | 11 |
| Compose | 188 | 1 | 1 |
| Cadence | 25 | 0 | 0 |
| Stratum | 21 | 0 | 0 |

The comparison tests equivalent scheduling decisions. It does not certify a parent assignment or settle the three unresolved Compose dependencies. The [archive tests](../../../test/roadmap-composition.test.js) separately cover a parent as the sole consumer, an ambiguous archive, a blocked child with the same code and a reopened feature. In Chrome, a temporary parent with real SmartMemory data supported archived evidence drill-down. Changing a disposable child required review before reuse. Removing access held the preview until recovery. The check observed zero API writes and no page errors.

### Independent roadmaps

On December 20, a temporary local reader exposed the real SmartMemory, Compose, Stratum and Cadence roots as independently opened workspaces. In Chrome at 1390 and 390 pixels the [comparison](../COMP-ROADMAP-COMPOSE/design.md#compare-open-projects) showed separate workload bars, searched across owners, added two real items to one private shortlist, opened a result in its owner, returned with Back, restored the shortlist after reload and ended the comparison. No API writes, page errors or horizontal overflow were observed. No data or screenshots were saved in the product.

The [runtime test](../../../test/roadmap-composition-runtime.test.js) uses the actual workspace switcher and HTTP reader with disposable roots. It checks equal codes, wrong snapshots, parent exclusion, shortcut identity, ambiguous aliases and moved paths. This check does not publish membership, assign work or authorize execution.

### Owner readiness from Portfolio

The December 20 check used the local app with two disposable workspaces. Both had the same four project-qualified IDs. Choose one target in each, then **Review shortlist** and switch to the second owner. The owner showed one selected item with three prerequisites. Reload preserved the review. At 390 pixels, open parallel paths and switch back to the original shortlist. Both selections returned. Review the local selection and check that the title belongs to the first owner.

Changing the second owner's feature after making the selection stopped the next review. Returning and accepting the current readings restored the revised feature. Losing tab storage stopped the preview. The only non-read requests observed in that browser pass were five explicit project switches. The [workspace test](../../../test/workspace-switch-runtime.test.js) checks that unknown and mixed path and ID requests do not switch projects. The [selection checks](../../../test/portfolio-owner-plan.test.js) also reject a changed assignment and missing record. The [wave test](../../../test/roadmap-execution.test.js) checks that an empty selection never expands to all open work.

A second browser pass used a read-only reader with SmartMemory, Compose, Stratum and Cadence. One SmartMemory and one Compose record shared a private shortlist. The local SmartMemory action showed one item in readiness. Parallel paths fit at 390 pixels and Back to Portfolio restored two choices. No API writes or page errors were observed. This checks selection and navigation. The test did not assign seats, authorize a launch or prove a completed attempt.

The final browser run also opened Planning and used the main Parallel paths tab. One open item stayed in scope. The [archive regression](../../../test/roadmap-composition.test.js) checks a parent requesting a historical prerequisite absent from the child's independent reading. The same file pass produces the combined evidence revision and the local revision. Owner review compares the latter, so the parent-only reference cannot invalidate a current child selection.

## Initiative review in Portfolio

On December 20, a read-only Chrome check used the local SmartMemory initiative graph and real roadmaps on the branch server. SmartMemory alone matched 16 of 40 unique steps across three initiatives. Selecting Compose through **Compare roadmaps** matched the other 24. The review offered 18 for planning and explained 22 holds or inactive records. The private shortlist offered one SmartMemory and 17 Compose items for owner checks. Reload preserved that split. The panel fit 1390 and 390 pixel windows without horizontal overflow. No write request or page error occurred. Counts describe this reading only.

The [route test](../../../test/initiative-portfolio.test.js) changes an estimate without changing status, checks a configured parent as well as an independent comparison, and exercises duplicate sources and expiry. The [screen test](../../../test/ui/roadmap-initiative-review.test.jsx) checks target scope, held steps and blocked renewal of a changed pick. A project switch, a real approval and job admission require separate evidence.

## Local planning sources

On December 20, the SmartMemory check used Compose as a local planning source. All 40 initiative records matched at 1390 and 390 pixels. The shortlist covered the same 18 items, with readiness available for one in SmartMemory and a planning-only explanation for the 17 in Compose. The browser issued no write request. A separate rehearsal of normal board initialization on a copy added 94 features and 51 connections and updated 14 features. The [runtime check](../../../test/roadmap-sources.test.js) verifies that planning needs no board initialization.

### Local application check

The running local SmartMemory server at `24de4654` started with Compose as its single additional planning source. Use Roadmap → Portfolio → Compare roadmaps or open `?view=roadmap-map&rm=SmartMemory&rm_tab=portfolio&rm_peers=compose`. The source list is a server startup option. A server started without it requires opening workspaces separately.

Chrome read 2,144 SmartMemory and 488 Compose records, followed a Compose drill-down, and returned to SmartMemory with Back. The combined panel fit 1390 and 390 pixel windows. From Dependencies, the held reading matched 16 steps locally and all 40 with Compose included. Owner readiness opened only for the active SmartMemory workspace. Back to Portfolio restored both sources, and Back to Dependencies restored the original revision. No browser API writes or page errors occurred. This check covers local behavior only. Installation, live admission and an approved attempt remain open.

## Recover a filed launch

Launch and Roadmap save the workspace, feature, unit and request ID in tab storage before sending the approved request. Neither the launch arguments nor the approval digest are saved there. **Check original request** asks only for that ID. It does not run the launcher or repeat the submission. Closing the tab can lose the reminder. Dismissing a final answer leaves the workspace ledger intact.

| Result | What it establishes |
| --- | --- |
| Unknown | No matching claim can be verified, including while history is being restored. Do not infer that a start failed. |
| Pending | The server recorded the claim but has no verified answer. Check the original job. |
| Refused | The launcher explicitly refused. Review a fresh preview after the hold clears. |
| Accepted | The launcher returned the matching job and session. Monitoring still needs an independent attempt identity. |

A failed preflight before the claim can report that this submission never reached the launcher. An unreadable receipt or unavailable workspace is an error. The [local endpoint](../../../server/roadmap-dispatch.js) checks the bound workspace and reads the exact saved claim independently of the queue and fleet. The [work service](../../../lib/work-service.js) exposes the same read in projects with work control enabled.

On December 20, a disposable local workspace retained a receipt across server restart. The CLI and stdio MCP returned the same stored refusal. A real HTTP screen test followed a missing request to pending and accepted without submitting work. Chrome restored the reminder after a reload at 360 pixels and checked the result using GET only. The ledger was populated for these checks. No real provider job, admission or execution attempt was verified.

## Process time evidence

On December 20, a local development server based on `00a0e8c1` read the existing SmartMemory queues and Forge supplemental source. All 21 lanes matched the original server totals and warnings. The [read-only checker](../../../scripts/check-process-evidence.mjs) matched 576 pages and every bucket and rule total. Of 5,659 observations, 1,526 contributed time, 655 had unknown timing and 3,478 lacked ready or landing boundaries. The first failing rule identified 53 reversed intervals, including 30 ready-to-landed windows, six authoring intervals, nine reviews, seven fixes and one gate. These counts refer to observations. Multiple sources can refer to the same unit.

Chrome checked 1,440, 390 and 320 pixel widths, stacked cards, filter selection, pagination and ID search. Enter opened the rework loop explanation. Space inspected the last stage and moved the viewport. The source table exposed all 15 values. Full screen opened and closed. No write request or page error occurred. Tests separately covered a changed reading, recorded zero and an unknown edge. No operational records changed. Follow the [repeatable procedure](../COMP-ROOM-LEARNING/design.md#repeat-the-check) to investigate without inventing missing timestamps.

## Lesson history

On December 20, [Process](../COMP-ROOM-LEARNING/design.md#workspace-lesson-history) read two review decisions in Compose with no matching local revisions. SmartMemory had both switches off and no recorded revisions, decisions or offers. These observations do not establish what happened in child workspaces.

To repeat, open each workspace separately. Run `compose lesson-history` at its root, compare with MCP `get_lesson_history` and choose **Load lesson history** in Fleet → Process. Inspect switch state, issues, decision counts and references before drawing conclusions. Keep raw text private. A missing installation or root mismatch blocks the read. Do not reset local state, reapply a lesson or enable delivery to populate a graph.

A separate local workflow exercise produced a real contract failure, an applied revision and three later runs. Filtering isolated a repeated failure, a successful step and an unresolved offer. Browser checks at 1440 and 390 pixels fit the available width. No live lesson was applied or retired. Independently measured use, a matched baseline and a trial review are still outstanding.

## Lane comparison

On December 20 the [paired date check](../COMP-ROOM-LEARNING/design.md#compare-two-lanes) covered October 1 through December 19, 2026 UTC. Across 21 readable stamp lanes, 479 pages accounted for 4,699 dated observations. Of those, 1,526 contributed minutes, 655 had unknown timing and 2,518 were outside the split. Another 960 lacked a usable landing date. The check reconciled exclusion counts and stage totals without modifying queues. These are observations, not unique work items.

The main and Wiki samples included 551 of 1,757 and 70 of 328 respectively. Chrome verified both date selectors, Wiki inspection and full screen with return, plus 1440 and 390 pixel layouts. Review timing coverage before comparing results. Wiki's lane here measures activity and does not establish a standalone roadmap owner.

## Local verification of learning history

On December 20 the local API and browser ran Compose `7e13b24b` against SmartMemory. The standalone Stratum CLI at `cc7b432` and Compose MCP returned the same scoped readings as the direct service for both workspaces. The local HTTP reading for SmartMemory matched the CLI with `--workspace=SmartMemory`. The explicit selector matters when several projects are discoverable. Neither workspace gained an offer, revision or decision. Separate browser checks at 1440 and 390 pixels exercised refresh and lane inspection. The installed date check reproduced the 479 pages and all three observation counts above.

### Post-land review coverage

The post-land review index is useful for investigating repeated findings. It cannot prove that a worker saw guidance. On December 20 at 05:55 Singapore time a read-only comparison of the two ops indexes found these limits.

| Check | Entries or units |
| --- | ---: |
| Indexed batch groups and individual credits reviews | 2,208 |
| Available reports within the expected directory | 2,195 |
| Single-unit reports with a recognized final verdict | 1,701 |
| Single-report unit IDs with one queue occurrence | 1,298 |
| Also present elsewhere in the indexes | 761 |
| Remaining unique candidates | 537 |
| Different or missing post-land timestamp | 400 |
| Same timestamp and matching clean or returned verdict | 137 |

To repeat the comparison privately, use the operations checkout selected for the project.

1. Read `batch/groups.json` groups and `batch/credits-reviews.json` units. Preserve occurrence counts over both indexes. Exclude plan reviews. Follow only regular, direct report files under `batch/groups`. Keep missing and out-of-scope reports separate.
2. Apply the last-line rule from `batch_review.py` and the verdict parser in `report_blocks.py`. Exclude invalid or unknown results and keep group-level results separate from individual units. Take the unit portion before the date separator in each indexed row.
3. Require one single-unit report, one matching ID across the project's unit queues and one occurrence across all indexed rows. Never use the containing folder to assign a feature.
4. Compare the report modification time in UTC seconds with `postland_review_done_at` using the producer's stamp convention. Check for exactly one post-land review at that time with the same recognized verdict. Count differences separately. Copying a report can change its modification time. Do not repair stamps from this check.
5. Keep the result diagnostic. A reliable longitudinal comparison needs a durable review ID, unit scope, report revision, original decision time and independently recorded use of the specific guidance revision. No historical judgment or assignment should be inferred from this sample.

## Overview source continuity

December 20, 2026, local branch `codex/source-scope` from `b7039e81`. Two disposable workspaces shared one ledger ID. The [HTTP checks](../../../test/overview-source-scope.test.js) reproduced the wrong ledger line after switching, a missing unit carried into a workspace containing it and a late response overwriting the current reading. All three passed after [scoping the cache](../../../src/components/first/shared/useSourceReads.js). Repeat with `node --test test/overview-source-scope.test.js`.

Chrome held the same [citation button](../../../src/components/first/shared/SourceCite.jsx) open while the cited line changed, then switched the owning workspace and back at 1,360 and 320 px. Four successive reads followed the current line and owner at both widths. Previously the first line remained on screen. In the SmartMemory Work drawer, the source text and path matched the HTTP response at both widths. Escape closed the panel before the drawer. No browser writes or journal changes were observed.

This covers the identity of a displayed source. Cross-source references, observation times and the completeness of each effort's history remain open under [the wave audit](wave-audit.md).
