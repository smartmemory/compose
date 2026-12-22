# COMP-OVERVIEW-2 · Navigation and context across Compose

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Depends on COMP-OVERVIEW-1](../COMP-OVERVIEW-1/plan.md) · [Candidate review](../COMP-ROOM-ACCEPTANCE/verification.md)

Keep Monitor at home. Carry project, selection, history, search and approvals across Compose and optional tools. Preserve saved links and explicit preferences.

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Compare the grouped sidebar and phone menu. Honor explicit entry points and restore focus on return.

**V2 functional example** · `monitor/index.html?inspect=search&find=REP-24` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 010, 011, 052, 091, 092, 095, 096, 107, 108, 109

**Inspect first** · `src/components/vision/shared/CommandPalette.jsx` (existing)

## Acceptance criteria

- [ ] Keep saved Wiki and docs addresses on Wiki when it is absent, with Retry and a way back. Clearing feature focus must leave keyboard focus in the room. Update the cockpit guide and end-to-end checklist when the frame lands. [Candidate review](../COMP-ROOM-ACCEPTANCE/verification.md)

- [ ] Open a saved item from global search, an alert and a module link. Show the project and source on each result. Keep one keyboard shortcut for search and make a scoped Wiki search explicit when results are incomplete.
- [ ] Pin a selection, move to another room and return. Restore the selected object, filters, expanded levels, scroll and focus. Clear the pin explicitly. Keep a missing or inaccessible item visible as an explanation with a safe exit.
- [ ] From a persistent warning, open the affected record. Return with the warning still visible while unresolved. Restore focus after switching panes by keyboard. Keep help, creation, settings and recovery reachable on narrow screens.
- [ ] Exercise a failed panel and outer recovery independently. Preserve unaffected views and drafts. Do not replay an action on retry, Back or reload.
- [ ] Open one feature in Stratum, Cadence and Wiki, then return to its originating view. Repeat with one module unavailable. The remaining tools must still work. Make the same entry, availability, return and conversation behavior usable by a future module.

## Navigation walkthrough

The 16 December private study covers the three interactions below. Keep the product acceptance checks open until the connected app preserves the same behavior.

- [ ] 091 · Open global search with Cmd-K or Ctrl-K. Find a feature, an owner question, a unit, a project plan, an idea, a run step, a session and a Wiki document. Verify that every match opens its own detail or destination. Restore query, scope and focus on return. Include an empty result and a newly captured idea. Keep the scope of separately indexed sources visible.
- [ ] 095 · Follow the activity strip to a decision, its work item, project and stale Fleet reading. Closing a detail leaves unresolved warnings visible. Verify that a confirmed resolution updates all rooms, and that no signals leaves the content unobstructed. On narrow screens keep a route to every signal.
- [ ] 108 · Use the bracket keys in both directions, including wraparound and the nested Delivery tabs. Leave text editing and dialogs alone. Reopen the previous pane through the header. Preserve the selected lane and range on Monitor and the selected Fleet view. Give direct links precedence. Forget recent panes independently of saved views. A changed workspace must never reopen a previous workspace’s record.

## Open live check

- [ ] 107 · Live check · Retry Wiki Graph after an interrupted import. Reload restored the view but Retry failed. Preserve context and test outer recovery separately. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)

## Earlier navigation commitments

The 16 December design updates the destinations and names. The following 15 December safeguards and regression cases still apply. Day opens Monitor, planning includes Roadmap, and Delivery includes Build and Review.

## Boundary agreed in the 15 December review

Start after COMP-OVERVIEW-1 lands. The first plan owns the effort model, the entire `view=first` shell, retirement of Briefing, Map and Storylines, and their saved-link redirects. It also owns open alerts, labelled seat windows, scoped Plan next and verification with real summaries across workspaces. None of those fixes waits for this phase.

This phase extends the same navigation to the other rooms. Retire each room’s superseded navigation as its replacement passes the checks below. Do not bring back the three tabs, a second search, the old project rail or a competing home. Keep the first plan’s redirects as regression cases. The project Roadmap Map is independent of the retired Overview Map.

## Shared navigation

- [ ] Recheck the integrated branch against the review baseline `comp-overview-1@1a16a2258cce`. Inventory enabled destinations and actions from `lib/view-keys.js:15–25,59–60,143–160,174–187`, `src/App.jsx` and `src/components/cockpit/ViewTabs.jsx:1–22` (existing). Record each old control’s destination, availability and replacement. Use that inventory for the before/after count in each room.
- [ ] Reuse the Overview rail or phone menu, All rooms, workspace selector and command palette. Keep one global search and one Cmd-K handler per screen. Label room-specific filters by scope. Preserve keyboard access, Escape, focus return, valid deep links, start preferences, restored rooms and availability checks through `lib/url-state.js` and `lib/view-keys.js` (existing).
- [ ] Keep project and feature context visible across rooms. Restore selection, search, filters, scroll and focus on Back and Forward in the same workspace. On workspace switch, clear stale selections and ignore late responses from the previous workspace. Keep permissions and confirmations on every route into an action.

## Room checks

- [ ] **Day.** Open the relevant history from a step and return to the same evidence. Match the open-alert tray and distinguish owner requests from other alerts. Keep unavailable sources visible.
- [ ] **Project home and Ideas.** Switch projects, open an idea and follow it into Design. Keep creation and management actions reachable. Put reorder and removal in project management, away from routine selection.
- [ ] **Roadmap.** Keep the owner-selected Map as the roadmap entry (COMP-ROADMAP-SCREEN-MAP-FINISH-1, `ROADMAP.md:1896`, existing). Keep Map, Graph and the tracker List (`tree`) reachable (`src/App.jsx:334–355`, existing). Preserve focused and whole-graph exploration. Explain what each count includes, its source, filters and units. Identify sample or incomplete data. Preserve saved record links without restoring the retired roadmap layout.
- [ ] **Build.** Follow the same feature through Design, Pipeline, Pipeline Editor and build history. Verify connected data and recovery after interruption. Keep Run, Batch build and Launch accessible with their existing safeguards.
- [ ] **Review.** Open validation and QA with connected data. Show pending requests separately from decision history. Check that the original approval route receives a controlled answer once and that cancel or insufficient permissions cause no action.
- [ ] **Fleet.** Check Process, Sessions, Usage and available Cadence, Ops and Stratum views. Compare matching readings with Overview at the same time and scope. Use the same 5h and 7d remaining labels, seat status, slot units, eligibility and job counts. Distinguish filtered, empty, missing, stale and disconnected states. Verify Retry and timestamps.
- [ ] **Library and Settings.** Preserve Journal, available Wiki, start-screen preferences, theme and advanced controls. Check optional destinations while availability is pending, present and absent. Explain unavailable destinations in plain language and keep a way back.

## Acceptance across rooms

- [ ] Walk a real feature from project selection through review and back in the packaged app. Check light and dark themes, keyboard and phone. Exercise saved room URLs and all three legacy Overview links from [the first plan](../COMP-OVERVIEW-1/plan.md#2-accept-retirement-of-briefing-map-and-storylines). Confirm a single navigation surface and no lost tools or duplicate global controls.
- [ ] Extend `test/view-keys.test.js`, `test/nav-rooms.test.js`, `test/ui/audit17-rooms.test.jsx` and `test/ui/first-rooms.test.jsx` (existing). Record results by room and package configuration. Retain passing evidence for unchanged routes. Remove superseded layouts only after their replacements cover the inventory.

Coordinate with COMP-UI-AUDIT-FIXES and the FORGE-DS-1 proposal. Scheduling policy, launch automation and changes to embedded products’ internals remain outside this filing.
