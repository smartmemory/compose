# Compose production readiness

[Acceptance plan](plan.md) · [Feature](feature.json) · [Flow register](flows.md) · [Contract audit](wave-audit.md#backend-inventory) · [Backend plan](backend-plan.md) · [Current work views](work-views.md) · [Approved V2.1 design](v2.1.md)

The release test is an actual project moving from idea to delivered work with a measured follow-up. Compose owns the project decisions. Stratum owns execution, Cadence owns scheduling and Wiki owns documents. Existing approvals and deep links survive each change. Conversation and future extensions stay outside this release.

## Release scope · December 30

[128 journeys](flows.md) now have individual checkpoints. The 72 earlier checks retain their evidence. The 46 earlier open items plus ten installed checks leave 56 open. P76–P85 cover retained builds, build order, cost, activity and decisions. The [187 backend guarantees](wave-audit.md#backend-inventory) include ARP for activity and DCS for decisions. Neither a mapped source nor an isolated check establishes that the installed journey works.

## Design approval · December 21

V2.1 sets the suite’s visual target. The dated snapshot walkthrough leaves the production evidence counts below unchanged. Live service acceptance, conversation activation and standalone app redesigns remain separate.

## Second pass · December 20

[Seven areas checked](verification.md#second-pass-results) on top of `33617a52`. Six additional journeys passed their targeted checks. Of 118 journeys, 72 have evidence, 25 still need follow-up in the active scope and 21 are on hold. Release acceptance remains open. Keep an unverified result open and continue independent work. Stop early for risks to data, authorization or running jobs.

| Pass | Area | Open flow IDs | Check or condition for resuming |
| --- | --- | --- | --- |
| Follow-up | Project home | 029 | Compare a real recent build and review revision with project home after its sources settle. |
| Follow-up | Gate review | 030 | Connect the versioned gate receipt to the exact project revision and current authority. |
| Follow-up | Step and workflow | 056, 057 | Check a running step against its own attempt, inputs, report and checks. Compare edited graph, step list, YAML and effective runner. |
| Follow-up | Delivery details | 060, 100, 101 | Follow one recorded retry through checks and usage. Switch items and verify each tab’s source state and actual base and head files. |
| Follow-up | Validation and history | 061, 063 | Validate now loads both projects. Bind its required checks to the reviewed revision. Reopen a filtered decision at its source and superseding entry. |
| Follow-up | Learning | 064 | Step comparisons now distinguish earlier and later results. Connect each process measure to a recorded trial. |
| Follow-up | Independent apps | 068, 070 | Compare a recorded branch and join in standalone and embedded Stratum. Reopen a saved version from its run after failure. |
| Follow-up | Mobile | 110, 114, 115 | Compare the same dated totals and pending gate across reconnect and revocation on a disposable device. |
| Follow-up | Design | 053, 054 | [Both start options appeared](verification.md#design-and-cadence-recheck). Resume a saved design and compare decisions, alternatives and research with the exact revision. |
| Follow-up | Cadence | 072 | [Keyboard dependency tracing passed](verification.md#design-and-cadence-recheck). Replay a versioned plan at a recorded time with its join evidence. |
| Follow-up | Shared monitoring evidence | 001, 002, 022 | Recheck with a common observation, a recorded attempt and a timestamped lane wait with an allowance window. |
| Follow-up | Decision impact | 007 | The queue receipt is verified. Recheck which holds still apply to the linked work before and after an answer. |
| Follow-up | Launch and recovery | 059, 097, 099 | Compose and the installed helper check the brief digest. Producer request identity and duplicate lookup remain pending. Verify response loss and partial batch behavior in isolation. |
| Frozen | Roadmap | 040, 043, 044, 046, 047, 048, 049, 051, 111, 118 | Resume only when roadmap work reopens. Existing tools and links remain available. |
| Deferred | Wiki activation | 052, 082, 083, 084, 085, 086, 087, 088, 089 | Keep activation off. Verify document paths and the cross-app handoff when that phase resumes. |
| Later | Conversation | 058, 104 | Keep pipeline chat and colleague interaction in the separate conversation phase. |

## Release checklist

- [ ] phase 1 Data integrity. Reconcile project and work identities across SmartMemory and Compose, preserve disputed records, compare migration output, prove backup and restore.
- [ ] phase 2 Live integration. Reconcile immutable attempts across producers, recover after disconnects, and verify usable capacity with current seat allowances.
- [ ] phase 3 Monitoring. Compare Flow, Skyline, Board, Lanes, decisions and drill-downs with the same scoped attempts, including stale, empty and restricted readings.
- [ ] phase 4 Planning and control. Walk from idea through approval, dependencies and waves to an authorized job. Verify a lost response, duplicate submission, retry and recovery through the shared service.
- [ ] phase 5 Delivery and learning. Follow review, gates, release evidence, a guidance revision and subsequent adoption through comparable outcomes.
- [ ] phase 6 Sub-apps. Verify Stratum, Cadence and Wiki independently and inside Compose, including provider choices, shared context and return navigation.
- [ ] phase 7 UX. Close each journey below, with keyboard, mobile, graphical, history, saved preference and failure checks where relevant.
- [ ] phase 8 Production. Verify the exact installed release, its rollback, a complete project lifecycle and independent read-back in both workspaces. Record what was shipped separately from checks on a branch.

## How to maintain this record

Run `node scripts/compose-readiness.mjs` from Compose. It checks the original IDs and names, the main source and plan for each flow, both directions of every backend dependency and the checklist below. End each completed line with a local link in the form ` · [evidence](report.md#check)` to a dated report. Include scope, revision, action, observed result and remaining limits. Keep private data out of git. Use `--require-complete` to fail on outstanding checks. Keep prior evidence when reopening an item.

## Starting evidence

- On December 20 the [assignment audit](enrollment.md#verify-current-execution-assignments) matched all 71 SmartMemory assigned units. The shared execution lookup previously also included possible matches from 545 held task rows. It now uses current assignments for the enrolled baseline and retains historical matches for inspection. [Five independent sources](../COMP-ROADMAP-COMPOSE/plan.md#independent-owners-and-queue-evidence) retained their ordering when combined. Wiki still needs a designated source.

- The [original review](verification.md) records prototype and product checks separately. The [wave audit](wave-audit.md) is a dated baseline. Mapping a route or finding a source file leaves its acceptance open.
- At `98251a53`, [backlog and execution checks](work-views.md#review-a-wave) included a read-only SmartMemory browser walk and isolated approval checks. Live execution, deployment and outcome attribution remain open.
- The December 19 read-only migration check at that revision found 2,144 SmartMemory items, two status review notes and 20 ambiguous identities. The Compose reader found 431 items and three unresolved prerequisites. These are reader counts, distinct from the full Compose feature registry. Compare fresh readings with `node scripts/roadmap-migration-audit.mjs PROJECT_ROOT`.

### December 20 local checks on the readiness branch

- Independent review of the change from `98251a53` exposed a shadowed queue, different eligibility and replay rules in the two launch routes, and missing feature explanations. Recheck the queue, execution, unit record and launch scope tests together. The isolated workspace check used the installed Stratum reader, changed the linked feature and brief separately, and confirmed the original Launch route respected a pending Roadmap Control claim. No paid job was started. A live start and attempt attribution remain open.
- Restored the SmartMemory backup into a disposable clone. Compared 2,144 features, 616 tasks and 70 references with the original. Repeating restore wrote zero files. Verify launch claims separately before relying on a recovery to resume dispatch.
- At `58299cee` the temporary parent combined the three integration records with 488 Compose, 149 Stratum, 93 Cadence and 20 Choir rows. Wiki remained unavailable. Membership and seven unresolved parent classifications still require reconciliation in the real workspace. Preserve the [nested roadmap contract](../COMP-ROADMAP-COMPOSE/feature.json). Check standalone child access, parent integration items, explicit links, rollups, unavailable children and authority boundaries before counting portfolio coverage.

- [Parent writer checks](../COMP-ROADMAP-COMPOSE/plan.md) exercised scoped edits, a transfer after preview, receipt replay, recovery and mixed-owner selection with disposable workspaces. These checks do not authorize the ten unclassified Forge rows or establish a real project release.

### Narrative lifecycle checks

On December 20 a read-only SmartMemory scan found 2,070 narrative entries, including 1,752 clean open entries, and no pending conversions. These are source classifications, separate from the enrolled feature total. The [ownership rehearsal](../../../test/roadmap-lifecycle-ownership.test.js) used a disposable copy. Copy the narrative, archive, feature records and plans into a temporary workspace. Omit ten clean open records in the copy. Declare five as integrations, five as child links and four closed entries as integrations. Compare conversion preview paths with actual writes and their SHA-256 receipts. The run recreated five records and archived four of 1,538 parsed sections, leaving 1,534. Repeating both operations produced no more moves or conversions. Hashes of the real roadmap and five archive inputs were unchanged. No parent membership was published. This checks local lifecycle behavior only.

### Roadmap search

On December 20, the [flow 039](../COMP-ROOM-ROADMAP/plan.md#finding-records-in-a-combined-roadmap) development check compared every Map page with one read-only SmartMemory Records snapshot. All 25 groups, 2,144 feature identities, titles, statuses, parent groups and 616 task placements agreed. The archive had 70 prerequisites. The separate list of 40 excluded entries stayed out of the totals. Find returned an exact hit for the formerly absent indented ID. Archive and exclusion searches returned evidence separately. Chrome at 1,320 and 390 pixels opened a task and an archived prerequisite and returned to the result by keyboard. The combined Portfolio check at `63af8848` used a disposable parent, including an unavailable child.

To repeat, use the same workspace header for each GET under `/api/roadmap`. Take the `cut` from `reader` and include it on `map`, `map?block=<id>` and `map/find?q=<id>`. Follow `next_offset` to the end of each group. Compare by `canonicalId`, then check `map?block=%40archive` and the root exclusions. Confirm the search type counts include matches beyond the current page. An expired cut must require refresh. Run `test/roadmap-enrollment.test.js` for the isolated change, stale cut, workspace mismatch and original-entry checks and `test/ui/roadmap-search-evidence.test.jsx` for ambiguous names and return navigation.

The running server at `f168fe8f` passed the full SmartMemory comparison. The [command line and MCP](../../../README.md#read-a-roadmap-from-the-command-line) development check compared SmartMemory at the same content revision with no journal change. For Compose the first 50 groups accounted for 302 records. The two MCP pages together matched all 81 groups and 488 features in the CLI and Records. The transfer test in `test/roadmap-enrollment.test.js` also checks that a changed revision ends paging.

The December 20 folder-source comparison used the Compose checkout at `de3df2c6` and an isolated HTTP server. Records and Map agreed on every title, status and group across 81 groups and 488 features. All 48 excluded entries stayed separate. The SmartMemory comparison still matched 25 groups, 2,144 features, 616 tasks, 70 archived references and 40 exclusions. For folder-only data the task count is unknown.

Chrome exercised the Map component with real Compose records at 1,360 and 390 pixels. Search for COMP-ROADMAP-COMPOSE, press Enter, read its plan, then use Back and Forward. On the narrow layout Escape returned focus to search and the panel fit without horizontal overflow. This isolated check did not mount the initiative service. Keep the complete shell journey, external file imports, cross-workspace rollout, live assignment proof and planning factors open.

The full candidate shell also passed a read-only Chrome check against the local SmartMemory API at de3df2c6. Keyboard search opened RLM-1a and its original text. Back and Forward kept one snapshot across all Map requests. A missing block stayed visible at 390 pixels. All Map requests returned 200 and the journal was unchanged. This covers one navigation path only.

The local checkout and remote main matched at `15bec1a8`. After restarting the API and UI, the SmartMemory comparison matched 2,144 features, 616 tasks and 70 references across 25 groups. Chrome repeated the RLM-1a and missing block checks with no journal change. A separate server matched 488 Compose features across 81 groups, 48 exclusions and the plan for COMP-ROADMAP-COMPOSE. The [workspace test](../../../test/roadmap-composition-runtime.test.js) also opened both plans for one shared code in parallel on an isolated server. The inactive workspace kept its own plan. Both requests using the wrong snapshot returned 409.

### Learning evidence

[Local verification](work-views.md#local-verification-of-learning-history) checked the installed workspace and recorded post-land review coverage. Only 137 of 537 unique candidates agreed on both time and verdict. Treat this as a source reconciliation check. Retain all other observations for investigation and leave causal claims open.

On December 20 the [Process reconciliation](work-views.md#process-time-evidence) checked all 21 readable lanes and exposed the causes of excluded times. The comparison covers observed workload and a cross-check against the chart. [Lesson history](work-views.md#lesson-history) now shows current receipts, source observations, offer outcomes and group decisions. [Lane comparison](work-views.md#lane-comparison) reconciled 21 lanes over matching UTC dates. Equivalent work populations, receipt attribution, approval history and measured adoption remain open for 064–066 and PR, LT, LE, LO, LG and LD.

### Idea promotion and return

December 20, 2026 · [COMP-ROOM-IDEAS](../COMP-ROOM-IDEAS/plan.md) · local branch `codex/idea-return` from `24e23b88`. Chrome at 1440 × 900 and 390 × 844 used an isolated enrolled workspace with real idea records, roadmap journal, HTTP routes and the app. Captured an idea, reviewed the destination, promoted once, opened the qualified feature and returned to its source. Reload and Back retained the link. A different workspace with the same handle was refused. The narrow check also jumped to P2 and back, canceled in triage, verified the discussion survived cancellation and return, dismissed triage without leaving Ideas and found the source link in the first screen of feature detail.

[Enrollment tests](../../../test/roadmap-enrollment.test.js) cover stale approval, child ownership, changed membership, retries and a single journal event. [Composition tests](../../../test/roadmap-composition.test.js) keep an idea on the correct child when another child has the same feature code. This contributes to 032, 034, 036, 037 and 038. See [comparison](idea-comparison.md) and [interruption](idea-triage.md) checks. Shared provider and release verification remain open. No test records belong in a real project.

### Source review before import

December 20, 2026 · `codex/idea-source-review` from `145220ff` · [rehearsal](enrollment.md#check-an-existing-ideabox). The SmartMemory copy contained 894 Ideas headings, 95 under Promoted Ideas and 25 under Killed Ideas. Across these 1,014 headings, 962 leading IDs were distinct. Of 51 repeated leading IDs, 46 appeared once each under Ideas and Promoted Ideas. Five repeated within a section. Three headings named multiple IDs. No identity or status was inferred. The guard refused the import without writing records. The Compose copy yielded 36 ideas, one killed idea and nine clusters. A second pass imported nothing. Both original files were byte-identical after the check.

Chrome covered the desktop and mobile entry points on a temporary copy of the SmartMemory file. Verified search, section filters, pagination, comparison across sections and refresh without writes. [Route checks](../../../test/ideabox-routes.test.js) include a refused write, a compatible source and precedence of an existing store. The source review cannot establish the final cleanup mapping or the completeness of a migrated store. See the later [capture checks](idea-comparison.md#capture-and-find-an-idea). The [subsequent restoration check](idea-triage.md#lifecycle-and-history) covers 034.

### Promotion claims

December 20, 2026 · `codex/idea-reconcile` from `2bd80f79` · [repeat the comparison](enrollment.md#check-an-existing-ideabox). The SmartMemory source had 963 full entries and 51 apparent promotion references. Three references named two ideas each. Of 962 distinct IDs, 130 need review. Reasons overlap. Three IDs had distinct originals and two had only references. Of 152 idea and target pairs, 106 matched codes without back links, 10 had only historical references, 34 were absent from this reading and two were ambiguous. Compose had 37 headings and five unclear targets. Both checks left the source intact.

The private trial used temporary handles for both sides of each collision. The trial stored 952 active and 11 killed entries. Reading the projection back changed 101 priorities and 37 group assignments. Retain the originals, all references, discussion and cluster metadata. Keep live activation and flows 032 and 034 open pending mapping review, lossless projection and recovery. See [Ideas](../COMP-ROOM-IDEAS/plan.md).

### Idea restoration

December 20, 2026 · `codex/idea-projection` from `427753e2` · [procedure](enrollment.md#check-an-existing-ideabox). The prepared SmartMemory copy (952 active, 11 killed, 152 groups) and Compose (36 active, one killed, nine groups) had zero changed parsed fields. Both serialized to identical Markdown after reimport into a second empty local store. The 101 priority and 37 grouping differences above were resolved in rehearsal. A further three entries lacked a kill date. Rewriting preserves that absence.

Chrome showed the original P3 label and no assigned rank on both desktop and mobile against an isolated local provider. [Automated checks](../../../test/idea-projection.test.js) cover explicit triage, kill, resurrection, unknown dates, named and synthetic groups, private reports and conflicting promotion fields. These checks do not prove shared-provider recovery. The live SmartMemory source still refuses import. The temporary six-handle assignment, 51 references and separate history require reconciliation. No live data was migrated.

### Archived idea targets

December 20, 2026 · `codex/idea-archive` from `897ed9a1` · [procedure](enrollment.md#check-an-existing-ideabox). Compared 35 idea and target pairs to independently checked archive records and their Markdown sources. Of the 34 pairs missing from the SmartMemory reading, 25 had unique historical entries, including four superseded decisions. Of these 25, 16 mentioned the exact idea ID. The other ten historical pairs were already present as references in the roadmap reading. Nine of those ten mentioned the exact ID. All 130 IDs previously flagged remain under review.

Chrome exercised both filters, file and line details, repeated IDs and a current feature link on desktop and mobile. [Service checks](../../../test/idea-claims.test.js) cover an outdated source, a populated store, child ownership, duplicate or inaccessible archives and superseded work excluded from prerequisites. These source checks left capture and mapping open. See the subsequent [workflow checks](idea-comparison.md). Historical mappings still need review.

### Editing an idea

December 20, 2026 · `codex/idea-revisions` based on `d63ace0b`. [Service tests](../../../test/idea-review.test.js) exercised three concurrent updates under one revision. One saved, two conflicted and only the winning group was created. Four concurrent comment submissions produced one discussion entry and one event. A changed comment with the same key conflicted. Separate CLI, stdio MCP and HTTP calls shared revisions and recovered the original comment. The executable CLI independently exercised capture, read, edit, stale and current priority changes, and a repeated comment.

In disposable enrolled projects, desktop and mobile Chrome lost a successful comment response, reloaded the idea and retried once. The new entry appeared once and its local draft cleared. A concurrent priority edit returned 409 before a new choice succeeded. Triage remained on the affected idea. A changed matrix placement was preserved until reviewed again.

The local provider imported isolated copies of Compose and the [rehearsal conversion](#idea-restoration) of SmartMemory. All 36 and 952 non-killed rows respectively were unscored. The test compared ordered IDs across all three and 80 pages with the API, filtered a group and reset the filter. In each project a single score edit changed exactly one idea. An older priority patch conflicted. Killed records and groups stayed unchanged. No source file was edited. See the [remaining provider and device checks](../COMP-ROOM-IDEAS/plan.md#review-and-discussion). This evidence covers parts of 032, 033, 036, 037 and 113.

### Mobile promotion

December 20, 2026 · On an isolated enrolled project, a 390 px Chrome session captured an idea. A second 1440 px browser context found it by workspace and ID. A preview for a feature owned by a child returned 409 identifying the owner. No promotion request followed.

In a separate run, canceling a right swipe review returned to the list without promoting. After a priority change, confirming from detail returned 409. Reviewing again succeeded and the feature link opened the exact project and code with a link to the idea. Desktop capture, promotion and return also passed. The [gesture checks](../../../test/ui/mobile-ideabox.test.jsx) include a canceled drag and the extra click a swipe can produce. Paired devices, live provider writes and recovery after a lost promotion receipt remain open for 034 and 113.

### Capture recovery

On December 20, [IE1 tests](../../../test/idea-capture.test.js) sent five concurrent requests to a disposable local project. They produced one idea and one creation event. A retry after editing returned the updated record. Changed input and a different workspace were refused. A separate run recovered one creation across orchestrator MCP, CLI and HTTP. The reviewer profile could not create an idea.

Desktop and 390 px mobile Chrome each lost the first successful response after the real local write. Reloading never submitted the draft. Manual retry reused the ID, preserved source, author and questions and cleared tab storage. These [capture checks](../COMP-ROOM-IDEAS/plan.md#capture-recovery) cover part of 032 and 113. Live SmartMemory writes, restore, discussion and cross-device acceptance remain open.

### Overview evidence

[Overview source continuity](work-views.md#overview-source-continuity) checks equal source IDs, a missing unit and delayed reads on project switch. EF1, EF2, UR and OBS remain open pending broader source coverage.

### Returning to execution

[Recovery checks](../COMP-ROOM-BUILD/plan.md#returning-after-a-lost-response) cover a damaged tab and an absent tab with the existing local status service. The full authorized launch and immutable execution receipt are still open.

## User journeys

### Overview

- [ ] flow 001 Read the situation
- [ ] flow 002 Find the work behind a number
- [x] flow 003 Trace a single effort · [evidence](verification.md#overview-journeys-on-december-20)
- [x] flow 004 Compare parallel work · [evidence](verification.md#overview-journeys-on-december-20)
- [x] flow 005 Find the limiting chain · [evidence](dependency-graph.md#limiting-chains)
- [x] flow 006 Compare two initiatives · [evidence](verification.md#overview-journeys-on-december-20)
- [ ] flow 007 Answer an owner question
- [x] flow 008 Check whether work can fit · [evidence](verification.md#overview-journeys-on-december-20)
- [x] flow 009 Explain the queue · [evidence](verification.md#overview-journeys-on-december-20)
- [x] flow 010 Move to a room · [evidence](verification.md#room-recovery-on-december-20)
- [x] flow 011 Read the key and data boundaries · [evidence](verification.md#overview-journeys-on-december-20)
- [x] flow 012 Check the history of an effort · [evidence](verification.md#overview-journeys-on-december-20)
- [x] flow 013 Read the path as rows · [evidence](dependency-graph.md#effort-rows)
- [x] flow 014 Draft a shortlist · [evidence](verification.md#overview-journeys-on-december-20)

### Day

- [x] flow 015 Check what changed since the last visit (connected check) · [evidence](../COMP-ROOM-DAY/plan.md#returning-to-day)
- [x] flow 016 Locate a bottleneck in Flow · [evidence](../COMP-ROOM-DAY/plan.md#live-work-views)
- [x] flow 017 Read the rhythm in Skyline · [evidence](../COMP-ROOM-DAY/plan.md#live-work-views)
- [x] flow 018 Read the names on the Board · [evidence](../COMP-ROOM-DAY/plan.md#live-work-views)
- [x] flow 019 Follow a unit without leaving Day · [evidence](../COMP-ROOM-DAY/plan.md#live-work-views)
- [x] flow 020 Look beyond today’s active set · [evidence](../COMP-ROOM-DAY/plan.md#live-work-views)
- [x] flow 021 Inspect time across lanes · [evidence](../COMP-ROOM-DAY/plan.md#returning-to-day)
- [ ] flow 022 Explain a lane’s wait (connected check)
- [x] flow 023 Check consumption while monitoring · [evidence](verification.md#day-and-status-on-december-20)
- [x] flow 024 Move from daily work to the longer trend · [evidence](verification.md#day-and-status-on-december-20)
- [x] flow 025 Read Day on a narrow screen · [evidence](../COMP-ROOM-DAY/plan.md#returning-to-day)
- [x] flow 026 Compare several days · [evidence](../COMP-ROOM-DAY/plan.md#returning-to-day)
- [x] flow 027 Read the brief behind a unit · [evidence](verification.md#unit-files-on-december-20)
- [x] flow 028 Compare spend by hour · [evidence](../COMP-ROOM-DAY/plan.md#returning-to-day)

### Projects · Project home and Ideas

- [ ] flow 029 Orient to the project
- [ ] flow 030 Review a pending project gate
- [x] flow 031 Switch the working project · [evidence](verification.md#project-switching-and-search)
- [x] flow 032 Capture or find an idea · [evidence](idea-comparison.md#capture-and-find-an-idea)
- [x] flow 033 Compare value and effort · [evidence](idea-comparison.md#matrix-and-analytics)
- [x] flow 034 Triage an idea through its lifecycle · [evidence](idea-triage.md#lifecycle-and-history)
- [x] flow 035 Move from project to module · [evidence](verification.md#project-switching-and-search)
- [x] flow 036 Compare one idea with related ideas · [evidence](idea-triage.md#decisions-through-interruption)
- [x] flow 037 Inspect the source and discussion · [evidence](idea-comparison.md#capture-and-find-an-idea)
- [x] flow 038 See how ideas become work · [evidence](idea-comparison.md#promotion-destinations)

### Projects · Roadmap

- [x] flow 039 Find a record in the whole roadmap · [evidence](reader-continuity.md#find-a-record)
- [ ] flow 040 Inspect a block on Day
- [x] flow 041 Follow feature evidence · [evidence](feature-documents.md#feature-evidence)
- [x] flow 042 Read dependency topology · [evidence](dependency-graph.md#dependency-topology)
- [ ] flow 043 Organize or take the graph away
- [ ] flow 044 Read a multi-module project
- [x] flow 045 Scan and compare records · [evidence](reader-continuity.md#scan-and-compare)
- [ ] flow 046 Inspect and change an item
- [ ] flow 047 Follow the report into Cadence
- [ ] flow 048 Pressure-test an idea or feature
- [ ] flow 049 Recover earlier context
- [x] flow 050 Read feature documents in context · [evidence](feature-documents.md#files-in-context)
- [ ] flow 051 Start from an existing item (connected check)
- [ ] flow 052 Follow one feature into all three apps

### Projects · Build

- [ ] flow 053 Start or resume design
- [ ] flow 054 Revisit the reasoning
- [x] flow 055 Start from a template · [evidence](verification.md#template-review-and-execution-controls)
- [ ] flow 056 Inspect a running step
- [ ] flow 057 Author a workflow in Compose
- [ ] flow 058 Check a proposed pipeline change
- [ ] flow 059 Investigate or retry a build (connected check)
- [ ] flow 060 Investigate a costly or failing step

### Projects · Review

- [ ] flow 061 Check correctness
- [x] flow 062 Determine what needs testing · [evidence](verification.md#delivery-evidence-and-learning)
- [ ] flow 063 Trace a past decision

### Fleet · Process

- [ ] flow 064 Assess whether delivery is improving
- [x] flow 065 See where work comes back · [evidence](../COMP-ROOM-LEARNING/plan.md#measured-delivery-and-outcomes)
- [x] flow 066 Compare two lanes · [evidence](../COMP-ROOM-LEARNING/plan.md#measured-delivery-and-outcomes)

### Fleet · Stratum

- [x] flow 067 Find a run · [evidence](../COMP-ROOM-STRATUM/plan.md#finding-a-run-from-learning)
- [ ] flow 068 Explain a step
- [x] flow 069 Trace a blocked approval · [evidence](verification.md#sub-app-handoffs-on-december-20)
- [ ] flow 070 Inspect a flow or start another (connected check)

### Fleet · Cadence

- [x] flow 071 Find a unit and its blocker · [evidence](verification.md#sub-app-handoffs-on-december-20)
- [ ] flow 072 Trace dependencies in a plan
- [x] flow 073 Reconstruct what happened · [evidence](verification.md#sub-app-handoffs-on-december-20)
- [x] flow 074 Check what is active now · [evidence](verification.md#cadence-live-on-december-20)
- [x] flow 075 Cross from work to resources · [evidence](verification.md#fleet-and-board-on-december-20)

### Fleet · Ops, Sessions and Usage

- [x] flow 076 Inspect live work from Fleet · [evidence](../COMP-ROOM-DAY/plan.md#returning-to-day)
- [x] flow 077 Read progress for one lane · [evidence](verification.md#lane-and-session-identity-on-december-20)
- [x] flow 078 Check fleet operations · [evidence](verification.md#fleet-and-board-on-december-20)
- [x] flow 079 Trace a session to a feature · [evidence](verification.md#lane-and-session-identity-on-december-20)
- [x] flow 080 Explain a spike in usage · [evidence](verification.md#dispatch-costs-on-december-20)
- [x] flow 081 Compare seat use with dispatched usage · [evidence](verification.md#dispatch-costs-on-december-20)

### Library · Wiki

- [ ] flow 082 Find a document
- [ ] flow 083 Explore how documents connect
- [ ] flow 084 Browse a subject
- [ ] flow 085 Gather evidence for a feature
- [ ] flow 086 Read the source of a decision
- [ ] flow 087 Find where material came from
- [ ] flow 088 Review the record over time
- [ ] flow 089 Read the selected document

### Library · Journal

- [x] flow 090 Find a change or add a note · [evidence](verification.md#delivery-evidence-and-learning)

### Shell · Navigation and actions

- [x] flow 091 Find work globally · [evidence](verification.md#project-switching-and-search)
- [x] flow 092 Understand who needs attention · [evidence](verification.md#fleet-warnings-and-owner-questions-on-december-20)
- [x] flow 093 Resolve a gate in place · [evidence](verification.md#second-pass-review-and-delivery)
- [x] flow 094 Check connection and health (connected check) · [evidence](verification.md#day-and-status-on-december-20)
- [x] flow 095 Follow a persistent warning · [evidence](verification.md#fleet-warnings-and-owner-questions-on-december-20)
- [x] flow 096 Start a new record · [evidence](verification.md#project-switching-and-search)
- [ ] flow 097 Launch work from the header
- [x] flow 098 Inspect a filed unit before launch · [evidence](verification.md#second-pass-execution-control)
- [ ] flow 099 Prepare a batch (connected check)
- [ ] flow 100 Investigate a selected item
- [ ] flow 101 Compare revisions and evidence
- [x] flow 102 Track unfinished questions · [evidence](verification.md#delivery-evidence-and-learning)
- [x] flow 103 Inspect active agents · [evidence](verification.md#second-pass-monitoring)
- [ ] flow 104 Open the colleague panel (connected check)
- [x] flow 105 Set display or connect a phone · [evidence](verification.md#display-and-separate-windows)
- [x] flow 106 Configure defaults and policy · [evidence](verification.md#second-pass-ux-and-continuity)
- [x] flow 107 Recover from a rendering failure (connected check) · [evidence](verification.md#room-recovery-on-december-20)
- [x] flow 108 Move between rooms and panes · [evidence](verification.md#room-recovery-on-december-20)
- [x] flow 109 Trace a shared selection · [evidence](verification.md#sub-app-handoffs-on-december-20)

### Mobile app

- [ ] flow 110 Check status remotely
- [ ] flow 111 Work with a roadmap item on a phone
- [x] flow 112 Follow or start a build · [evidence](../COMP-ROOM-BUILD/plan.md#build-review-and-attempt-checks)
- [x] flow 113 Capture a thought away from the desk · [evidence](idea-comparison.md#capture-and-find-an-idea)
- [ ] flow 114 Check an agent or a gate
- [ ] flow 115 Pair a device (connected check)

### Separate windows

- [x] flow 116 Inspect the tracker in a separate window · [evidence](verification.md#second-pass-ux-and-continuity)
- [x] flow 117 Read a standalone file or graph · [evidence](verification.md#second-pass-ux-and-continuity)

### Product planning

- [ ] flow 118 See when and how the roadmap changed

### Release additions · installed verification

- [ ] flow 119 Merge a retained private build · P76 · Inspect the saved copy and destination. Hold a changed revision. Confirm the exact merge, receipt and cleanup after restart.
- [ ] flow 120 Discard a retained private build · P77 · Show unique files. Cancel without loss, then discard only the reviewed copy in a disposable project. Verify the receipt.
- [ ] flow 121 Preview and confirm Build all · P78 · Compare the browser and CLI order. Recheck prerequisites at each start and reconcile attempts, independent branches and holds.
- [ ] flow 122 Manage a feature cost ceiling · P79 · Keep warnings distinct from holds. Change the ceiling, retain unpriced usage as unknown and confirm the correct run resumes.
- [ ] flow 123 Watch live collaboration · P80 · Expand a live group and compare lane totals with dated readings. Keep the last good reading and age visible during a pause.
- [ ] flow 124 Replay a selected interval · P81 · The existing reader supplies evidence. Verify the replay cursor and event list across midnight, late arrivals, duplicate events and return from a detail. Hide later outcomes.
- [ ] flow 125 Trace a handoff to its attempt · P82 · Separate sent and acknowledged times. Match the recipient attempt and return to the same interval. Keep an unmatched transfer unresolved.
- [ ] flow 126 Answer without leaving Decisions · P83 · Reply in the row. Reconcile a competing answer and a lost acknowledgment. Return to the exact blocked task and distinguish remaining holds.
- [ ] flow 127 Review and act on an approval in place · P84 · Check responder, scope and revision before acting. Reopen the recorded result and keep changed work waiting for a fresh review.
- [ ] flow 128 Trace which decision applies · P85 · Trace a scoped replacement from filtered history. Preserve the earlier reason and source. Show ambiguity if current authority cannot be established.

## Backend guarantees

### Identity, stores and observations

- [ ] contract RS records.json and records.schema.json
- [ ] contract JF job registry → event log
- [ ] contract AT normalized run step attempt record
- [ ] contract WK work journal projection
- [ ] contract WR GET work-control
- [ ] contract ARP bounded activity and replay records
- [ ] contract OBS source observation record
- [ ] contract EV1 GET evidence
- [ ] contract EV2 GET evidence/:id
- [ ] contract ED typed work ↔ feature ↔ evidence relation record
- [ ] contract WS GET workspace
- [ ] contract EF1 GET efforts
- [ ] contract EF2 GET efforts/cite
- [ ] contract UI GET units/index
- [ ] contract VS last-visit checkpoint (local)
- [ ] contract UR GET units/:id/record
- [x] contract UF GET units/:id/file · [evidence](verification.md#unit-files-on-december-20)
- [ ] contract RB GET ribbon
- [ ] contract LH historical lane, queue and wait observations
- [x] contract OP GET ops-status/index and ops-status/:name/data · [evidence](verification.md#lane-and-session-identity-on-december-20)

### Fleet, decisions and capacity

- [ ] contract FL GET fleet
- [ ] contract OG GET fleet/owner-gates
- [x] contract OA POST fleet/owner-answer · [evidence](verification.md#fleet-warnings-and-owner-questions-on-december-20)
- [x] contract GT1 GET vision/gates · [evidence](verification.md#second-pass-review-and-delivery)
- [ ] contract GT2 GET vision/gates/:id
- [ ] contract GA POST vision/gates/:id/resolve
- [x] contract NS notify/state read and write · [evidence](verification.md#fleet-warnings-and-owner-questions-on-december-20)
- [ ] contract DCS decision actions and history
- [ ] contract DE GET decisions and decisions/ledger-line
- [x] contract US1 GET usage/seats · [evidence](work-views.md#seat-allowance-evidence)
- [ ] contract US2 GET usage/credit
- [ ] contract UH GET usage/hourly
- [x] contract UD GET usage/stats · [evidence](verification.md#dispatch-costs-on-december-20)
- [ ] contract UA usage allocation record
- [ ] contract LQ GET launch-queue
- [ ] contract QE scheduling assessment record
- [ ] contract BT cadence-ui/belt
- [x] contract CS cadence-ui/seats · [evidence](work-views.md#shared-fleet-evidence)
- [ ] contract CH cadence-ui/chains
- [ ] contract CY cadence-ui/diary
- [x] contract CL cadence-ui/live · [evidence](verification.md#cadence-live-on-december-20)
- [ ] contract CF cadence-ui/sessions, jobs, gates, vitals, attention, outage, review
- [ ] contract SE1 GET session/history
- [ ] contract SE2 GET session/current
- [ ] contract AG1 POST agent/activity
- [ ] contract AG2 POST agent/error
- [x] contract AS GET agent/stream and agent/session/status · [evidence](verification.md#local-services-on-december-20)
- [ ] contract AM1 POST agent/session
- [ ] contract AM2 POST agent/message
- [ ] contract AC POST agent/spawn

### Build, review and execution

- [ ] contract BA GET build/state
- [x] contract BH GET builds · [evidence](../COMP-ROOM-BUILD/plan.md#build-review-and-attempt-checks)
- [ ] contract SR1 GET stratum-ui/runs
- [ ] contract SR2 GET stratum-ui/runs/:id
- [ ] contract SG stratum-ui/gates
- [ ] contract SS stratum-ui/runs/:id/spec
- [ ] contract SV1 GET stratum-ui/specs
- [x] contract SV2 GET stratum-ui/specs/:name · [evidence](verification.md#second-pass-independent-apps)
- [ ] contract SV3 POST stratum-ui/specs/:name
- [ ] contract PV1 POST stratum-ui/validate
- [ ] contract PV2 POST stratum-ui/plan
- [ ] contract RC runner capability and effective connection read
- [x] contract PT GET pipeline/templates and templates/:id/spec · [evidence](verification.md#template-review-and-execution-controls)
- [x] contract DR1 POST pipeline/draft · [evidence](verification.md#template-review-and-execution-controls)
- [x] contract DR2 GET pipeline/draft · [evidence](verification.md#template-review-and-execution-controls)
- [x] contract DA1 POST pipeline/draft/approve · [evidence](verification.md#template-review-and-execution-controls)
- [x] contract DA2 POST pipeline/draft/reject · [evidence](verification.md#template-review-and-execution-controls)
- [ ] contract PS1 GET pipeline/specs
- [ ] contract PS2 GET pipeline/spec
- [ ] contract PS3 POST pipeline/save
- [ ] contract PS4 POST pipeline/save-as-template
- [ ] contract PC1 GET pipeline/chat
- [ ] contract PC2 DELETE pipeline/chat
- [ ] contract PC3 POST pipeline/chat/cancel
- [ ] contract PC4 POST pipeline/chat
- [ ] contract DS1 POST design/start
- [ ] contract DS2 POST design/message
- [ ] contract DS3 GET design/session
- [ ] contract DS4 GET design/stream
- [ ] contract DV1 POST design/complete
- [ ] contract DV2 POST design/revise
- [ ] contract VA GET validate
- [ ] contract QA GET qa-scope
- [ ] contract RV revision and release evidence record
- [ ] contract AR GET vision/items/:id/artifacts
- [ ] contract RT retry scope preview
- [ ] contract LL GET launch/list
- [ ] contract LP GET launch/plan
- [ ] contract LU POST launch
- [ ] contract BS POST build/start
- [ ] contract LR execution receipt store

### Planning, research and links

- [ ] contract RHE feature-events.jsonl change record and writers
- [ ] contract RHD roadmap_diff MCP reader
- [ ] contract RHS dated roadmap snapshot and coverage index
- [ ] contract RHR scoped roadmap history read for the UI
- [x] contract PJ GET projects and fleet/roots · [evidence](verification.md#project-switching-and-search)
- [ ] contract PG GET projects/:name/graph
- [ ] contract PD GET projects/:name/doc
- [ ] contract MAP1 GET roadmap/map
- [ ] contract MAP2 GET roadmap/map/find
- [ ] contract MI1 GET roadmap/map/units
- [ ] contract MI2 GET roadmap/map/entry
- [ ] contract MI3 GET roadmap/map/ideas
- [x] contract IP GET initiative-paths · [evidence](work-views.md#held-initiative-readings)
- [x] contract PF planning factor and scenario input record · [evidence](work-views.md#planning-factors)
- [ ] contract IT1 GET vision/items
- [ ] contract IT2 GET vision/items/:id
- [ ] contract IT3 POST vision/items
- [ ] contract IT4 PATCH vision/items/:id
- [ ] contract CN1 POST vision/connections
- [ ] contract CN2 DELETE vision/connections/:id
- [ ] contract GL1 GET graph/layout
- [ ] contract GL2 POST graph/layout
- [ ] contract LC1 GET vision/items/:id/lifecycle
- [ ] contract LC2 POST vision/items/:id/lifecycle/branch-lineage
- [ ] contract LC3 POST vision/items/:id/lifecycle/start
- [ ] contract EC POST work-control/editor
- [ ] contract EW1 POST work-control/prepare
- [ ] contract EW2 POST work-control/submit
- [ ] contract EW3 POST work-control/status
- [ ] contract ID GET ideabox
- [ ] contract IE1 POST ideabox/ideas
- [ ] contract IE2 PATCH ideabox/ideas/:id
- [ ] contract IE3 POST ideabox/ideas/:id/discuss
- [ ] contract IL1 POST ideabox/ideas/:id/promote
- [ ] contract IL2 POST ideabox/ideas/:id/kill
- [ ] contract IL3 POST ideabox/ideas/:id/resurrect
- [ ] contract IC capture and promotion receipt record
- [ ] contract FS POST features/scaffold
- [ ] contract DI record discussion and proposal history
- [ ] contract OL1 GET vision/items/:id/loops
- [ ] contract OL2 POST vision/items/:id/loops
- [ ] contract OL3 POST vision/items/:id/loops/:loopId/resolve

### Learning, knowledge and optional services

- [ ] contract PR GET process
- [ ] contract LT process stamps and trend history
- [ ] contract LE guidance and trial record
- [ ] contract FB product feedback evidence link
- [ ] contract SM GET smartmemory/recall
- [ ] contract WQ POST wiki/query/:name
- [ ] contract WF POST wiki/query/ledger
- [ ] contract WG POST wiki/query/graph
- [ ] contract WD1 GET wiki/note
- [ ] contract WD2 POST wiki/query/doc_by_path
- [ ] contract WX Wiki index identity and visibility record
- [x] contract FI GET files and file · [evidence](feature-documents.md#file-service)
- [x] contract JR GET journal and changelog · [evidence](verification.md#delivery-evidence-and-learning)
- [ ] contract JW POST journal
- [ ] contract MY1 GET maya/status
- [ ] contract MY2 POST maya/message
- [ ] contract MY3 POST maya/identity
- [ ] contract MY4 POST maya/writeback-retry

### Shell, policy and devices

- [x] contract HE GET environment-health · [evidence](verification.md#day-and-status-on-december-20)
- [x] contract AV GET stratum-ui/available · [evidence](verification.md#local-services-on-december-20)
- [x] contract CV GET cadence-ui/available · [evidence](verification.md#local-services-on-december-20)
- [ ] contract WV GET wiki/available and identity
- [ ] contract ST1 GET settings
- [ ] contract ST2 PATCH settings
- [ ] contract ST3 POST settings/reset
- [ ] contract PO effective policy read
- [x] contract PA POST auth/pair/init, status and complete · [evidence](verification.md#display-and-separate-windows)
- [x] contract PDV POST auth/refresh, GET auth/devices and DELETE devices/:id · [evidence](verification.md#display-and-separate-windows)

### Panel actions, event transport and recovery

- [ ] contract HY /ws/vision initial state and updates
- [ ] contract FW file watcher subscription
- [ ] contract BU GET lifecycle/budget
- [ ] contract CP GET completions and POST vision/items/:id/completion-projection
- [ ] contract FC POST fleet/projects
- [ ] contract HR POST environment-health/repair-hooks
- [ ] contract AB POST build/abort
- [ ] contract AI GET agent/:id, agents and agents/tree
- [ ] contract AX POST agent/:id/stop
- [ ] contract AXI POST agent/interrupt
- [ ] contract LOG tool invocation and delivery evidence
- [ ] contract VST vision-state.json
- [ ] contract MR optional SmartMemory mirror queue
- [ ] contract AP agent/proxy/stream, session, message, interrupt and session/status
- [ ] contract RLY ops event envelope
- [ ] contract PSW POST project/switch
- [x] contract PCU GET project · [evidence](verification.md#project-switching-and-search)
- [ ] contract GX GET export/roadmap-graph
- [ ] contract GS POST export/roadmap-graph/save
- [ ] contract ABS active-build.json
- [ ] contract HIS build history record

### Additional operations for the proposed records

- [ ] contract RX retry commit operation
- [ ] contract LS execution status lookup
- [ ] contract LO guidance exposure and outcome record
- [ ] contract LG guidance history read
- [ ] contract LD guidance review operation

## Combined roadmap check · December 20

- [x] Match [portfolio dependency maps](dependency-graph.md#across-roadmaps) with recorded links, open a prerequisite in another workspace and restore the owner on Back.
- [ ] Reconcile [three Compose references](dependency-graph.md#three-unresolved-references) with the intended section scope and historical evidence.

- [x] Reject a [same-ID substitute after startup failure](../COMP-ROADMAP-COMPOSE/plan.md#source-identity-on-restart) in both Portfolio views. Keep the local reader available.

- [x] Verify [direct dependents](../COMP-ROADMAP-COMPOSE/plan.md#direct-dependents) on real SmartMemory and Compose comparisons. Exercise cross-owner navigation with a test parent. Actual membership and owner-side execution remain open.

On the record coverage branch based on `3370c768`, the [combined view](../COMP-ROADMAP-COMPOSE/design.md) read a private copy of the parent source with registered real Compose, Stratum, Cadence, Choir and Wiki checkouts. Of 527 named Compose table entries, 488 have local records after restoring 57 rows. The other 39 reference Stratum. The migration reproduced the original table exactly before the two membership records were updated. No changes were made to the operational queues or parent roadmap.

A temporary declaration classified three integration rows and nine child references. Seven parent rows still need classification. The comparison read 488 Compose, 149 Stratum, 93 Cadence and 20 Choir records. Wiki had no readable roadmap. This provisional selection is not a production total. The browser exercised search, expansion, child detail, Back, the missing source and narrow layout at 390 pixels. The [contract checks](../../../test/roadmap-composition.test.js) also cover a parent with links alone, a shared descendant, same-code work, drift and unavailable registrations. Deployment, writer enforcement and full lifecycle validation remain open.

The second reader check reproduced three failures before the fix. Mixed legacy folders lost parent evidence, a preserved table could duplicate the current status, and malformed folder-only records produced no diagnostics. After the correction, the CLI returned 527 unique named rows for Compose including external references, 149 for Stratum, 93 for Cadence and 20 for Choir. All four Markdown renders matched their normal generators byte for byte. The private combined browser check counted 753 items with 468 confirmed completions, one confirmed block and four records to verify. The missing Wiki source keeps that total partial.

The December 20 [launch response checks](../../../test/launch-scope.test.js) reproduced three cases where ambiguous output released a claim. After correction, all six malformed or conflicting cases retained the hold in isolated HTTP tests. The first launch recheck confirmed shared checks for both filed-unit routes. The [queue tests](../../../test/queue-identities.test.js) verify that Process and the unit index retain both original and supplemental sources. The [filed launch check](work-views.md#recover-a-filed-launch) recovered a stored decision without a second submission. Remaining work includes lifecycle and CLI build submission checks, executor verification of approved bytes and proof of attempt identity in both launch views. LS stays open across retry and batch starts.

## Combined planning check · December 20

- [x] Compare a private [cross-workspace shortlist](work-views.md#combined-shortlists) in Portfolio, trace a shared prerequisite and review the selected wave against one fleet reading.
- [x] Carry exact owner IDs through [readiness, parallel paths and return](work-views.md#owner-readiness-from-portfolio). Keep external dependencies, stale sources and lost selections out of the local wave proposal.
- [x] Match a [held initiative reading](work-views.md#initiative-review-in-portfolio) against both current roadmaps. Keep missing sources, changed records and held steps out of new selections.
- [ ] Verify current planning inputs, admission and an approved owner-side execution before closing flow 014 or QE.
- [x] Verify [read-only planning across two real roadmaps](work-views.md#local-planning-sources), without activating the second workspace or exposing an owner action for it.
