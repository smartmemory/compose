# COMP-OVERVIEW-1 · Replace the three-tab home with Overview

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [COMP-OVERVIEW-2 · Other rooms](../COMP-OVERVIEW-2/plan.md) · [Changelog](../../../CHANGELOG.md#unreleased)

## Decision and current state

Owner decision, 15 December 2026. Replace the COMP-TABS-ROOMS-1 landing at `?view=first`. One home, no trial or layout switch. Give work and decisions, dependency planning and fleet capacity equal prominence on the first screen. Show a real dependency path there when available.

Astra accepts the audit direction, the two filings and all seven review points for the pre-merge correction round. The model is a separate unit within this filing. Retire the old pages as soon as their replacements pass, before merge. The redirect checks below replace the original expectation that all three tabs still open.

- [ ] Recheck the branch tip and local changes before editing. Build references use `comp-overview-1@1a16a2258cce` (existing, unmerged at review). The local preview and plan copies overlap branch paths (compare local status with `git diff --name-only main...comp-overview-1`). Carry these revised plans into the build and reconcile changes without overwriting local work. Keep the private reference package at `~/reg/my/codex/2026-12-13/wha/outputs/compose-ux/` (existing) outside Compose.
- [ ] Treat the prior 8/8 as sandbox evidence only. The packaged run used copied sources with summaries off. Workspace switching had a UI test only. See the private review record `smart-memory-ops/units/COMP-OVERVIEW-1/realuse.md:26–28,45–47` (existing). Merge requires the checks below.

## 1. Accept effort links and areas as a separate model unit

Run this unit first under COMP-OVERVIEW-1. Shell work can proceed alongside it. Verify the model before connecting the path and planner, and require both units before merging. The current model emits wave-step and owner-answer links (`lib/efforts.js:160,244,262–278`, existing). The build selects blocks for the rail and only efforts with outgoing step links for the graph (`src/overview/Overview.jsx:168–178`, `src/overview/Paths.jsx:29–38`, existing). Changing those filters alone cannot establish parentage or prerequisites.

- [ ] Extend [the efforts contract](../../../contracts/efforts.schema.json) (existing) first for areas, cross-effort links, resolvable citations, missing sources and seat windows. Use [roadmap records](../../../contracts/roadmap-record.schema.json) and [feature links](../../../contracts/feature-json.schema.json) (existing). Carry the contract through `lib/efforts-sources.js`, `lib/efforts.js`, `server/efforts-routes.js` and `src/overview/model.js` (existing). Preserve each link’s label and evidence through the UI. The projection at `src/overview/model.js:73` drops both.
- [ ] Group work as **area → effort → step**. Reuse work-map membership and recorded task → feature → block placement (`lib/efforts-sources.js:213–218`, `lib/roadmap-records-build.js:263–278,294–342`, existing). Place waves and releases by explicit membership or one unambiguous parent from their units. Group remaining units by recorded feature where available. Keep a mapped unit without a feature as its own effort in that area. Show unmatched or conflicting work once under **Unassigned**, with a reason. Never promote a catch-all bucket to a project or repeat a block as its own child. Distinguish an unavailable map from a healthy empty area.
- [ ] Read feature `depends_on` links, including legacy dependency lists, and unit `waitsOn` only where an exact recorded reference resolves to work in this workspace. Use recorded membership or exact IDs to join endpoints. Keep owner, quota and free-text waits as explanations (`lib/unit-record.js:136–145`, existing). Never infer dependencies from shared areas, names, dates or sequence. Preserve wave `after` links and owner holds as distinct relationships.
- [ ] [Point each arrow at the prerequisite](../COMP-ROOM-ACCEPTANCE/dependency-graph.md#effort-rows) (A → B means A depends on B), deduplicate repeated evidence without losing citations, and retain step detail within each effort. Expose ambiguous, missing and out-of-scope endpoints explicitly. Test a linked pair in different areas, a wave with internal links, a non-wave effort, duplicate references, a cycle and unassigned work in `test/efforts.test.js` and `test/overview-model.test.js` (existing). Verify direction, source resolution and unique counts against the served response.
- [ ] **Work and dependencies.** Scope Work in focus to the selected area, showing up to five efforts by needs you, held, moving, ready, waiting, done, then newest update and stable ID (`lib/efforts.js:18,278`, existing). Explain the order. Group All work by area. Show each effort’s subject and step counts, with separate labels for held and waiting. Follow a cross-area prerequisite and its downstream work, then drill from a held step to evidence and back with selection, filters, scroll and focus intact. Provide the same path as a phone list. Label unlinked work and cycles without inventing an order.

## 2. Accept retirement of Briefing, Map and Storylines

**KILLED (2026-12-15):** Keeping the three tabs as secondary Views duplicates the new destinations. Once the replacements work, remove the old pages in this correction round before merge. Keep compatible links and useful actions. This decision applies only to Overview’s tabs. Preserve Day, the project Roadmap Map, Graph, saved record links and all other rooms.

| Saved link under `?view=first` | Destination |
| --- | --- |
| `tab=briefing` | Overview home, with Attention and work in focus |
| `tab=map` | Dependencies (`tab=plan`), with the linked effort or step when resolvable |
| `tab=storylines` | Work (`tab=work`), with effort detail, evidence and a route to Day history |

- [ ] Resolve aliases on entry and history navigation. Replace the obsolete URL in place, preserving unrelated parameters, hash and valid selection. Back must leave the destination in one action. Test direct entry, reload, Back and Forward. Preserve chosen start screen, restored room, valid deep links and package availability. Ignore obsolete `compose:firstTab` without resetting other preferences.
- [ ] Remove legacy page registrations, renderers and palette entries from `lib/view-keys.js:35–56`, `src/components/first/FirstScreen.jsx:23–32,162–166` and `src/overview/Overview.jsx:44–46,151–167` (existing). Delete superseded tab components and styles after moving surviving interactions. Keep All rooms, WaitingOnYou, SourceCite, effort refresh and owner approvals. Port coverage for evidence, history, standalone asks and answer handling before removing obsolete layout assertions in `test/ui/first-*.test.jsx` (existing).
- [ ] Check remaining consumers of `lib/effort-summaries.js:182–198,247–302` (existing). Retain cited step summaries and source-title fallback. Stop generating unused effort or story text once its last consumer retires. Preserve the API contract, existing budgets and valid cached work.

## 3. Accept one shell on home in COMP-OVERVIEW-1

- [ ] For every `view=first` page, remove the old top bar, project rail and toggle from the rendered layout and keyboard order (`src/App.jsx:1436–1493,1528–1565`, existing). Show one Overview rail on desktop and one menu on phone. Retain workspace and project switching. Put project management and expert actions in menus. Keep Day, All rooms, Run, Batch build, Launch, New, Display, status, warnings and permission checks reachable. Leave other rooms’ shell changes to COMP-OVERVIEW-2.
- [ ] Fold Find work into the existing command palette (`src/overview/Overview.jsx:195–197,341–357` and `src/components/vision/shared/CommandPalette.jsx`, existing). One visible search and one Cmd-K handler must find rooms, commands, efforts and steps by name or ID. Check click, keyboard, Escape and focus return.

## 4. Accept all four smaller corrections

- [ ] **Attention.** Add a separate open-alert count to `src/overview/Work.jsx:7–26` (existing). Open the same tray and match its open rows using `src/components/cockpit/notify/notifyLogic.js:295–316` (existing). Identify owner asks included in that total so operators never add them twice. Keep decisions, held efforts and held steps distinct. Test overlapping asks, zero, partial and unavailable readings.
- [ ] **Seat windows.** Show **5h remaining** and **7d remaining** separately per seat in `src/overview/Capacity.jsx` (existing). Preserve both readings from `server/usage-routes.js:47–68` through `lib/efforts-sources.js:245–248,301` and `lib/efforts.js:312–316` (existing). Mark each missing window unavailable. Reconcile “Claude Max 20x” by seat ID and source status. Exclude confirmed retired seats from active capacity and flag uncertain status. Never assume retirement or full allowance from a label.
- [ ] **Plan next.** Replace the workspace-wide scan in `src/overview/Paths.jsx:182–185` (existing). Use only the selected effort, or the selected area when no effort is selected. With neither, prompt for a scope. Show its name. Offer only reported ready steps with satisfied recorded prerequisites. Explain unresolved, cyclic or blocked steps. Keep outside prerequisites visible as context. Changing scope must not mix drafts. Recheck readiness on refresh. Draft ordering stays in the tab and sends no writes or dispatches.
- [ ] **Real summaries and isolation.** Run the packaged entry on a real workspace with summaries enabled. Trace at least one checked model line from the response to visible step detail and its source. Verify a source-title fallback separately. Switch A → B → A with a drawer, filter and draft active. Check that late responses, readings, alerts, search results, selections and drafts never leak between workspaces. Extend `test/ui/overview-host.test.jsx` and `test/ui/overview-workspace.test.jsx` (existing). A sandbox or title-only run cannot close this check.

## Source continuity

- [x] Keep citations and unit reads scoped to the active workspace across a project switch. Ignore late results in the new workspace. Follow a changed citation while its button remains focused. [HTTP regression](../../../test/overview-source-scope.test.js) · [Local checks](../COMP-ROOM-ACCEPTANCE/work-views.md#overview-source-continuity)

## Release evidence

- [ ] **Capacity recovery.** Separate quota, occupied slots, queue eligibility and open jobs. Show source times and stale or missing states. Preserve the last good reading for the same workspace on failure and provide Retry. Compare a partial reading, a true zero and a failed refresh.
- [ ] Verify the packaged default, single shell, saved links, populated area, cited cross-effort path, scoped draft, alerts, seat windows and decision flow in light and dark at desktop and phone widths. Check the existing approval and confirmation path with a controlled record. Never answer a live owner request for verification. Keep evidence private by build, workspace, check, theme and width. Reuse unaffected passing checks and rerun changed or failed ones.
- [ ] Ship one entry. Exclude `overview.html`, `src/overview/main.jsx` (existing local preview only), offline mode, private captures, embedded data and the fixed `127.0.0.1:5195` link. Check package contents and the served `/overview.html` path. Replace the local preview announcement in `CHANGELOG.md:5` and reconcile `README.md` (existing) with the integrated home when landing the code.
