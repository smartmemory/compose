# Compose wave audit · 19 December 2026

[Production readiness checklist](readiness.md) · [128 tasks](flows.md) · [Acceptance plan](plan.md) · [Prior connected checks](verification.md) · [Backend inventory](#backend-inventory) · [What the screens cannot establish](#what-the-screens-cannot-establish)

**Read the roadmap first.** [1A Understand the plan](#1a--understand-the-plan) → [1B Understand the current state](#1b--understand-the-current-state) → [2 Monitor](#2--monitor) → [3 Control](#3--control) → [4 Plan](#4--plan). Start with the eight-task SmartMemory experiment. Retain the accepted frame, links, preferences, approvals and visual fidelity as rooms are rebuilt.

**117 original tasks have a main implementation path. Zero require a candidate just to find that original capability.** This is a reuse count. The redesigned screens are a separate deliverable. The study still runs on fictional records. This source review does not establish end-to-end acceptance for any redesign. Ten specific checks remain open, including a reproducible recovery failure.

**Backend estimate** · [187 entries](#backend-inventory) across five systems. 29 are new to the integration, 129 have a proposed change and 29 can be reused. The 158 new or changed entries are a planning estimate. They include producer records and client contracts as well as service operations. They do not represent 158 missing endpoints or proven defects.

[Wave sizes](#wave-sequence) · [Task register](#task-register) · [Open connected checks](#open-connected-checks)

**19 December addition · [Flow 118](../COMP-ROOM-ROADMAP/plan.md#roadmap-history).** The original 117 remain unchanged in scope. The new history screen is example-only. Show the date, time and change first. Place attribution, reason and approvals behind the selected change. The source check for this addition uses Compose `f8075078`. The interactive example is in study commit `65e938e9`. Other source comparisons retain their original pins from 18 December.

**30 December register update.** [119–122](flows.md#v20-release-additions) cover private builds and budgets. [123–125](flows.md#activity-replay) cover activity and handoffs. [126–128](flows.md#decisions-in-place) cover answers, approvals and applicable decisions. Their source locations refer to the release review tree `3842cbff`. For 124 the source is an input to the [Replay candidate](../COMP-V21-REPLAY/plan.md). A source location alone does not close a checkpoint. The [85 panel checks](v21-panels.csv) include P76–P85 for these ten journeys.

## Scope and evidence

Read-only source comparison. No build, data migration, action, deployment or new connected test. Installation, permissions, reachability and current data quality are **unknown** unless separately observed in [verification.md](verification.md). The source register is the original task column of [flows.md](flows.md). The 75 panel examples belong to 47 of those tasks and add no extra task IDs (S:PANELS.md:7–15,35–37). They do add actions such as abort, interrupt and repair.

| Snapshot | Command evidence and consequence |
| --- | --- |
| M · Compose remote main | `git ls-remote origin refs/heads/main` returned `0a2b79423dd38d622f2b7c50485511c607eeda80`. Unprefixed paths below use this tree. Local main `6dd60a16` was two ahead and eight behind. `git diff origin/main main -- docs/features/COMP-ROOM-ACCEPTANCE/flows.md` was empty. |
| Accepted frame · `2301d2970b14` | `git rev-list --left-right --count origin/main...2301d297` returned `18 0`. `git diff 2301d297 origin/main -- src` was empty. Already included. The acceptance boundary is the frame (verification.md:5,15 and src/overview/RoomFrame.jsx:2–11). |
| P · Work pilot `1af14407` | Same comparison returned `0 9`. `git diff --shortstat origin/main 1af14407` returned 72 files, +6819, −40. Handoff detail and graphical link editing extend 002, 046 and 056 (P:src/overview/Handoffs.jsx:83–86, P:src/overview/Relationships.jsx:38,154–170). The local editor is guarded and the monitor can be disabled (P:server/work-control-routes.js:8–18,42–49). |
| S · UX study `02309927` | Same comparison returned `17 18`. `git diff --shortstat origin/main...02309927` returned 216 files, +14765. Study paths start at `design/compose-ux/`. S:README.md:3,13–23,43–57 and S:SPECIFICATIONS.md:5 distinguish examples from production. Keep generated examples and private captures outside the app. |
| O · ops `8d7375f270` | Source adapters use this revision. The owner decisions are in the 18 December entries of `status/compose-current.md` at 16:40, 17:00, 17:10 and 17:20 SGT. Full fidelity, all rooms visible, unwired controls inert or a small “Coming soon” notice, owner-only use. The 19 December decision below supersedes that proposed order and the earlier all-rooms port. |

**Delivery basis.** See the 19 December order and delivery method in ops (working copy), `status/compose-current.md:84–88`. Keep the existing shell and data adapters where useful. Implement new rooms from the approved mockups, retaining the old views as wiring references. Expose unfinished destinations safely with unavailable states or a small coming-soon notice. Demonstration data stays outside the product. Review each slice for fidelity at 320, 390, 768 and 1440 px, light and dark, keyboard and assistive access. Retain the eight frame regression cases from `2251093f`.

**How to read the counts.** For each original intent, take the first applicable status. **Live** in this audit means a main implementation backed by real project, tool or local state, including a local interaction that needs no server. **Candidate** means a real path only on the candidate or pilot. **Example** means only a simulation. **Absent** means no implementation found in those cuts. A working subset counts once under its original intent, with limitations named in the row. For instance, 059 has real history and a restart control. It lacks a demonstrated safe retry of one attempt. Asterisked rows need connected checks. An unavailable optional installation does not erase its code path.

**Design delta.** Read the final column as outstanding work for the approved design, even on live rows. P adds limited real-data paths above. Treat every S-only visualization, value, branch, confirmation and state transition as an example until its corresponding check passes. The original study linked 117 tasks to 100 destinations (verification.md, “Offline design checks”). Equating destinations or the 107 mapped examples to live tasks would mix three different measures.

## Wave sequence

**Owner decision · 19 December 2026.** 1A replaces the proposed Monitor experiment. Start with real SmartMemory roadmap records in a fixed, read-only scope. After 1A, connect the portfolio and live work in 1B. Reuse those readings in Monitor, confirm execution commands in Control, then enable plan changes in Plan. The product still opens on Monitor by default. A saved link or explicit preference still wins.

| Finish wave | Tasks | S | M | L | XL | Live | Candidate | Example | Absent |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1A · Understand the plan | 8 | 1 | 2 | 5 | 0 | 7 | 0 | 1 | 0 |
| 1B · Understand the current state | 8 | 0 | 6 | 2 | 0 | 8 | 0 | 0 | 0 |
| 2 · Monitor | 66 | 5 | 33 | 28 | 0 | 65 | 1 | 0 | 0 |
| 3 · Control | 28 | 0 | 6 | 17 | 5 | 28 | 0 | 0 | 0 |
| 4 · Plan | 18 | 0 | 10 | 7 | 1 | 18 | 0 | 0 | 0 |
| Total | 128 | 6 | 57 | 59 | 6 | 126 | 1 | 1 | 0 |

Each task appears once, under the wave that delivers its primary outcome. A read can ship earlier than its action. Sizes cover the remaining integration and checks across the full task. S is direct reuse, M a scoped adapter, L a cross-source interaction and XL a substantial execution or editing contract. Shared work overlaps those estimates. The backend inventory describes the finished product. Its full set of keys is never an entry requirement for a wave.

### 1A · Understand the plan

**Measured experiment · eight tasks, one roadmap room, no live feed.** Use the [approved study](design.md#study-access) and [Roadmap plan](../COMP-ROOM-ROADMAP/plan.md). Keep the accepted frame and expose unfinished destinations with honest unavailable states. Build the room from the mockups, using prior UI code as a wiring reference. Share controls as the first room needs them. The former XL step to port every room before real use is retired.

| Order | Tasks | Working result on one dated SmartMemory cut | Boundary |
| --- | --- | --- | --- |
| 1 · Roadmap | 039, 045 | Search by ID or title. Drill through the program, reopen a parent, switch map and list with selection intact. Reconcile included, excluded and unresolved records. | Read the existing catalog and hierarchy. No multi-project polling, layout writes or remapping. |
| 2 · Feature detail | 041, 050 | Open the selected feature, status, design, plan and recorded evidence. Show the actual source and revision. Return to the same filtered selection. | Use scoped files and existing links. Missing Wiki, active jobs or unknown associations cannot block the reader. |
| 3 · Dependencies | 042, 013, 005 | Follow prerequisites and dependents in graph and rows. Show blockers, joins, parallel branches and tied limiting chains for one target. | Derive from that cut. Use a time-based critical path only with comparable remaining durations. Otherwise label longest chains in steps. Flag cycles and unresolved edges. No seat or launch inference. |
| 4 · History | 118 | Open a dated timeline from Roadmap or a feature. Show when and what changed, with zone. Reveal actor, reason and approval only on request. | Read existing events through RHD and a scoped UI read (RHR). Compare visually only when both same-scope snapshots are trustworthy. Explain missing coverage and keep the timeline usable. |

**Minimum sources.** Use the scoped roadmap and item readers (MAP1, MAP2, MI2, IT1, IT2), file reader FI, recorded links and IP where present. Derive the row view from the same graph even if the current effort feed is unavailable. RHE is the existing event source. Its writer changes, historical backfill, new snapshot index RHS, richer planning factors PF, live sessions and independent tool installs are outside this experiment. Preserve the input cut and record discrepancies separately. Do not edit source data to make a test pass.

- [ ] Before porting, pin the study revision, SmartMemory revision or capture time, scope and timezone. Write checks for the eight IDs. Reconcile sample counts, named features, edges and event timestamps with independent source reads.
- [ ] Compare the same widths against the mockup, including Graph, List, detail, History, keyboard return and narrow layouts. Exercise an unavailable document, an unresolved dependency and a date without adequate history. Verify no launch, approval, editing, scheduling or live feed request is needed.
- [ ] Have the owner locate the program, open a chosen feature, explain the limiting path and identify a dated change without either agent guiding navigation. Record pass, failure or unknown for each with evidence. Note where missing inputs limit an answer.
- [ ] Record actual slice spend from the project report, review findings, corrections and remaining gaps before extrapolating cost. A missing cost reading stays unknown. Retain passing checks and repeat only affected cases.

### 1B · Understand the current state

**Eight tasks.** Bind the portfolio to the roadmap first, then attach live observations. Build just the identity and freshness logic shared with wave 2. A disconnected activity source leaves 1A usable.

- [ ] **Portfolio · 031, 029, 035, 044.** Switch project, drill into repositories and modules and return. Identify workspace, project, repository, feature and source revision. Preserve unresolved and shared records outside confirmed totals. No status from another workspace may survive a switch.
- [ ] **Current activity · 003, 040, 002, 079.** Follow a named feature to the work running against it and back. Distinguish unit, job, run, optional wave, step and immutable attempt. Show responsibility, last verified event and next check. Keep unmapped observations visible and labeled. Do not join by title or folder alone.
- [ ] **Shared reads.** Reuse RS and VST for canonical records, ED for typed relations, JF and RLY for events, AT and BA for attempts, and OBS for observation time, coverage, last success and error. Evaluate the WK and WR pilot only where an existing handoff is available. Keep ingest, control activation and record repair outside the read path.
- [ ] Delay a previous project response, reorder two attempts, disconnect after a successful read and restore service without a new event. Show last-known age, stale, failed, denied, confirmed empty and filtered empty distinctly. Reconcile feature, portfolio and activity counts at one cut. Eliminate double counting before widening to Monitor.

### 2 · Monitor

Use the same 1B readings for all four monitoring destinations. The 55 tasks below count **entry points** in [flows.md](flows.md). The wave table counts **finished tasks**, including supporting reads. These totals overlap. An early read remains available while a mutation waits for its own wave.

| Destination | Read coverage | In 1B | Finish in 2 | Finish in 3 | Finish in 4 |
| --- | ---: | --- | --- | --- | --- |
| Monitor | 32 | 002, 040 | 001, 011, 012, 015, 016, 017, 018, 019, 021, 023, 025, 026, 027, 091, 092, 095, 100, 101, 109, 116 | 007, 090, 093, 097, 099, 102, 104, 105, 106 | 096 |
| Fleet | 13 | 079 | 008, 009, 022, 028, 076, 077, 078, 080, 081, 094, 103, 107 | None | None |
| Cadence | 6 | None | 047, 071, 072, 073, 074, 075 | None | None |
| Stratum | 4 | None | 067, 068, 069 | 070 | None |
| Total | 55 | 3 | 41 | 10 | 1 |

Read all 55 by Monitor. Three already have a 1B path. Of the original 62 tasks finishing in wave 2, 41 belong to these four destinations and 21 cover linked evidence, other tools and navigation. The 11 later finishes retain read-only context in Monitor. Their buttons remain inert until their own wave. Check those destinations independently. The four additional reads in 123–125 and 128 bring the Monitor wave to 66 tasks. The six actions in 119–122 and 126–127 finish in Control.

- [ ] Monitor shows the actual work, decisions and risk. Compare Flow, Skyline, Board and Lanes, preserve weekly coverage, narrow screens, source timestamps and return focus. Verify 015 against a fresh index and the saved visit mark.
- [ ] Fleet explains the queue, limiting allowance, usage, sessions and unknown capacity. Cadence ties waits, diary and chains to the scoped unit. Stratum follows an exact run through parallel attempts, evidence and joins. Verify 022 and 094 against connected sources.
- [ ] Connect feature tabs, revision comparison, decision records, Wiki, phone and detached reads as their sources become available. Preserve Learning trends, weighted rework, guidance history and later outcomes. Do not infer that guidance caused improvement. Independent integrations cannot delay the core monitoring views.
- [ ] Use the same attempt and evidence for read-only previews of pending gates, launch scope, past failures and recovery. Inspecting the work cannot answer, start, interrupt, retry or abort it.

### 3 · Control

- [ ] Read the exact workflow version, effective capabilities and required checks before enabling drafts, workflow configuration, responses, pairing, interventions or other writes. Keep the independent Stratum editor and connection choices available. Check authority and consent again at submission.
- [ ] Require one reviewed scope, an idempotent request and a durable receipt across UI, CLI and MCP. Test stale scope, lost acknowledgement, duplicate submission, parallel passes and unchanged approvals before exposing each action. Keep assignment, typed work links and recovery in their [existing dependency order](control.md#planned-implementation).
- [ ] Confirm a single start and its result before batch, retry, stop or abort. Verify 051, 059, 070 and 099 individually. Keep the current launcher until cutover is separately proven. Execution uses the recorded plan revision. No roadmap edits are necessary to run filed work.

### 4 · Plan

- [ ] Compare initiatives, people, calendars, release constraints, competing files and alternatives. Keep shortlists and scenarios reversible. Show exclusions and unknown estimates. The single-target read in 1A remains independent of these tools.
- [ ] Enable creation, research, promotion, prioritization, graph organization, relationship editing and mobile changes. Preview semantic changes separately from layout. Reject stale writes and invalid links. Confirm the exact resulting revision through the History view with its timestamp, source and recorded reason where available.
- [ ] Complete the [acceptance walkthrough](plan.md) across all 128 tasks. Preserve 104, 107 and 115 as connected checks on their respective hosts. Keep approvals, private data boundaries and the return path through every tool.

**Dependencies and scope.** The arrows in the release order describe usable increments. No whole-room prerequisite should make a reader wait for that room's later editor. The existing frame and final integration links stay in force. The owner has settled the order. This filing grants no additional launch, production cleanup, merge or release authority.

## Task register

Each ID appears once under its finish wave. The source column points to the original implementation. Backend keys include later enhancements and shared dependencies, as detailed in the [inventory](#backend-inventory). A local interaction needs only the shell. See [the register](flows.md) for each primary room plan.

### 1A · Understand the plan tasks

| ID | Original task | Main path | Size | Source on main | Backend keys | Remaining work |
| --- | --- | --- | --- | --- | --- | --- |
| 039 | Find a record in the whole roadmap | live | L | `src/components/roadmap/RoadmapMapView.jsx:231` | MAP1, MAP2, MI1, MI2, MI3, PF | [Check counts and task navigation](reader-continuity.md#find-a-record) and retain unresolved records. |
| 045 | Scan and compare records | live | M | `src/components/vision/TreeView.jsx:149` | IT1, IT2, VST | [Keep selection and filters](reader-continuity.md#scan-and-compare) across List and Graph. Stack details on phones. |
| 041 | Follow feature evidence | live | L | `src/components/roadmap/RoadmapMapView.jsx:231` | MI1, MI2, MI3, ED, WD1, WD2, CP, RS, WX | Identify the feature revision behind work, initiative and docs. |
| 050 | Read feature documents in context | live | M | `src/components/vision/ContextFilesTab.jsx:39` | FI, WD1, WD2, WX | [Read the selected version](feature-documents.md#files-in-context) independently of Wiki availability. |
| 042 | Read dependency topology | live | L | `src/components/vision/GraphView.jsx:599` | IT1, GL1, IP, VST | Preserve groups, filters, zoom, legend and accessible rows. [Reading check](dependency-graph.md#dependency-topology) |
| 013 | Read the path as rows | live | S | `src/overview/Paths.jsx:41` | EF1, EF2, OBS | Render rows from the same scoped dependency graph, preserving edge order and selection. No live effort read is required. [Reading check](dependency-graph.md#effort-rows) |
| 005 | Find the limiting chain | live | L | `src/overview/InitiativeChains.jsx:127` | IP, PF | Show recorded prerequisites, ties and joins. Use remaining steps when durations are missing. Scenario inputs wait for wave 4. [Reading check](dependency-graph.md#limiting-chains) |
| 118 | See when and how the roadmap changed | example | L | `lib/feature-writer.js:619` | RHE, RHD, RHS, RHR, DE, OBS, ED, MAP1 | Start with dated events and zone. Expand for source, actor and reason. Compare only two compatible, verifiable cuts. |

### 1B · Understand the current state tasks

| ID | Original task | Main path | Size | Source on main | Backend keys | Remaining work |
| --- | --- | --- | --- | --- | --- | --- |
| 031 | Switch the working project | live | M | `src/components/ProjectSwitchPopover.jsx:12` | WS, PJ, FC, PSW, PCU | Reject old replies and restore only in-scope focus. |
| 029 | Orient to the project | live | M | `src/components/vision/DashboardView.jsx:202` | PJ, IT1, BH, GT1, GT2, BA, ABS, HIS, VST, AT, OBS, JF, RS, RLY | Show project scope, real recent work and the revision under review. |
| 035 | Move from project to module | live | M | `src/components/vision/ProjectsHome.jsx:84` | PJ, PG, PSW, PCU | Drill project to lane to module with a reversible path. |
| 044 | Read a multi-module project | live | L | `src/components/vision/ProjectGraphView.jsx:27` | PG, PD | Open multiple subgraphs without losing parent selection or module identity. |
| 003 | Trace a single effort | live | M | `src/overview/Paths.jsx:31` | EF1, EF2, ED, OBS, RS | Follow typed links both ways and retain unresolved ends. |
| 040 | Inspect a block on Day | live | M | `src/components/roadmap/RoadmapMapView.jsx:231` | MI1, MI2, UI, OBS | Carry a block filter to Day and back without widening scope. |
| 002 | Find the work behind a number | live | L | `src/overview/Work.jsx:42` | EF1, EF2, UR, WK, EV1, EV2, AT, WR, OBS, JF, RS, RLY | Open the exact attempt and restore drawer position. |
| 079 | Trace a session to a feature | live | M | `src/components/vision/SessionsView.jsx:27` | SE1, SE2, ED, CF, RS | Explain unmatched sessions instead of guessing from labels. |

### 2 · Monitor tasks

| ID | Original task | Main path | Size | Source on main | Backend keys | Remaining work |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | Read the situation | live | L | `src/overview/Overview.jsx:59` | EF1, EF2, UI, FL, OG, US1, US2, RS, JF, WR, OBS, MR, RLY, WK | Combine decision, work and limiting allowance at one observation time. |
| 011 | Read the key and data boundaries | live | S | `src/overview/Overview.jsx:271` | Local | Keep a keyboard-readable legend and mark uncovered periods. |
| 012 | Check the history of an effort | live | M | `src/overview/History.jsx:19` | EF1, EF2, RB, EV1, EV2, HY, OBS | Link each milestone to its source and distinguish inferred dates. |
| 015 | Check what changed since the last visit | live * | L | `src/components/ribbon/DayView.jsx:170` | UI, VS, OBS, RHE, RHD, RHR | Reconcile the visit mark and index before reporting a delta. |
| 016 | Locate a bottleneck in Flow | live | L | `src/components/cockpit/ops/looks/FlowLook.jsx:65` | UI, BT, LH, OBS | Keep lane and time grouping, named marks and a list alternative. |
| 017 | Read the rhythm in Skyline | live | L | `src/components/cockpit/ops/looks/SkylineLook.jsx:97` | UI, LH, OBS | Expose bucket bounds and members, including partial intervals. |
| 018 | Read the names on the Board | live | M | `src/components/cockpit/ops/looks/BoardLook.jsx:41` | UI, BT, OBS | Show names and evidence for stuck, moving and landed work. |
| 019 | Follow a unit without leaving Day | live | M | `src/components/cockpit/ops/looks/UnitRecord.jsx:186` | UR, UI, UF, WK, OBS, JF, RS, RLY | Restore the same unit, mark and day across all looks. |
| 020 | Look beyond today’s active set | live | M | `src/components/cockpit/ops/LiveWorkView.jsx:467` | UI, MAP1, MAP2, OBS | Distinguish quiet, filtered and unreadable lanes. |
| 021 | Inspect time across lanes | live | L | `src/components/ribbon/DayRibbon.jsx:116` | RB, LQ, LH, OBS | Keep overlaps and unknown spans through range changes. |
| 025 | Read Day on a narrow screen | live | M | `src/components/ribbon/now/DayPhone.jsx:53` | RB, UI, US1, US2, OBS | Expose labels and equivalent full charts on a narrow screen. |
| 026 | Compare several days | live | L | `src/components/cockpit/ops/LiveWorkView.jsx:467` | UI, LH, OBS | Report coverage per day. A landing-only week cannot show queue history. |
| 027 | Read the brief behind a unit | live | M | `src/components/cockpit/ops/looks/UnitRecord.jsx:186` | UF, UR, WK, OBS, JF, RS, RLY | Pin brief and report to the attempt, with distinct missing and denied states. |
| 091 | Find work globally | live | L | `src/components/vision/shared/CommandPalette.jsx:58` | EF1, EF2, MAP1, MAP2, IT1, OBS, VST | Group results by scope and kind and never reuse a hit after switching project. |
| 092 | Understand who needs attention | live | M | `src/components/cockpit/notify/InboxDrawer.jsx:132` | NS, OG, GT1, GT2, CF, FL, OA, MR, VST, JF, OBS, RLY | Separate read, cleared, answered and still blocking. |
| 095 | Follow a persistent warning | live | S | `src/components/cockpit/OpsStrip.jsx:21` | FL, IT1, BU, NS, GT1, GT2, OA, JF, OBS, VST, RLY | Link the warning to its precise source and preserve return focus. |
| 100 | Investigate a selected item | live | L | `src/components/cockpit/ContextItemDetail.jsx:43` | IT1, IT2, SE1, FI, SM, BA, AG1, AG2, HY, ABS, VST, AT, OBS, JF, RS, RLY | Keep tabs synchronized to one item, with per-source failure states. |
| 008 | Check whether work can fit | live | L | `src/overview/Capacity.jsx:79` | US1, FL, CS, QE, OBS, JF, RLY | Show the binding limit separately from dispatch eligibility. |
| 009 | Explain the queue | live | M | `src/overview/Capacity.jsx:200` | FL, QE, BT, JF, OBS, CS, RLY | Explain holds, decision time and the next evaluation. |
| 022 | Explain a lane’s wait | live * | L | `src/components/ribbon/lane/LaneDrawer.jsx:17` | RB, LH, CS, OBS | Join a recorded wait to the correct lane and allowance window. |
| 023 | Check consumption while monitoring | live | M | `src/components/ribbon/DayView.jsx:86` | US1, US2, FL, OBS, JF, RLY | Keep meter time and limit when opening Usage. |
| 028 | Compare spend by hour | live | M | `src/components/usage/UsageChart.jsx:13` | UH, UA, FL, JF, OBS, RLY | Compare closed hours in one timezone and label the open hour. |
| 076 | Inspect live work from Fleet | live | M | `src/components/cockpit/OpsView.jsx:20` | UI, BT, UR, OBS, WK, JF, RS, RLY | Reuse Day records and preserve the Fleet return point. |
| 077 | Read progress for one lane | live | L | `src/components/cockpit/OpsView.jsx:20` | OP, CH, OBS, BT | Connect notices, landed rows and graph to the same lane snapshot. |
| 078 | Check fleet operations | live | L | `src/components/vision/SessionsView.jsx:27` | FL, CF, OG, QE, CS, JF, OBS, MR, RLY | Keep warnings, owner questions and readiness distinct. |
| 080 | Explain a spike in usage | live | L | `src/components/usage/UsageView.jsx:140` | UD, UH, UA, SE1, FL, JF, OBS, RLY | Reconcile cost by model, session and selected interval. |
| 081 | Compare seat use with dispatched usage | live | L | `src/components/usage/UsageView.jsx:140` | FL, US1, US2, UD, UA, JF, OBS, RLY | Show the unmatched remainder and distinguish failed reads from zero. |
| 094 | Check connection and health | live * | M | `src/components/cockpit/EnvironmentHealthPanel.jsx:99` | HE, AV, SE2, HR, OBS, CV, WV | Retain last successful observation through disconnect and recovery. |
| 103 | Inspect active agents | live | M | `src/components/AgentStream.jsx:408` | AG1, AG2, SE1, SE2, AS, AI, AM1, AM2, AX, AXI, LOG, AP | Associate relays and errors with the right agent and attempt. |
| 047 | Follow the report into Cadence | live | M | `src/components/roadmap/RoadmapMapView.jsx:231` | MI1, MI2, UR, BT, WK, OBS, JF, RS, RLY | Require a unique unit match before opening the board. |
| 071 | Find a unit and its blocker | live | M | `src/components/cockpit/CadenceView.jsx:98` | BT, UR, WK, OBS, JF, RS, RLY | Carry unit scope and show the recorded blocker and its source. |
| 072 | Trace dependencies in a plan | live | L | `src/components/cockpit/CadenceView.jsx:98` | CH, LH, BT | Replay the chain at a chosen instant without implying staffing. |
| 073 | Reconstruct what happened | live | M | `src/components/cockpit/CadenceView.jsx:98` | CY, LH, DE | Order dated events and return to current time without rewriting history. |
| 074 | Check what is active now | live | M | `src/components/cockpit/CadenceView.jsx:98` | CL, BT, CF, OBS | Distinguish a recorded active unit from a stale heartbeat. |
| 075 | Cross from work to resources | live | M | `src/components/cockpit/CadenceView.jsx:98` | CF, FL, UR, JF, OBS, WK, RLY, RS | Preserve identity across sessions, jobs, seats, questions and unit. |
| 056 | Inspect a running step | live | L | `src/components/vision/PipelineView.jsx:27` | BA, SR2, AT, EV1, EV2, WR, HY, LOG, ABS, OBS, JF, RS, WK, RLY | Join the selected step to its attempt, inputs, report and checks. |
| 060 | Investigate a costly or failing step | live | L | `src/components/cockpit/ContextStepDetail.jsx:223` | BA, SR2, AT, UA, BU, AG1, AG2, ABS, OBS, JF, RS, RLY | Explain checks, usage and prior attempts before offering recovery. |
| 067 | Find a run | live | M | `src/components/cockpit/StratumView.jsx:109` | SR1, SR2, AT, OBS, JF, RS, RLY | Retain run filters and surface unavailable or orphaned runs. |
| 068 | Explain a step | live | L | `src/components/cockpit/StratumView.jsx:109` | SR1, SR2, AT, OBS, JF, RS, RLY | Follow branches and joins to an exact attempt with equivalent rows. |
| 069 | Trace a blocked approval | live | M | `src/components/cockpit/StratumView.jsx:109` | SG, GT1, GT2, VST | Require an exact gate match or show the scoped gate list. |
| 063 | Trace a past decision | live | M | `src/components/cockpit/DecisionsPane.jsx:122` | DE, WD1, WD2, WX | Restore filtered history and link the original line and superseding decision. |
| 101 | Compare revisions and evidence | live | L | `src/components/vision/ItemDetailPanel.jsx:423` | LC1, LC2, AR, RV | Display actual base and head, changed files and evidence for each. |
| 024 | Move from daily work to the longer trend | live | S | `src/components/ribbon/DayView.jsx:86` | PR, OP, OBS | Carry the selected lane and date to the longer trend. |
| 064 | Assess whether delivery is improving | live | L | `src/components/cockpit/ProcessView.jsx:59` | PR, LT, LE, FL, LO, LG, LD, OBS, JF, RLY, RHE, RHR | Preserve five aligned sparklines, denominators and stale readings. Link to trials. |
| 065 | See where work comes back | live | L | `src/components/cockpit/ProcessView.jsx:59` | PR, LT, LE, LO, LG, LD, OBS | Keep weighted rework loop, source table and unmeasured splits. |
| 066 | Compare two lanes | live | L | `src/components/cockpit/ProcessView.jsx:59` | PR, LT, LE, FB, FL, LO, LG, LD, OBS, JF, RLY | Align comparable populations and distinguish observed outcomes from attribution. |
| 010 | Move to a room | live | S | `src/overview/RoomFrame.jsx:62` | Local | Preserve the requested room even while its tool is offline. |
| 052 | Follow one feature into all three apps | live | M | `src/components/cockpit/ContextItemDetail.jsx:43` | WD1, SR2, BT, ED, WQ, AV, CV, WV, WX, AT, OBS, RS, JF, RLY | Show only valid scoped destinations and preserve the return trail. |
| 082 | Find a document | live | M | `src/components/cockpit/WikiView.jsx:422` | WQ, WX | Keep scoped search, ranked results and honest index freshness. |
| 083 | Explore how documents connect | live | L | `src/components/cockpit/WikiView.jsx:422` | WG, WX | Support bounded neighbor expansion, graph recovery and list equivalence. |
| 084 | Browse a subject | live | M | `src/components/cockpit/WikiView.jsx:422` | WQ, WX | Retain subject, folder and collection context. |
| 085 | Gather evidence for a feature | live | M | `src/components/cockpit/WikiView.jsx:422` | WQ, ED, WX, RS | Distinguish a related document from evidence owned by this feature. |
| 086 | Read the source of a decision | live | M | `src/components/cockpit/WikiView.jsx:422` | WQ, WD1, WD2, WX | Follow an indexed decision to its source and replacement. |
| 087 | Find where material came from | live | M | `src/components/cockpit/WikiView.jsx:422` | WQ, WX, WD1, WD2 | Identify origin, revision and last successful sync. |
| 088 | Review the record over time | live | M | `src/components/cockpit/WikiView.jsx:422` | WF, WD1, WD2, WX | Preserve window and exact ledger line on return. |
| 089 | Read the selected document | live | M | `src/components/cockpit/WikiView.jsx:422` | WD1, WD2, WX | Keep document, source and permission boundaries in both shells. |
| 107 | Recover from a rendering failure | live * | L | `src/App.jsx:132` | HE, AV, AS, OBS, CV, WV, AP | Isolate a failed panel and retry only its read. Keep reduced mode usable. |
| 108 | Move between rooms and panes | live | S | `src/overview/RoomFrame.jsx:62` | Local | Keep pane shortcuts scoped to the active surface. |
| 109 | Trace a shared selection | live | M | `src/components/cockpit/HostScopeChip.jsx:30` | AV, ED, CV, WV, RS | Offer follow, clear and restore with explicit scope in each tool. |
| 110 | Check status remotely | live | L | `src/mobile/tabs/StatusTab.jsx:11` | FL, US1, US2, OG, HE, NS, CF, JF, OBS, MR, RLY | Reconcile remote totals with the same dated desktop selection. |
| 116 | Inspect the tracker in a separate window | live | M | `src/components/PopoutView.jsx:45` | IT1, IT2, ST1, GT1, GT2, NS, HY, VST, OBS | Restore the precise tracker selection and isolate each window. |
| 117 | Read a standalone file or graph | live | M | `src/components/PopoutView.jsx:85` | FI, FW | Reopen the requested graph or file safely and remove only its recent entry. |
| 123 | Watch live collaboration | live | L | `src/components/cockpit/ops/LiveWorkView.jsx:435` | ARP, JF, OBS, WR, WK, LH | P80 · Expand a live group and compare lane totals with dated readings. Keep the last good reading and age visible during a pause. |
| 124 | Replay a selected interval | candidate | L | `lib/roadmap-activity.js:144` | ARP, JF, OBS, WK, LH | P81 · The existing reader supplies evidence. Verify the replay cursor and event list across midnight, late arrivals, duplicate events and return from a detail. Hide later outcomes. |
| 125 | Trace a handoff to its attempt | live | M | `src/overview/Handoffs.jsx:45` | ARP, RLY, WR, WK, LR, OBS | P82 · Separate sent and acknowledged times. Match the recipient attempt and return to the same interval. Keep an unmatched transfer unresolved. |
| 128 | Trace which decision applies | live | L | `src/components/cockpit/DecisionsPane.jsx:4` | DCS, DE, WD1, WD2, WX | P85 · Trace a scoped replacement from filtered history. Preserve the earlier reason and source. Show ambiguity if current authority cannot be established. |

### 3 · Control tasks

| ID | Original task | Main path | Size | Source on main | Backend keys | Remaining work |
| --- | --- | --- | --- | --- | --- | --- |
| 030 | Review a pending project gate | live | L | `src/components/vision/DashboardView.jsx:410` | GT1, GT2, GA, AR, RV, VST | Present the artifact delta and recheck the pending revision. |
| 061 | Check correctness | live | L | `src/components/vision/ValidateView.jsx:26` | VA, RV, LOG | Show severity, revision and required checks still missing. |
| 062 | Determine what needs testing | live | M | `src/components/vision/QaScopeView.jsx:39` | QA, RV | Keep affected, adjacent and unmapped files separate from tests actually run. |
| 007 | Answer an owner question | live | L | `src/overview/Overview.jsx:337` | OG, OA, GT1, GT2, EV1, EV2, RS, MR, VST | Inspect in wave 2. Answer in wave 3. Refresh authority and blocked work before replying. |
| 093 | Resolve a gate in place | live | L | `src/components/cockpit/notify/GateControls.jsx:31` | GT1, GT2, GA, EV1, EV2, RV, OG, VST, MR | Revalidate target, authority and evidence before accepting an outcome. |
| 102 | Track unfinished questions | live | M | `src/components/vision/OpenLoopsPanel.jsx:175` | OL1, OL2, OL3, DI | Preserve the resolution reason without answering a gate. |
| 055 | Start from a template | live | L | `src/components/vision/TemplateSelector.jsx:17` | PT, DR1, DR2, DA1, DA2, PS1, PS2, PS4 | Preview the resolved steps and separate draft approval from a run. |
| 057 | Author a workflow in Compose | live | XL | `src/components/vision/PipelineEditor.jsx:44` | PS1, PS2, PS3, PS4, PV1, PV2, RC | Keep graph, list and YAML equivalent. Validate dependencies and effective runner. |
| 058 | Check a proposed pipeline change | live | L | `src/components/vision/PipelineChatPane.jsx:99` | PC1, PC2, PC3, PC4, PS1, PS2, PS3, PV1, PV2 | Compare against the correct base and revalidate before applying a diff. |
| 070 | Inspect a flow or start another | live * | L | `src/components/cockpit/StratumBuilderPane.jsx:33` | SS, SV1, SV2, SV3, PV1, PV2, RC | Keep version on round trip and verify save, failure and return independently. |
| 051 | Start from an existing item | live * | XL | `src/components/vision/StartBuildPopover.jsx:19` | LC1, LC3, BS, LP, LR, LS, RS | Bind the selected item to an eligible plan, confirm and find the receipt. |
| 097 | Launch work from the header | live | XL | `src/components/cockpit/LaunchPopover.jsx:27` | BS, LP, LR, LS, RS | Preview new, fix and resume separately with exact scope and holds. |
| 098 | Inspect a filed unit before launch | live | L | `src/components/cockpit/LaunchUnitsPanel.jsx:127` | LL, LQ, LP, LU, LR, LS, RS | Match the selected filed step and reconcile refusal or receipt. |
| 099 | Prepare a batch | live * | XL | `src/components/cockpit/BuildAllGsdControl.jsx:28` | BS, LP, LR, LS, RS | Compare displayed and accepted membership including PARTIAL and external dependencies. |
| 059 | Investigate or retry a build | live * | XL | `src/components/vision/PastBuildsView.jsx:139` | BH, BS, RT, LR, RX, LS, HIS, AT, RS, JF, RLY | Keep history readable first. Preview exactly what restarts and follow its successor. |
| 112 | Follow or start a build | live | L | `src/mobile/tabs/BuildsTab.jsx:14` | BA, BH, BS, LP, LR, AB, HY, LS, ABS, HIS, AT, OBS, RS, JF, RLY | Read current and past runs first. Use the same confirmed launch path. |
| 114 | Check an agent or a gate | live | L | `src/mobile/tabs/AgentsTab.jsx:14` | AG1, AG2, AM1, AM2, GT1, GT2, GA, AS, AI, AX, AXI, AP, VST | Keep prompts separate from approvals and reconcile after reconnect. |
| 090 | Find a change or add a note | live | M | `src/components/vision/JournalView.jsx:38` | JR, JW | Separate a saved note from a change or approval. |
| 104 | Open the colleague panel | live * | L | `src/components/colleague/ColleaguePanel.jsx:274` | MY1, MY2, MY3, MY4, DI | Prove installed scope, disconnection, consent and write-back separately. |
| 105 | Set display or connect a phone | live | M | `src/components/cockpit/DisplayMenu.jsx:8` | ST1, ST2, PA | Keep local appearance separate from device enrollment. |
| 106 | Configure defaults and policy | live | L | `src/components/vision/SettingsPanel.jsx:46` | ST1, ST2, ST3, PO, RC | Show inheritance and effective restrictions independently of stored defaults. |
| 115 | Pair a device | live * | L | `src/mobile/pages/PairPage.jsx:53` | PA, PDV | Test reconnect, expiry and revocation against the paired device. |
| 119 | Merge a retained private build | live | L | `server/build-work-actions.js:54` | BH, HIS, LR | P76 · Inspect the saved copy and destination. Hold a changed revision. Confirm the exact merge, receipt and cleanup after restart. |
| 120 | Discard a retained private build | live | M | `server/build-work-actions.js:56` | BH, HIS, LR | P77 · Show unique files. Cancel without loss, then discard only the reviewed copy in a disposable project. Verify the receipt. |
| 121 | Preview and confirm Build all | live | L | `server/build-routes.js:243` | BS, BA, BH, LR, LS | P78 · Compare the browser and CLI order. Recheck prerequisites at each start and reconcile attempts, independent branches and holds. |
| 122 | Manage a feature cost ceiling | live | L | `server/budget-routes.js:94` | BU, BA, BS, ABS | P79 · Keep warnings distinct from holds. Change the ceiling, retain unpriced usage as unknown and confirm the correct run resumes. |
| 126 | Answer without leaving Decisions | live | M | `src/overview/Overview.jsx:345` | DCS, OG, OA, RS, OBS | P83 · Reply in the row. Reconcile a competing answer and a lost acknowledgment. Return to the exact blocked task and distinguish remaining holds. |
| 127 | Review and act on an approval in place | live | L | `src/overview/Approvals.jsx:15` | DCS, GT1, GT2, GA, AR, RV | P84 · Check responder, scope and revision before acting. Reopen the recorded result and keep changed work waiting for a fresh review. |

### 4 · Plan tasks

| ID | Original task | Main path | Size | Source on main | Backend keys | Remaining work |
| --- | --- | --- | --- | --- | --- | --- |
| 004 | Compare parallel work | live | L | `src/overview/Initiatives.jsx:295` | IP, PF | Keep one revision and selection across lanes, rows and graph. |
| 006 | Compare two initiatives | live | M | `src/overview/InitiativeChains.jsx:204` | IP, PF | Compare at one cut and count a shared step once. |
| 014 | Draft a shortlist | live | L | `src/overview/PlanNext.jsx:26` | IP, PF, QE, CS | Explain exclusions and keep scenarios reversible and private. |
| 043 | Organize or take the graph away | live | L | `src/components/vision/GraphView.jsx:599` | GL1, GL2, AG1, GX, GS, IT1, IT4, VST | Separate layout from edits and label export scope and revision. |
| 046 | Inspect and change an item | live | XL | `src/components/cockpit/ContextItemDetail.jsx:43` | IT1, IT2, IT4, CN1, CN2, LC1, ED, EC, EW1, EW2, EW3, VST, RS, RHE | Preserve item edits. Add scoped link preview, conflict checks and read-back. |
| 096 | Start a new record | live | L | `src/components/cockpit/HeaderOverflowMenu.jsx:19` | FS, IT1, IT3, IC, VST | Choose destination and type before writing, then locate the created record. |
| 032 | Capture or find an idea | live | M | `src/components/vision/IdeaboxView.jsx:574` | ID, IE1, IE3, IC | Preserve origin, uncertainty and the captured ID across a lost reply. |
| 033 | Compare value and effort | live | M | `src/components/vision/IdeaboxMatrixView.jsx:140` | ID, IE2 | Name both scales and distinguish [unscored ideas](idea-comparison.md#matrix-and-analytics). |
| 036 | Compare one idea with related ideas | live | M | `src/components/vision/IdeaboxTriagePanel.jsx:24` | ID, IE2, IL1, IL2 | Keep the [comparison set and outcomes](idea-triage.md#decisions-through-interruption) after interruption. |
| 037 | Inspect the source and discussion | live | M | `src/components/vision/IdeaboxView.jsx:574` | ID, IE2, IE3, DI | Bind [discussion, evidence and priority](idea-comparison.md#capture-and-find-an-idea) to the same idea. |
| 038 | See how ideas become work | live | M | `src/components/vision/IdeaboxAnalytics.jsx:46` | ID, IC | Keep [cohort and destination evidence](idea-comparison.md#promotion-destinations) separate. Check the owning workspace through GET roadmap/reader. |
| 034 | Triage an idea through its lifecycle | live | L | `src/components/shared/IdeaPromotion.jsx:103` | IL1, IL2, IL3, IT1, IT3, IC, VST | Retain source links through promotion, cancellation and restoration. |
| 048 | Pressure-test an idea or feature | live | M | `src/components/vision/ChallengeModal.jsx:239` | AC, AM2, IT1, IT2, IT4, DI, CN1, AP, VST | Separate a prompt and resolution from a reviewed proposed change. |
| 049 | Recover earlier context | live | M | `src/components/cockpit/ContextItemDetail.jsx:43` | SM | Label retrieval scope, source and offline versus verified no hits. |
| 053 | Start or resume design | live | L | `src/components/vision/DesignView.jsx:17` | DS1, DS2, DS3, DS4, DV1, DV2, DI | Resume the exact conversation and distinguish a draft from a decision. |
| 054 | Revisit the reasoning | live | M | `src/components/vision/DesignSidebar.jsx:23` | DS3, DI | Keep evidence and rejected alternatives on their original revision. |
| 111 | Work with a roadmap item on a phone | live | L | `src/mobile/tabs/RoadmapTab.jsx:29` | IT1, IT2, IT3, IT4, IC, VST | Keep the same item identity through mobile creation and return. |
| 113 | Capture a thought away from the desk | live | M | `src/mobile/tabs/IdeasTab.jsx:32` | ID, IE1, IE2, IL1, IC | Recover a mobile capture once and show it on desktop. |

## Backend inventory

[Backend build order and one-time migration](backend-plan.md) · [Local 1A implementation evidence](../COMP-ROOM-ROADMAP/reader-checks.md#backend-verification). The 185 original entries and the Activity Replay and Decisions extensions share one register.

One entry per shared contract or changed operation, with its consuming task IDs across all waves. Changed HTTP operations have individual keys. Unchanged related reads can share a key. Related operations can share one requirement. Proposed reads and writes without an existing URI are described by intent so the implementer can extend the current service. Sizes describe integration complexity per entry. Related operations share work. HTTP names are relative to /api/. File suffixes after a comma are additional line numbers. New means added to the main integration contract, including pilot-only work. Changed means extend or verify the stated guarantee before reuse. Existing means wire through without a planned service change. These are estimates, not claims that an upstream implementation lacks every field.

Owner means the proposed system responsible for the guarantee. Compose owns host adapters and its local checkpoints. Stratum owns runtime semantics. Cadence owns scheduling facts. Ops tools own producer evidence. SmartMemory owns retrieval and knowledge-side evidence here. Wiki and Maya integrations are split by that boundary. Tool anchors on the Compose side establish the consumer contract only. Upstream deployment and exact implementation effort are unknown.

| System | Entries | New | Changed | Existing | S | M | L | XL |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Compose | 156 | 19 | 110 | 27 | 25 | 90 | 40 | 1 |
| Stratum | 10 | 4 | 5 | 1 | 1 | 3 | 5 | 1 |
| Cadence | 8 | 2 | 5 | 1 | 0 | 6 | 2 | 0 |
| SmartMemory | 7 | 1 | 6 | 0 | 0 | 7 | 0 | 0 |
| ops tools | 6 | 3 | 3 | 0 | 0 | 2 | 4 | 0 |
| Total | 187 | 29 | 129 | 29 | 26 | 108 | 51 | 2 |

### Identity, stores and observations

| Key | Route, store or record | Owner | Status | Size | Task IDs | Required guarantee or integration | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RS | records.json and records.schema.json | Compose | changed | L | 001, 002, 003, 007, 019, 027, 029, 041, 046, 047, 051, 052, 056, 059, 060, 067, 068, 071, 075, 076, 079, 085, 097, 098, 099, 100, 109, 112, 126 | Extend job and unit references with scoped work and attempt keys. Retain decision and ask transitions and evidence. | `lib/records.js:3` |
| JF | job registry → event log | ops tools | changed | L | 001, 002, 008, 009, 019, 023, 027, 028, 029, 047, 052, 056, 059, 060, 064, 066, 067, 068, 071, 075, 076, 078, 080, 081, 092, 095, 100, 110, 112, 123, 124 | Carry immutable workspace, project, wave, step, attempt, event ID and observation time through emission and replay. Quarantine ambiguous legacy joins. | `O:claude/scripts/jobs.py:300` |
| AT | normalized run step attempt record | Stratum | new | L | 002, 029, 052, 056, 059, 060, 067, 068, 100, 112 | Expose parent, definition revision, branch inputs, prior passes, verdict, usage refs and successor. Preserve original trace. | `src/lib/clients/stratum.js:49` |
| WK | work journal projection | Compose | changed | L | 001, 002, 019, 027, 047, 056, 071, 075, 076, 123, 124, 125 | Promote pilot links to a reconciled read model with responsibility, due check and separate offer, receipt, acceptance and evidence. Reuse RS. | `P:lib/work-control.js:19` |
| WR | GET work-control | Compose | new | L | 001, 002, 056, 123, 125 | Pilot is opt-in. Return authorized workspace snapshot, unresolved identities, version, last success and degraded sources. Keep reads independent of edit permission. | `P:server/work-control-routes.js:42` |
| OBS | source observation record | Compose | new | L | 001, 002, 003, 008, 009, 012, 013, 015, 016, 017, 018, 019, 020, 021, 022, 023, 024, 025, 026, 027, 028, 029, 040, 047, 052, 056, 060, 064, 065, 066, 067, 068, 071, 074, 075, 076, 077, 078, 080, 081, 091, 092, 094, 095, 100, 107, 110, 112, 116, 118, 123, 124, 125, 126 | Per scope and source expose revision, coverage interval, read time, error, stale flag and cursor. Reject older responses. Shared contract, no second event log. | `S:design/compose-ux/SPECIFICATIONS.md:20` |
| EV1 | GET evidence | Compose | changed | M | 002, 007, 012, 056, 093 | Return revision, subject, step, attempt, originating check and accessible locator. Do not promote a receipt to verification. | `server/evidence-routes.js:16` |
| EV2 | GET evidence/:id | Compose | changed | M | 002, 007, 012, 056, 093 | Return revision, subject, step, attempt, originating check and accessible locator. Do not promote a receipt to verification. | `server/evidence-routes.js:29` |
| ED | typed work ↔ feature ↔ evidence relation record | Compose | changed | L | 003, 041, 046, 052, 079, 085, 109, 118 | Preserve many-to-many scoped IDs, source and status including unknown, disputed and intentionally unlinked. | `P:server/work-control-routes.js:12` |
| WS | GET workspace | Compose | existing | S | 031 | Use canonical root and ID before loading another project. | `server/workspace-routes.js:18` |
| EF1 | GET efforts | Compose | changed | M | 001, 002, 003, 012, 013, 091 | Project steps and milestones with durable cross-source references and unresolved links. | `server/efforts-routes.js:106` |
| EF2 | GET efforts/cite | Compose | changed | M | 001, 002, 003, 012, 013, 091 | Project steps and milestones with durable cross-source references and unresolved links. | `server/efforts-routes.js:136` |
| UI | GET units/index | Compose | changed | M | 001, 015, 016, 017, 018, 019, 020, 025, 026, 040, 076 | Keep age and warnings. Add refresh state, stale flag and comparable index revision. | `server/unit-index-routes.js:53` |
| VS | last-visit checkpoint (local) | Compose | changed | S | 015 | Key the baseline by workspace, project and observation cursor. Advance only after a comparable successful read. | `src/components/cockpit/what/whatRules.js:16` |
| UR | GET units/:id/record | Compose | changed | M | 002, 019, 027, 047, 071, 075, 076 | Resolve one scoped attempt and retain prior attempts and independent milestone evidence. | `server/unit-record-routes.js:168` |
| UF | GET units/:id/file | Compose | changed | M | 019, 027 | Address the exact brief or report revision and distinguish missing from inaccessible. | `server/unit-record-routes.js:177` |
| RB | GET ribbon | Compose | changed | M | 012, 021, 022, 025 | Bind intervals to source events and identify unrecorded coverage. | `server/ribbon-routes.js:225` |
| ARP | bounded activity and replay records | Compose | new | L | 123, 124, 125 | Keep one project, interval, coverage and stable event cursor across live and replay views. Reconcile later evidence without revealing future outcomes. | `lib/roadmap-activity.js:144` · [Activity contract](v21-build.md#v21-activity-addition) |
| LH | historical lane, queue and wait observations | Cadence | new | L | 016, 017, 021, 022, 026, 072, 073, 123, 124 | Persist dated state changes with reasons and coverage for replay. Do not backfill unknown intervals from today's belt. | `lib/ribbon-feed.js:3` |
| OP | GET ops-status/index and ops-status/:name/data | Compose | existing | S | 024, 077 | Use available lane pages and their published timestamps. | `server/ops-status-routes.js:141,142` |

### Fleet, decisions and capacity

| Key | Route, store or record | Owner | Status | Size | Task IDs | Required guarantee or integration | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FL | GET fleet | Compose | changed | L | 001, 008, 009, 023, 028, 064, 066, 075, 078, 080, 081, 092, 095, 110 | Join jobs, sessions and seats by scoped IDs. Preserve partial sources, duplicates and unknown attribution outside confirmed totals. | `server/fleet-routes.js:428` |
| OG | GET fleet/owner-gates | Compose | changed | M | 001, 007, 078, 092, 093, 110, 126 | Return request version, allowed replies, evidence and affected handoff. | `server/fleet-routes.js:447` |
| OA | POST fleet/owner-answer | Compose | changed | M | 007, 092, 095, 126 | Reject changed or already answered questions and return an authoritative answer receipt. | `server/fleet-routes.js:452` |
| GT1 | GET vision/gates | Compose | changed | M | 007, 029, 030, 069, 092, 093, 095, 114, 116, 127 | Filter to the selected scope and return a version for each open gate. | `server/vision-routes.js:1065` |
| GT2 | GET vision/gates/:id | Compose | changed | M | 007, 029, 030, 069, 092, 093, 095, 114, 116, 127 | Supply the exact snapshot, supersession state, authority and expected version for this request. | `server/vision-routes.js:1155` |
| GA | POST vision/gates/:id/resolve | Compose | changed | L | 030, 093, 114, 127 | Check current revision and authority atomically. Return the stored outcome on replay. | `server/vision-routes.js:1170` |
| NS | notify/state read and write | Compose | existing | S | 092, 095, 110, 116 | Keep dismissal local to alert state. Read the source for disposition. | `server/notify-state-routes.js:152,156` |
| DCS | decision actions and history | Compose | changed | L | 126, 127, 128 | Join questions, gates and scoped history. Use permitted actions and versioned receipts from the actual owner. Keep unreadable sources explicit. | `src/overview/RoomDecisions.jsx:11` · [Decision contract](v21-build.md#decisions-in-place) |
| DE | GET decisions and decisions/ledger-line | Compose | existing | S | 063, 073, 118, 128 | Resolve source lines in the selected workspace. | `server/decisions-routes.js:154,128` |
| US1 | GET usage/seats | Compose | changed | M | 001, 008, 023, 025, 081, 110 | Preserve sample time, account, limits, reset windows, unknown and retired seats. | `server/usage-routes.js:183` |
| US2 | GET usage/credit | Compose | changed | M | 001, 023, 025, 081, 110 | Preserve sample time, account, limits, reset windows, unknown and retired seats. | `server/usage-routes.js:175` |
| UH | GET usage/hourly | Compose | changed | M | 028, 080 | Include time zone, completeness, bucket boundaries and drill-through keys. | `server/usage-routes.js:179` |
| UD | GET usage/stats | Compose | changed | M | 080, 081 | Distinguish estimated, reported, unmatched and absent dispatch measurements. | `server/usage-routes.js:188` |
| UA | usage allocation record | ops tools | new | L | 028, 060, 080, 081 | Associate session, model, account, step and attempt over one interval. Leave unassignable spend explicit. | `src/components/usage/UsageView.jsx:79` |
| LQ | GET launch-queue | Compose | changed | M | 021, 098 | Expose scoped retry and refusal provenance. Keep separate from Cadence readiness. | `server/ribbon-routes.js:215` |
| QE | scheduling assessment record | Cadence | new | L | 008, 009, 014, 078 | Combine demand, seat constraints, reservations, conflicts, dependency eligibility and next check at one instant. | `S:design/compose-ux/SPECIFICATIONS.md:56` |
| BT | cadence-ui/belt | Cadence | changed | M | 009, 016, 018, 047, 052, 071, 072, 074, 076, 077 | Return stable board unit, lane, blocker and feature links. | `src/lib/clients/cadence.js:31` |
| CS | cadence-ui/seats | Cadence | changed | M | 008, 009, 014, 022, 078 | Attach resource identity and time to current occupancy. | `src/lib/clients/cadence.js:32` |
| CH | cadence-ui/chains | Cadence | changed | M | 072, 077 | Expose scoped plan version, edges, join status and as-of time. | `src/lib/clients/cadence.js:33` |
| CY | cadence-ui/diary | Cadence | changed | M | 073 | Return ordered event references with unit filters and coverage. | `src/lib/clients/cadence.js:44` |
| CL | cadence-ui/live | Cadence | changed | M | 074 | Mark last contact separately from verified progress. | `src/lib/clients/cadence.js:36` |
| CF | cadence-ui/sessions, jobs, gates, vitals, attention, outage, review | Cadence | existing | M | 074, 075, 078, 079, 092, 110 | Reuse mounted operational reads. Match resources by ID only. | `src/lib/clients/cadence.js:39,40,41,42,34,35,37` |
| SE1 | GET session/history | Compose | changed | M | 079, 080, 100, 103 | Include project, work and attempt IDs and keep unresolved sessions visible. | `server/session-routes.js:182` |
| SE2 | GET session/current | Compose | changed | M | 079, 094, 103 | Include project, work and attempt IDs and keep unresolved sessions visible. | `server/session-routes.js:194` |
| AG1 | POST agent/activity | Compose | changed | M | 043, 060, 100, 103, 114 | Correlate errors and relays with session and attempt, retaining chronology. | `server/activity-routes.js:25` |
| AG2 | POST agent/error | Compose | changed | M | 060, 100, 103, 114 | Correlate errors and relays with session and attempt, retaining chronology. | `server/activity-routes.js:92` |
| AS | GET agent/stream and agent/session/status | Compose | existing | S | 103, 107, 114 | Use the recorded stream and current session state. | `server/agent-workspace.js:84,182` |
| AM1 | POST agent/session | Compose | changed | M | 103, 114 | Confirm destination and scope, preserve message ID and distinguish sent from acted on. | `server/agent-workspace.js:115` |
| AM2 | POST agent/message | Compose | changed | M | 048, 103, 114 | Confirm destination and scope, preserve message ID and distinguish sent from acted on. | `server/agent-workspace.js:135` |
| AC | POST agent/spawn | Compose | changed | M | 048 | Track the pressure-test request and created counter-questions against the source revision. | `server/agent-spawn.js:47` |

### Build, review and execution

| Key | Route, store or record | Owner | Status | Size | Task IDs | Required guarantee or integration | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BA | GET build/state | Compose | changed | M | 029, 056, 060, 100, 112, 121, 122 | Separate missing, unreadable and inactive. Include workflow revision and attempt ID. | `server/vision-server.js:216` |
| BH | GET builds | Compose | changed | M | 029, 059, 112, 119, 120, 121 | Group by subject with separately addressable attempts and restart provenance. | `server/build-routes.js:50` |
| SR1 | GET stratum-ui/runs | Stratum | changed | L | 067, 068 | Read the recorded DAG, exact revision, attempt evidence and failed or waiting joins. | `src/lib/clients/stratum.js:47` |
| SR2 | GET stratum-ui/runs/:id | Stratum | changed | L | 052, 056, 060, 067, 068 | Read the recorded DAG, exact revision, attempt evidence and failed or waiting joins. | `src/lib/clients/stratum.js:49` |
| SG | stratum-ui/gates | Stratum | changed | M | 069 | Return exact Compose gate ID where known and a scoped fallback when unknown. | `src/lib/clients/stratum.js:54` |
| SS | stratum-ui/runs/:id/spec | Stratum | existing | S | 070 | Read the captured definition for that run. | `src/lib/clients/stratum.js:57` |
| SV1 | GET stratum-ui/specs | Compose | changed | M | 070 | Expose workflow names, revisions and access within the active workspace. | `server/stratum-spec-routes.js:97` |
| SV2 | GET stratum-ui/specs/:name | Compose | changed | M | 070 | Return the original definition with content revision. | `server/stratum-spec-routes.js:114` |
| SV3 | POST stratum-ui/specs/:name | Compose | changed | M | 070 | Check base version and retain the saved revision for return from a run. | `server/stratum-spec-routes.js:124` |
| PV1 | POST stratum-ui/validate | Stratum | changed | M | 057, 058, 070 | Report invalid inputs, cycles, joins and incompatible capability choices before saving. | `src/lib/clients/stratum.js:73` |
| PV2 | POST stratum-ui/plan | Stratum | changed | M | 057, 058, 070 | Return the exact validated revision. A preview may not silently start a run. | `src/lib/clients/stratum.js:74` |
| RC | runner capability and effective connection read | Stratum | new | L | 057, 070, 106 | Expose account reference, runner, protocol or SDK, model route, allowed tools, defaults, overrides and probe time. Never show secrets. | `S:design/compose-ux/SPECIFICATIONS.md:117` |
| PT | GET pipeline/templates and templates/:id/spec | Compose | existing | S | 055 | Read template and original source separately from a copy. | `server/pipeline-routes.js:688,696` |
| DR1 | POST pipeline/draft | Compose | changed | M | 055 | Preserve base version, proposed steps and source identity. | `server/pipeline-routes.js:706` |
| DR2 | GET pipeline/draft | Compose | changed | M | 055 | Preserve base version, proposed steps and source identity. | `server/pipeline-routes.js:763` |
| DA1 | POST pipeline/draft/approve | Compose | changed | M | 055 | Check displayed revision. Report what was actually authorized or started. | `server/pipeline-routes.js:769` |
| DA2 | POST pipeline/draft/reject | Compose | changed | M | 055 | Check displayed revision. Report what was actually authorized or started. | `server/pipeline-routes.js:821` |
| PS1 | GET pipeline/specs | Compose | changed | L | 055, 057, 058 | Round-trip original and copy with revision conflicts and validated YAML. | `server/pipeline-routes.js:841` |
| PS2 | GET pipeline/spec | Compose | changed | L | 055, 057, 058 | Round-trip original and copy with revision conflicts and validated YAML. | `server/pipeline-routes.js:848` |
| PS3 | POST pipeline/save | Compose | changed | L | 057, 058 | Round-trip original and copy with revision conflicts and validated YAML. | `server/pipeline-routes.js:875` |
| PS4 | POST pipeline/save-as-template | Compose | changed | L | 055, 057 | Round-trip original and copy with revision conflicts and validated YAML. | `server/pipeline-routes.js:1073` |
| PC1 | GET pipeline/chat | Compose | changed | M | 058 | Return a reviewable proposal bound to the base hash, never silently apply. | `server/pipeline-chat-routes.js:77` |
| PC2 | DELETE pipeline/chat | Compose | changed | M | 058 | Return a reviewable proposal bound to the base hash, never silently apply. | `server/pipeline-chat-routes.js:83` |
| PC3 | POST pipeline/chat/cancel | Compose | changed | M | 058 | Return a reviewable proposal bound to the base hash, never silently apply. | `server/pipeline-chat-routes.js:93` |
| PC4 | POST pipeline/chat | Compose | changed | M | 058 | Return a reviewable proposal bound to the base hash, never silently apply. | `server/pipeline-chat-routes.js:101` |
| DS1 | POST design/start | Compose | changed | M | 053 | Bind the design to a specific item and initial source version. | `server/design-routes.js:235` |
| DS2 | POST design/message | Compose | changed | M | 053 | Associate each submitted message with one item, author and revision. | `server/design-routes.js:256` |
| DS3 | GET design/session | Compose | changed | M | 053, 054 | Recover the exact session, retained alternatives and evidence. | `server/design-routes.js:346` |
| DS4 | GET design/stream | Compose | changed | M | 053 | Reject late events from another design and resume from the prior cursor. | `server/design-routes.js:549` |
| DV1 | POST design/complete | Compose | changed | M | 053 | Retain former options, decision and successor revision. | `server/design-routes.js:358` |
| DV2 | POST design/revise | Compose | changed | M | 053 | Retain former options, decision and successor revision. | `server/design-routes.js:505` |
| VA | GET validate | Compose | changed | M | 061 | Bind results and missing checks to the head being reviewed. | `server/validate-routes.js:41` |
| QA | GET qa-scope | Compose | changed | M | 062 | Include compared revisions and mapping coverage. Separate suggestions from test results. | `server/qa-scope-routes.js:38` |
| RV | revision and release evidence record | ops tools | new | L | 030, 061, 062, 093, 101, 127 | Collect independent review, checks, merge, deploy, environment and read-back evidence for the exact cut. Preserve failures. | `S:design/compose-ux/SPECIFICATIONS.md:125` |
| AR | GET vision/items/:id/artifacts | Compose | changed | L | 030, 101, 127 | Expose base, head and actual file delta with immutable locators. | `server/vision-routes.js:1035` |
| RT | retry scope preview | Stratum | new | L | 059 | Calculate exact rerun set, retained passes, invalidated outputs and join requirements. | `S:design/compose-ux/SPECIFICATIONS.md:109` |
| LL | GET launch/list | Compose | existing | S | 098 | Enumerate scoped filed units and wave steps. | `server/launch-scope-routes.js:165` |
| LP | GET launch/plan | Compose | changed | L | 051, 097, 098, 099, 112 | Cover all entry modes with revision, scope hash, workflow, accepted set, exclusions, order, policy and holds. | `server/launch-scope-routes.js:170` |
| LU | POST launch | Compose | changed | L | 098 | Revalidate filed scope and return durable receipt or explicit refusal. | `server/launch-scope-routes.js:182` |
| BS | POST build/start | Compose | changed | L | 051, 059, 097, 099, 112, 121, 122 | Converge all modes on the same reviewed plan and reject scope drift. | `server/build-routes.js:61` |
| LR | execution receipt store | Compose | new | L | 051, 059, 097, 098, 099, 112, 119, 120, 121, 125 | Persist request ID, exact plan, acceptance or refusal, run and successor before retry. Reconcile unknown outcomes after disconnect. | `S:design/compose-ux/SPECIFICATIONS.md:145` |

### Planning, research and links

| Key | Route, store or record | Owner | Status | Size | Task IDs | Required guarantee or integration | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RHE | feature-events.jsonl change record and writers | Compose | changed | L | 015, 046, 064, 118 | Preserve timestamp, scoped revision, before and after, actor if known, reason and explicit decision link. Flag gaps in writer coverage. | `lib/feature-events.js:15,47,103` |
| RHD | roadmap_diff MCP reader | Compose | existing | S | 015, 118 | Reuse dated events and filters. The summary only derives additions and status changes. | `lib/feature-writer.js:619,630,643` |
| RHS | dated roadmap snapshot and coverage index | Compose | new | L | 118 | Resolve two immutable cuts in the same scope. Distinguish unknown history, deletions and uncommitted edits. Reuse revision sources where possible. | `lib/feature-writer.js:634` |
| RHR | scoped roadmap history read for the UI | Compose | new | L | 015, 064, 118 | Filter events by project, item and time. Return coverage, revision and decision references. Reuse RHD and RHS without exposing raw logs. | `server/mcp-tool-defs.js:414` |
| PJ | GET projects and fleet/roots | Compose | existing | S | 029, 031, 035 | Use the configured project and lane catalog. | `server/process-routes.js:318,301` |
| PG | GET projects/:name/graph | Compose | changed | L | 035, 044 | Expose stable module IDs, child graphs, cross-repo boundaries and common revision. | `server/process-routes.js:328` |
| PD | GET projects/:name/doc | Compose | existing | S | 044 | Use scoped module and document lookup. | `server/process-routes.js:337` |
| MAP1 | GET roadmap/map | Compose | changed | L | 020, 039, 091, 118 | Return scope, cut, type counts and unresolved or excluded records with search. | `server/roadmap-map-routes.js:155` |
| MAP2 | GET roadmap/map/find | Compose | changed | L | 020, 039, 091 | Return scope, cut, type counts and unresolved or excluded records with search. | `server/roadmap-map-routes.js:189` |
| MI1 | GET roadmap/map/units | Compose | changed | M | 039, 040, 041, 047 | Preserve canonical feature, unit, idea and document refs and unmatched reasons. | `server/roadmap-map-routes.js:176` |
| MI2 | GET roadmap/map/entry | Compose | changed | M | 039, 040, 041, 047 | Preserve canonical feature, unit, idea and document refs and unmatched reasons. | `server/roadmap-map-routes.js:209` |
| MI3 | GET roadmap/map/ideas | Compose | changed | M | 039, 041 | Preserve canonical feature, unit, idea and document refs and unmatched reasons. | `server/roadmap-map-routes.js:266` |
| IP | GET initiative-paths | Compose | changed | L | 004, 005, 006, 014, 042 | Retain real dependencies, tied chains, external blockers and missing edges at the chosen revision. | `server/initiative-paths-routes.js:32` |
| PF | planning factor and scenario input record | Compose | new | L | 004, 005, 006, 014, 039 | Version estimates, work remaining, people, risk, files, release constraints and calendars. Mark unknowns. Keep simulated order separate. | `S:design/compose-ux/SPECIFICATIONS.md:85` |
| IT1 | GET vision/items | Compose | changed | L | 029, 034, 042, 043, 045, 046, 048, 091, 095, 096, 100, 111, 116 | Report project identity, snapshot revision and completeness across the result set. | `server/vision-routes.js:170` |
| IT2 | GET vision/items/:id | Compose | changed | L | 045, 046, 048, 100, 111, 116 | Return current item revision and canonical links in the same project. | `server/vision-routes.js:296` |
| IT3 | POST vision/items | Compose | changed | L | 034, 096, 111 | Use an idempotent creation key and read back the resulting record. | `server/vision-routes.js:179` |
| IT4 | PATCH vision/items/:id | Compose | changed | L | 043, 046, 048, 111 | Require an expected revision and return conflict detail without overwriting a newer edit. | `server/vision-routes.js:190` |
| CN1 | POST vision/connections | Compose | changed | M | 046, 048 | Validate scope and graph constraints. Keep display groups separate from semantic links. | `server/vision-routes.js:274` |
| CN2 | DELETE vision/connections/:id | Compose | changed | M | 046 | Validate scope and graph constraints. Keep display groups separate from semantic links. | `server/vision-routes.js:285` |
| GL1 | GET graph/layout | Compose | changed | M | 042, 043 | Version layout by project and graph, independent of dependency order. | `server/graph-layout-routes.js:51` |
| GL2 | POST graph/layout | Compose | changed | M | 043 | Version layout by project and graph, independent of dependency order. | `server/graph-layout-routes.js:55` |
| LC1 | GET vision/items/:id/lifecycle | Compose | changed | M | 046, 051, 101 | Return the recorded feature lifecycle with the applicable version. | `server/vision-routes.js:320` |
| LC2 | POST vision/items/:id/lifecycle/branch-lineage | Compose | changed | M | 101 | Attach only a verified comparison base and head for the selected feature. | `server/vision-routes.js:403` |
| LC3 | POST vision/items/:id/lifecycle/start | Compose | changed | M | 051 | Respect the same holds and accepted scope as a build launched from the header. | `server/vision-routes.js:344` |
| EC | POST work-control/editor | Compose | new | M | 046 | Adopt pilot scoped catalog and role check for supported workspaces. | `P:server/work-control-routes.js:12` |
| EW1 | POST work-control/prepare | Compose | new | L | 046 | Resolve endpoints, check graph validity and produce an exact before and after comparison. | `P:server/work-control-routes.js:25,26` |
| EW2 | POST work-control/submit | Compose | new | L | 046 | Validate actor and digest against the current version and persist the link once. | `P:server/work-control-routes.js:25,26` |
| EW3 | POST work-control/status | Compose | new | L | 046 | Recover a submission by request key and show the actual resulting edge. | `P:server/work-control-routes.js:25,26` |
| ID | GET ideabox | Compose | existing | S | 032, 033, 036, 037, 038, 113 | Keep unimported [source headings](readiness.md#source-review-before-import) separate from records. GET ideabox/claims checks [historical targets](readiness.md#archived-idea-targets) against the same source revision. Expose missing measurements as unknown. | `server/ideabox-routes.js:174` |
| IE1 | POST ideabox/ideas | Compose | changed | M | 032, 113 | Verify [capture recovery](readiness.md#capture-recovery), source, author and uncertainty across providers. | `server/ideabox-routes.js:207` |
| IE2 | PATCH ideabox/ideas/:id | Compose | changed | M | 033, 036, 037, 113 | Reject [conflicting edits](readiness.md#editing-an-idea) to scores, priority or discussion metadata. | `server/ideabox-routes.js:217` |
| IE3 | POST ideabox/ideas/:id/discuss | Compose | changed | M | 032, 037 | Confirm the [posted message once](readiness.md#editing-an-idea) and preserve the original idea link. | `server/ideabox-routes.js:288` |
| IL1 | POST ideabox/ideas/:id/promote | Compose | changed | M | 034, 036, 113 | [Mobile and desktop](readiness.md#mobile-promotion) review with POST ideabox/ideas/:id/promote/preview and submit its digest. [Owner and source checks](readiness.md#idea-promotion-and-return). Reversible history remains open. | `server/ideabox-routes.js:246` |
| IL2 | POST ideabox/ideas/:id/kill | Compose | changed | M | 034, 036 | Verify [preserved removal evidence](idea-triage.md#lifecycle-and-history) after restoration on the shared provider. | `server/ideabox-routes.js:267` |
| IL3 | POST ideabox/ideas/:id/resurrect | Compose | changed | M | 034 | Verify [preserved removal evidence](idea-triage.md#lifecycle-and-history) after restoration on the shared provider. | `server/ideabox-routes.js:267` |
| IC | capture and promotion receipt record | Compose | new | M | 032, 034, 038, 096, 111, 113 | Look up by destination and client request ID before submitting again. Link evidence and result. For [038](idea-comparison.md#promotion-destinations) confirm the feature and reverse link using the receipt project. | `server/ideabox-routes.js:180`, `S:design/compose-ux/SPECIFICATIONS.md:66` |
| FS | POST features/scaffold | Compose | changed | M | 096 | Report created record, roadmap change and any partial failure. Reconcile before retry. | `server/feature-scaffold-routes.js:25` |
| DI | record discussion and proposal history | Compose | new | L | 037, 048, 053, 054, 102, 104 | Anchor author, question, proposed revision, alternatives, delivery state and resolution to a specific record. No implicit gate action. | `S:design/compose-ux/SPECIFICATIONS.md:178` |
| OL1 | GET vision/items/:id/loops | Compose | changed | M | 102 | Retain resolution reason, version and referenced discussion. | `server/vision-routes.js:1284` |
| OL2 | POST vision/items/:id/loops | Compose | changed | M | 102 | Retain resolution reason, version and referenced discussion. | `server/vision-routes.js:1297` |
| OL3 | POST vision/items/:id/loops/:loopId/resolve | Compose | changed | M | 102 | Retain resolution reason, version and referenced discussion. | `server/vision-routes.js:1339` |

### Learning, knowledge and optional services

| Key | Route, store or record | Owner | Status | Size | Task IDs | Required guarantee or integration | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PR | GET process and process/evidence | Compose | changed | M | 024, 064, 065, 066 | Time split supports revision-bound observation pages and [matched date windows](work-views.md#lane-comparison). Align historical cohorts, units, denominators, evidence and freshness across measures. | `server/process-routes.js:287` |
| LT | process stamps and trend history | ops tools | changed | L | 064, 065, 066 | Record review returns, gate and landing boundaries by unit. Publish missing coverage, cohort and derived splits. | `lib/process-metrics.js:1` |
| LE | guidance and trial record | Compose | new | XL | 064, 065, 066 | Trace recurrence, guidance revision, approval, offer, actual use, review date, later sample and reversal with evidence. | `S:design/compose-ux/SPECIFICATIONS.md:137` |
| FB | product feedback evidence link | SmartMemory | new | M | 066 | Associate dated interviews or field observations with the tested release separately from technical verification. | `S:design/compose-ux/README.md:23` |
| SM | GET smartmemory/recall | SmartMemory | changed | M | 049, 100 | Return authorized ranked sources and explicit reachability, scope and freshness. | `server/smartmemory-routes.js:66` |
| WQ | POST wiki/query/:name | Compose | existing | M | 052, 082, 084, 085, 086, 087 | Use scoped search, feature_hub, decisions, decisions_page, sources_page, features_page and docs_by_area. | `server/wiki-routes.js:305` |
| WF | POST wiki/query/ledger | Compose | existing | S | 088 | Use ledger range and cursor, separate from upcoming calls. | `src/lib/clients/wiki.js:35` |
| WG | POST wiki/query/graph | Compose | changed | L | 083 | Support bounded authorized subgraphs, stable cursors and revision across expansion. | `server/wiki-routes.js:246` |
| WD1 | GET wiki/note | Compose | changed | M | 041, 050, 052, 063, 086, 087, 088, 089, 128 | Resolve path, source revision, moved anchors and supersession without leaking restricted text. | `server/wiki-routes.js:265` |
| WD2 | POST wiki/query/doc_by_path | Compose | changed | M | 041, 050, 063, 086, 087, 088, 089, 128 | Resolve path, source revision, moved anchors and supersession without leaking restricted text. | `server/wiki-routes.js:280` |
| WX | Wiki index identity and visibility record | SmartMemory | changed | M | 041, 050, 052, 063, 082, 083, 084, 085, 086, 087, 088, 089, 128 | Supply index cut, last successful sync, scope, access and partial coverage to the Compose proxy. | `S:design/compose-ux/SPECIFICATIONS.md:170` |
| FI | GET files and file | Compose | changed | S | 050, 100, 117 | [List by configured feature folder](feature-documents.md#file-service) and verify the selected version before reading. | `server/file-watcher.js:165,128` |
| JR | GET journal and changelog | Compose | existing | S | 090 | Keep source kind, feature and date on each entry. | `server/journal-routes.js:58,70` |
| JW | POST journal | Compose | changed | S | 090 | Return durable note identity for confirmation after a lost reply. | `server/journal-routes.js:83` |
| MY1 | GET maya/status | SmartMemory | changed | M | 104 | Distinguish absent integration from offline, missing binding and ready. | `server/maya-routes.js:353` |
| MY2 | POST maya/message | SmartMemory | changed | M | 104 | Send only the reviewed context and return reply and write-back states separately. | `server/maya-routes.js:415` |
| MY3 | POST maya/identity | SmartMemory | changed | M | 104 | Confirm the chosen workspace and identity before revealing project context. | `server/maya-routes.js:528` |
| MY4 | POST maya/writeback-retry | SmartMemory | changed | M | 104 | Reconcile a previous response without sending a second conversation turn. | `server/maya-routes.js:590` |

### Shell, policy and devices

| Key | Route, store or record | Owner | Status | Size | Task IDs | Required guarantee or integration | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| HE | GET environment-health | Compose | existing | S | 094, 107, 110 | Read health and individual warnings. Recovery still needs a connected check. | `server/health-routes.js:156` |
| AV | GET stratum-ui/available | Compose | existing | S | 052, 094, 107, 109 | Use the actual tool probe. No inference about runners. | `server/stratum-ui-routes.js:38` |
| CV | GET cadence-ui/available | Compose | existing | S | 052, 094, 107, 109 | Check the installed mount separately from live lane coverage. | `server/cadence-ui-routes.js:42` |
| WV | GET wiki/available and identity | Compose | existing | S | 052, 094, 107, 109 | Distinguish installation from authorized index access. | `server/wiki-routes.js:231,236` |
| ST1 | GET settings | Compose | changed | M | 105, 106, 116 | Read effective saved preferences with scope and revision. | `server/settings-routes.js:15` |
| ST2 | PATCH settings | Compose | changed | M | 105, 106 | Return accepted values and conflicts so a failed preview can revert. | `server/settings-routes.js:19` |
| ST3 | POST settings/reset | Compose | changed | M | 106 | Confirm which preferences reset and which inherited policies remain. | `server/settings-routes.js:29` |
| PO | effective policy read | Compose | new | M | 106 | Expose inherited source, override, enforcement, approval requirements and applicable scope. | `S:design/compose-ux/SPECIFICATIONS.md:195` |
| PA | POST auth/pair/init, status and complete | Compose | existing | M | 105, 115 | Reuse enrollment and verify device binding before showing remote records. | `server/auth-routes.js:47,63,82` |
| PDV | POST auth/refresh, GET auth/devices and DELETE devices/:id | Compose | existing | M | 115 | Use authoritative expiry, renewal and revocation on reconnect. | `server/auth-routes.js:131,157,169` |

### Panel actions, event transport and recovery

| Key | Route, store or record | Owner | Status | Size | Task IDs | Required guarantee or integration | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| HY | /ws/vision initial state and updates | Compose | changed | L | 012, 056, 100, 112, 116 | Resume by scoped revision after a gap. Reconcile the initial read with late, duplicate and out-of-order events. | `server/vision-server.js:445,463` |
| FW | file watcher subscription | Compose | existing | S | 117 | Keep a window on its selected source and close stale subscriptions. | `src/components/PopoutView.jsx:98` |
| BU | GET lifecycle/budget | Compose | changed | M | 060, 095, 122 | Identify measured work and configured ceilings separately, including missing prices. | `server/vision-routes.js:1417` |
| CP | GET completions and POST vision/items/:id/completion-projection | Compose | existing | M | 041 | Use recorded completion and its verified projection. A read must never trigger a projection. | `server/vision-routes.js:146,245` |
| FC | POST fleet/projects | Compose | changed | M | 031 | Validate project identity and refresh the catalog before changing scope. | `server/process-routes.js:359` |
| HR | POST environment-health/repair-hooks | Compose | existing | S | 094 | Explicit local repair only. Refresh health to confirm the result. | `server/health-routes.js:211` |
| AB | POST build/abort | Compose | changed | L | 112 | Bind to running attempt and reconcile actual terminal state before declaring stopped. | `server/build-routes.js:141` |
| AI | GET agent/:id, agents and agents/tree | Compose | existing | M | 103, 114 | Identify actual spawned target and children. | `server/agent-spawn.js:178,193,207` |
| AX | POST agent/:id/stop | Compose | changed | M | 103, 114 | Check current process identity and report confirmed termination independently. | `server/agent-spawn.js:215` |
| AXI | POST agent/interrupt | Compose | changed | M | 103, 114 | Distinguish interrupting an interactive session from stopping a spawned agent. | `server/agent-workspace.js:156` |
| LOG | tool invocation and delivery evidence | ops tools | new | M | 056, 061, 103 | Correlate call, result, agent, relay delivery and acknowledgement, with redacted source links. | `S:design/compose-ux/PANELS.md:27` |
| VST | vision-state.json | Compose | changed | L | 007, 029, 030, 034, 042, 043, 045, 046, 048, 069, 091, 092, 093, 095, 096, 100, 111, 114, 116 | Preserve persisted items, connections and gates. Add revision preconditions and scope for concurrent reads and edits. | `server/vision-store.js:21,22` |
| MR | optional SmartMemory mirror queue | Compose | existing | S | 001, 007, 078, 092, 093, 110 | Keep ask and decision copies asynchronous. A queued copy is not an acknowledgement by a person. | `lib/records-sm-mirror.js:4` |
| AP | agent/proxy/stream, session, message, interrupt and session/status | Compose | existing | S | 048, 103, 107, 114 | Reuse scoped transport. Validate each upstream session separately from proxy availability. | `server/remote-utils.js:57,58,59,60,61` |
| RLY | ops event envelope | ops tools | changed | M | 001, 002, 008, 009, 019, 023, 027, 028, 029, 047, 052, 056, 059, 060, 064, 066, 067, 068, 071, 075, 076, 078, 080, 081, 092, 095, 100, 110, 112, 125 | Keep source ID, time and actor through deduplication. Expose missed or degraded publications for replay. | `O:claude/scripts/ev_emit.py:383` |
| PSW | POST project/switch | Compose | changed | M | 031, 035 | Return the bound workspace generation and reject stale follow-up navigation. | `server/index.js:230` |
| PCU | GET project | Compose | existing | S | 031, 035 | Read the current binding independently of the configured catalog. | `server/index.js:211` |
| GX | GET export/roadmap-graph | Compose | changed | M | 043 | Export only the authorized selection with version, filters and provenance. | `server/graph-export.js:63` |
| GS | POST export/roadmap-graph/save | Compose | changed | M | 043 | Validate scope and output destination and return the saved revision. | `server/graph-export.js:73` |
| ABS | active-build.json | Compose | changed | M | 029, 056, 060, 100, 112, 122 | Persist workflow version, active scope, attempt and last verified event. | `server/vision-server.js:217` |
| HIS | build history record | Compose | changed | M | 029, 059, 112, 119, 120 | Keep predecessor, successor, failure, accepted scope and evidence IDs. | `server/build-routes.js:53` |

### Additional operations for the proposed records

| Key | Route, store or record | Owner | Status | Size | Task IDs | Required guarantee or integration | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RX | retry commit operation | Stratum | new | XL | 059 | Accept only the reviewed attempt and scope, then return the new or already-created successor. | `S:design/compose-ux/SPECIFICATIONS.md:109` |
| LS | execution status lookup | Compose | new | M | 051, 059, 097, 098, 099, 112, 121 | Read the receipt by request ID before resubmitting, including refused, unknown and pending states. [Filed launches verified locally](work-views.md#recover-a-filed-launch). Lifecycle, retry and batch coverage remains open. | [Lookup](../../../lib/roadmap-launch-receipts.js) |
| LO | guidance exposure and outcome record | Compose | new | L | 064, 065, 066 | Link the later run, observed adoption, measure and comparable cohort to the actual guidance revision. | `S:design/compose-ux/SPECIFICATIONS.md:137` |
| LG | guidance history read | Compose | new | M | 064, 065, 066 | Read evidence, prior revisions, comparison population, missing follow-up and review status together. [Partial](work-views.md#lesson-history) via Stratum and Compose. Cohorts and actual use remain open. | `S:design/compose-ux/SPECIFICATIONS.md:137` |
| LD | guidance review operation | Compose | new | L | 064, 065, 066 | Record proposal, decision, rationale, affected population, review date and withdrawal separately. Never auto-apply a correlation. | `S:design/compose-ux/SPECIFICATIONS.md:137` |

## What the screens cannot establish

These are limits on claims. Some inputs already exist on main. For each claim require the named evidence for the selected scope and revision. Where an adapter has not been checked end to end, capability remains unknown. The S references point into SPECIFICATIONS.md. No example value should survive the port.

| IDs | Cannot infer from the current display alone | Evidence required or honest presentation |
| --- | --- | --- |
| 001–003, 012, 019, 027, 047, 056, 074, 079, 103 | A matching label, folder, heartbeat or delivered message proves ownership, accepted assignment, progress or completion. | Work and attempt identity, explicit acceptance, event, report and separate verification. Show orphaned observations and missing files separately (S:28–33). |
| 001, 015–026, 040, 076–078, 094, 110 | The first return count is current, a blank lane means idle, or historical landings reveal historical waits, queue and active work. | Compare visit cursor with fresh index, per-state coverage and interval boundaries. Show gaps, original reading time and forecast basis (server/unit-index-routes.js:62–73, lib/ribbon-feed.js:3–7, S:20–23,38–41). |
| 004–006, 008–009, 014, 021–023, 071–075, 098 | Independent work can start now, an idle seat can take it, an ETA is a commitment, or a long chain is longest in time. | Tie estimates and calendar to cut, quota windows, reservations, policy and conflicts. Label step count, forecast, missing demand and unknown capacity. Cadence readiness comes from Fleet (src/overview/model.js:75,111–113). The retry queue is separate (server/ribbon-routes.js:5–8, S:53–57,83–87). |
| 007, 030, 063, 069, 092–093, 102, 114, 116 | A dismissed alert, historical decision, closed question, chat reply or passed file test answers the current gate. The example’s 20 visible and 42 matching records establish the requirement. | Show exact pending version, permitted responder, recorded requirement, artifact, branch impact and authoritative resolution. Re-read after another session acts (S:46–49,125–128). |
| 023, 028, 060, 080–081 | Costs are fully attributed, quota is money, absence is zero or a costly step failed. | Preserve missing pricing and open intervals, match usage to sessions and attempts, show unmatched balance. Seat dollars are explicitly unavailable (src/components/usage/FleetUsage.jsx:4–8, server/usage-routes.js:5–10). |
| 029, 031–046, 052, 091, 096, 109, 111, 113 | Every project, document and edge is known, similar tags imply lineage, a local edit is committed, or a lost capture failed. | Reconcile mapped, excluded and uncertain records, retain originating IDs, distinguish local from committed and re-read changes by request. Existing scope and file overlap are useful inputs (src/overview/InitiativeStep.jsx:66–103, S:66–78,93–95). |
| 048–050, 053–054, 082–090, 100, 104 | A suggestion was applied, no search result means no evidence, an indexed note is current, or Maya saved its reply. | Check index cut, workspace, visibility, original source and successor. Look for separate message delivery, consent and write-back confirmation. Hide restricted metadata (server/maya-routes.js:5–13, S:167–178). |
| 051, 055–059, 067–070, 097–099, 112 | A valid draft ran, all planned work equals the actual batch, Retry preserves successful branches, a missing reply means failure, or acceptance means running. | Require displayed and accepted scope equality, durable status, prior pass retention and successor links. Retry currently sends code and mode (src/components/vision/PastBuildsView.jsx:139–145). The batch confirmation differed from its label (verification.md:35). |
| 057–058, 070, 094, 105–106, 115 | A listed model, SDK, route or account is usable, a saved policy is enforced, a tool probe proves connectivity, or a previously paired device is still valid. | Check actual runner capability, override, credentials by reference, effective policy, access and revocation. ACP, Anthropic and OpenAI agent SDKs and OpenRouter remain choices to verify individually (S:115–120,195–205). |
| 056, 060–062, 068, 101, 103, 112, 114 | A suggested QA route passed, a merge was deployed, a deployment was independently verified, a relay was acknowledged, or a stop request ended a process. | Separate required, missing and observed checks, exact artifact and environment, process identity and final event. Preserve earlier successes after later failures (S:105–110,125–128, S:PANELS.md:24–29). |
| 064–066 | A measured split exists for every flow edge, a carried-forward value is fresh, guidance was used because offered, or later improvement was caused by the change. | Label observed, derived and unknown edges, report denominator and cohort, link recurrence to guidance version, observed use and later outcomes. Keep customer feedback separate (S:133–139, S:README.md:23). |
| 010–011, 025, 031, 095, 107–109, 115–117 | A visible route proves recovery, retained focus, authorization or identical state across screens. | Check each host, re-resolve scope on return, retry only a read, preserve a safe route back. A server response alone cannot prove keyboard or visual behavior (S:184–205). |
| 015, 064, 118 | An event time always equals the decision time, a generic agent identifies the person, or a quiet period proves no plan changed. | Show the recorded time and zone. Preserve unknown attribution and separate the reason from approval. Only compare complete, same-scope snapshots. |

**Local sample checked 19 December.** Local `.compose/data/feature-events.jsonl` contained 2,285 rows, including 1,567 internal drift observations. All actors were `mcp:agent`. Of 206 status changes, 199 had a reason. The 160 additions lacked a reason field and 83 link operations can carry a note. A note alone does not establish approval. These counts describe the local file only. To reproduce, group parsed JSONL by tool, count nonempty reason values and distinct actors, and exclude drift for the visible feed (lib/feature-events.js:35–36, lib/feature-writer.js:315–321,569–578,619–643,880–888).

## Open connected checks

The original evidence is in [verification.md](verification.md#ten-product-checks), lines 29–38. Keep each open until its own result is recorded.

- [ ] **015, 022** · Reconcile the first return count without restarting. Check real Cadence wait boundaries and limiting seat allowance.
- [ ] **051, 059, 099** · Verify an authorized launch receipt, the exact restart scope and the reviewed batch including PARTIAL eligibility. Prior cancellation and display checks are insufficient.
- [ ] **070, 094** · Save and return to one workflow revision through failure. Disconnect and restore actual environment and session sources.
- [ ] **104, 107, 115** · Exercise an installed colleague, recover the failed packaged Wiki import and the outer shell independently, and test a physical device through expiry, revocation and re-pairing.
