# Cockpit Shell

Web UI shell for Compose: layout, zones, navigation, and persistence.

`compose start` launches the browser-based cockpit. An npm install serves the shipped cockpit and API together at `http://localhost:4001`; a source checkout uses the Vite development server at `http://localhost:5195` with the API on `:4001`. The layout is organized around three zoom levels: Graph (macro), Tree (meso), and Detail (micro).

```
┌──────────────────────────────────────────────────────────────┐
│ Header │ [Graph | Tree | Docs | Gates | Pipeline | Sessions] │
├─────────┬──────────────────────────┬─────────────────────────┤
│         │                          │                         │
│ Sidebar │       MAIN AREA          │    CONTEXT PANEL        │
│ (~200px)│  (graph / tree / docs)   │   (resizable, ~420px)   │
│         │                          │                         │
├─────────┴──────────────────────────┴─────────────────────────┤
│ OPS STRIP  (active builds · pending gates · errors)          │
├──────────────────────────────────────────────────────────────┤
│ AGENT BAR  (collapsed | expanded | maximized)                │
├──────────────────────────────────────────────────────────────┤
│ GATE NOTIFICATION BAR  (hidden when no pending gates)        │
└──────────────────────────────────────────────────────────────┘
```

## Zones

| Zone | Component | Description |
|------|-----------|-------------|
| **Header** | `ViewTabs` | COMP-AUDIT-17. Seven labelled rooms, `Home · Ideas · Roadmap · Build · Review · Fleet · Library`, and the Settings gear (the `,` key still opens the Settings modal). A `Feature: CODE ×` chip sits at the right end of the row while a feature is focused. Right side: the Run caption (Batch build, Launch), `New ▾`, `Display ▾` (theme, font size, pair phone) and the `EnvironmentHealthPanel` health dot. |
| **Room sub-row** | `ViewSubTabs` | A room with more than one screen shows its tabs in a second row under the header: Roadmap (Graph, List), Build (Design, Live build, Flow editor, Builds), Review (Gates, Validate, QA scope), Fleet (Process, Cadence, Ops, Stratum, Sessions, Usage; Ops and Stratum only when their package or pages exist, Cadence only when Cadence or its records are on the computer where Compose runs), Library (Wiki, Docs, Journal). Home and Ideas have none. The Review room carries the pending-gates badge. A room re-opens on the screen last used in it. Validate opens with **Work under review**: base and head by their commits, the changed files as Git has them, author, findings bound to the version they were made for, tests that ran, checks still missing by name, landing attempts and a comparison of two versions ([contract](features/COMP-ROOM-REVIEW/review-evidence-contract.json), `GET /api/review-evidence` and `/compare`, on this computer only). Under it, **Release record**: what happened to each exact version, from review to rollback, with receipts, the version that is running now and the one to go back to ([contract](features/COMP-ROOM-REVIEW/release-record-contract.json), `GET /api/release-record`, on this computer only; filled by Compose and by [`compose release`](cli.md#compose-release)). |
| **Focus chip** | `focusedFeature.js` | One control for "I am looking at feature X". Set by the Focus button in the right panel's item header (items that carry a feature code), cleared only by the chip's × (or a project switch, or a stored code that no longer matches any item). Selecting items never changes it. While set, Graph, List, Docs, Gates, Sessions and the Builds search box filter to that feature, and the status band reads `Focused: CODE` (without a focus it reads `Agent session: CODE` when an agent session is bound, and never filters). |
| **Environment health dot** | `EnvironmentHealthPanel` | Always-visible header dot (green/amber/red) backed by `GET /api/environment-health`; click for a popover of `compose doctor` (dep + version drift) and `compose hooks status` (git-hook drift). Read-only; refetches on workspace switch + manual ↻. |
| **Sidebar** | `AttentionQueueSidebar` | Build status, attention queue (blocked/gate items), search, group filters by feature code prefix. |
| **Main Area** | driven by the active view key | The flat view key (`gates`, `tree`, ...) picks the screen; the room and sub-tab are derived from it (`locateView`). Graph (fcose layout with compound grouping), List (search + filters), Docs (file browser + preview), and the ops views. A `?view=<key>` link opens that key's room and sub-tab. |
| **Context Panel** | `ContextPanel` | Resizable right panel with tabbed detail: Overview, Pipeline dots, Sessions, Errors, Files. Project summary when nothing selected. |
| **Ops Strip** | `OpsStrip` | Persistent 36px bar with scrollable pills for active builds, pending gates (inline approve), recent errors, and the Fleet pills (COMP-COCKPIT-12). |
| **Fleet (Sessions tab)** | `FleetView` / `FleetPanels` | COMP-COCKPIT-12. A Fleet pane beside Agent sessions in the Sessions view: Claude sessions (busy/idle, context K, yellow at 200K, red at 250K), open jobs with running time, the detached fleet vs its cap (Stratum), the owner question queue, disk free, hourly and daily spend, Cadence's ready units with each unit's blocker reasons plus one "Cadence would start" line (the proposed units or `none`, the top four blocker rules, and the wall when one held the launch), and the ledger tail. Read-only (watch here, act in chat). Each open job is one row and says when it started, its unit, its folders and their branches (`JobFacts`, COMP-ROOM-FLEET); the unit opens its record, a folder opens on the Mac, a branch is copied, and a fact nobody recorded reads `unknown`. The phone shows the same facts without the links. Fields: `docs/features/COMP-ROOM-FLEET/fleet-job-facts-contract.json`. Data: `GET /api/fleet` (`server/fleet-routes.js`) over three readers: `stratum session fleet --json`, `sm_status.py --json`, and the mounted Cadence handler's belt plus the last `would_launch` line of `~/.cadence/shadow.jsonl`. A job carries `seat` (the account it was started on, from its start line in `~/.claude/session-state/jobs/<session>.jsonl`, or `COMPOSE_FLEET_JOBS_DIR`) and `logAge` only when they are recorded. The lane drawer on the Day page, which a phone opens from a lane's state, names that seat, what is left of its 5-hour and 7-day allowance (`GET /api/usage/seats`) and the session, each "unknown" when no record has it (COMP-ROOM-DAY 022). A reader that is down hides only its own cards and pills and logs one warn line per outage. A failing source inside a reader shows `unavailable: <reason>` in its own card. A source that `sm_status` read only in part (an error next to its rows) shows the rows under an `unknown: <reason> (rows shown are a lower bound)` note, as its TUI does. One shared poll every 15 s (`src/lib/fleetPoller.js`), paused while the browser tab is hidden. Sessions is a Fleet sub-tab, and a Fleet pill opens it on its Fleet pane. Mobile `/m/status` shows the same cards stacked, owner questions first. |
| **Could another job start? (Capacity)** | `src/overview/Capacity.jsx`, rule `afterRelease` in `initiativeAvailability.js` | COMP-ROOM-FLEET. A what-if on the full Capacity screen: pick the seat that is released and the 5 hour and 7 day shares a job needs, read yes, no or unknown before the next reset. It uses the seat and slot readings the screen already has. A missing or old reading is `unknown`, a known shortfall in one window is `no`. It sends no request, starts nothing and reserves nothing; a reset adds no slot. |
| **Process (tab)** | `ProcessView` / `OwnerQueueCard` | COMP-COCKPIT-13. A read-only tab, first in Fleet (flat view key `process`, deep link `?view=process`) on how unit work has been flowing. The builder's master process table (every cell verbatim from `OPS/status/out/master/process.json`, the seven pages as columns each with its `as of` and a stale or build-failed marker), a click on a column opens that page's figures from its `summary.json` (waiting share, first-pass CLEAN, review rounds, gate minutes, standard-process feeds, the builder's `basis` and `no_data` text verbatim, a missing key reads `not reported`), the time split per stamp lane (authoring, review, fix rounds, gate, waiting on owner, waiting, from unit stamps, with `M known, N unknown (rule), K not in split`, an unknown unit is never counted as 0) and the owner queue card (the Fleet card, moved into `OwnerQueueCard`). Compose computes no builder figure. Data: `GET /api/process` (`server/process-routes.js`) and, for the owner card only, the shared `GET /api/fleet` poll. One shared 60 s poll (`src/lib/processPoller.js`), paused while the browser tab is hidden. A source that is down shows its own `unavailable: <reason>` card and the others still render. |
| **Agent Bar** | `AgentBar` | Always-present bottom panel for the agent stream. Collapsed/expanded/maximized. |
| **Gate Notification** | `GateNotificationBar` | Carousel of pending gates with Approve/Revise/Kill. |
| **What an approval is about** | `GateChange` / `GatePage` | COMP-ROOM-REVIEW 093. The version before, the version after and the changed lines of a gate's file, in the alert drawer, the item panel (answered gates too, on request), the dashboard and the phone. Each version and each difference opens as a page of its own (`?popout=gate://...`) that keeps showing the same text. With no difference to show it says why: first version, not recorded, text gone, nothing changed, or only on the computer. Read only. Data: `GET /api/vision/gates/:id/change` and `/versions/:version`, contract `docs/features/COMP-ROOM-REVIEW/gate-change-contract.json`. |

## Graph View

Uses `cytoscape-fcose` (force-directed with compound node support):

- **Compound grouping** by feature code prefix (COMP-UX, STRAT-ENG, etc.). Groups sorted by active item count.
- **Status filters**: All, Active (default), Done, Blocked.
- **Group filters** in sidebar — click to hide/show per feature group.
- **Build state overlays**: building (blue pulse), gate-pending (amber), blocked-downstream (dimmed 35%), error (red).
- **Badge overlays**: gate badge with approve/revise/kill popover, error badge, agent badge.
- **Selection**: click to highlight dependency chain. Cross-view navigation via context panel links.

## Budget of a Feature

The Overview of a feature and the feature opened in the Roadmap show its budget (`BudgetPanel.jsx`, `GET /api/lifecycle/budget`, contract `contracts/feature-budget.schema.json`): measured spend, the limit a person set (or "No limit set") and the calls without a price, as three separate values. Rounds of review and coverage and their time stand below, apart from the money. What nobody recorded reads "unknown", and a sum with a gap reads "at least". A person sets, changes and removes the limit there, and the panel shows who did it and when. Only work that Compose ran itself is counted.

At its limit a feature warns on this panel and among the alerts of the header (`BudgetLimits.jsx`, `GET /api/lifecycle/budget/limits`). The alert cannot be put away: it stays until the limit is raised or removed. Open leads to the budget, and "Back to where you were" restores what the panel showed before. When the project is set to stop at the limit (Settings, Rules), the panel offers "Go on with the build" once the limit no longer holds it. The panel names the run it means. When another run took its place, or a stop of it is open, a change of the limit is refused and the current run is shown for review first.

## Context Panel

Tabbed detail surface (5 tabs: Overview, Pipeline, Sessions, Errors, Files). Resizable via drag handle (min 280px, max 60% viewport), persisted in `localStorage`. Shows project summary when nothing selected.

## Ops Strip

Persistent 36px bar with three entry types (blue build pills, amber gate pills with inline approve, red error pills). Completed builds flash green 2s.

Fleet pills (COMP-COCKPIT-12), from the same `GET /api/fleet` poll as the Fleet view: a red pill when any session is at or over 250K context (`N sessions >250K`), an amber pill when owner questions are open (`N owner questions`), and a red pill when disk is under 100 GB free (`disk N GB free`). They use the `--destructive` and `--warning` tokens (`fleet-red`, `fleet-amber` in `OpsStripEntry`). Clicking one opens the Sessions view on its Fleet pane. They have no approve or dismiss control. When the `sm_status` reader is down they are hidden, and the strip itself still hides when it has no entries.

## Retry in Past builds

**Retry** first asks, and the question shows what the retry does before anything starts: the steps that run again, the passed steps that are kept, the results that no longer count, and what a step that joins several branches still needs. Stratum works this out read-only (`stratum_retry_preview`), Compose words it at `GET /api/build/retry-preview` (shape: `contracts/build-retry-preview.schema.json`).

- A run that is still open goes on where it stopped (**Confirm continue**). A run that has ended or was stopped cannot go on, so the retry starts from the beginning and keeps nothing (**Confirm restart**).
- The start works the same answer out again. When it is no longer the one the person saw, nothing starts (409) and the question shows the new answer.
- When it cannot be worked out, for example with a Stratum that is too old, the question says so and the retry cannot be confirmed.

## When the answer to a start is lost

Every start of a build, a retry and **Build all** has a receipt. It is written before anything runs, in `.compose/data/roadmap-starts/` beside the receipts of unit starts, and gets its end when the run ends. `GET /api/build/start-status?request=` reads it (shape: `contracts/build-start-receipt.schema.json`).

- When the answer does not arrive, the page says so, looks the receipt up until the outcome is known, and offers no second start of the same feature (or of "Build all") meanwhile. This also holds after a reload of the tab. Nothing is sent again by itself.
- Compose has no record of the start: nothing was started, a new start is free. Compose was closed before the end: the same, and nothing starts again by itself.
- A second start of something that is already running is refused (409), and the page shows the first one.
- The same request sent again starts nothing and gets the first receipt. A start that cannot be recorded is not made (503).
- The receipts stay on this computer and are not part of the project's git history or its private backup.

## Sidebar

Build status, attention queue (blocked + pending gates), search, and group filters (feature code prefix groups sorted by active count, click to toggle).

## Agent Bar

Three states: collapsed (~36px status line), expanded (message stream + chat), maximized (fills main area). Sending a message with a feature code auto-selects that feature.

## Cross-View Navigation

Selection persists across view switches. Graph pans to selected node, Tree scrolls to selected row. "View in Graph" / "View in Tree" links in context panel. File click opens Library > Wiki.

## State Persistence

| `localStorage` key | Default |
|--------------------|---------|
| `compose:activeView` | `'dashboard'` (Home) |
| `compose:focusedFeature` | none (cleared when it matches no item) |
| `compose:agentBarState` | `'collapsed'` |
| `compose:contextPanel` | `'open'` |
| `compose:contextWidthPx` | `420` |
| `compose:look` | none (the last look of a project, only so the first moment of a start is not in other colours) |
| `compose:fontSize` | read only: the text size of a browser from before 2.0, used while the project has none saved |
| `compose:theme` | phone pages only |

The theme, density, text size, contrast and motion belong to the project (`ui` in its settings). `src/lib/projectDisplay.js` puts them on the page as classes (`dark`, `theme-light`, `contrast-high`, `density-compact`, `motion-reduced`) and variables (`--text-scale`, `--density`), and `lib/postcss-display-scale.js` multiplies the px and rem sizes of every style sheet with those variables at build time. Text drawn on a canvas (graphs, the terminal), sizes written in a component's own `style` and the lanes of the Day view keep their size.

## Error Boundaries

`SafeModeBoundary` wraps the full shell. Each zone has a `PanelErrorBoundary` — a crash in one zone does not take down the rest.
