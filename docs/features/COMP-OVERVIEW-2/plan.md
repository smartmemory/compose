# COMP-OVERVIEW-2 · Carry the Overview design through the other rooms

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Depends on COMP-OVERVIEW-1](../COMP-OVERVIEW-1/plan.md)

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
