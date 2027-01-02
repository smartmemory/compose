# Compose Roadmap

**Project:** Compose — a lifecycle runtime for AI-assisted feature development.
Compose orchestrates multi-agent workflows via Stratum specs: gates that block, policies that enforce,
iterations that loop across agents, artifacts that are tracked.

**Last updated:** 2026-05-17 (`COMP-MCP-XREF-SCHEMA` #15 + `COMP-MCP-XREF-VALIDATE` #16 → **COMPLETE** — implemented, Codex-reviewed through #15/#16 impl + final integration passes, merged to `main`. Cross-project external references + read-only staleness resolution, realizing the per-project-provider roadmap model decided in forge-top `ROADMAP.md`. Follow-on resolvers `COMP-MCP-XREF-JIRA` #17 + `COMP-MCP-XREF-LINEAR` #18 remain PLANNED; reserved `jira|linear|notion|obsidian` shipped as parse-valid url-class. #16 added read-only `getIssueResult()` to `github-api.js`. Suite: node 2888 + tracker 100 + UI 131, 0 fail.)

---

<!-- preserved-section: roadmap-conventions -->
## Roadmap Conventions

- **Status:** `PLANNED` | `IN_PROGRESS` | `PARTIAL` | `COMPLETE` | `SUPERSEDED` | `PARKED`
- **Phases** are sequential. **Half-phases** (e.g. 4.5) are parallel tracks that surface between sequential phases.
- Items are numbered sequentially across all phases — never reuse a number.
- Cross-reference stable IDs (e.g. `Phase 3`, item 18) not section headings.
- **Feature-code naming — keep codes flat (max 2 suffix levels).** A code is a *name*, not a version string. `COMP-AREA-N` is the norm; `COMP-AREA-N-M` is the deepest allowed (an `-M` only when it's a true child slice of `-N`). **Do NOT** chain a new `-N` per follow-up — `COMP-MCP-MIGRATION-2-1-1-1` is the anti-pattern. When a review/feature *surfaces* a follow-up, give it the **next flat sibling** under the relevant area (`COMP-MCP-MIGRATION-3`) or a **self-describing code** (`COMP-MIGRATE-ANON`), and record lineage in the feature's `links: [{ kind: "surfaced_by", to_code: … }]` — the link carries the "came out of X" history, so the code doesn't have to.

<!-- /preserved-section -->

---

## Phase 0: Bootstrap — COMPLETE

Manual, out-of-band. None of this is tracked in Compose itself.

| # | Item | Status |
|---|------|--------|
| — | Discovery, requirements, PRD, UI-BRIEF | COMPLETE |
| — | External UI build (Base44) + gap evaluation | COMPLETE |
| — | Terminal embed: xterm.js + WebSocket + node-pty | COMPLETE |
| — | Process supervisor with auto-restart | COMPLETE |
| — | First boot crash analysis and resilience fixes | COMPLETE |

**Exit:** Claude Code runs in the embedded terminal and survives server restarts.

---

## Phase 1: Vision Surface — COMPLETE

Make the agent's work visible. Compose can see what's happening without the human watching the terminal.

| # | Item | Status |
|---|------|--------|
| 1 | Vision tracker: item CRUD with phase/type/status/confidence | COMPLETE |
| 2 | Connection graph: blocks, informs, supports, implements, contradicts | COMPLETE |
| 3 | 7 views: Roadmap, List, Board, Tree, Graph, Docs, Attention | COMPLETE |
| 4 | WebSocket broadcast: real-time state sync to all clients | COMPLETE |
| 5 | File-based persistence: `data/vision-state.json`, reload on restart | COMPLETE |
| 6 | Snapshot API: browser-side state captured via WS request/response | COMPLETE |

**Exit:** The Vision Surface tracks items, renders 7 views, and updates in real time.

---

## Phase 2: Agent Awareness (Read-Only) — COMPLETE

Compose observes what the agent is doing without the human watching the terminal.

| # | Item | Status |
|---|------|--------|
| 7 | Activity hooks: tool-use events POSTed to `/api/agent/activity` | COMPLETE |
| 8 | File-path resolution: map tool events to tracker items | COMPLETE |
| 9 | Auto-status promotion: Write/Edit on planned items → in_progress | COMPLETE |
| 10 | Error detection: pattern-match tool responses, broadcast `agentError` | COMPLETE |
| 11 | Activity feed in sidebar: live tool-use stream with category pills | COMPLETE |

**Exit:** Compose surfaces agent activity and errors in the Vision Surface without the human watching the terminal.

---

## Phase 3: Session Tracking — COMPLETE

Sessions accumulate context across tool uses. Compose builds a record of each working session.

| # | Item | Status |
|---|------|--------|
| 12 | Session lifecycle: start/end with source, reason, transcript path | COMPLETE |
| 13 | Per-item accumulator: reads, writes, first/last touched per tracker item | COMPLETE |
| 14 | Work block detection: group tool events by resolved item set | COMPLETE |
| 15 | Block classification: building / debugging / testing / exploring / thinking | COMPLETE |
| 16 | Haiku summarization: batch significant events → background LLM summary | COMPLETE |
| 17 | Session persistence: append-only `data/sessions.json`, reload last on startup | COMPLETE |

**Exit:** Sessions accumulate per-item stats and LLM summaries; each session persists to disk.

---

## Phase 4: Agent Connector (Read-Write) — PARTIAL

Compose can direct agents, not just observe them. Connectors route prompts to Claude or Codex via MCP.

| # | Item | Status |
|---|------|--------|
| 18a | Connector class hierarchy: AgentConnector → ClaudeSDKConnector, OpencodeConnector → CodexConnector | COMPLETE |
| 18b | `agent_run` MCP tool (stdio transport): routes to claude or codex | COMPLETE |
| 18c | `review-fix.stratum.yaml`: two-phase execute → fix/review pipeline | COMPLETE |
| 18d | UI decoupling verified: zero new HTTP/WS surface added | COMPLETE |
| 18e | Server modularization: no file in `server/` over ~300 lines | COMPLETE |
| 18f | Regression tests: connectors, server pure functions, activity routes (69/69) | COMPLETE |
| 18g | Dead code removal: `openai` and `gray-matter` deps removed | COMPLETE |
| 18h | Acceptance gate: end-to-end pipeline with live inference backends | MANUAL GATE |

**Exit:** Claude Code can call `agent_run` to dispatch work to Claude or Codex and run the review-fix pipeline.
See `docs/plans/2026-03-05-18h-acceptance-gate.md` for the acceptance test checklist.

---

## Phase 4.5 Support: Stratum Sync + Feature Scan — COMPLETE

Infrastructure that landed alongside Phase 4 connector work.

| # | Item | Status |
|---|------|--------|
| — | Feature scan: seed tracker from `docs/features/` folders (replaced speckit) | COMPLETE |
| — | Stratum sync: poll `~/.stratum/flows/`, sync flow status → item status | COMPLETE |
| — | Stratum bind/audit routes: link flows to items, store audit traces | COMPLETE |
| — | compose-mcp: 5 MCP tools for querying Vision Surface state | COMPLETE |

---

## Phase 5: Standalone App — SUPERSEDED by STRAT-1

Packaging is now part of STRAT-1. `pip install compose` replaces `npm install -g compose`.
UI installation is handled by `compose init` questionnaire.

---

## Phase 6: Lifecycle Engine — COMPLETE

Compose's lifecycle layers (L0–L6) are built and working end-to-end. STRAT-1 (forge top-level) is also COMPLETE, so the post-Stratum exit criterion is met.

### Phase 6 Layers (Compose-internal, all COMPLETE)

| # | Layer | Status |
|---|-------|--------|
| 21 | **L0 — User Preferences Inventory:** full preferences system — `data/settings.json`, REST API (`GET/PATCH /api/settings`, `POST /api/settings/reset`), WS broadcast, Settings panel in sidebar. Policy engine + lifecycle manager use settings as middle fallback. Agent server reads model from disk. | COMPLETE |
| 22 | **L1 — Feature Lifecycle State Machine:** `contracts/lifecycle.json` (single source of truth); `lifecycle-constants.js` derives all exports; `policy-engine.js` validates against contract; `compose_feature.stratum.yaml` generated from contract with compound steps for revision loops; 28 contract parity tests; `currentPhase` + `phaseHistory` on feature items; centralized state in `vision-state.json`. | COMPLETE |
| 23 | **L2 — Artifact Awareness:** feature folder creation, artifact presence detection, phase-appropriate templates, artifact ↔ tracker item linking. | COMPLETE |
| 24 | **L3 — Policy Enforcement Runtime:** gate/flag/skip dials that structurally block phase transitions. Policy inheritance through work hierarchy. Override at any level. Hardcoded defaults until L0 lands. | COMPLETE |
| 25 | **L4 — Gate UI:** sidebar surface for pending phase transitions — shows artifact, proposed next phase, rationale. Three actions: Approve / Revise / Kill. Gate history. | COMPLETE |
| 26 | **L5 — Session-Lifecycle Binding:** sessions tagged to feature + phase. Activity grouped by feature. Transcripts auto-filed. Handoff context injected automatically. | COMPLETE |
| 27 | **L6 — Iteration Orchestration:** review and coverage loops as Compose primitives. Compose dispatches, monitors for completion promises, enforces exit criteria. Agent cannot self-report done without Compose confirming. | COMPLETE |

**Exit (current):** Lifecycle layers work end-to-end with Compose-internal primitives. Gates block, policies inherit, iterations are orchestrated, artifacts are managed.

**Exit (after STRAT-1):** Process primitives live in Stratum. Compose's lifecycle is a `.stratum.yaml` spec. Compose owns workspace concerns only.

See `docs/plans/2026-02-15-lifecycle-engine-roadmap.md` for full layer detail.

---

## Phase 7: MCP Writers — COMPLETE

Sub-tickets of `COMP-MCP-FEATURE-MGMT` (umbrella). Move every free-text mutation that touches feature-management state behind a typed MCP tool. Single writer per artifact; events on every change; queryable history; schema enforcement at the call site.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 0 | COMP-MCP-FEATURE-MGMT | **Umbrella: typed MCP writers for feature-management state.** Move every free-text mutation that touches feature-management state behind a typed MCP tool. Single writer per artifact; events on every change; queryable history; schema enforcement at the call site. | COMPLETE |
| 1 | COMP-MCP-ROADMAP-WRITER | **Roadmap writer (`add_roadmap_entry`, `set_feature_status`, `roadmap_diff`).** Sub-ticket #1 of `COMP-MCP-FEATURE-MGMT`. Atomic ROADMAP.md + feature.json + vision-state.json updates. Lifecycle transition policy enforced. | COMPLETE |
| 2 | COMP-MCP-CHANGELOG-WRITER | **Changelog writer (`add_changelog_entry`, `get_changelog_entries`).** Sub-ticket #2 of `COMP-MCP-FEATURE-MGMT`. Date-heading inserts, section structure validation, cross-link to ROADMAP code. | COMPLETE |
| 3 | COMP-MCP-ARTIFACT-LINKER | **Artifact linker (`link_artifact`, `link_features`, `get_feature_artifacts`, `get_feature_links`).** Sub-ticket #3 of `COMP-MCP-FEATURE-MGMT`. Typed artifact registration + cross-feature relations. | COMPLETE |
| 4 | COMP-MCP-JOURNAL-WRITER | **Journal writer (`write_journal_entry`, `get_journal_entries`).** Sub-ticket #4 of `COMP-MCP-FEATURE-MGMT`. Global session counter, four-section structure, two-file rollback on partial write. | COMPLETE |
| 5 | COMP-MCP-COMPLETION | **Completion writer (`record_completion`, `get_completions`).** Sub-ticket #5 of `COMP-MCP-FEATURE-MGMT`. Commit-bound completion records, opt-in post-commit hook, three status-flip failure subcases. | COMPLETE |
| 6 | COMP-MCP-PUBLISH | **Slim `@smartmemory/compose-mcp` wrapper + MCP registry publish.** Sub-ticket #6 of `COMP-MCP-FEATURE-MGMT`. Spawn-based stdio launcher; tag-triggered CI publishes to npm + `io.github.smartmemory/compose-mcp` on the official MCP registry. | COMPLETE |
| 7 | COMP-MCP-VALIDATE | **Cross-artifact validator (`validate_feature`, `validate_project`).** Sub-ticket #7 of `COMP-MCP-FEATURE-MGMT`. Cross-checks ROADMAP row, vision-state, feature.json, folder contents, linked artifacts, cross-references. Three JSON Schemas codify implicit shapes. Pre-push hook gates drift before it leaves the dev's machine. | COMPLETE |
| 8 | COMP-MCP-FOLLOWUP | **Follow-up filing (`propose_followup`).** Sub-ticket #8 of `COMP-MCP-FEATURE-MGMT`. Auto-numbers `<parent>-N`, adds ROADMAP row, links surfaced_by new → parent, scaffolds design.md with rationale block. Retry-safe inflight ledger + per-parent file lock. | COMPLETE |
| 9 | COMP-MCP-MIGRATION | **Migrate Compose's own callers to the typed MCP tools.** Sub-ticket #8 of `COMP-MCP-FEATURE-MGMT` (last in the family). Migrate cockpit, build runner, and `/compose` skill from free-text Edit/Write to the seven typed writer tools shipped in this family. Reconcile `complete_feature` (cockpit/lifecycle) with `record_completion` (commit-bound) — likely making `complete_feature` a thin wrapper that calls `record_completion` internally and also advances lifecycle. Optional `enforceMcpForFeatureMgmt: true` settings flag that blocks free-text edits to ROADMAP.md / CHANGELOG.md when set. | COMPLETE |
| 10 | COMP-MCP-MIGRATION-1 | **Audit-log correlated auto-rollback for enforcement.mcpForFeatureMgmt.** Add per-build correlation IDs to feature-events.jsonl rows so the build runner can pre-stage scan dirty ROADMAP/CHANGELOG/feature.json files and reject those without a matching typed-tool event in the same build window. Promotes v1 prompt-only enforcement to true block mode. | COMPLETE |
| 11 | COMP-MCP-MIGRATION-2 | **Honor paths.features in .compose/compose.json across all writers.** feature-writer.js (addRoadmapEntry/setFeatureStatus/linkFeatures), feature-json.js (readFeature/writeFeature/listFeatures), and ArtifactManager all default to docs/features and ignore the configured override. Threading the override through every writer + ArtifactManager constructor unblocks repos that need a non-default feature root. | COMPLETE |
| 12 | COMP-MCP-MIGRATION-2-1 | **Backfill feature.json for legacy ROADMAP phases.** Most of compose/ROADMAP.md (Phase 0-6, INIT-1, STRAT-1, COMP-* historical features) has no backing feature.json files, so any typed writer that calls writeRoadmap() wipes the curated content. Generate feature.json for every legacy ROADMAP row so the typed writers fully own roadmap regen and ROADMAP_PARTIAL_WRITE stops firing during normal flips. | COMPLETE |
| 13 | COMP-MCP-MIGRATION-2-1-1 | **Lossless ROADMAP.md round-trip — parser + override + preserved sections.** Three coordinated changes so typed-writer regen of compose/ROADMAP.md (and any project with the same shape) preserves curated content: (a) parser support for anonymous-numbered tables, with a code-synthesis policy for legacy rows; (b) phase-status override mechanism so curated values like PARKED (Claude Code dependency) and SUPERSEDED by STRAT-1 survive regen; (c) preserved-section anchors for non-phase content (Roadmap Conventions, Dogfooding Milestones, etc.) — comment markers or a sibling roadmap-extras.md that regen concatenates verbatim. After this ships, mass backfill of compose/ 189 historical features becomes possible without data loss, and ROADMAP_PARTIAL_WRITE stops firing during normal typed-writer flips. | COMPLETE |
| 14 | COMP-MCP-MIGRATION-2-1-1-1 | **`/compose migrate-anon` interactive flow.** Surfaced by `COMP-MCP-MIGRATION-2-1-1`. Walk historical anonymous-numbered ROADMAP rows one at a time and prompt for a feature code (or 'leave anonymous'). For each promoted row, scaffold `feature.json`, attach to the appropriate phase + position, and on next regen the writer replaces the verbatim anonymous row with a typed-feature row. Optional, deferred — anonymous rows already round-trip cleanly via verbatim passthrough (see parent design Decision 3); this ticket exists for the case where a specific historical row earns promotion to a typed feature for queryability or status-flip mutability. | COMPLETE |
| 15 | COMP-MCP-FOLLOWUP-1 | propose_followup throws `module './project-paths.js' does not provide an export named 'resolveRoadmapPath'` at runtime and writes nothing. Root cause: the long-running stdio compose MCP server caches a stale project-paths.js module record (loaded before COMP-PATHS-EXTERNAL added the export); propose_followup lazily `import()`s lib/followup-writer.js only on first call, which links against the stale cached module. On-disk code resolves cleanly (verified). Live fix: reconnect /mcp (reload server). Hardening: wrap the lazy import so a module-skew/missing-export error rethrows with an actionable "stale MCP server — reconnect /mcp" hint instead of a cryptic ESM error, and add a contract test asserting the followup-writer import graph resolves. Surfaced filing COMP-PARITY-3 follow-ups (fell back to add_roadmap_entry). | COMPLETE |
| 16 | COMP-MCP-FOLLOWUP-1-1 | Eager-import lib/followup-writer.js at compose MCP startup (instead of lazily on first propose_followup call) so a genuine module-skew / missing-export break fails fast at server boot rather than surfacing only when a user first calls the tool. | COMPLETE |
| 17 | COMP-MCP-ARTIFACT-LINKER-1 | `link_artifact` advertises artifact_type values the feature.json schema enum rejects; align tool description, validation, and schema. | COMPLETE |

---

## INIT-1: Project Bootstrap — COMPLETE

Make Compose portable across any project, not just its own repo.

| # | Item | Status |
|---|------|--------|
| 28 | `compose init` command: creates `.compose/`, writes manifest, detects capabilities | COMPLETE |
| 29 | Project manifest: `.compose/compose.json` with version, capabilities, paths | COMPLETE |
| 34 | Stratum graceful degradation: soft-fail when stratum-mcp not installed | COMPLETE |
| 35 | Config-driven paths: all server modules read docs/features/journal from manifest | COMPLETE |
| 36 | Target binding: `compose start` resolves project root via parent traversal | COMPLETE |

**Exit:** `compose init` in any repo bootstraps Compose. Server starts against that project. No hard dependency on stratum. All paths configurable.

See `docs/features/INIT-1/` for design, blueprint, plan, and report.

---

## STRAT-1: Stratum Process Engine + Compose MVP — COMPLETE

Three milestone gates. Each produces a usable deliverable. Nothing ships until each gate passes.

### Milestone 1: Stratum Engine Complete

Stratum IR v0.2 parses, validates, and executes specs with all primitives. All work in the Stratum repo.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 37 | — | Audit Stratum: inventory existing primitives, identify gaps | COMPLETE |
| 38 | STRAT-ENG-1 | IR v0.2 schema: `workflow:` declaration, inline steps (`agent`, `intent`, `on_fail`, `next`), `flow:` composition, gates, policy, skip, rounds | COMPLETE |
| 39 | STRAT-ENG-2 | Executor — state model: StepRecord, FlowState, agent passthrough, audit infra | COMPLETE |
| 40 | STRAT-ENG-3 | Executor — gates, policy, skip: policy evaluation (`skip`/`flag`/`gate`), `stratum_skip_step` tool | COMPLETE |
| 41 | STRAT-ENG-4 | Executor — loops and rounds: round tracking, `max_rounds`, per-step iteration | COMPLETE |
| 42 | STRAT-ENG-5 | Executor — routing and composition: `on_fail`/`next`, `flow:` sub-execution | COMPLETE |
| 43 | STRAT-ENG-6 | Contract freeze: spec shape, MCP tool signatures, flow state/audit output | COMPLETE |
| 43.1 | STRAT-ENG-HOOKS | `stratum-mcp install` hooks: install to `~/.stratum/hooks/` with absolute paths instead of per-project copies | COMPLETE |

**Gate:** Multi-step spec with gates, loops, and per-step agent assignment executes end-to-end in Stratum.

### Milestone 2: Headless Compose Runner

`compose build` works without UI. CLI → Stratum → agents → artifacts. All work in the Compose repo.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 44 | STRAT-COMP-1 | Skill prompt + headless runner + init upgrade: universal agent skill, `compose build`, questionnaire, agent detection | COMPLETE |
| 45 | STRAT-COMP-2 | Delete bespoke code: replace lifecycle-manager/policy-engine with Stratum adapters | COMPLETE |

**Gate:** `compose build FEAT-X` reads a spec, dispatches agents, enforces gates, produces artifacts. No server required.

### Milestone 3: Prove It

Run STRAT-1's own Compose integration through `compose build`. Dogfooding milestone D4.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 46 | STRAT-COMP-3 | Proof run: fix build infrastructure bugs, rewrite sub-flow spec, prove dispatch loop with mock connectors (449 Stratum tests, 0 fail). Live run (Task 6) remains manual/gated. | COMPLETE |

**Gate:** Compose builds itself using `compose build`. Multi-agent, gated, audited.

### Milestone 4: Unified Interface

CLI and web UI share execution context. Build runs are visible in the web app. Gates resolve from either interface.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 47 | STRAT-COMP-4 | Vision store unification: reconcile `VisionWriter` (CLI) and `VisionStore` (server) conventions — `featureCode` format mismatch, race-free shared access | COMPLETE |
| 48 | STRAT-COMP-5 | Build visibility: extend server file watcher to `.compose/` and `active-build.json`, broadcast build state via WebSocket | COMPLETE |
| 49 | STRAT-COMP-6 | Web gate resolution: when `compose start` is running, gates resolve through the web UI (Gate View) instead of CLI readline. CLI falls back to readline when server is not running | COMPLETE |
| 50 | STRAT-COMP-7 | Agent stream bridge: CLI writes tool_use events to `.compose/build-stream.jsonl`, server watches and pipes to AgentStream SSE | COMPLETE |
| 51 | STRAT-COMP-8 | ~~Active build dashboard~~ **SUPERSEDED by COMP-UI.** Build state visibility distributed across COMP-UI-2 (sidebar: active step, progress) and COMP-UI-3 (context panel: retries, violations, audit trail). | SUPERSEDED |

**Gate:** `compose start` + `compose build` run simultaneously. Build progress, agent activity, and gates are all visible and actionable in the web UI.

**Exit:** `pip install compose` → `compose init` → `compose build`. Compose is a thin layer: lifecycle spec + visibility + agent routing + optional UI.

See `docs/features/STRAT-1/` for full design.

---

## COMP-UI: Cockpit Integration — COMPLETE

Merge the cockpit architecture from compose-ui into the production compose/src/ codebase. Replace the split-pane terminal+canvas layout with a sidebar + tabbed main area + context panel + collapsible agent bar. Preserve everything that works (agent stream, canvas, Cytoscape graph, WebSocket data layer, error boundaries).

See `compose-ui/INTEGRATION-BRIEF.md` for the full merge spec.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 77 | COMP-UI-1 | Cockpit shell: rewrite `App.jsx` to render cockpit layout (header with ViewTabs, sidebar, main area, context panel, agent bar, notification bar). Move existing views from canvas tabs to main-area tabs. Agent stream becomes a collapsible bottom panel (agent bar) — always present, not a view tab. Three states: collapsed (status line), expanded (message stream + input), maximized (fills main area). | COMPLETE |
| 78 | COMP-UI-2 | Live sidebar: replace AppSidebar with attention-queue sidebar. Wire to useVisionStore for phase filter (global, affects all views), pending gates, blocked items, active build status (current step, progress from `active-build.json`), compact stats. Absorbs sidebar scope from STRAT-COMP-8. | COMPLETE |
| 79 | COMP-UI-3 | Context panel: right-side slide-in panel. Item click → ItemDetailPanel (inline field editing, connection editor). Gate click → GateReviewPanel (prior decisions, artifact summary, connected items, feedback). Build step detail component exists (`ContextStepDetail.jsx`) but not wired into item detail tabs. Artifact files open in DocsView. Persists across view switches. Absorbs detail scope from STRAT-COMP-8. | COMPLETE |
| 80 | COMP-UI-4 | View upgrades: replace BoardView (drag-drop with gate-aware transitions), ListView (filter bar: status/phase/type/agent), RoadmapView (collapsible tree with indentation). Restyle existing GraphView. Add PipelineView (visual step diagram) and SessionsView (browser with agent/status filters, read/write/error counters). | COMPLETE |
| 81 | COMP-UI-5 | Interaction components: CommandPalette (Cmd+K search across items/gates/sessions), ItemFormDialog (quick-type creation presets), SettingsModal (governance dials per phase), GateNotificationBar (persistent bottom bar with inline actions). Shared primitives: StatusBadge, PhaseTag, AgentAvatar, ConfidenceBar, RelativeTime, EmptyState, SkeletonCard. | COMPLETE |
| 82 | COMP-UI-6 | Polish and teardown: error boundaries per zone, delete replaced vision components and all compose-ui dead code (old pages, Layout, auth, base44). Merge color tokens into single constants file. localStorage persistence for cockpit state (active view, sidebar collapsed, font size). | COMPLETE |

**Gate:** Each step must pass its test criteria from `INTEGRATION-BRIEF.md` before the next begins.

**Exit:** Compose web UI uses the cockpit layout. All views render in tabs. Agent bar provides persistent bottom-panel access to the agent stream (collapsed/expanded/maximized). Context panel shows detail/gate/artifact. Command palette (Cmd+K), item creation (Cmd+N), settings modal, and gate notification bar work. All shared primitives (StatusBadge, PhaseTag, AgentAvatar, ConfidenceBar, RelativeTime, EmptyState, SkeletonCard) adopted across views. No compose-ui dead code remains.

---

## COMP-UX-1: Zoom-Level View Architecture — COMPLETE

Redesign the compose UI around three zoom levels (Graph → Tree → Detail) instead of 10+ separate view tabs. Absorb ops monitoring (Pipeline, Sessions, Gates) into the context panel and a persistent ops strip. Make the context panel the workhorse at 50% width.

See `docs/features/COMP-UX-1/design.md` for the full spec.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 73 | COMP-UX-1a | **View consolidation:** Remove Board, List, Roadmap, Attention views. Graph as default. Tree with search + filters. Three tabs: Graph, Tree, Docs. Blue-slate color scheme. Track filters in sidebar. Project switching. Feature scanner with roadmap-graph import. | COMPLETE |
| 74 | COMP-UX-1b | **Context panel as workhorse:** Widen to 50% (Tree) / 40% (Graph) with resizable divider. Add pipeline dot visualization, sessions table, errors section, files with Docs navigation. Preserve all existing ItemDetailPanel features (editing, connections, lifecycle, gates). | COMPLETE |
| 75 | COMP-UX-1c | **Graph ops overlays:** Node border colors from build status. HTML badge overlays for gates/errors. Gate popover on badge click. Building nodes show agent + step. Blocked downstream nodes dimmed. | COMPLETE |
| 76 | COMP-UX-1d | **Ops strip:** Persistent bottom bar (36px) showing active builds, gates, errors. Inline gate approve. Click entry to select. Completed items flash then clear. Hidden in Docs view. | COMPLETE |
| 77 | COMP-UX-1e | **Cross-view navigation:** "View in Graph ↑" / "View in Tree ↓" links in context panel. File click → Docs with back button. Selection persists across tab switches. Filters persist. | COMPLETE |
| 78 | COMP-UX-1f | **Agent bar integration:** Agent activity updates ops strip + node colors. Build start/complete events reflected across all views. Chat commands trigger ops updates. | COMPLETE |

**Dependencies:** 1a (done) → 1b → 1c ∥ 1d → 1e → 1f

**Gate:** Each sub-feature must pass visual comparison against the interactive mockups (not published).

**Exit:** Compose has three zoom levels. Graph shows dependency network with ops overlays. Tree shows features by track. Context panel is the workhorse for investigation and action. Ops strip provides persistent awareness. Agent bar controls everything.

---

## COMP-STATE: Singleton State Store — COMPLETE

Replace the `useVisionStore` hook (called independently by 12+ components, creating 12 WebSocket connections and 12 state copies) with a Zustand singleton store. One connection, one state, one set of intervals.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 89 | COMP-STATE-1 | Zustand migration: Convert `useVisionStore.js` from React hook to Zustand `create()` store. Single WebSocket connection, single state atom. All components read from same store via `useVisionStore()` selector hooks. One 10s recentErrors interval, one 5s build poll. | COMPLETE |
| 90 | COMP-STATE-2 | Gate race fix: Remove optimistic fetch on gateCreated (server already broadcasts). Prevent null itemId in gate resolved toast. | COMPLETE |
| 91 | COMP-STATE-3 | Build completion reliability: 5s build poll. Synthetic 'done' build kept for 3s so ops strip flash fires even on fast builds. | COMPLETE |
| 92 | COMP-STATE-4 | Session zombie cleanup: 3s end timer (was 15s). New session start unconditionally clears previous session and its timer. | COMPLETE |

**Dependencies:** 1 → 2 ∥ 3 ∥ 4

**Exit:** One WebSocket connection per client. All UI components show identical state. No race conditions in gate or build lifecycle. No zombie sessions.

---

## COMP-DESIGN: Interactive Design Conversation — PARTIAL (1a–1d COMPLETE, 2 PLANNED)

Product design conversation with the LLM before the roadmap exists. The LLM asks questions, presents structured decision cards with recommendations, and the human selects or responds with free text. Decisions accumulate into a design document that feeds into `compose new`.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 97 | COMP-DESIGN-2 | compose new integration: `compose new` detects `docs/design.md` and uses it as enriched intent, skipping the questionnaire. Research and brainstorm steps reference design decisions. | COMPLETE |

**Dependencies:** 1a → 1b → 1c, 1a → 1d, 1c → 2

**Exit:** `compose design` starts an interactive design conversation. Decisions render as cards. Output feeds directly into `compose new` for roadmap generation.

---

## COMP-RT: Real-Time Resilience — PARTIAL (RT-1/2/3 complete, RT-4 deferred)

Harden the streaming and connector layer for production-quality performance, late-joining clients, and multi-vendor extensibility.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 98 | COMP-RT-1 | Event coalescing for WebSocket broadcasts: 16ms `CoalescingBuffer` with `latest-wins` and `append` modes. Replaces 100ms debounce in `VisionServer`; buffers agent SSE messages in `agent-server.js`. 6 unit tests + flush-rate guarantee. | COMPLETE |
| 99 | COMP-RT-2 | Client hydration on connect: `getVisionSnapshot(ws)` sends `type: 'hydrate'` on WS connect (preserves `settingsState` co-send); SSE emits `event: hydrate` with last 50 messages via `_recentMessages` ring buffer before `system/connected`. Frontend handles both in `visionMessageHandler.js` and `AgentStream.jsx` (named event via `addEventListener`). 5 hydration tests. | COMPLETE |
| 100 | COMP-RT-3 | Connector trait split — discovery vs runtime: new `ConnectorDiscovery` and `ConnectorRuntime` reference interfaces (JSDoc contracts, not base classes — avoids collision with existing `AgentRegistry` subagent tracker). Discovery stubs (`listModels`, `supportsModel`, `loadHistory`) added to `AgentConnector` base; three concrete connectors annotated with `// ── Discovery ──` / `// ── Runtime ──` section comments. 18-test shape compliance suite. | COMPLETE |
| 61 | ~~COMP-RT-4~~ | **SUPERSEDED — promoted to Wave 6 as `COMP-OBS-BRANCH`.** Exploration 2026-04-19 verified that Claude Code's `~/.claude/projects/**/*.jsonl` already stores sessions as a parent-pointer tree where rewinds are preserved as sibling children of shared `parentUuid` (18 real user-rewind fork points across 30 recent sessions). No new fork mechanism or storage needed — Forge is a reader + per-feature compare view. Scope ships coordinated with the Wave 6 OBS cluster (drift axes, open-loops, decision timeline) behind the `COMP-OBS-CONTRACT` shared-schema gate. See main `ROADMAP.md` Wave 6 for the full entry and sequence. | SUPERSEDED |

**Exit:** WebSocket clients never miss state. Streaming is smooth under load. New agent vendors plug in without modifying the runtime. (Session branching compare-view split out to Wave 6 / `COMP-OBS-BRANCH`.)

---

## STRAT-PAR: Parallel Task Decomposition — PLANNED

Automatically decompose pipeline steps into independent subtasks, analyze their dependency graph, and execute non-dependent subtasks concurrently with worktree isolation and structured merge. Bumps Stratum IR from v0.2 to v0.3.

See `docs/features/STRAT-PAR/design.md` for the full design.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 67 | STRAT-PAR-1 | **IR v0.3 schema:** add `decompose` and `parallel_dispatch` step types to spec. `decompose` emits a TaskGraph (tasks with `files_owned`, `files_read`, `depends_on`). `parallel_dispatch` consumes a TaskGraph with `max_concurrent`, `isolation`, `require`, `merge`, `intent_template`. Backward-compatible superset of v0.2. | COMPLETE |
| 68 | STRAT-PAR-2 | **`no_file_conflicts` ensure function:** built-in validation that no two independent tasks (no dependency edge) share `files_owned` entries. Read-only overlap allowed. Transitive dependency detection. 5 tests. | COMPLETE |
| 69 | STRAT-PAR-3 | **Executor dispatch + `stratum_parallel_done`:** decompose returns `execute_step` with `step_mode: "decompose"`. `parallel_dispatch` returns task graph with resolved source ref. New MCP tool `stratum_parallel_done` for batch result reporting with require semantics (all/any/N). 10 tests. | COMPLETE |
| 70 | STRAT-PAR-4 | **Compose parallel dispatch:** `build.js` handles `parallel_dispatch` — git worktree per task under `.compose/par/`, dispatch up to `max_concurrent` agents, collect diffs via `git diff --cached HEAD`, apply in topo order with `git apply --check`. Conflict detection sets `mergeStatus='conflict'`. Falls back to shared cwd if not a git repo. 19 tests. | COMPLETE |
| 71 | STRAT-PAR-5 | **Pipeline integration:** `build.stratum.yaml` bumped to v0.3 — `decompose` step after `plan_gate` emits TaskGraph with `no_file_conflicts` + `len >= 1` ensures, `execute` step is now `parallel_dispatch` consuming decomposed tasks with worktree isolation. Validates cleanly. | COMPLETE |
| 72 | STRAT-PAR-6 | **Agent bar parallel progress:** build-stream-bridge passes `parallel` flag through SSE events. AgentStream tracks parallel task state (total/completed/failed/active). AgentBar shows `\u2225 N/M tasks` status text + mini progress bar when parallel dispatch is active. | COMPLETE |

**Exit:** `compose build` decomposes implementation tasks, runs independent ones in parallel worktrees, merges cleanly. Falls back to sequential on conflict. Agent bar shows parallel progress. Pipeline runs measurably faster on features with independent subtasks.

---

## STRAT-REV: Parallel Multi-Lens Review — COMPLETE

Replace the single-pass review step with parallel specialized reviewers ("lenses"), each focused on one concern. A triage step activates only relevant lenses, they run concurrently via `parallel_dispatch`, and a merge step deduplicates findings before the fix loop.

Inspired by [claude-review-loop](https://github.com/hamelsmu/claude-review-loop) — multi-agent parallel review with deduplication.

See `docs/features/STRAT-REV/design.md` for the full design.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 79 | STRAT-REV-1 | **Triage step:** file-list analysis to activate conditional lenses | COMPLETE |
| 80 | STRAT-REV-2 | **Lens library:** 4 review prompts (diff-quality, contract-compliance, security, framework) with `LensFinding` contract. Each lens declares a **confidence gate** (minimum confidence threshold, e.g. security=8/10, diff-quality=6/10) — findings below the gate are suppressed. Each lens also declares a **false-positive exclusion list** (e.g. security lens excludes DoS/rate-limiting, memory safety in memory-safe languages, absent hardening without concrete risk). Inspired by gstack `/cso` zero-noise pattern. | COMPLETE |
| 81 | STRAT-REV-3 | **Parallel review dispatch:** `parallel_dispatch` with `isolation: none` for read-only review tasks | COMPLETE |
| 82 | STRAT-REV-4 | **Merge + dedup + fix-first classification:** collect, deduplicate by file+issue, assign severity. Classify each finding as **AUTO-FIX** (mechanical: formatting, simple tests, obvious typos) or **ASK** (requires judgment). AUTO-FIX findings are applied immediately in the fix loop. ASK findings are batched into a single gate decision. Inspired by gstack `/review` fix-first pipeline. | COMPLETE |
| 83 | STRAT-REV-5 | **Selective re-review:** on retry, only re-run lenses with actionable findings | COMPLETE |
| 84 | STRAT-REV-6 | **Pipeline integration:** replace `review_check` with `parallel_review` in `build.stratum.yaml` | COMPLETE |
| 85 | STRAT-REV-7 | **Cross-model adversarial synthesis:** For large diffs (≥9 files), Codex review runs after Claude lenses. Synthesis agent classifies CONSENSUS/CLAUDE_ONLY/CODEX_ONLY findings. Auto-scales by file count. Opt-out via flag or env var. Fail-open on Codex errors. All orchestration in build.js, no pipeline YAML changes. | COMPLETE |

**Dependencies:** STRAT-PAR (parallel dispatch infrastructure)

**Exit:** Review step runs 2–4 specialized lenses in parallel, merges findings with severity, auto-fixes mechanical issues, batches judgment calls, and only re-reviews dirty lenses on retry. Confidence gates and false-positive exclusions ensure zero-noise output. Large diffs get cross-model adversarial synthesis. Review quality improves without proportional cost increase.

---

## T2-F5-COMPOSE-MIGRATE: Server-Side Dispatch for All Parallel Steps — COMPLETE

Compose's `parallel_dispatch` branch now routes through Stratum's server-side `stratum_parallel_start` + `stratum_parallel_poll` when `COMPOSE_SERVER_DISPATCH=1` AND `isolation: "none"`. Code-writing paths (`isolation: "worktree"`) remain on consumer-dispatch pending T2-F5-DIFF-EXPORT. Poll loop correctly breaks on `outcome != null`, not `can_advance`, so failure-path `ensure_failed` / retry dispatches propagate correctly.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 115 | T2-F5-COMPOSE-MIGRATE-1 | Client methods: Added `parallelStart()` and `parallelPoll()` to `StratumMcpClient` for server-side dispatch. Methods convert camelCase args to snake_case, call stratum MCP tools, parse JSON responses. Reuse existing `parallelDone()` pattern. 2 new tests. | COMPLETE |
| 116 | T2-F5-COMPOSE-MIGRATE-2 | Server executor: New `executeParallelDispatchServer()` function in `build.js`. Uses non-module-scoped emitted-states map to track per-task progress. Calls `parallelStart()`, then polls with `parallelPoll()` in a loop that exits on `outcome != null`. Emits per-task progress events via `emitPerTaskProgress()` helper. 7 tests. | COMPLETE |
| 117 | T2-F5-COMPOSE-MIGRATE-3 | Routing check: One-line flag + isolation check at top of `executeParallelDispatch()`. If `COMPOSE_SERVER_DISPATCH=1` AND `isolation: "none"`, routes to server executor; else routes to existing consumer executor. Routing logic validated in 6 tests covering flag states, isolation modes, and default behavior. | COMPLETE |
| 118 | T2-F5-COMPOSE-MIGRATE-4 | Environment variables: Documented `COMPOSE_SERVER_DISPATCH` (off by default) and `COMPOSE_SERVER_DISPATCH_POLL_MS` (500ms default) in README. Configurable poll interval allows tuning event propagation vs. MCP load. | COMPLETE |
| 119 | T2-F5-COMPOSE-MIGRATE-WORKTREE | Worktree diff consumption: extended routing to accept `isolation: "worktree"` + `capture_diff: true`. New `applyServerDispatchDiffs` reads `ts.diff` from poll response, delegates to shared `applyTaskDiffsToBaseCwd` helper (extracted from consumer-dispatch). Conflicts throw to halt CLI; trade-off documented. 10 new tests. | COMPLETE |

**Dependencies:** STRAT-PAR (parallel dispatch infrastructure)

**Exit:** Read-only parallel steps (e.g., `parallel_review`) can offload dispatch to Stratum server via flag. Worktree-based code generation remains on consumer dispatch. Poll loop stability improves with explicit `outcome != null` breakpoint. Full test coverage + 1387 passing tests (15 new).

---

## STRAT-CERT-PAR: Server-Side Cert Validation for Parallel Dispatch — PLANNED

Server-side certificate validation for `parallel_dispatch` task results. Extends `validate_certificate` to run per-task inside the `parallel_done` handler. Currently STRAT-REV lens cert injection is prompt-shaping only — this would add enforcement with retries.

Design questions to resolve:
- Task-level `reasoning_template` resolution (from parent step? from task metadata?)
- Per-task cert failure semantics (fail task vs retry task vs fail step)
- Interaction with `require` threshold (all/any/N) — a task that fails cert but produces correct output
- Whether to lift CERT-1 restriction on `parallel_dispatch` or add a new field

---

## COMP-BENCH: Model Benchmark Suite — PLANNED

Score LLMs on multi-phase workflow fidelity — not just code correctness (SWE-bench) but pipeline discipline, artifact quality, gate compliance, and cost efficiency. A fixed seed repo + 5 canonical feature requests + Stratum audit traces + judge-model scoring.

See `docs/features/COMP-BENCH/design.md` for the full design.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 120 | COMP-BENCH-1 | Seed repo: ~2k LOC task management API (Express + SQLite + integration tests). Planted race condition for BENCH-4. Pre-initialized `.compose/` manifest. Deterministic `npm test`. | PLANNED |
| 121 | COMP-BENCH-2 | Feature specs: 5 canonical requests as YAML — OAuth (hard), repo refactor (medium), WebSocket notifications (hard), race condition fix (medium), CSV export (easy). Machine-checkable acceptance criteria + judge rubric per feature. | PLANNED |
| 122 | COMP-BENCH-3 | Benchmark harness: runner with git worktree isolation per run, connector config per model, `audit-scorer.js` (6 automated axes from Stratum audit), `judge-scorer.js` (5 qualitative axes, blind evaluation, 3x inter-rater check). | PLANNED |
| 123 | COMP-BENCH-4 | Scoring and calibration: composite score (50% automated + 50% judge), cost-efficiency ratio, rubric anchor calibration from baseline runs. Judge stddev < 2 across repeated evaluations. | PLANNED |
| 124 | COMP-BENCH-5 | `compose bench` CLI: `compose bench run --model X --feature Y`, `compose bench report --compare X,Y,Z`. Results persisted in `bench/results/{model}-{feature}-{timestamp}/`. | PLANNED |

**Exit:** `compose bench run --model claude-opus --feature all` produces scored results. `compose bench report` generates a comparison table across 3+ models. Automated scores correlate with human judgment.

---

## COMP-CTX: Context Artifacts — COMPLETE

Manage project-level context documents as first-class artifacts in the feature lifecycle. Agents always see ambient context (tech stack, conventions, decision log) without manual injection. Stale artifacts are flagged when the code or phase moves past them.

Inspired by [Conductor](https://github.com/nicklatkovich/conductor-plugin)'s "context as artifact" pattern — treating product vision, tech decisions, and work tracks as managed artifacts alongside code.

Note: cross-artifact consistency (design↔blueprint↔plan alignment) is already handled by Codex review loops in the build pipeline.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 125 | COMP-CTX-1 | Ambient context layer: `compose init` scaffolds `docs/context/` with `tech-stack.md`, `conventions.md`, `decisions.md`. These are injected into every agent prompt during `compose build` as read-only context. Updated manually or via `compose context update`. | COMPLETE |
| 126 | COMP-CTX-2 | Artifact staleness detection: track last-modified timestamps and phase at time of writing. When the feature advances past the artifact's phase or code changes touch files referenced in the artifact, flag it as potentially stale. Surface in context panel and gate reviews. | COMPLETE |
| 127 | COMP-CTX-3 | Decision log accumulation: agent decisions during `compose build` (model choices, architecture trade-offs, rejected approaches) auto-append to `docs/context/decisions.md` with timestamp, feature ref, and rationale. Queryable via `compose context decisions`. | COMPLETE |

**Dependencies:** None — independent of other features. Enhances L2 artifact awareness and L3 policy enforcement.

**Exit:** `compose init` creates context docs. Agents see ambient context automatically. Stale artifacts are flagged. Decision log accumulates across builds.

---

## COMP-TUI: CLI Terminal UI — PARTIAL

Rich terminal interface for `compose build`. Replaces raw text output with structured progress visualization, interactive gates, and live parallel task tracking.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 128 | COMP-TUI-1 | Step pipeline bar: horizontal progress visualization showing all build steps with done/active/pending states. Always visible at top of output. | COMPLETE |
| 129 | COMP-TUI-2 | Gate panel: interactive gate UI with artifact summary, approve/revise/kill as selectable options. Replaces raw readline prompt. | COMPLETE |
| 130 | COMP-TUI-3 | Violation/findings table: formatted table for review findings (severity, file, line, description) instead of raw JSON output. | COMPLETE |
| 131 | COMP-TUI-4 | Parallel task grid: live 2-4 row grid during `parallel_dispatch` showing per-task status (spinner/done/failed) with agent and elapsed time. | COMPLETE |
| 132 | COMP-TUI-5 | File manifest: running list of files changed by the build, updated after execute step. | COMPLETE |
| 133 | COMP-TUI-6 | Build summary: completion report with step durations, retries, total cost/tokens, pass/fail per step. | COMPLETE |
| 134 | COMP-TUI-7 | Split pane layout: top pane for pipeline progress, bottom for tool output. Terminal equivalent of cockpit main area + agent bar. | PLANNED |
| 135 | COMP-TUI-8 | Item detail on gate: pull item connections, lifecycle phase, related artifacts into the gate review panel. | PLANNED |
| 136 | COMP-TUI-4-1 | Do not retry a consumer fanout item whose failure is deterministic (ownership violations) | COMPLETE |

**Support features (complete):**
- Heartbeat timer: 5s elapsed time tick during silent agent runs
- Key commands: t=toggle s=skip r=retry Ctrl+C=abort
- Collapsed/expanded tool output with last-5 view
- Stall detection in opencode connector (120s warning)
- Rate-limit/auth error detection in opencode connector

**Exit:** `compose build` has a rich terminal interface. Pipeline progress is always visible. Gates are interactive with context. Review findings are formatted. Parallel tasks show live progress.

---

## COMP-PIPE-EDIT: Visual Pipeline Editor — COMPLETE

Drag-and-drop pipeline editor in the web UI. Build, modify, and rewire `.stratum.yaml` specs visually instead of editing YAML by hand. Extends the existing COMP-PIPE template picker with a full editor.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 136 | COMP-PIPE-EDIT-1 | Step canvas: Drag-and-drop step nodes on a canvas. Each node shows step ID, agent, intent preview. Dependency edges rendered as arrows. Add step via toolbar or context menu. Delete step via node menu. | COMPLETE |
| 137 | COMP-PIPE-EDIT-2 | Step inspector: Click a step node to open a side panel with editable fields: ID, agent, intent (multiline), inputs (key-value), output_contract (dropdown from defined contracts), ensure conditions, retries, on_fail. Live validation as you type. | COMPLETE |
| 138 | COMP-PIPE-EDIT-3 | Dependency wiring: Drag from one node's output port to another's input port to create `depends_on` edges. Visual feedback for invalid connections (cycles, missing refs). Auto-layout via dagre/elk. | COMPLETE |
| 139 | COMP-PIPE-EDIT-4 | Contract editor: Define and edit contracts (LensFinding, ReviewResult, etc.) in a schema form. Contracts available as dropdowns in step inspector. New contracts auto-added to the spec. | COMPLETE |
| 140 | COMP-PIPE-EDIT-5 | Sub-flow support: Collapse a group of steps into a named sub-flow. Expand sub-flows to edit internals. Sub-flow inputs/outputs visible as ports on the collapsed node. | COMPLETE |
| 141 | COMP-PIPE-EDIT-6 | YAML sync: Bidirectional sync between canvas and YAML. Edit in canvas → YAML updates live. Edit YAML in Docs view → canvas updates. Conflict resolution when both sides change. | COMPLETE |
| 142 | COMP-PIPE-EDIT-7 | Template save: Save the current canvas as a new pipeline template in `pipelines/`. Templates appear in the existing TemplateSelector for future builds. | COMPLETE |

**Dependencies:** COMP-PIPE (template selector, pipeline routes — complete), COMP-UX-1 (context panel — complete)

**Exit:** Users can visually build, modify, and save pipeline specs. Steps are draggable nodes with editable properties. Dependencies are wired via drag. Sub-flows collapse/expand. YAML stays in sync. Custom pipelines save as reusable templates.

---

## STRAT-TIER: Model Tier Routing — COMPLETE

Assign Stratum steps to model tiers based on task criticality. Steps declare a `model_tier` (critical/standard/fast) and the executor routes to the appropriate model. Enables hybrid chains: Opus plans → Haiku executes → Sonnet reviews.

Inspired by [wshobson/agents](https://github.com/wshobson/agents) model routing strategy.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 88 | STRAT-TIER-1 | **IR schema extension:** add optional `model_tier` field to step definitions (`critical` → Opus, `standard` → Sonnet/inherit, `fast` → Haiku). Backward-compatible — absent field means inherit. | COMPLETE |
| 89 | STRAT-TIER-2 | **Executor routing:** executor reads `model_tier`, resolves to concrete model via config map, passes to agent dispatch. Override via CLI flag or `.stratum.yaml` top-level `model_map`. | COMPLETE |
| 90 | STRAT-TIER-3 | **Compose integration:** `build.js` reads tier from step, passes model to connector. Audit trail records which model ran each step. Cost tracking per tier. | COMPLETE |
| 91 | STRAT-TIER-4 | **Hybrid chain presets:** built-in chain templates — `plan-execute-review` (Opus→Haiku→Sonnet), `review-fix` (Sonnet→Haiku), `security-audit` (Opus→Opus). Selectable in spec or via `compose build --chain`. | COMPLETE |

**Dependencies:** None — independent of other features.

**Exit:** Stratum specs declare model tiers per step. Executor routes accordingly. Compose tracks cost per tier. Hybrid chains reduce cost without sacrificing quality on critical steps.

---

## COMP-TEAMS: Agent Team Presets — PARTIAL (v1 complete; Fable-led Astra Teams planned)

Pre-configured multi-agent team compositions for common workflows. Each preset defines agent count, roles, file ownership boundaries, and coordination protocol. Builds on STRAT-PAR's parallel dispatch infrastructure.

Inspired by [wshobson/agents](https://github.com/wshobson/agents) agent-teams plugin — team-lead orchestration with file ownership model.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 147 | COMP-TEAMS-1 | Team presets library (v1): 3 preset configs — `review` (3 reviewers: security/perf/arch), `feature` (decompose + parallel implement + verify), `research` (3 explorers: codebase/web/docs). Stored as `.stratum.yaml` in bundled `presets/`. Two-level template loader (project → bundled fallback). | COMPLETE |
| 148 | COMP-TEAMS-2 | File ownership enforcement: Plan-time validation via `no_file_conflicts` ensure on decompose step. Runtime enforcement deferred to COMP-CAPS-ENFORCE. | COMPLETE |
| 149 | COMP-TEAMS-3 | Team-lead agent pattern: `decompose` step with `claude:orchestrator` serves this role in v1. Dedicated team-lead profile deferred. | COMPLETE |
| 150 | COMP-TEAMS-4 | `compose build --team`: CLI flag rewrites to `--template team-<name>`. Named presets only. Batch rejection. New `read-only-researcher` capability profile for web research. | COMPLETE |
| 151 | COMP-FABLE-ASTRA | Fable-led Astra Teams — a `team-fable-astra` preset for `compose build --team`: Fable (claude-fable-5-1) plans and assesses as ordinary steps, Astra workers (gpt-6-astra) implement in bounded waves in isolated worktrees, a fresh Astra reviewer checks the integrated result, and the gate revise edge drives a repair wave covering only affected tasks; waves are the dependency mechanism. Epic with Stratum prerequisites: STRAT-LOOP-CARRY (a declared, persisted flow variable updated on gate revise, since a fanout over a later step's output is a routing cycle and the revise reset deletes it) and STRAT-FLOW-CANCEL-FG (foreground flow cancel), plus four Compose seams (output-driven gate resolution with validators, wave-checkpoint branch with reconciliation, files_owned enforcement at merge from the engine-recorded item, per-item tier resolution so Fable picks critical/standard/fast per task and a wave mixes Astra with terra or spark). Provider stays per stage: the TS engine's agent field is a literal enum, so cross-provider per-item routing is a follow-up. Slice 1 bumps the Claude tier table and closes the fail-open sidecar. Design: [design.md](docs/features/COMP-FABLE-ASTRA/design.md). **Status 2026-09-13: slices 1, 3 and 4 are SHIPPED and RELEASED** — slice 3 at 53e3710 (real-engine wave golden 6/6), slice 4 at ce3069e (the `team-fable-astra` preset, sidecar, named contracts and `--team fable-astra`), released 2026-09-10 as stratum 0.5.2 (surface 20) and compose + compose-mcp 0.5.1, both tagged and pushed. Remaining: slice 6 live-fire, which the owner HELD — it is waiting on a spend decision, not on engineering. Ledger: [progress.md](docs/features/COMP-FABLE-ASTRA/progress.md). | PARTIAL |
| 152 | COMP-BUILD-CANCEL | Compose adoption of Stratum 0.5.0 cancellation (COMP-FABLE-ASTRA D5 compose half, plus the D1 consumer tagging it needs): every consumer `stratum_agent_run` carries `flow:{runId,stepId,itemIndex}` and a `cancellationId` (client version guard bumped to surface 19), `compose build --abort` and the SIGINT/SIGTERM handler call `stratum_flow_cancel` before the existing kill/active-build/actuals writes, Compose kills its own in-process isolation:none agents, and no patch captured after a cancel is merged. Compose moves to 0.5.0 with `@smartmemory/stratum ^0.5.0` (shared minor). Preset carry/verify ordering stays in the COMP-FABLE-ASTRA preset slice. Design: [design.md](docs/features/COMP-FABLE-ASTRA/design.md) §D5. | COMPLETE |
| 153 | COMP-MODEL-ROUTE | Dynamic model routing framework for agent dispatches. Every pipeline dispatch (plan, execute items, verify, review, assess) resolves its provider tier through ONE resolver over a dispatch key (preset, step, provider, planner tier for fanout items). Each key's value comes from an ordered chain of sources: manual override, learned value (only where the preset opts the key in and cross-run evidence clears a breadth bar), preset, default; the winning source and reason are recorded per dispatch as flow state before dispatch so resume/replay see the same choice. The learned source is an outcome-based policy over STRAT-LEARN-COST receipts joined with downstream acceptance from flow state (epoch>0 / repair = not accepted), keyed by contract fingerprint, evidence recomputed from an append-only ledger, breadth-not-volume durability per STRAT-TS-LEARN. Not failure-based escalation. Ladder: S1 resolver + ledger + shadow decisions on all steps; S2 hindsight report fed into Fable's planning prompt (absorbs COMP-FABLE-CALIBRATE); S3 active learned routing on plan + execute only, bounded exploration, never below a repaired task's tier, never on ship-deciding gates, default-off per preset. Provider axis stays static until STRAT-AGENT-INTERP-TS. Design: [design.md](docs/features/COMP-MODEL-ROUTE/design.md). | PARTIAL |
| 154 | COMP-MODEL-ROUTE-1 | Root-cause the review_triage "Usage credits required for 1M context" failure (flow 05f660fe). Cause: an explicit allowedTools omitting ToolSearch disables MCP tool-schema deferral, inlining every schema on the post-connect turn (511,214 cache-creation tokens for a one-line echo) and pushing sonnet-4-6 onto the 1M tier. Fixed in stratum f250d9e. | COMPLETE |
| 155 | COMP-MODEL-ROUTE-2 | Re-price or exclude dispatch-ledger rows since stratum 603ec78, whose Claude turns carry ~500K cache-creation tokens caused by the ToolSearch deferral defect (fixed in stratum f250d9e) | PLANNED |
| — | COMP-PROVIDER-FALLBACK-1 | Single-subscription fallback: when a user has only ONE AI vendor (only Claude, or only a ChatGPT/Codex account), Compose runs as normal and, when a dispatch fails BECAUSE that vendor is unavailable to the user (verified not-logged-in / no-credential signals; plan-quota exhaustion swaps with a loud warning), redoes it on the other vendor at the catalog-mapped tier, remembers the unavailable vendor for the rest of the run, and records every substitution. Model-level failures (the ChatGPT-account 'model is not supported' 400, retired/unknown models, old CLI) never swap: they fail loud with the likely fix. Collapsed cross-vendor reviews become same-vendor, one tier stronger, fresh session, and the run's provenance and summary say plainly that review was single-vendor. Tier mapping lives in the model catalog (STRAT-CONFIG-MODELS-1), not code. Codex-only users remain blocked on the lifecycle host by COMP-CODEX-PROVIDER-1; this feature covers Compose-dispatched pipeline agent calls. Design: [design.md](docs/features/COMP-PROVIDER-FALLBACK-1/design.md). | PLANNED |

**Dependencies:** STRAT-PAR (parallel dispatch, worktree isolation, `no_file_conflicts`)

**Deferred to future:** `debug` team (COMP-TEAMS-DEBUG), `fullstack` team (COMP-TEAMS-FULLSTACK), runtime file ownership enforcement (COMP-CAPS-ENFORCE), custom team paths (`--team custom:./path`).

**Exit:** `compose build --team review|research|feature` runs curated multi-agent pipeline. 3 built-in presets cover review, research, and implementation workflows.

---

## SKILL-PD: Progressive Disclosure for Skills — PARKED (Claude Code dependency)

Restructure Compose and Claude Code skills into a three-tier progressive disclosure architecture. Tier 1 (metadata + activation trigger) is always loaded. Tier 2 (core instructions) loads on activation. Tier 3 (examples, templates, resources) loads on demand. Reduces token burn in skill-heavy sessions.

Inspired by [wshobson/agents](https://github.com/wshobson/agents) progressive disclosure architecture for agent skills.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 151 | SKILL-PD-1 | Tier format spec: Three-tier SKILL.md format with frontmatter, `## Instructions`, `## Resources` with `<!-- lazy -->` markers. (Parked: needs Claude Code adoption to be useful.) | PARKED |
| 152 | SKILL-PD-2 | Skill loader refactor: Tier parsing and lazy loading in the skill loader. (Parked: owned by Claude Code, not Compose.) | PARKED |
| 153 | SKILL-PD-3 | Migrate existing skills: Convert SKILL.md files to three-tier format. (Parked: provides zero savings until item 97 ships.) | PARKED |
| 154 | SKILL-PD-4 | Compose skill activation: Phase→skill mapping. (Parked: soft hints only without loader support.) | PARKED |

**Dependencies:** None — independent of other features.

**Exit:** Skills use three-tier progressive disclosure. Only metadata is always loaded. Instructions activate on demand. Examples/templates are lazy-loaded. Measurable token reduction in multi-skill sessions.

---

## STRAT-VOCAB: Vocabulary Enforcement — COMPLETE

Ensure function that checks generated code against a canonical name registry. Prevents naming entropy across sessions — the "is it `user_id`, `uid`, `UserId`?" problem. A `vocabulary.yaml` in the project declares canonical names with rejected aliases. The ensure function greps generated/modified files for rejected names and fails the step if any appear.

Inspired by [SpeQ](https://github.com/speq-ai/speq)'s closed-world VOCABULARY construct — but implemented as a Stratum ensure function, not a new DSL.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 107 | STRAT-VOCAB-1 | **Vocabulary file format:** `contracts/vocabulary.yaml` — flat map of canonical names to rejected aliases (`{reject: [...], reason: "..."}`), with strict unknown-field rejection and cross-entry duplicate/self-reject validation. Shipped as `_load_vocabulary()` in `stratum-mcp/src/stratum_mcp/spec.py`. (`scope` field + domain-grouping from the original sketch were dropped as YAGNI; the flat format matches the example.) | COMPLETE |
| 108 | STRAT-VOCAB-2 | **`vocabulary_compliance` ensure function:** built-in Stratum ensure that scans `result.files_changed` for rejected aliases (whole-word, case-sensitive). Returns violations with file, line, rejected term, canonical replacement, and reason. Registered in `_ENSURE_BUILTINS` (`stratum-mcp/src/stratum_mcp/executor.py`). | COMPLETE |
| 109 | STRAT-VOCAB-3 | **Compose integration:** `compose init` scaffolds a comments-only `contracts/vocabulary.yaml` (inert until edited). `compose build`/`build --quick` append the `vocabulary_compliance` ensure to the `review` step by default (gated: default-ON via `capabilities.vocabularyCompliance`, file-existence makes it byte-identical when absent). Violations surface as must-fix findings in the review fix loop. See `docs/features/STRAT-VOCAB-3/design.md`. | COMPLETE |

**Dependencies:** None — standalone ensure function.

**Exit:** `contracts/vocabulary.yaml` declares canonical names. Stratum ensure catches rejected aliases in generated code. No new DSL — just a YAML file and a grep-based checker.

---

## STRAT-IMMUTABLE: Spec Immutability During Execution — COMPLETE

Make `.stratum.yaml` specs read-only while a flow is executing. Prevents the failure mode where an agent modifies its own spec to reconcile with bad output. The executor checksums the spec at flow start and fails if the file changes mid-run.

Inspired by [SpeQ](https://github.com/speq-ai/speq)'s immutable spec rule — "modifying the spec to match generated code is a security violation." Also informed by [LaneKeep](https://github.com/algorismo-au/lanekeep)'s self-protection rules — agents blocked from modifying their own config, hook definitions, and policy files during a session.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 110 | STRAT-IMMUTABLE-1 | **Spec checksum at flow start:** executor computes SHA-256 of parsed FlowDefinition when `stratum_plan` is called. Stored in FlowState, persisted/restored across restarts. | COMPLETE |
| 111 | STRAT-IMMUTABLE-2 | **Integrity check on step transitions:** `stratum_step_done` and `stratum_parallel_done` recompute checksum and compare. Mismatch → `spec_modified` error, flow halts. Pipeline file hash verified from disk in `build.js` before each step transition. | COMPLETE |
| 112 | STRAT-IMMUTABLE-3 | **PostToolUse guard (optional):** hook that watches for Edit/Write targeting `*.stratum.yaml` files during active flows. | PARKED — no Python hook mechanism exists; pipeline file hash in build.js covers the primary threat |
| 140 | STRAT-IMMUTABLE-4 | **Gate criteria protection:** `build.js` hashes `settings.json` policy fields at build start, verifies before gate resolution. Policy mutation detected → `POLICY_MODIFIED` error, build halts. | COMPLETE |

**Dependencies:** None — executor-level change.

**Exit:** Specs and gate criteria cannot be silently modified during execution. Checksum mismatch halts the flow. Agents must work within the spec and governance rules as written.

---

## HOOK-CACHE: Read Cache Hook — COMPLETE

PreToolUse hook that blocks redundant file reads within a session. Claude re-reads files it already has in context — a token-optimization hook tracks what's been read, checks mtime for freshness, and blocks re-reads of unchanged, already-loaded content.

Inspired by [claude-context-optimizer](https://github.com/egorfedorov/claude-context-optimizer) — reported 68% token savings on heavy sessions (362K → 115K). We take the core idea (mtime + range tracking) and drop the baggage (historical pattern DB, crypto donation injection, heuristic token estimates, warnings that consume the tokens they're trying to save).

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 162 | HOOK-CACHE-1 | Read cache core: `read-cache.py` PreToolUse hook. Per-agent mtime + line-range tracking in `~/.claude/read-cache/<session>/<agent>/`. First read records mtime + range. Subsequent reads: mtime changed → allow + update; range fully covered → block; uncovered range → allow + merge intervals. | COMPLETE |
| 163 | HOOK-CACHE-2 | Invalidation rules: `read-cache-invalidate.py` PostToolUse hook on Edit/Write/MultiEdit deletes cache entry. `read-cache-compact.py` PreCompact hook clears entire session cache. All registered in `hooks.json`. | COMPLETE |
| 164 | HOOK-CACHE-3 | Partial read awareness: block message includes cached line ranges so Claude can request uncovered ranges via offset/limit. | COMPLETE |
| 165 | HOOK-CACHE-4 | Metrics: Appends to `~/.claude/read-cache/stats.json` on every decision — timestamp, session, decision, file path, estimated tokens saved. Metrics for the human, not injected into context. | COMPLETE |

**Dependencies:** None — standalone hook, independent of Compose/Stratum.

**Exit:** PreToolUse hook blocks redundant reads with mtime + range validation. Edit/Write/compaction invalidate correctly. Metrics show token savings. No tokens wasted on warnings or pattern databases.

---

## COMP-QA: Diff-Aware QA Scoping — COMPLETE

Scope integration/browser testing to changed functionality instead of full regression. When `compose build` reaches the test phase, analyze the git diff to identify affected routes/pages, detect the running dev server, and test only changed functionality. Prevents regression on adjacent pages without paying for full-suite reruns.

Inspired by gstack `/qa` diff-aware mode — git diff analysis → affected route identification → targeted browser verification.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 166 | COMP-QA-1 | Diff-to-route mapper: analyze git diff to identify changed files, map to routes/pages via framework conventions (Next.js pages/, Express routes/, etc.) or explicit `routes.yaml` mapping. Output: list of affected URLs to test. | COMPLETE |
| 167 | COMP-QA-2 | Dev server detection: scan common ports (3000, 4000, 5173, 8080) for running dev servers. If none found, attempt `npm run dev` or equivalent from manifest. Timeout after 30s. | COMPLETE |
| 168 | COMP-QA-3 | Targeted browser verification: for each affected route, run a Playwright verification pass — navigate, check for console errors, verify key elements render, take before/after screenshots. Findings feed into review merge step. | COMPLETE |
| 169 | COMP-QA-4 | Regression guard: on adjacent routes (one hop from changed routes in the route graph), run a lightweight smoke check (200 OK + no console errors) to catch collateral breakage without full verification cost. | COMPLETE |

**Dependencies:** None — standalone, but enhances `compose build` test phase.

**Exit:** `compose build` test phase scopes browser verification to changed routes. Adjacent routes get smoke checks. Full regression only on explicit request.

---

## COMP-HEALTH: Quantified Quality Score for Gates — COMPLETE

Assign a numeric quality score to gate decisions based on weighted dimensions. Instead of binary pass/fail, gates surface a composite score (0–100) that policy can threshold. Dimensions include test coverage, review finding severity, console errors, contract compliance, and documentation freshness. Score history enables trend tracking.

Inspired by gstack `/qa` health scoring — weighted average across 8 dimensions with per-severity deductions.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 170 | COMP-HEALTH-1 | Score dimensions: define 6 weighted dimensions — test coverage (25%), review findings (25%, weighted by severity), contract compliance (15%), console/runtime errors (15%), documentation freshness (10%), plan completion (10%). Configurable weights in `.compose/compose.json`. | COMPLETE |
| 171 | COMP-HEALTH-2 | Score computation: after each phase completes, compute composite score from available signals (Stratum audit trace, review findings, test results). Missing dimensions scored as neutral (50), not zero. | COMPLETE |
| 172 | COMP-HEALTH-3 | Policy integration: gates can declare `min_score: 70` as a threshold. Score below threshold → gate blocks. Score between threshold and target → gate warns. Score above target → auto-approve (if policy allows). | COMPLETE |
| 173 | COMP-HEALTH-4 | Score history and trends: persist scores in `.compose/data/health-scores.json` per feature per phase. `compose status` shows current score. Context panel shows score trend across phases. `/retro` includes score trends. | COMPLETE |

**Dependencies:** STRAT-REV (review findings feed into scoring), COMP-CTX-2 (documentation freshness signal).

**Exit:** Gate decisions include a composite quality score. Policy thresholds on score. Trend tracking shows quality trajectory across phases. Scores are configurable, not hardcoded.

---

## COMP-PLAN-VERIFY: Plan-Diff Verification — COMPLETE

Mechanical verification that plan items appear in the implementation diff before the ship gate. Cross-references the plan's acceptance criteria checkboxes against the actual diff to detect missing deliverables and scope creep. Runs as a Stratum ensure function.

Inspired by gstack `/ship` plan completion audit — cross-referencing TODOS.md against diff to detect scope drift.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 174 | COMP-PLAN-VERIFY-1 | Plan parser: `plan-parser.js` — `parsePlanItems()` extracts checkbox items with file paths and critical flags from plan.md. Agent-side helper for the ship step. | COMPLETE |
| 175 | COMP-PLAN-VERIFY-2 | Diff matcher: `matchItemsToDiff()` classifies plan items as DONE (file in diff), MISSING (file not in diff), EXTRA (diff file not in plan — scope creep). | COMPLETE |
| 176 | COMP-PLAN-VERIFY-3 | `plan_completion` ensure function: Python ensure builtin in spec.py. Runs on the ship step (not ship_gate). Division-by-zero guard. Critical missing → plain string violations. Below threshold → violation with percentage. Registered in executor sandbox. | COMPLETE |
| 177 | COMP-PLAN-VERIFY-4 | Scope creep report: EXTRA items from `matchItemsToDiff` are informational. Agent presents at ship_gate for human review. Optional policy gate via `len(result.scope_creep) == 0`. | COMPLETE |

**Dependencies:** None — standalone ensure function. Enhances any `compose build` pipeline with a plan.

**Exit:** Ship gate mechanically verifies plan items against diff. Missing items block (configurable). Scope creep surfaced. No manual cross-referencing needed.

---

## COMP-TEST-BOOTSTRAP: Test Framework Bootstrap — COMPLETE

Detect when a project has no test framework and auto-generate one during the build phase. Instead of failing on "no tests," scaffold a framework-appropriate test setup, generate golden flow tests from the implementation, and gate on the generated suite passing.

Inspired by gstack `/ship` test bootstrap — detects missing framework, installs it, generates initial tests before first PR.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 178 | COMP-TEST-BOOTSTRAP-1 | Framework detection: check for test config files (jest.config, vitest.config, pytest.ini, go test files, etc.). If none found, classify project by language/framework and select appropriate test runner. | COMPLETE |
| 179 | COMP-TEST-BOOTSTRAP-2 | Scaffold generation: install test runner, create config, generate a minimal test helper with project-specific setup (db connection, server boot, auth fixture). Output as a `test-bootstrap` decompose task in the implementation phase. | COMPLETE |
| 180 | COMP-TEST-BOOTSTRAP-3 | Golden flow generation: from the implementation diff, generate 1–3 golden flow tests covering the core capability lifecycle. Tests follow the project's testing hierarchy (golden flows > error harness > contract > unit). | COMPLETE |
| 181 | COMP-TEST-BOOTSTRAP-4 | Gate integration: parse the ship-time test run into a structured signal (parseTestSummary, 6 frameworks) and derive a real tests_pass for the completion attestation (test_count >= 1 && pass_rate == 100), degrading to true when output is unparseable. (Review lens for auto-generated tests carved to COMP-TEST-BOOTSTRAP-4-1 — un-fireable in the current review-before-coverage lifecycle.) | COMPLETE |
| 182 | COMP-TEST-BOOTSTRAP-4-1 | Review lens for auto-generated tests ('verify assertions match intent') — requires a post-coverage test-review pass (lens cannot fire in the current execute→review→coverage order). | COMPLETE |

**Dependencies:** None — standalone enhancement to the build pipeline test phase.

**Exit:** `compose build` on a test-less project auto-scaffolds a test framework and generates golden flow tests. Tests gate the ship step. Human reviews auto-generated assertions.

---

## COMP-TRIAGE: Task Tier Classification — COMPLETE

Pre-flight classification of task complexity and blast radius before work begins. Analyzes the task description, affected files, and dependency surface to recommend a tier (0–4) and the corresponding agent chain. Prevents under-scoping (security-sensitive change run as Tier 1) and over-scoping (typo fix run through full review chain).

Inspired by [Hub3r7/claude-code-orchestration-template](https://github.com/Hub3r7/claude-code-orchestration-template) `/tier-check` skill — upfront task classification with chain recommendation.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 182 | COMP-TRIAGE-1 | Classification engine: `lib/triage.js` — pure file analysis. Counts paths in plan/blueprint, detects security/core paths, assigns tier 0-4 and build profile (`needs_prd`, `needs_architecture`, `needs_verification`, `needs_report`). No LLM calls. | COMPLETE |
| 183 | COMP-TRIAGE-2 | `compose triage` CLI command: standalone command prints tier, profile flags, signal counts, rationale. Persists to feature.json. | COMPLETE |
| 184 | COMP-TRIAGE-3 | Build integration: `compose build` runs triage before `stratum_plan()`. Profile toggles `skip_if` on existing pipeline steps — no new templates needed. `--skip-triage` and `--template` flags. Cache invalidation via mtime comparison. Creates feature.json if missing. | COMPLETE |
| 185 | COMP-TRIAGE-4 | Tier history: deferred — triage results persist in feature.json per feature. Cross-feature history log is a one-liner addition when needed. | PARKED |
| 186 | COMP-TRIAGE-5 | Front-of-pipeline scope estimation + verification-gated escalation (E3): estimate tier/profile from the raw request before design, and auto-escalate the lane when a downstream gate fails. | COMPLETE |
| 187 | COMP-TRIAGE-6 | Dispatch scorekeeping: persist per-dispatch telemetry (model, effort, tokens, duration, retries, review findings, test outcome) for every subagent/Codex run + ACRR triage-accuracy metric; aggregate the measured model×effort cost curve so routing replaces guesses with data. Owner-directed (quote removed); next item after COMP-JUDGMENT-STORES. | COMPLETE |
| 188 | COMP-TRIAGE-6-1 | Instrument GSD stepDone settlements so GSD dispatches gain acceptance outcomes | PLANNED |
| 189 | COMP-TRIAGE-6-2 | Execute effort on claude routes (SDK effort param) + keep test runs out of the live dispatch ledger | COMPLETE |
| 190 | COMP-TRIAGE-6-3 | Routing integration: feed the measured model×effort curve into resolveAgentConfig defaults | PARKED |
| 191 | COMP-TRIAGE-6-4 | Rotate build-accumulator identity BEFORE the fallible startFresh on fresh-over-failed: today rotation/counter-reset run after startFresh (build.js:2482 vs 2467), so a retry of a failed build whose fresh plan throws emits a DUPLICATE build-actuals failed row under the old build_id with the prior attempt's stale counters, double-counting in ACRR. Surfaced by b6ecbd5 codex belt-and-braces review 2026-07-23 (P2, reachable single-process). Same review noted 2 concurrency-corner findings (P1a finalizeBuildAttempt clobbers a foreign live sidecar on pre-ownership failure; P1b post-verdict ownership non-atomic) — accepted as PID advisory-lock limitations, not in scope here unless concurrent same-feature builds become a real path. | COMPLETE |
| 192 | COMP-TRIAGE-POOL | Same-box cross-project dispatch pooling: user-level rolled-up ledger feeds a machine baseline curve, per-project data shrinks toward it | PARKED |

**Dependencies:** None — standalone, enhances `compose build` entry point.

**Exit:** Every `compose build` starts with a triage step. Tier determines pipeline depth. Under-scoping and over-scoping are caught before work begins. Tier accuracy tracked over time.

---

## COMP-AGENT-CAPS: Agent Capability Profiles — PARTIAL

Standardize agent capability profiles with explicit tool restrictions. Each agent declares its role (read-only reviewer, implementer, orchestrator) and the system enforces tool access boundaries. Prevents review agents from modifying code and implementation agents from self-reviewing.

Inspired by [Hub3r7/claude-code-orchestration-template](https://github.com/Hub3r7/claude-code-orchestration-template) `disallowedTools` pattern — review agents restricted to `[Read, Grep, Glob]`, orchestrator restricted to meta-config only.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 186 | COMP-AGENT-CAPS-1 | Capability profile schema: `server/agent-templates.js` — 4 profiles with `allowedTools`/`disallowedTools`. `lib/agent-string.js` — centralized `parseAgentString("claude:template")` parser + `resolveAgentConfig()`. | COMPLETE |
| 187 | COMP-AGENT-CAPS-2 | Profile templates: `read-only-reviewer`, `implementer`, `orchestrator`, `security-auditor`. Resolved by agent string parser at build time. | COMPLETE |
| 188 | COMP-AGENT-CAPS-3 | Compose enforcement: `build.js` connector factory resolves agent string → template → tool restrictions. `claude-sdk-connector` passes `allowedTools`/`disallowedTools` to SDK. Review sub-flow steps use `claude:orchestrator` and `claude:read-only-reviewer`. `capability_profile` stream events emitted. | COMPLETE |
| 189 | COMP-AGENT-CAPS-4 | Violation detection: informational logging via stream events in v1. Runtime violation detection (inspecting actual tool_use events against profile) requires normalizer integration — deferred to v2. | COMPLETE |

**Dependencies:** None — standalone, enhances agent dispatch in `compose build`.

**Exit:** Agents declare capability profiles. Review agents cannot modify files. Implementers cannot self-review. Profiles are reusable templates. Violation detection is informational in v1.

---

## COMP-CAPS-ENFORCE: Agent Capability Violation Detection — COMPLETE

Runtime detection of agent tool calls that violate their capability profile. Currently COMP-AGENT-CAPS logs which template was active per step, but doesn't inspect actual tool_use events. This feature hooks into the result normalizer's event stream to compare each tool call against the agent's profile and surface violations.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 190 | COMP-CAPS-ENFORCE-1 | Normalizer event tap: Extend `result-normalizer.js` to emit structured `tool_use` events (tool name, timestamp) to a callback or event emitter during `runAndNormalize()`. Currently normalizer only returns `{ text, result }` — tool events are consumed but not surfaced. | COMPLETE |
| 191 | COMP-CAPS-ENFORCE-2 | Violation checker: After each step completes, compare observed tool_use events against the step's agent template (`allowedTools`/`disallowedTools`). Classify: VIOLATION (disallowed tool used), WARNING (tool not in allowedTools but not explicitly disallowed). | COMPLETE |
| 192 | COMP-CAPS-ENFORCE-3 | Build audit integration: Violations written to build-stream as `capability_violation` events with step, agent, tool, template, severity. Surface in review findings and context panel audit trail. | COMPLETE |
| 193 | COMP-CAPS-ENFORCE-4 | Enforcement mode: Policy setting `capabilities.enforcement: "log" \| "block"`. Log mode (default): violations recorded but don't block. Block mode: violation fails the step with `capability_violation` error. | COMPLETE |

**Dependencies:** COMP-AGENT-CAPS (template registry — COMPLETE)

**Exit:** Every tool call during a templated step is checked against the profile. Violations surface in build audit. Block mode available via policy for strict environments.

---

## COMP-UX-3: Workflow Approachability — COMPLETE

Reduce friction in the Compose workflow so first-time users can be productive without reading docs. Smarter defaults, conversational prompts at decision points, and concise status narration. The goal is not a simpler product — it's a less intimidating one.

Inspired by [srf6413/cstack](https://github.com/srf6413/cstack) — zero-config agent orchestration that prioritizes approachability over power.

| # | Feature | Item | Status |
|---|---------|------|--------|
| 137 | COMP-UX-3a | **Scaffold defaults:** `scaffold_feature` infers lifecycle shape from project context (language, existing features, test setup). Only prompts for what can't be inferred. Default lifecycle covers 80% of cases — user overrides only when needed. | PLANNED |
| 138 | COMP-UX-3b | **Conversational gates:** Gate prompts rewritten as plain-English questions with recommended action. "Tests pass, 2 review findings (both minor). Ship it? [Y/n]" instead of full audit dump. Detail available on expand. | PLANNED |
| 139 | COMP-UX-3c | **Status narration:** Phase transitions and iteration reports summarized in 1–2 sentences focused on what changed and what's next. Full detail behind a toggle, not inline. | PLANNED |

**Dependencies:** None — standalone UX pass. Can run in parallel with any wave.

**Exit:** A user can `scaffold_feature` → `compose build` → approve gates → ship without reading Compose documentation. Status updates are concise. Detail is available but not forced.

---

## COMP-BUDGET: Iteration Budget Enforcement — COMPLETE

Hard ceilings on iteration loops to prevent runaway agents. Today `abort_iteration_loop` exists but requires manual intervention. Budget enforcement auto-aborts with a structured failure report when any ceiling is hit.

Inspired by [LaneKeep](https://github.com/algorismo-au/lanekeep)'s budget-as-enforcement pattern — action counts, token caps, cost thresholds, and wall-clock timeouts as hard limits, not warnings. Cross-session cumulative limits.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 197 | COMP-BUDGET-1 | Iteration ceilings: Wall-clock timeout and action count ceiling checked at each `report_iteration_result`. Timeout and maxActions stored in iterationState. Exceeded → auto-abort with `timeout` or `action_limit` outcome. | COMPLETE |
| 198 | COMP-BUDGET-2 | Cumulative tracking: `budget-ledger.js` persists per-feature iteration totals in `.compose/data/budget-ledger.json`. Recorded from both report and abort routes. `checkCumulativeBudget()` blocks start when exceeded (429). | COMPLETE |
| 199 | COMP-BUDGET-3 | Budget visibility: Client handles `timeout` and `action_limit` outcomes with distinct messages. Ops strip displays live elapsed/timeout via `opsStripLogic.js` (formatElapsed/formatTimeout, reads `wallClockTimeout` + `startedAt` from iterationState) — shipped via COMP-OBS-SURFACE-4. | COMPLETE |
| 200 | COMP-BUDGET-4 | Policy integration: Per-loop-type settings: `iterations.review.timeout` (15min), `iterations.coverage.timeout` (30min), `iterations.review.maxTotal` (20), `iterations.coverage.maxTotal` (50). Validated in settings-store. | COMPLETE |

**Dependencies:** None — enhances existing iteration loop infrastructure.

**Exit:** Iteration loops auto-abort when ceilings are hit. Cumulative budgets tracked across sessions. Ops strip shows live budget consumption. Policy controls ceilings per phase.

---

## COMP-OBS-SURFACE: Step Detail Surface — PARTIAL (SURFACE-4 complete; SURFACE-1/2/3 planned)

Render existing but invisible data in the UI. Retry counts, postcondition results, and filtered SDK events already flow through build-stream events or audit traces — they just aren't displayed. Pure frontend work, no backend changes.

Inspired by [LaneKeep](https://github.com/algorismo-au/lanekeep)'s append-only audit trail — structured visibility into every evaluation tier and decision point.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 201 | COMP-OBS-SURFACE-1 | Retry surface: when a Stratum step fails postconditions and retries, show the failure reason and retry count in the message stream. Data already exists: `build.js` tracks `retries` per step, `ItemDetailPanel` shows `step.attempts` in audit trace. Add: retry badge on ops strip entry ("retry 2/3"), failure reason inline in build step message. Currently silent retries look like the agent is stuck. | COMPLETE |
| 202 | COMP-OBS-SURFACE-2 | Postcondition visibility: `build_step_done` events already carry `violations` array from `response.violations` in `build.js`. Render in MessageCard: check name, pass/fail icon, violation detail (expandable). Currently opaque — user sees "step done" but not what was verified. | COMPLETE |
| 203 | COMP-OBS-SURFACE-3 | Filtered event toggle: AgentStream.jsx suppresses `tool_progress`, `tool_use_summary`, `stream_event` (lines 226-228). Add a "verbose" toggle in agent bar settings. When on, these events render as dimmed, smaller-font entries. Off by default. Persisted in localStorage with other cockpit state. | COMPLETE |
| 204 | COMP-OBS-SURFACE-4 | Live iteration budget counters: OpsStrip shows "review 3/5, 2:34/15:00" during active iterations. Live elapsed timer via 1s setInterval. Reads wallClockTimeout/startedAt from iterationState. | COMPLETE |

**Dependencies:** None — all data already available in the event stream. Item 192 depends on COMP-BUDGET (COMPLETE).

**Exit:** Retry attempts visible with count badge. Postcondition checks shown per step. Verbose mode available for filtered events. Live iteration budget counters in ops strip. Default view stays clean.

---

## COMP-OBS-STREAM: Tool Result Streaming — COMPLETE

Enrich the existing `tool_use_summary` event with full output content and render results attached to their `tool_use` blocks. Connectors truncate at 2KB. AgentStream pre-groups pairs by position. Visibility gated by COMP-OBS-SURFACE's verbose toggle.

See `docs/features/COMP-OBS-STREAM/design.md` for the full design.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 205 | COMP-OBS-STREAM-1 | Connector enrichment: both connectors yield enriched `tool_use_summary` with `output` field (≤2KB). `result-normalizer.js` forwards to streamWriter (currently missing). Bridge adds `tool_use_summary` case to `_mapEvent`. | COMPLETE |
| 206 | COMP-OBS-STREAM-2 | UI rendering: AgentStream pre-groups consecutive `tool_use` → `tool_use_summary` pairs. MessageCard renders `ToolResultBlock` (new component) attached below tool_use blocks. Collapsible: summary one-liner → first 20 lines → full content. Error detection with destructive styling. | COMPLETE |
| 207 | COMP-OBS-STREAM-3 | Verbose gating: reuses COMP-OBS-SURFACE's verbose toggle (no separate toggle). Verbose off: summaries filtered, no results visible. Verbose on: summaries consumed by pre-grouping, results render attached to tool_use. `tool_progress` renders standalone dimmed. | COMPLETE |

**Dependencies:** COMP-OBS-SURFACE (verbose toggle).

**Exit:** Tool results flow through enriched `tool_use_summary` events. Users see results attached to tool calls when verbose is on. Collapsed by default, expandable per-message.

---

## COMP-OBS-COST: Token and Cost Tracking — COMPLETE

Per-step token usage and cost. Currently only session-level `total_cost_usd` appears in the result message. No per-step breakdown, no cumulative build cost, no input/output token split. Requires extending the Stratum audit format and the build-stream event schema.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 208 | COMP-OBS-COST-1 | Audit format extension: Stratum `stratum_audit` response gains per-step `input_tokens`, `output_tokens`, `cost_usd` fields. Populated from SDK result events accumulated during step execution. Stored in flow state alongside existing `duration_ms`. | COMPLETE |
| 209 | COMP-OBS-COST-2 | Build-stream cost events: `build_step_done` events gain `tokens` and `cost_usd` fields from the audit data. `build_end` event gains `total_tokens` and `total_cost_usd` aggregated across all steps. | COMPLETE |
| 210 | COMP-OBS-COST-3 | Ops strip cost display: cumulative build cost shown in ops strip during active builds (e.g., "$0.42"). Updates on each `build_step_done`. | COMPLETE |
| 211 | COMP-OBS-COST-4 | Context panel cost breakdown: build detail in context panel shows per-step table: step name, input tokens, output tokens, cost, duration. Sortable by cost. Highlights most expensive step. | COMPLETE |

**Dependencies:** None — standalone. Benefits from COMP-BUDGET (cumulative cost tracking reuses budget ledger).

**Exit:** Every build step reports token usage and cost. Ops strip shows running total. Context panel shows per-step breakdown. Most expensive steps are immediately visible.

---

## COMP-OBS-GATES: Tiered Gate Evaluation — COMPLETE

Gate checks run in cost order with short-circuit on failure. Currently gates have no defined evaluation order — an expensive Codex review runs even when a cheap lint check would have caught the issue. This is both a pipeline change (ordering + short-circuit logic) and a UI change (showing which tiers ran).

Inspired by [LaneKeep](https://github.com/algorismo-au/lanekeep)'s 7-9 tier evaluation pipeline — fast pattern matching first, expensive LLM verification last, first failure blocks.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 212 | COMP-OBS-GATES-1 | Tier definition: define 5 gate evaluation tiers: T0 schema/type validation, T1 lint/format, T2 test suite, T3 LLM review (Claude lenses), T4 cross-model review (Codex). Each tier declares cost category (fast/medium/expensive). Configured in `.compose/compose.json` under `gate_tiers`. | COMPLETE |
| 213 | COMP-OBS-GATES-2 | Short-circuit execution: gate evaluator runs tiers in order. First tier failure halts evaluation — expensive tiers never run. Gate result includes: tiers_run, tier_that_failed (if any), tiers_skipped. | COMPLETE |
| 214 | COMP-OBS-GATES-3 | Gate detail view: context panel gate review shows tier pipeline visualization — each tier as a dot (green=pass, red=fail, gray=skipped). Click tier for detail. Failed tier shows findings. Skipped tiers show "skipped — prior tier failed". | COMPLETE |
| 215 | COMP-OBS-GATES-4 | Cost savings tracking: track and display estimated cost saved by short-circuiting (cost of skipped tiers). Accumulate in `.compose/data/gate-savings.json`. Surface in build summary. | COMPLETE |

**Dependencies:** STRAT-REV (lens library provides T3/T4 tier implementations).

**Exit:** Gates evaluate cheap-to-expensive with short-circuit. Gate detail shows tier pipeline. Cost savings from short-circuiting are tracked and visible.

---

## COMP-CTXBUDGET: Context Budget Audit — COMPLETE

Read-only audit of the session-start loaded surface — agents, skills, rules, MCP server tool schemas, and the CLAUDE.md chain. Estimates per-component token cost, classifies each into always / sometimes / rarely needed (with an explaining reason), and prints a ranked cut list with estimated reclaim. Cuts are never auto-applied — the user reviews and decides.

Lifted from ECC (`affaan-m/everything-claude-code`) `skills/context-budget/SKILL.md` competitive scan 2026-05-11. Promoted from IDEA-5.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 287 | COMP-CTXBUDGET-1 | **`/context-budget` skill: token audit across the loaded surface.** Read-only audit of the session-start loaded surface — agents, skills, rules, MCP server tool schemas, and the CLAUDE.md chain. Estimates per-component token cost (dependency-free ~4-chars/token heuristic, pluggable), classifies each into `always` / `sometimes` / `rarely` needed with an explaining reason, and prints a ranked cut list with estimated reclaim. Detects duplicate skill copies between `compose/.claude/skills/` and `~/.claude/skills/` (content-hash dedup, not double-counted), flags MCP servers that wrap simple CLIs, and over-size files (agents >200, skills >400, rules >100 lines). MCP tool counts are caller-supplied (not on disk); missing/invalid counts flag `tool-count-unknown` and are excluded from totals. Logic in `lib/context-budget.js`; thin `SKILL.md` wrapper. Cuts are never auto-applied (non-goal). Promoted from IDEA-5 (ECC competitive scan). | COMPLETE |
| 288 | COMP-CTXBUDGET-1-1 | Add `--test-timeout` to the `npm test` node-suite script so a starved/flaky integration test (e.g. proof-run) fails loudly instead of hanging the suite and the pre-push hook indefinitely. (Independent test-infra fix; surfaced by COMP-CTXBUDGET-1, not part of the context-budget skill.) | COMPLETE |
| 289 | COMP-CTXBUDGET-1-2 | Make context-budget progressive-disclosure-aware: report a real `live startup` token estimate (skills/agents counted at frontmatter description size, since Claude Code loads only name+description until invoked; rules/CLAUDE.md/MCP at full) alongside the on-disk surface, and rank reclaims by live tokens. Fixes the tool over-counting lazy-loaded skill/agent bodies as if loaded at startup. | COMPLETE |
| 290 | COMP-CTXBUDGET-2 | **Context budget as a tracked recurring cost, not a one-shot snapshot.** COMP-CTXBUDGET-1/-1-2 shipped a manually-invoked audit that reports live-startup tokens for the current moment; it cannot tell you the surface grew since the last check. Three deltas on `lib/context-budget.js`: (a) **persist a baseline series** — append each run's live-startup total plus per-component breakdown to JSONL so the skill reports drift against the 2026-06-06 forge baseline (~107.8K live / ~55.5K reclaimable) instead of a bare snapshot; (b) **run unattended** — pre-push hook or cron against a configurable live-startup ceiling, so context debt surfaces before sessions feel heavy rather than when someone thinks to ask; (c) **rank reclaims by recurring cost** — tokens/session x sessions/week rather than bytes-on-disk, which materially reorders the cut list under progressive disclosure (a 400-line rarely-invoked skill is near-free at frontmatter-only load; 200 lines of always-loaded `~/.claude/rules/` is not). Secondary scope to split if it grows: **adoption auditing** — measure whether an optimization actually fires, not just whether it exists. Source case study found a trusted token-saving tool reached by only 6% of eligible calls over 30 days (tool fine, trigger broken); we have no instrumentation on whether our own hooks, gates, and guards fire at assumed rates. Read-only and advisory like -1: never auto-applies cuts. Promoted from IDEA-17 (`zwolf25/tokenminning` scan 2026-08-08). | PLANNED |

**Dependencies:** None — standalone skill, uses Node built-ins only.

**Exit:** `/context-budget` produces a classified, ranked context report over all five surfaces; duplicate skill copies detected and not double-counted; Forge baseline captured. Read-only — no auto-apply.

---

<!-- preserved-section: dogfooding-milestones -->
## Dogfooding Milestones

| Milestone | Description | Status |
|-----------|-------------|--------|
| D0: Bootstrap | Compose built manually, out-of-band. | COMPLETE |
| D1: Visible | Compose tracks its own development in the Vision Surface. Activity hooks fire during Compose development sessions. | COMPLETE |
| D2: Self-hosting | A planning session for Compose happens entirely inside Compose — inline docs, decisions recorded, items created. | PARTIAL |
| D3: Enforced | Phase transitions on Compose features are gated through Compose's own policy runtime. | PARTIAL |
| D4: Multi-agent | A feature is built end-to-end using multiple agents dispatched by Compose via Stratum. | PLANNED |

<!-- /preserved-section -->

---

<!-- preserved-section: execution-sequencing -->

## Execution Sequencing

Proposed wave order for all PLANNED and PARTIAL features. Dependencies flow forward — each wave
unblocks the next. COMP-UX-2 (2d → 2a → 2c) runs as a **parallel track** throughout, not gated by
these waves.

### Parallel Track: COMP-UX-2 (COMPLETE)

Cockpit refocus — make existing views functional. All sub-features implemented: 2b (fix broken views), 2d (group field), 2a (feature-aware filtering), 2c (dashboard landing).

### Wave 0: Close Partials

Finish half-done work before starting new features.

| Feature | Items | Effort | Rationale |
|---------|-------|--------|-----------|
| COMP-UI-6 | 57 | S | Last COMP-UI item. Dead code removal, error boundaries. Closes COMP-UI. |
| COMP-DESIGN-1c | 85 | M | Live preview + human editing of design doc. Unblocks COMP-DESIGN-2. |
| COMP-DESIGN-1d | 86 | M | Research sidebar — inline web search + codebase scan. Parallel with 1c. |

**Unlocks:** D2 (self-hosting), COMP-DESIGN-2

### Wave 1: Pipeline Integrity

Cheap safety nets and mechanical enforcement. Highest leverage per line of code.

| Feature | Items | Effort | Rationale |
|---------|-------|--------|-----------|
| STRAT-IMMUTABLE | 110–112, 140 | S | Checksum spec + gate criteria at flow start, fail on mutation. Prevents agent self-modification. |
| COMP-BUDGET | 141–144 | M | Iteration budget enforcement — auto-abort on ceiling hit, cumulative tracking, policy integration. |
| COMP-PLAN-VERIFY | 121–124 | M | Ensure function verifying plan items appear in diff. Catches missing deliverables + scope creep. |
| HOOK-CACHE | 103–106 | M | Formalize read-cache hook — mtime + range tracking, proper invalidation on Edit/Write/compact. |
| COMP-TRIAGE | 129–132 | S | Pre-flight task classification — tier + chain recommendation before work begins. Prevents under/over-scoping. |
| COMP-AGENT-CAPS | 133–136 | S | Agent capability profiles — read-only reviewers, tool restriction enforcement, violation logging. |

**Unlocks:** D3 (enforced)

### Wave 2: Review Quality

The highest-impact planned feature. Replaces single-pass review with parallel specialized lenses.

| Feature | Items | Effort | Rationale |
|---------|-------|--------|-----------|
| STRAT-REV | 79–85 | L | Parallel multi-lens review: confidence gates, false-positive exclusions, fix-first classification, cross-model adversarial synthesis. Depends on STRAT-PAR (COMPLETE). |
| COMP-DESIGN-2 | 87 | S | `compose new` reads design doc. Unblocked by Wave 0. Small integration. |

**Unlocks:** COMP-HEALTH (needs review findings), COMP-BENCH (needs review pipeline)

### Wave 3: Developer Experience

Three independent tracks — can run in parallel.

| Feature | Items | Effort | Rationale |
|---------|-------|--------|-----------|
| COMP-TEST-BOOTSTRAP | 125–128 | M | Auto-scaffold test framework + generate golden flows for test-less projects. |
| SKILL-PD | 96–99 | M | Three-tier progressive disclosure. ≥40% token reduction in multi-skill sessions. |
| COMP-CTX | 100–102 | M | Ambient context layer + staleness detection + decision log accumulation. |
| COMP-UX-3 | 137–139 | S | Workflow approachability — smart defaults, conversational gates, concise narration. |
| COMP-OBS-SURFACE | 146, 148, 150, 192 | S | Render existing invisible data: retries, postconditions, filtered events, live iteration budget counters. UI-only. |
| COMP-OBS-STREAM | 145, 151–152 | S | Tool result streaming through build-stream bridge + UI rendering. |
| COMP-CAPS-ENFORCE | 193–196 | M | Runtime capability violation detection — normalizer event tap, violation checker, enforcement mode. |
| COMP-IDEABOX (core) | 178–189 | L | Ideabox: scaffold, skill, full web UI (cards, lanes, triage, discussion, matrix, graph layer, analytics, promote wizard). |

**Unlocks:** COMP-HEALTH (needs COMP-CTX-2 for doc freshness signal)

### Wave 4: Quality Infrastructure

Quantified signals on top of the review and context layers from Waves 2–3.

| Feature | Items | Effort | Rationale |
|---------|-------|--------|-----------|
| COMP-HEALTH | 117–120 | M | Weighted quality score (0–100) for gate decisions. Depends on STRAT-REV + COMP-CTX-2. |
| COMP-QA | 113–116 | M | Diff-aware QA scoping — test only changed routes, smoke-check adjacent. |
| STRAT-TIER | 88–91 | M | Model tier routing. Opus plans → Haiku executes → Sonnet reviews. Cost reduction. |
| COMP-OBS-COST | 147, 153–155 | M | Per-step token/cost tracking. Extends Stratum audit + build-stream + ops strip + context panel. |
| COMP-OBS-GATES | 149, 156–158 | M | Tiered gate evaluation with short-circuit. Depends on STRAT-REV. |

**Unlocks:** Cost-efficient multi-agent runs, meaningful benchmark comparisons, full agent visibility

### Wave 5: Scale

Multi-agent coordination, production hardening, benchmarking. Enables D4.

| Feature | Items | Effort | Rationale |
|---------|-------|--------|-----------|
| ~~COMP-TEAMS~~ | 92–95 | S | **COMPLETE (v1)** — 3 team presets (review, research, feature), --team CLI, two-level template loader, read-only-researcher profile. |
| COMP-RT | 58–61 | L | Event coalescing, client hydration, connector trait split, session branching. |
| ~~STRAT-VOCAB~~ | 107–109 | S | **COMPLETE** — Vocabulary enforcement (naming consistency across sessions/parallel agents). |
| COMP-BENCH | 62–66 | L | Model benchmark suite. Needs STRAT-REV + STRAT-TIER to be meaningful. |
| COMP-IDEABOX (scale) | 190–191 | M | Multi-project ideabox aggregation + external source import (GitHub, Linear). Needs workspace manifest. |

**Unlocks:** D4 (multi-agent dogfooding)

### Dependency Graph

```
Wave 0 ──→ Wave 2 (COMP-DESIGN-2 needs 1c)
Wave 0 ──→ D2
Wave 1 ──→ D3
Wave 2 ──→ Wave 4 (COMP-HEALTH needs STRAT-REV)
Wave 3 ──→ Wave 4 (COMP-HEALTH needs COMP-CTX-2)
Wave 4 ──→ Wave 5 (COMP-BENCH needs STRAT-REV + STRAT-TIER)
Wave 5 ──→ D4

Parallel: COMP-UX-2 runs independently throughout
Parallel: Wave 3 items are independent of each other
Parallel: Wave 1 items are independent of each other
```

<!-- /preserved-section -->

---

<!-- preserved-section: key-documents -->
<!-- /preserved-section -->

---

## Key Documents

| Document | What it is |
|---|---|
| `docs/features/STRAT-1/design.md` | STRAT-1 full design — IR v0.2, executor, CLI, integration |
| `docs/plans/2026-02-15-lifecycle-engine-roadmap.md` | Full Layer 0–7 design, dependency graph, open questions |
| `docs/plans/2026-02-26-architecture-foundation-plan.md` | Phase 4 items 18a–18h detail |
| `docs/plans/2026-03-05-18h-acceptance-gate.md` | Manual acceptance test checklist for Phase 4 gate |
| `docs/plans/2026-03-05-manual-test-guide.md` | Full manual test guide for all 15 system areas |
| `docs/features/feature-dev-v2/design.md` | Feature-dev v2 design — the skill that Phase 6 enforces |
| `../compose-ui/INTEGRATION-BRIEF.md` | COMP-UI merge spec — what to replace, keep, adopt, and drop |
| `docs/features/STRAT-PAR/design.md` | STRAT-PAR design — parallel task decomposition, IR v0.3, worktree isolation |
| `docs/features/COMP-BENCH/design.md` | COMP-BENCH design — seed repo, 5 features, scoring system, harness |
| [wshobson/agents](https://github.com/wshobson/agents) | Reference: plugin marketplace with progressive disclosure, model routing, team presets |
| [garrytan/gstack](https://github.com/garrytan/gstack) | Reference: role-specialized skill prompts, confidence gates, fix-first review, diff-aware QA, health scoring, plan-diff verification, test bootstrap |
| [Hub3r7/claude-code-orchestration-template](https://github.com/Hub3r7/claude-code-orchestration-template) | Reference: tiered task escalation, PASS/FAIL loop-back, read-only agent enforcement, agent notes persistence |
| [srf6413/cstack](https://github.com/srf6413/cstack) | Reference: zero-config agent orchestration, markdown-as-state, heartbeat meta-agent, conversational setup |
| [algorismo-au/lanekeep](https://github.com/algorismo-au/lanekeep) | Reference: local-first governance sidecar, tiered evaluation pipeline, self-protection rules, budget-as-enforcement, append-only audit |

<!-- /preserved-section -->

---

## COMP-CONSENSUS: Multi-LLM Consensus Orchestration — PLANNED

Run multiple LLM providers on the same task and use a consensus gate (e.g., 75% agreement) to catch disagreements and hallucinations. Extends the existing connector architecture to dispatch the same prompt to 2–4 providers, collect responses, and score agreement. Disagreements surface for human review.

Inspired by [Claude Octopus](https://github.com/nyldn/claude-octopus) (2.4K stars) — multi-provider consensus pattern.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 230 | COMP-CONSENSUS-1 | Consensus dispatcher: send same prompt to N connectors in parallel. Reuses existing connector trait + STRAT-PAR parallel execution. Configurable provider list per consensus step. Timeout per provider with partial-result fallback. | PLANNED |
| 231 | COMP-CONSENSUS-2 | Agreement scorer: semantic similarity + structured diff across responses. Pairwise comparison matrix. Agreement threshold configurable (default 75%). Scoring method pluggable — exact match, embedding cosine, LLM-as-judge. | PLANNED |
| 232 | COMP-CONSENSUS-3 | Disagreement gate: surface divergent responses as a gate decision. When agreement falls below threshold, gate blocks with a structured comparison view: areas of agreement, areas of divergence, per-provider response excerpts. Human selects winner or requests re-run. | PLANNED |
| 233 | COMP-CONSENSUS-4 | Pipeline integration: optional `consensus: true` flag on any Stratum step. When enabled, step dispatches through consensus dispatcher instead of single connector. Consensus result replaces step output. Audit trace includes per-provider responses and agreement score. | PLANNED |

**Dependencies:** Phase 4 connectors (COMPLETE).

**Exit:** Any Stratum step can opt into multi-provider consensus. Agreement is scored and disagreements block as gates. Human resolves divergences. Audit trace captures all provider responses.

---

## COMP-AUTOHARNESS: Autonomous Agent Harness Optimization — PLANNED

Meta-agent that iterates on agent configurations (system prompts, tool lists, routing rules) against benchmarks overnight. Instead of hand-tuning, AutoHarness runs: modify config → benchmark → score → keep/discard → repeat. Complements COMP-BENCH (provides the benchmark infrastructure).

Inspired by [AutoAgent](https://github.com/kevinrgu/autoagent) (MarkTechPost) — hit #1 on SpreadsheetBench (96.5%) via autonomous iteration.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 234 | COMP-AUTOHARNESS-1 | Harness definition format: YAML describing mutable config dimensions — system prompt variants, tool subsets, routing rule alternatives, model tier overrides. Each dimension declares value space and constraints. Stored in `.compose/harness/<name>.yaml`. | PLANNED |
| 235 | COMP-AUTOHARNESS-2 | Iteration loop: modify → dispatch → score → keep/discard cycle. Selects dimension to mutate, generates variant, runs benchmark suite, compares score to current best. Keeps improvement, discards regression. Configurable iteration count and convergence threshold. | PLANNED |
| 236 | COMP-AUTOHARNESS-3 | COMP-BENCH integration: use bench suite as scoring oracle. Harness submits config variant → COMP-BENCH runs feature set → returns aggregate score. Harness compares against baseline. Requires COMP-BENCH seed repos and scoring rubric. | PLANNED |
| 237 | COMP-AUTOHARNESS-4 | `compose optimize --feature X` CLI command: runs harness overnight against a specific feature's benchmark. Reports: best config found, score delta vs baseline, iteration history, recommended changes. Writes result to `.compose/data/optimize-results/<feature>.json`. | PLANNED |

**Dependencies:** COMP-BENCH (benchmark infrastructure).

**Exit:** Agent configurations can be optimized automatically against benchmarks. CLI command runs overnight optimization. Results include score improvement and recommended config changes.

---

## STRAT-CODEGRAPH: Code Graph Context for Agents — PLANNED

Feed structural code understanding (call hierarchies, type relationships, dependency chains) into agent prompts during implementation phases. Reduces token waste by replacing broad file reads with targeted structural queries. Claimed: 32% cost reduction, 67% more code edits.

Sources: [Scope CLI](https://rynhardt-potgieter.github.io/scope/) (Rust-based code intelligence), [CodeGraphContext](https://github.com/CodeGraphContext/CodeGraphContext) (2.8K stars, MCP server with tree-sitter + graph DB).

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 167 | STRAT-CODEGRAPH-1 | **Code graph via SmartMemory (rescoped 2026-10-05; was Scope/CodeGraphContext):** Compose builds use SmartMemory code intelligence as an optional backend (warn-only without SM). Index forge JS+TS on first run with incremental re-index on file change. At design/plan: reality-check that every symbol and file the plan names exists, and run a prior-art search for the concept before designing. | PARTIAL |
| 168 | STRAT-CODEGRAPH-2 | **Auto-query injection + code checks (rescoped 2026-10-05):** before dispatching agents, query SmartMemory for callers of X, types used by X and tests covering X, and inject them as a structured context block plus an auto file list in briefs, replacing broad file reads (token saving). Plans must account for every caller of a changed function. Review flags new functions nothing calls (unwired), applies a patch fence (diff outside declared symbols), and runs only the tests that reach changed code. | PLANNED |
| 169 | STRAT-CODEGRAPH-3 | **Blast radius scoring:** use PageRank + co-change history to rank file importance relative to a change set. High-PageRank files get extra review attention. Co-change clusters surface "you probably also need to update Y" warnings. Inspired by [SoulForge](https://github.com/ProxySoul/soulforge) (174 stars). Graph source: SmartMemory backend from STRAT-CODEGRAPH-1 (2026-10-05). | PLANNED |

**Dependencies:** None — standalone integration.

**Exit:** Code graph is indexed and queryable during builds. Implementation steps receive targeted structural context. Blast radius scoring warns about high-impact changes. Token usage measurably reduced vs. broad file reads.

---

## COMP-SPECFLOW: Spec-Driven Development Artifacts — SUPERSEDED (2026-10-26)

**SUPERSEDED (2026-10-26): by CODEGEN-DESIGN-2 `~/work/SmartMemory/ops/units/CODEGEN-DESIGN-2/design.md`** (the Choir facts schema replaces these planned artifact schemas; design §8.3).

Formalize the proposal → spec → design → tasks artifact flow as a lightweight, iterative (not waterfall) pipeline. Each artifact type has a schema and a "good enough" quality bar. Artifacts are fluid — updated as understanding evolves, not frozen at creation. Compose already has lifecycle phases that map to this — this feature refines the artifact schemas and makes them usable outside Compose.

Inspired by [OpenSpec](https://github.com/Fission-AI/OpenSpec/) — spec-driven development framework.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 241 | COMP-SPECFLOW-1 | Artifact schemas: `proposal.md`, `spec.md`, `design.md`, `tasks.md` templates with required/optional sections. Each template declares: required fields, optional fields, cross-reference expectations, minimum content thresholds. Stored in `.compose/templates/artifacts/`. | PLANNED |
| 242 | COMP-SPECFLOW-2 | Quality bar definitions: per-artifact "good enough" checklist that gates can reference. Proposal: problem stated, audience identified, scope bounded. Spec: acceptance criteria as checkboxes, contract references. Design: component diagram, data flow, error handling. Tasks: dependencies ordered, effort estimated, file paths annotated `(new)`/`(existing)`. | PLANNED |
| 243 | COMP-SPECFLOW-3 | `compose artifact validate` CLI: schema + quality check without running a full build. Validates artifact against its template schema, checks required fields, flags missing cross-references, scores against quality bar. Returns structured pass/warn/fail per check. | PLANNED |
| 244 | COMP-SPECFLOW-4 | Standalone export: artifacts usable with any AI coding tool, not just Compose. Export strips Compose-specific metadata, preserves content and cross-references as relative links. Output formats: markdown (default), JSON (for tooling). `compose artifact export --format md`. | PLANNED |

**Dependencies:** COMP-DESIGN (design conversation — PARTIAL).

**Exit:** Artifact templates enforce consistent structure. Quality bars gate progression. CLI validates without full builds. Artifacts export cleanly for use outside Compose.

---

## COMP-REVIEW-ENH: Review Pipeline Enhancements — PLANNED

Enhance the existing STRAT-REV review pipeline with patterns from compound-engineering's multi-agent review system. Extends the lens library with adversarial reviewers, adds domain-aware conditional dispatch, and introduces plan deepening for pre-implementation validation.

Inspired by [compound-engineering-plugin](https://github.com/EveryInc/compound-engineering-plugin) (Every Inc) — ~50 agents, ~40 skills, Brainstorm→Plan→Work→Review→Compound lifecycle.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 245 | COMP-REVIEW-ENH-1 | Adversarial review lens: new lens that constructs failure scenarios to break implementations across component boundaries. Unlike existing lenses (diff-quality, security, contract-compliance) which check what IS there, this lens imagines what COULD go wrong. Feeds into existing merge + dedup step. | PLANNED |
| 246 | COMP-REVIEW-ENH-2 | Domain-aware conditional dispatch: review triage step activates lenses based on detected codebase characteristics — Rails reviewer only for Rails projects, migration reviewer only when migrations are present, security reviewer weighted higher when auth files change. Extends STRAT-REV-1 (triage step, COMPLETE) with richer activation rules. | PLANNED |
| 247 | COMP-REVIEW-ENH-3 | Plan deepening: re-run research agents against an existing plan to find gaps, without re-planning from scratch. `compose deepen FEAT-X` dispatches investigators that probe the plan for missing edge cases, untested paths, and implicit assumptions. Findings surface as plan amendments, not rewrites. | PLANNED |
| 248 | COMP-REVIEW-ENH-4 | Document review personas: pre-implementation gate with specialized document reviewers — coherence checker, feasibility assessor, scope guardian, product lens, design lens. Validates plan/spec quality before the build phase begins. Extends COMP-DESIGN (design conversation) with structured plan validation. | PLANNED |

**Dependencies:** STRAT-REV (parallel multi-lens review — PARTIAL), COMP-DESIGN (design conversation — PARTIAL)

**Exit:** Review pipeline includes adversarial scenarios. Lenses activate conditionally based on codebase. Plans can be deepened without replanning. Document review personas validate specs before build. Review quality improves without proportional cost increase.

---

## COMP-BMAD: BMAD Method on Compose — PLANNED

Layer the BMAD-METHOD agile AI development methodology on top of Compose's existing lifecycle. BMAD pairs (1) **Agentic Planning** — Analyst, PM, Architect personas collaborate on PRD + Architecture with human-in-the-loop refinement — with (2) **Context-Engineered Development** — a Scrum Master agent shards plans into hyper-detailed story files containing full implementation context, then Dev and QA agents execute one story at a time with no context loss between sessions. The BMAD insight Compose lacks: story files as a *contract format* between planning and execution that survive session boundaries.

Inspired by [BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD) (BMad Code) — universal AI agent framework, agile flow, expansion packs.

Compose already covers most of the lifecycle (design → PRD → architecture → blueprint → plan → execute) via phases and gates. This feature adds the missing **agile sharding layer**: story files as the unit of execution, with persona-tagged agent dispatch (`compose-analyst`, `compose-pm`, `compose-architect` already exists, plus new `compose-scrum-master`, `compose-dev`, `compose-qa`). Existing Compose primitives (Stratum specs, Codex review loops, vision items) remain the substrate; BMAD personas + story shards become a higher-level orchestration mode invoked by `/compose bmad <feature>`.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 249 | COMP-BMAD-1 | Persona definitions + agent registry: create persona files for `compose-analyst` (problem framing, market/codebase research), `compose-pm` (PRD authoring, scope guarding), `compose-scrum-master` (story sharding, context packing), `compose-dev` (story execution, TDD), `compose-qa` (acceptance verification, regression sweep). Each persona declares: prompt template, allowed tool set, gate authority, handoff format. Reuse existing `compose-architect` and `compose-explorer`. Stored under `.claude/agents/compose-*`. | PLANNED |
| 250 | COMP-BMAD-2 | Story file schema + sharder: define `story.md` template — `goal`, `acceptance_criteria` (checkbox list), `relevant_files` (verified file:line refs from blueprint), `pattern_to_follow`, `test_plan`, `dependencies` (other story IDs), `dev_notes`, `qa_notes`. Implement `compose-scrum-master` agent: reads `plan.md`, shards into N story files at `docs/features/<id>/stories/<n>-<slug>.md`, each fully self-contained so any agent session can pick one up cold. Validation: every file:line ref in a story must verify (Phase 5 reuse). | PLANNED |
| 251 | COMP-BMAD-3 | Agile execution mode (`/compose bmad`): new entry verb in the compose skill that runs the BMAD pipeline. Phases 1–5 reuse existing Compose phases (design, PRD, architecture, blueprint, verification). Phase 6 (plan) becomes "shard into stories" via `compose-scrum-master`. Phase 7 (execute) iterates one story at a time: `compose-dev` implements with TDD, `compose-qa` verifies acceptance + runs Codex review, gate per story (not per feature). Stories ship incrementally — each green story is a commit. | PLANNED |
| 252 | COMP-BMAD-4 | Story state tracking in vision surface: stories surface as child items under their parent feature in `vision-state.json` — same `currentPhase` / `phaseHistory` machinery, scoped to story granularity. Sidebar shows story progress (`3/7 stories complete`). Stratum flow per story; parent feature flow aggregates. Reuses existing lifecycle contract — no new state machine. | PLANNED |
| 253 | COMP-BMAD-5 | Expansion packs (domain-specific persona bundles): packaging mechanism for domain personas beyond software (BMAD ships expansion packs for game dev, creative writing, business strategy). Compose-flavored expansion: persona bundle = `analyst` + `pm` + `architect` + `scrum-master` + `dev` + `qa` variants for a specific domain (e.g. `compose-bmad-data`, `compose-bmad-infra`). Loaded via `.compose/compose.json#bmadPack`. Story sharder respects pack-specific story templates. | PLANNED |

**Dependencies:** COMP-DESIGN (design conversation — PARTIAL), COMP-SPECFLOW (artifact schemas — PLANNED, story files extend the schema set), STRAT-REV (review loop, COMPLETE), Phase 6 lifecycle engine (COMPLETE).

**Why on top of Compose, not as an alternative:** BMAD's value is the methodology (personas + story sharding + context packing), not the runtime. Compose already has the runtime — phases, gates, Stratum, Codex review, vision tracker. Implementing BMAD as a Compose mode means stories inherit gate enforcement, review loops, audit trails, and lifecycle binding for free. A standalone BMAD install would have to rebuild all of that.

**Non-goals:** Replace `/compose build`. BMAD mode is opt-in via `/compose bmad` — the existing build flow stays for features that don't need agile sharding (small fixes, single-file changes). Re-implement BMAD's web UI flow (the upstream "web bundles" pattern) — Compose's Vision Surface is the UI.

**Exit:** `/compose bmad <feature>` runs the full BMAD pipeline end to end on a real feature. Story files are valid, self-contained, and survive session restart. Per-story gates enforce acceptance before the next story starts. Vision surface shows story-level progress. At least one expansion pack ships beyond the default software-dev personas.

---

## COMP-IDEABOX: Product Idea Capture & Triage — PARTIAL (core COMPLETE, 190/191 deferred to Wave 5)

Built-in product ideabox for any Compose-managed project. `compose init` scaffolds an ideabox. Ideas are captured, clustered, triaged, and promoted into the roadmap — all through CLI or web UI. The ideabox is a Compose primitive, not a per-project custom file.

**Prior art:** SmartMemory has a mature `ideabox.md` (85+ ideas, clustered by feature, priority lenses, sequential IDs) and a `/ideabox` skill. This feature productizes that pattern into Compose so any project gets it out of the box.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 255 | COMP-IDEABOX-1 | `compose init` ideabox scaffold: `compose init` creates `docs/product/ideabox.md` with conventions header (ID format, statuses, priorities, tags). Manifest gains `ideabox_path` field. `/ideabox` skill resolves path from manifest — works on any Compose project. Existing SmartMemory ideabox migrates cleanly (already follows the format). LLM-assisted auto-clustering on `/ideabox add` — suggests best-fit cluster or proposes a new one. | COMPLETE |
| 256 | COMP-IDEABOX-2 | Promote + kill workflows: `/ideabox promote` creates feature folder in `docs/features/`, seeds `plan.md`, adds to ROADMAP.md, updates `roadmap-graph.html`, marks idea as PROMOTED. `/ideabox kill` moves to Killed section with reason and date. Works against any project's ideabox via manifest path. | COMPLETE |
| 257 | COMP-IDEABOX-3 | Priority lens support: Persona-based triage lenses. `/ideabox triage --lens <name>` filters and ranks ideas through a target-user lens (e.g., "vibe-coder", "enterprise-admin"). Lenses stored as `ideabox-priority-<lens>.md` alongside the ideabox. `compose init` scaffolds an empty lens template. | COMPLETE |
| 258 | COMP-IDEABOX-4 | Design UI — Ideabox view: New "Ideabox" tab in the Compose cockpit. Landing state: digest summary ("3 new since last visit, 12 untriaged, top P0 cluster: Graph Viewer"). Card-based layout with ideas grouped by cluster. Each card: ID, title, tags, priority badge, source, status. Drag-and-drop between priority lanes (P0/P1/P2/untriaged). Click card → context panel with full idea details, related roadmap features, promote/kill/discuss actions. Filter by tag, status, priority, source. Search bar. Killed ideas in a collapsible "Graveyard" section with reason, date, and resurrect action. | COMPLETE |
| 259 | COMP-IDEABOX-5 | Design UI — Triage flow: Interactive triage mode in the web UI. Presents untriaged ideas one-at-a-time (or in batches). For each: full idea card + related context + LLM-detected duplicates ("similar to IDEA-12, IDEA-45"). Actions: assign priority, promote, kill, skip, discuss, merge (mark as duplicate of another idea). Progress indicator (N/total). Triage summary on completion. Priority lens selector to filter triage by persona. | COMPLETE |
| 260 | COMP-IDEABOX-6 | Design UI — Promote flow: Wizard-style flow. Single idea: select or create feature ID → confirm roadmap placement → preview generated `plan.md` → confirm. Cluster merge-and-promote: select 2+ related ideas from same cluster → merge into single feature with combined context → promote as one. Updates ideabox.md, ROADMAP.md, and `roadmap-graph.html` in one operation. Visual confirmation with link to new feature in Graph/Tree view. | COMPLETE |
| 261 | COMP-IDEABOX-7 | Compose lifecycle integration: `compose design` and `compose build` sessions auto-detect surfaced ideas and suggest `/ideabox add`. Auto-capture prompt (never auto-file). Promoted ideas feed into `compose new` as enriched intent — skipping questionnaire fields already answered in the idea. Ideabox stats visible in cockpit sidebar (N new, N triaged, N promoted). Staleness nudges: ideas untriaged for 14+ days surfaced in sidebar attention queue. Ideas with no activity for 30+ days flagged in triage. | COMPLETE |
| 262 | COMP-IDEABOX-8 | API + persistence: REST API for ideabox CRUD (`GET/POST/PATCH/DELETE /api/ideabox`, `POST /api/ideabox/:id/discuss`, `POST /api/ideabox/:id/promote`, `POST /api/ideabox/:id/kill`). Markdown parser reads `ideabox.md` into structured JSON. WebSocket broadcast on ideabox state changes. File-based persistence in `ideabox.md` (source of truth) with parsed JSON cache in `.compose/data/ideabox-cache.json` for fast UI queries. | COMPLETE |
| 263 | COMP-IDEABOX-9 | Design UI — Discussion threads: When an idea is DISCUSSING, context panel shows a lightweight threaded conversation. Each message: author (human or agent), timestamp, text. Discussion context preserved and included when the idea is eventually promoted (seeded into `plan.md` as "Prior discussion"). `/ideabox discuss IDEA-N <comment>` from CLI appends to thread. Stored inline in ideabox.md under the idea entry. | COMPLETE |
| 264 | COMP-IDEABOX-10 | Design UI — Impact/effort matrix: Visual 2x2 scatter plot view alongside the card/lane view. X-axis: estimated effort (S/M/L, assignable during triage). Y-axis: estimated impact (low/medium/high). Ideas plotted as dots colored by cluster. Quadrant labels: Quick Wins (high impact, low effort), Big Bets (high impact, high effort), Fill-ins (low impact, low effort), Money Pits (low impact, high effort). Click dot → context panel. Drag dot to reassign effort/impact. | COMPLETE |
| 265 | COMP-IDEABOX-11 | Design UI — Roadmap graph integration: Ideas appear as a ghost layer in the existing Graph view. Idea nodes rendered as dashed-border circles, smaller than feature nodes, colored by priority. Connected to roadmap features via "maps to" edges (dotted lines). Toggle: "Show ideas" checkbox in graph controls. Clicking an idea node opens ideabox context panel. Promoted ideas animate from idea node → solid feature node on promote. | COMPLETE |
| 266 | COMP-IDEABOX-12 | Design UI — Source analytics + digest: Dashboard section in the Ideabox tab header. Source breakdown: bar chart of idea sources (competitor analysis, session insight, user feedback, research paper). Conversion funnel: NEW → DISCUSSING → PROMOTED (with kill rate). Cluster health: which clusters have the most ideas, most promoted, most killed. Time series: ideas added per week. All derived from ideabox.md metadata, no external tracking. | COMPLETE |
| 267 | COMP-IDEABOX-13 | Multi-project aggregation: When Compose manages multiple projects (via parent workspace manifest or explicit project list), unified ideabox view across all projects. Ideas tagged with project origin. Cross-project dedup detection ("SmartMemory IDEA-42 and Forge IDEA-7 overlap"). Promote targets a specific project's roadmap. Filter by project. Requires: workspace-level manifest in parent repo listing Compose projects. | PLANNED |
| 268 | COMP-IDEABOX-14 | External source sync: `/ideabox sync` pulls and pushes ideas between ideabox and external systems. Supported sources: GitHub issues (by label, e.g. `idea` or `enhancement`), Linear tickets (by project/status), Jira issues (by JQL filter or label), clipboard (paste a URL or text block). Bidirectional: import creates IDEA-N with source attribution and backlink; promote/kill status syncs back to the external system (close issue, update ticket status). Dedup check on sync. Bulk import with preview before filing. Configurable sync schedule or manual trigger. | PLANNED |

**Dependencies:** COMP-UX-1 (context panel — COMPLETE), COMP-DESIGN (design conversation — PARTIAL for auto-capture in item 7)

**Exit:** Any Compose project gets an ideabox out of the box via `compose init`. CLI and web UI for full lifecycle: capture (with auto-clustering and dedup), triage (with persona lenses and impact/effort matrix), discuss (threaded conversations), promote (single or cluster-merge, wizard flow), kill (with graveyard and resurrect). Ideas visible as ghost layer in roadmap graph. Source analytics show where ideas come from and what converts. Multi-project aggregation for workspaces. External import from GitHub/Linear. Staleness nudges keep the backlog healthy.

---

## COMP-UPDATE: One-Step Manual Upgrade — COMPLETE

Compose has no upgrade path. The README tells users to `npx compose init`, but compose isn't on npm — `npx compose` errors with `could not determine executable to run`. Existing users have no documented way to pull the latest compose without manually running `git pull && npm install && compose setup` and remembering to re-run hooks. Ship a single command — `compose update` — that does it all, plus an npm package so `npx compose@latest` works for fresh installs.

**Scope:** manual only. No background auto-update, no nag prompts on every invocation. A future `auto_update` opt-in is out of scope.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 269 | COMP-UPDATE-1 | `compose update` subcommand: Auto-detects npm install (PACKAGE_ROOT under `node_modules/`) vs git clone (`.git` at PACKAGE_ROOT). For npm: runs `npm install [-g] @smartmemory/compose@latest`. For git: refuses on dirty tree unless `--force`, runs `git fetch && git pull --ff-only`, prints before/after SHAs, runs `npm install`. Either path then re-runs `compose setup` and (if invoked inside `.compose/`) `compose init`. Aliased as `compose upgrade`. | COMPLETE |
| 270 | COMP-UPDATE-2 | npm package publish: Already shipped before COMP-UPDATE was filed. `package.json` has `bin`, `files`, `publishConfig: public`, `prepublishOnly`. `.github/workflows/publish.yml` publishes on `v*` tags with provenance; `beta.yml` publishes betas; `publish-compose-mcp.yml` ships the MCP server. `npm view @smartmemory/compose dist-tags`: `latest: 0.1.0`, `beta: 0.1.7-beta`. | COMPLETE |
| 271 | COMP-UPDATE-3 | Doctor + version surfacing: `compose --version` / `compose version` / `compose -V` prints package version + git SHA + resolved root. `compose doctor` gained a Version section that fetches the latest from `registry.npmjs.org/@smartmemory/compose`, compares to installed (semver-ish, prerelease-aware), and prints `✓ up to date` or `⚠ behind — run: compose update`. 24h cache at `~/.compose/version-cache.json`, 3s timeout, never fails the doctor run. `--refresh-versions` bypasses cache. README and `docs/install.md` got "Upgrading" sections. | COMPLETE |

**Dependencies:** none — `compose setup`, `compose init`, and `compose hooks install` already exist and are idempotent.

**Exit:** A user with an old compose checkout runs `compose update` and gets the latest code, refreshed global skill, refreshed project hooks, and a printed diff of what changed — in one command. A new user runs `npx compose@latest init` and it works without cloning the repo. `compose --version` shows what's installed. `compose doctor` flags drift against the published npm version.

---

## COMP-POLICY-CHECK: Pre-Response Policy Check (Adherence Enforcement) — PLANNED

Response-time policy gate that detects rule violations in candidate agent responses before they're emitted. Reads the rule-pattern catalog from SmartMemory's adherence pattern catalog (substrate-only sister feature: rules + patterns live in SmartMemory; the enforcement loop lives here in Compose).

**Driving evidence:** SmartMemory's 50-event ensemble run (2026-05-09) — claude:sonnet + codex:default judging real Claude Code sessions revealed ~16% real CONTRADICTED rate concentrated on a single rule cluster (*don't ask permission, just execute*: `feedback_never_suggest_stopping`, `feedback_just_do_it`, `feedback_full_auto_means_full_auto`). The pool is rich and correctly surfaced; selective adherence is the failure mode. That's a harness problem (response generation needs a check between draft and emit), not a memory-substrate problem.

**Critically: user-intent-aware.** A naive regex flag would over-fire by ~30–40% on user-paced sessions where the user explicitly asked for slow pacing (*"one by one"*, *"walk me through"*) — under `superpowers:using-superpowers` user-precedence, those checkpoints are correct, not violations. The check classifies user-mode (AUTONOMOUS / PACED / SKILL_GATED) per turn and suppresses flags accordingly.

**Design:** [`docs/design/2026-05-09-pre-response-policy-check.md`](design/2026-05-09-pre-response-policy-check.md)

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 272 | COMP-POLICY-CHECK-1 | Pattern-catalog client. Fetch SmartMemory's violation-pattern catalog via `mcp__smartmemory__memory_get_violation_patterns` once per session; cache in-memory; refresh on rule-change signal. | COMPLETE |
| 273 | COMP-POLICY-CHECK-2 | User-mode classifier. Scan recent user turn(s) for suppression-signal patterns from the SmartMemory catalog. Output user_mode ∈ {AUTONOMOUS, PACED, SKILL_GATED}. SKILL_GATED set when an active skill (e.g. Compose's plan/blueprint gate) declares deliberate-permission-asking. | COMPLETE |
| 274 | COMP-POLICY-CHECK-3 | Response scanner. Scan candidate agent responses against pattern catalog. For matched rules, evaluate suppression_signals against user_mode. Emit (rule, match, suppressed?) records. | COMPLETE |
| 275 | COMP-POLICY-CHECK-4 | Revision prompt. When unsuppressed violations detected, surface to agent: *"Your draft contains pattern X for rule Y; revise unless precedence applies."* Agent revises; check re-runs once. Does NOT hard-block. | COMPLETE |
| 276 | COMP-POLICY-CHECK-5 | Session trace. Log all pattern matches (flagged + suppressed) to the session trace for post-hoc analysis by SmartMemory's ensemble. Closes the measurement loop. | COMPLETE |
| 277 | COMP-POLICY-CHECK-6 | Stratum step postcondition. Stratum specs declare `ensure: ['result.unsuppressed_violations == 0']` — the policy check exposes `unsuppressed_violations` in the step result (contract-gated: attached when the step's out contract declares it or has no contract). Corrected 2026-08-17: the originally-proposed `compose.policy.*` ensure namespace does not exist; ensure is evaluated by the external Stratum engine against `result.<field>` only. | COMPLETE |
| 283 | COMP-WORKSPACE-VISION | Per-workspace VisionStore + SettingsStore + DesignSessionManager registries. Vision/lifecycle/gate/settings routes use `req.workspace`. Depends on 197. Delivered 2026-09-05 by the wiring repair (compose 67c791b3, CHANGELOG "Workspace isolation") as a per-workspace runtime: one router and service set per binding (`server/workspace-runtime.js:110-120`), not per-route `req.workspace`. Verified 2026-11-02: `test/workspace-switch-runtime.test.js` + `test/workspace-review-fixes.test.js` 18/18. SettingsStore and DesignSessionManager are per VisionServer, so per workspace (`server/vision-server.js:102`, `:186-192`). | COMPLETE |
| 284 | COMP-WORKSPACE-SESSIONS | Per-workspace SessionManager registry. Session, activity, agent-spawn, summarizer routes. Snapshot fixes for session-manager.js, summarizer.js, agent-spawn.js. Depends on 197. Delivered 2026-09-05 by the wiring repair (compose 67c791b3, CHANGELOG "Workspace isolation") as a per-workspace runtime: one router and service set per binding (`server/workspace-runtime.js:110-120`), not per-route `req.workspace`. Verified 2026-11-02: `test/workspace-switch-runtime.test.js` + `test/workspace-review-fixes.test.js` 18/18. SessionManager per binding (`server/workspace-runtime.js:114`). | COMPLETE |
| 285 | COMP-WORKSPACE-AGENT-SVR | Cross-process workspace plumbing for the agent server (port 4002): pass workspaceId on `/api/agent/session`, persist to session record, factory-build hook options. Depends on 197, 203. Delivered 2026-09-05 by the wiring repair (compose 67c791b3, CHANGELOG "Workspace isolation") as a per-workspace runtime: one router and service set per binding (`server/workspace-runtime.js:110-120`), not per-route `req.workspace`. Verified 2026-11-02: `test/workspace-switch-runtime.test.js` + `test/workspace-review-fixes.test.js` 18/18. Agent server keeps a per-workspace map keyed by the `x-compose-project-root` header (`server/agent-workspace.js:257-272`). | COMPLETE |
| 286 | COMP-WORKSPACE-FILES | file-watcher HTTP routes (`/api/file`, `/api/files`, `/api/canvas/open`) + vision-routes/vision-utils snapshot fixes use `req.workspace.root`. Depends on 197, 202. Delivered 2026-09-05 by the wiring repair (compose 67c791b3, CHANGELOG "Workspace isolation") as a per-workspace runtime: one router and service set per binding (`server/workspace-runtime.js:110-120`), not per-route `req.workspace`. Verified 2026-11-02: `test/workspace-switch-runtime.test.js` + `test/workspace-review-fixes.test.js` 18/18. FileWatcherServer per binding with `projectRoot: binding.targetRoot` (`server/workspace-runtime.js:112`). | COMPLETE |

**Dependencies:** SmartMemory's adherence pattern catalog and its MCP tool; MCP connector path (existing).

**Exit:** Compose-mediated agent loops run pre-response checks against SmartMemory's pattern catalog. Unsuppressed violations on the dominant cluster drop from ~16% to <5% in SmartMemory's ensemble runs after deployment. False-positive rate on user-paced sessions stays <5%. Compose phase latency does not regress measurably.

---

## Backlog — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-MIMO-INTEROP | **MiMoCode as a second host + neutral benchmark subject.** Promoted from forge-top 2026-06-14 (`MIMO-INTEROP`). MiMoCode (OpenCode fork, 2026-06-10) keeps MCP + the Claude-Code SKILL.md/command/agent format + "Import from Claude Code" → interop substrate. Sanity-checked vs source: compose (`@modelcontextprotocol/sdk` StdioServerTransport, `server/compose-mcp.js:820`) + stratum-mcp (FastMCP/`mcp>=1.0`) register/list/call **unchanged** under any stdio-MCP host; full flows need host-surface adapters (host Agent/Skill dispatch, Compose's separate :4001 HTTP server, skill tool-name mapping). Leg (b): MiMo's self-reported "beats Claude Code at 200+ step tasks" → first external COMP-BENCH subject. Low urgency. See `docs/features/COMP-MIMO-INTEROP/plan.md`. | PLANNED |
| 1 | COMP-PATHS-EXTERNAL | **Relocatable artifact paths — ROADMAP + features (+ journal/context/ideabox) can live outside the workspace root, e.g. a shared `smart-memory-docs` repo.** `.compose/` (config + state) stays at the root; only artifacts redirect. Centralizes path resolution: one default table + one pure resolver (`resolvePathValue` using `path.resolve`, not `join`, so absolute/`../`-escaping overrides work) and sweeps ~25 hardcoded/`join`-based sites. Adds `paths.roadmap`. Default-identity contract: byte-identical when keys unset. v1 writes external artifacts and logs a 'commit it there' line but does NOT auto-commit a separate repo (cross-repo commit = COMP-PATHS-EXTERNAL-1). See `docs/features/COMP-PATHS-EXTERNAL/design.md`. | COMPLETE |
| 2 | COMP-PATHS-EXTERNAL-1 | **Cross-repo auto-commit of external artifacts.** Fast-follow to COMP-PATHS-EXTERNAL. When ROADMAP/features resolve into a separate git repo (e.g. `smart-memory-docs`), the build ship step currently writes them but cannot commit them (git sees only the workspace repo). This ticket teaches ship to commit the external repo via `git -C <external>`, with safety for unrelated dirty files in that repo (stage only Compose-owned paths, never a blanket `git add -A`). Depends on COMP-PATHS-EXTERNAL. | PLANNED |
| 3 | COMP-MCP-ENFORCE-XREPO | Cross-repo completion evidence for the lifecycle guard. record_completion / set_feature_status cannot complete an externally-owned (cross-repo) feature: verifyCompletionEvidence (server/lifecycle-guard.js) git-verifies commit_sha against the COMPOSE repo only, so a feature whose implementing commit lives in another repo (e.g. a stratum-owned STRAT-* feature tracked in compose's roadmap) fails with COMPLETION_EVIDENCE_REQUIRED even though it shipped + passed tests. Add an external-evidence path: accept external_repo/external_commit (verify in the named repo), or skip git-verify for externalPrefixes-matched features while still requiring attested tests + a provenance note. Surfaced by the STRAT-AGENT-INTERP canon backfill, which had to set status COMPLETE via direct feature.json edit because the guard path was unavailable. Owner: compose. | PLANNED |
| 3 | COMP-UITEST-ISOLATION-1 | Harden the Vitest UI suite against parallel-execution flakes. A full `npx vitest run` intermittently fails ~79 tests in `test/ui/mobile-*`, `mobile-remote-auth`, and `agent-stream-remote-mode` (hook timeouts under parallel load); the same files pass in isolation and the suite is green on re-run. Investigate shared global/timer/port state, tighten per-file isolation or hook timeouts, so a single full run is deterministic. Surfaced during COMP-PARITY-3 verification (a flaky run produced a false 79-failure report). | COMPLETE |
| 4 | COMP-ITER-BUDGET | Budget ceilings on iteration loops: configurable max iterations / wall-clock / action-count caps on start_iteration_loop with auto-abort + structured failure report (promoted from idea_budget_ceilings; validated by Claude Code Workflow token-budget runtime, 2026-07) | PLANNED |
| 5 | COMP-LIFECYCLE-BACKFILL | **Backfill edge for out-of-band completions.** The guard enforces two claims through one gate: "did this really ship" (server-verified commit + attested tests — reality) and "did this follow the process" (server_file_exists on design/blueprint/plan — procedure). For out-of-band work the first is checkable and the second is false by definition, so failing it blocks recording a true completion — the guard forces the roadmap to lie. Already cost us once: COMP-MCP-ENFORCE-XREPO records that the STRAT-AGENT-INTERP backfill "had to set status COMPLETE via direct feature.json edit". Adds a `complete_backfilled` terminal state (a distinct node, so it carries its own edge predicates — the guard keys predicates by from->to alone) reachable from any non-terminal phase, gated on UNWEAKENED reality evidence plus a mandatory written reason, with attested backfill of intermediate phases so partial walks become representable. Phase history gains a transaction-time axis (`recordedAt`/`origin`/`confidence`, vocabulary borrowed from SmartMemory's MemoryItem) since `enteredAt`/`exitedAt` already encode valid time. Design COMPLETE @919c02e after two Codex gates, nine findings, all confirmed. **BLOCKED on stratum:** guardMigrate (transition.ts:565,592) requires STRATUM_GUARD_OVERRIDE_TOKEN and unconditionally bumps graph_version, so migrating the 31 already-registered guard resources would make this feature depend on the emergency token it exists to replace. Owner declined a Compose-only v1 covering the ~319 unregistered features (of 350) because a completion path that silently fails on the oldest 31 reintroduces the defect class being removed. Order: stratum idempotent non-emergency migrate first, then this with no carve-out. Three Compose-side pieces still to redo before implement: phaseOrder is not a valid temporal insertion order (backward loops verification->blueprint, test->fix), cross-mutation recovery between the guard and vision-state, and reader changes. **RECONCILED 2026-09-05 — stratum blocker CLOSED.** The 2026-08-17 re-diagnosis (compose c7cc848) found the real blocker was the transport, not guardMigrate: compose reaches the guard over the CLI, where the override token was caller-mintable. Stratum shipped STRAT-GUARD-AUTHZ @3647b4c the same day (option ii, signed sshsig authorization over a server-reconstructed payload; override token removed; trust root ships EMPTY) and STRAT-GUARD-UPGRADE @91a55ed (token-free idempotent per-resource upgrade; `terminal` frozen by design, so complete_backfilled still needs one signed migrate per resource). Nothing remains on stratum. Compose-side work to do: enrol a signing key in stratum's trust root, generate + review the upgrade descriptor file, then the three redo items (phaseOrder is not a temporal insertion order; guard<->vision-state cross-mutation recovery; reader changes), then implement. Status BLOCKED->PLANNED. | COMPLETE |
| 6 | COMP-LOOP-DETECT | **Retry-loop detection at the tool-call layer (PreToolUse warn, not block).** A PreToolUse hook that counts consecutive identical tool calls and, on the 3rd, returns `permissionDecision: "ask"` with a "possible retry loop, confirm to continue" reason. The load-bearing design choice is **warn, not block**: `ask` rather than exit-code-2 preserves legitimate repetition (polling a background job, watching a build) while still interrupting a blind retry loop, so it can ship enabled by default without curating an exception list. Sits one layer BELOW COMP-ITER-BUDGET, which caps *pipeline* iterations on `start_iteration_loop` with auto-abort and a structured failure report and therefore cannot see an agent burning 60 turns re-running one failing command inside a single step. Complementary to per-step `allowed_tools` gating (IDEA-7): that makes the wrong tool invisible, this catches the right tool used in circles. Targets a known, costed failure mode — `~/.claude/rules/subagent-model-routing.md` records the expensive outcome as a retry blowup (268 steps / 214K tokens for the same result a converging run reached in 95 / 86K), currently caught only by the controller happening to notice. Ships on the existing hook surface alongside `.claude/hooks/canon-guard.mjs`, installed by `compose setup` / `compose update`. Open scoping questions: what counts as "identical" (exact command string vs normalized vs same tool + same target file), whether the counter resets on any intervening different call or uses a sliding window, and whether the trip count varies per tool (3 is right for Edit, wrong for deliberate sleep-and-poll). Value is in tuning the identity predicate, not the hook. Promoted from IDEA-18 (`zwolf25/tokenminning` scan 2026-08-08, `loop-detect.sh`). | PLANNED |
| 7 | COMP-COVERAGE-GATE | **Mutating-tool authorization coverage as a validate_project check.** Compose keeps three hand-maintained lists describing which MCP tools mutate state (`TOOLS_FOR_*`/`JUDGMENT_WRITE_TOOLS` in `lib/canon-registry.js`; `IMPLEMENTER_DENY`/`REVIEWER_ALLOW` in `server/mcp-tool-policy.js`) and no list is the inventory — nothing enumerates every mutating tool or cross-checks the three against the 51 tool defs in `server/compose-mcp.js`. Same class of hole as COMP-COMPLETION-GATE (guard coverage found 0/321 by audit, not by a check). Prior art: PolicyGuide (arXiv:2608.19861) §3.3 Stage 6 makes the equivalent property a compile-time refusal. **Slice 1:** declare `effect: read\|mutating\|setup` + `writes: [canonPathKey]` on every tool def; derive `MUTATING_TOOLS` (new `lib/tool-inventory.js`, pure). **Slice 2:** `checkAuthorizationCoverage()` → four codes wired into `validate_project` — C1 MISSING_EFFECT (hard fail), C4 UNGATED_MUTATION (headline; tests `PROFILE_POLICY`, the list that is actually enforced at dispatch), C3 ORPHAN_REGISTRY_TOOL, C2 UNCOVERED_WRITE (minor). Findings carry a specific remediation, not a verdict. **Scope note (2026-08-24 trace):** the originating hunch was largely disconfirmed — `scaffold_feature` writes only the six markdown templates, not feature.json; `complete_feature`/`kill_feature` do write feature.json (`server/vision-routes.js:366,451`) without being in `TOOLS_FOR_FEATURE_JSON`, but `entry.tools` has exactly one consumer (`lib/canon-guard.js:128`, the deny-message string) and feature.json is `enforcedBy:['ship']`, so that list is help text, not a boundary. C2 demoted, C4 promoted accordingly. Pipeline-graph checks (unreachable steps, per-step `authorizes:`) split out and NOT in scope. Design: `docs/plans/2026-08-24-authorization-coverage-gate-design.md`. | COMPLETE |
| 8 | COMP-GUARD-ONE-TAP | One-tap guard authorization: compose generates/enrols the signing key, builds and signs upgrade descriptors on demand inside the gate; the human's only act is a system confirm dialog (ssh-agent confirm mode or security key). Deletes the six manual operator steps from COMP-LIFECYCLE-BACKFILL. Owner decision: never an agent-held usable key. | COMPLETE |
| 9 | COMP-FUNC-HOOKS | **Migrate forge's Claude Code hooks to function hooks (hooks-module) when upstream lands.** Anthropic's "Function Hooks: Core Architecture" (Aug 2026) adds a fifth hook type: `hooks/hooks.json` names `"modules"`, a TS/JS file whose `register(on)` installs Koa-style `($, e, next)` middleware; plugin order is authority, `$` is the only I/O door, `ui.render` is hookable. Code already present in Claude Code 2.1.280 (strings `no hooks module to load; hooks/hooks.json names none in "modules"`). Scope: canon-guard, stratum session/stop/tool-failure hooks, HOOK-CACHE read-cache, COMP-LOOP-DETECT, and the SDK-only telemetry in `server/agent-hooks.js`. Load-bearing constraints: keep decision logic host-neutral in `lib/` (Codex host must keep working), preserve canon-guard's fail-open and deny-wins semantics under order-is-authority, and keep the shell-hook path as fallback until the module path is proven. Trigger: upstream GA. See design.md. | PLANNED |
| 10 | COMP-GATE-JEV-1 | Jev as the gate approve/revise default in gate-prompt.js (replacing the keyword regex), on when JEV_API_KEY is set (COMPOSE_GATE_JEV=0 opts out), regex fallback; value spike first on 51 real gate summaries, pre-registered bar | COMPLETE |
| 11 | COMP-GATE-DEFAULT-1 | Better offline gate approve/revise default for users without Jev: structured step signals first, then a rewritten negation-aware rule; held-out corpus and pre-registered bar before any rule is written | KILLED |
| 12 | COMP-ROUTE-JEV-1 | Spike stub: Jev as a shadow tier recommender for model routing, scored against routing-ledger acceptance outcomes; never changes the tier. Not runnable until >= 80 outcome rows across >= 2 workspaces (24 rows, 1 workspace on 2026-10-12) | PLANNED |
| — | COMP-BMAD | **BMAD Method on Compose.** Layer the BMAD-METHOD agile AI development methodology on top of Compose's lifecycle. Adds persona-tagged agents (Analyst, PM, Scrum Master, Dev, QA — reusing existing Architect/Explorer) and story-file sharding as the unit of execution. The missing piece Compose lacks: story files as a contract format between planning and execution that survive session boundaries, with per-story gates, acceptance verification, and incremental shipping. Invoked as `/compose bmad <feature>` — opt-in alongside `/compose build`. Phases 1–5 reuse existing Compose phases; Phase 6 becomes shard-into-stories; Phase 7 iterates one story at a time with TDD + QA gate per story. Stories surface in Vision Surface as child items of the parent feature, reusing the existing lifecycle contract. Inspired by https://github.com/bmad-code-org/BMAD-METHOD. | PLANNED |
| — | COMP-PROV-LINEAGE | Adopt the W3C PROV-O vocabulary for artifact lineage. VERIFIED gap: feature.json artifact entries carry only {type, path, status} (contracts/feature-json.schema.json) — no derivation edge, no upstream reference, and canonical artifacts are auto-discovered rather than registered, so there is no edge to hang staleness on at all. Borrow the vocabulary (Entity/Activity/Agent, wasDerivedFrom, wasGeneratedBy, used), not the RDF stack, so staleness becomes a reachability query and an export stays possible later. Read the spec before designing anything custom. Anchor: docs/features/COMP-PROV-LINEAGE/plan.md | COMPLETE |

---

## COMP-GSD: Autonomous Long-Run Mode — COMPLETE

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-GSD | Autonomous Long-Run Mode initiative — `/compose gsd <feature>` as a third lifecycle mode (alongside build/fix) for long autonomous runs across many context windows. Parity pass against gsd-build/gsd-2 — adopt the capabilities Compose lacks (per-task fresh context, worktree isolation, budget ceilings, stuck detection, milestone reports), reuse Compose's existing lifecycle/journal/gates as the substrate. Umbrella for COMP-GSD-1 through COMP-GSD-7. | COMPLETE |
| 2 | COMP-GSD-1 | Boundary Map artifact in blueprint phase — explicit Produces/Consumes lists at file→symbol granularity between sequential work units. Catches cross-component contract mismatches before code. Inspired by gsd-build/gsd-2; absorbs the previously-filed COMP-BOUNDARY-MAP. Independent of GSD-2..7 runtime work — ships first. | COMPLETE |
| 3 | COMP-GSD-2 | Per-task fresh-context dispatch. `/compose gsd <feature>` decomposes blueprint into tasks and dispatches each as a fresh sub-agent (Agent tool with isolated context window). Reuses Stratum's parallel_dispatch machinery from STRAT-PAR but in sequential mode by default. The load-bearing primitive that makes long autonomous runs possible. | COMPLETE |
| 4 | COMP-GSD-3 | Worktree-per-task isolation + merge-back. **COMPLETE 2026-06-04.** The core (worktree-per-task isolation, diff capture, sequential merge-to-base, teardown, conflict-detect-with-retry) shipped via the Stratum substrate GSD-2 wired (`pipelines/gsd.stratum.yaml` `execute`: `isolation: worktree` + `capture_diff: true` + `merge: sequential_apply` + `retries: 2`; worktrees at `~/.stratum/worktrees/<flow>/<task>`). The residual — (1) per-task **pre-merge** lint/build gating on each task's diff, and (2) conflict→bounce-with-context to the re-dispatched agent — shipped in **COMP-PAR-MERGE-QUEUE** (2026-06-04): `execute` now opts into `defer_advance: true` + `pre_merge_verify: $.input.pre_merge_gate` (fast lint+build per task worktree before merge; full `pnpm test` stays at `ship_gsd`), and both gate-failed and merge-conflict bounce records are injected into the re-run task's prompt (no longer blind). See COMP-PAR-MERGE-QUEUE/report.md. | COMPLETE |
| 5 | COMP-GSD-4 | Budget ceilings + stop conditions. Token + iteration + wall-clock caps per task and per feature. Wires idea_budget_ceilings (parked) as the runtime stop condition. Surfaces budget burn in cockpit OpsStrip. Hard stop with diagnostics rather than runaway. | COMPLETE |
| 6 | COMP-GSD-5 | Stuck detection. Detect repeated tool-call patterns (same file edited 3+ times with no test progress, same error reappearing, no diff after N turns) and pause the run with a structured diagnostic + resume-or-abort prompt. Reuses agent-stream telemetry — no new instrumentation. | COMPLETE |
| 7 | COMP-GSD-6 | Headless CLI + crash recovery. `compose gsd <feature> --headless` for CI/cron. State persisted to .compose/gsd/state.json (no new SQLite — extends existing journal). Auto-resume on crash with backoff. `compose gsd query` returns instant JSON snapshot (no LLM, ~50ms) for status pollers. | COMPLETE |
| 8 | COMP-GSD-7 | Milestone report generator. Auto-generated self-contained HTML report per completed GSD feature: per-task summary (status/attempts/files/elapsed), budget actuals vs caps, snapshot-derived run timeline, inline per-task diffs. Writes to docs/gsd-reports/<feature>.html (auto-discovered by the cockpit DocsView; no server change). Auto on completion + `compose gsd report <feature>` CLI. | COMPLETE |
| 9 | COMP-GSD-6-WATCHDOG | Headless supervisor watchdog: detect a HUNG gsd child (state.json heartbeat stale past gsd.headless.heartbeatStaleMs while its pid is still alive) and kill+resume it. v1 supervisor only reacts to child exit; deriveRunStatus already returns heartbeatStale advisory. Adds a watch poll that races child-exit, a SIGTERM->grace->SIGKILL killChild, and an autoResume.hung policy. | COMPLETE |
| 10 | COMP-GSD-7-EVENTLOG | Append-only GSD run-event log (.compose/gsd/<f>/events.jsonl) written at gsd lifecycle points (run_started, phase, task_completed, paused, resumed, completed, failed). Replaces the milestone report's snapshot-derived timeline (COMP-GSD-7 v1) with a real event stream. Fresh run truncates; resume appends (multi-session history). | COMPLETE |

---

## COMP-PARITY: UI↔CLI Parity — PLANNED

Close the asymmetries between the cockpit and the `compose` CLI documented in `docs/ui-cli-parity.md`.
Each surface should drive a feature/bug through its full lifecycle. Reuses existing server endpoints
and pipeline machinery — no new lifecycle model. COMP-PARITY-1 ships first (unblocks headless/CI).

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-PARITY | UI↔CLI Parity initiative — close the asymmetries between the cockpit and the `compose` CLI documented in docs/ui-cli-parity.md. Each surface should be able to drive a feature/bug through its full lifecycle; today gate resolution is UI-only (blocks headless/CI) and the fix/new lifecycles are CLI-only (invisible to UI-first devs). Reuses existing server endpoints and pipeline machinery as the substrate — no new lifecycle model. Umbrella for COMP-PARITY-1 through COMP-PARITY-6. | COMPLETE |
| 2 | COMP-PARITY-1 | CLI gate resolution. `compose gate list` (pending gates + artifact assessment) and `compose gate resolve <id> --approve\|--revise [--comment]\|--kill --reason`. Wraps the existing POST /api/vision/gates/{id}/resolve endpoint. Highest-impact gap: today a headless or CI-driven build cannot clear a gate, making the cockpit a hard dependency for any gated pipeline. Ships first; unblocks autonomous/CI runs. | COMPLETE |
| 3 | COMP-PARITY-2 | UI launchers for the fix and new lifecycles. Cockpit entry points to start `compose fix <bug>` and `compose new "<intent>"` (and resume an aborted fix). The Pipeline tab already renders these stratum flows once running — this adds the missing launch/resume controls so UI-first devs aren't forced to the terminal for the two richest lifecycles. Reuses POST /api/build/start-style dispatch. | COMPLETE |
| 4 | COMP-PARITY-3 | Cockpit environment-health panel surfacing `compose doctor` (dep/version drift) and `compose hooks status` (stale/foreign/missing git hooks). Silent hook and version drift currently causes mystery build failures with zero UI signal. Read-only panel backed by a thin /api/health endpoint wrapping the existing doctor/hooks-status logic. | COMPLETE |
| 5 | COMP-PARITY-4 | Loop create/resolve verbs in the UI. The attention queue already displays open loops but offers no create/resolve action — loop hygiene is terminal-only. Add create/resolve controls wired to the existing POST /api/vision/items/{id}/loops and .../loops/{loopId}/resolve endpoints the CLI already uses. | COMPLETE |
| 6 | COMP-PARITY-5 | Reconcile completion vs. status across surfaces. The UI's free item status dropdown (PATCH vision item) can silently diverge from the CLI's commit-SHA-bound `record-completion` (feature.json completions[]). Surface the recorded completion (commit SHA + tests-pass) next to the status control and either gate UI status changes behind a binding or flag the divergence. Closes the highest-risk consistency hole between vision-state.json and feature.json. **Reduced to a UI view by COMP-MCP-ENFORCE (2026-06-04 reconciliation):** the enforcement half (gate UI status changes behind a binding) shipped via the guard verdict-gate + evidence-bound completion (Slice 3) + opt-in loopback REST auth on vision mutations (Slice 4A); the only remaining scope is the UI view — surfacing the recorded completion (commit SHA + tests-pass) next to the status control — so this stays PLANNED at reduced scope. | COMPLETE |
| 7 | COMP-PARITY-6 | `compose validate` findings panel in the cockpit. Verification (validate, qa-scope, roadmap check) is entirely terminal-only today, invisible to UI-first review. Render validate findings (feature/project scope, severity) in a cockpit panel backed by a /api/validate endpoint wrapping the existing validateFeature/validateProject logic. | COMPLETE |
| 8 | COMP-PARITY-7 | State-sync reconciliation — single source of truth across feature.json, ROADMAP.md, and data/vision-state.json. Three concrete sync gaps: (1) divergent ROADMAP write paths — lib/feature-writer.js regenerates via writeRoadmap() from canonical feature.json while bin/compose.js:~1008 appends a `## Features` block, producing the live triplicate `## Features — PARTIAL` section in ROADMAP.md; (2) one-way vision sync — server/feature-scan.js imports feature.json into vision items but UI edits (status/phase/confidence via ItemDetailPanel PATCH) write vision-state.json only and never propagate back to canonical feature.json/ROADMAP; (3) `compose roadmap check`/`migrate` exist solely to detect/repair this drift. Route all roadmap writes through writeRoadmap() (kill the append path), de-duplicate existing ROADMAP sections, and make UI item mutations write through to feature.json so the canonical store stays authoritative. Substrate for COMP-PARITY-5. **SUPERSEDED by COMP-MCP-ENFORCE (2026-06-04 reconciliation):** Slice 2 (lifecycle-as-truth — `phaseToStatus`/`projectFeatureStatus`, roadmap STATUS projected from phase) closed the one-way-sync gap and routed roadmap writes through the canonical store; the absorbing umbrella shipped 2026-06-02 but this row was never restatused. | SUPERSEDED |
| 9 | COMP-MCP-ENFORCE | Mechanical enforcement of lifecycle/gate guarantees by consuming stratum STRAT-GUARD. **Slices 1–4 SHIPPED + enabled (2026-06-02):** Slice 1 — advance/skip/complete/kill verdict-gated by STRAT-GUARD (fail-closed, server-read evidence, tamper-evident ledger); `server/lifecycle-guard.js` owns the phase graph (single source of truth). Slice 2 — lifecycle-as-truth: roadmap STATUS projected from phase (`phaseToStatus`/`projectFeatureStatus`), closing COMP-PARITY-7's one-way-sync gap. Slice 3 — `force` replaced by `stratum_guard_override` + evidence-bound completion (real commit/test attestation). Slice 4 Part A — opt-in loopback REST auth (`capabilities.guardAuth`, default OFF, fail-closed) on vision mutations; Part B — phase-scoped MCP tool capabilities (profile × phase CallTool gate) shipped as COMP-MCP-ENFORCE-1. `capabilities.guard` now enabled in `.compose/compose.json`; guard-OFF byte-identical to before. Commits b6bb4d6(S1)/a9212e0(S2)/0ccceb7(S3)/136f0db(S4A)/ea02d85(enable)/f7be0dd(S4B) on `main`. Absorbs COMP-PARITY-7 + COMP-DEBUG-1; reduces COMP-PARITY-5 to a UI view. | COMPLETE |
| 10 | COMP-MCP-ENFORCE-1 | Phase-scoped MCP tool capabilities — an implement-phase context should not even HAVE approve_gate/set_feature_status in its toolset (unrepresentable beats forbidden). Filter the compose MCP ListTools response by the session's current lifecycle phase. Needs the stdio MCP server to track per-session phase (the architectural gap); agent-capability profiles in server/agent-templates.js are the substrate. Was COMP-DEBUG-1. | COMPLETE |
| 11 | COMP-PARITY-3-1 | Actionable remediation from the environment-health panel: guarded one-click fixes for the read-only drift signals — install a missing dep, run `compose update` when behind, and re-run `compose hooks install` to repair stale/missing hooks (overwriting a foreign hook stays confirm-gated). Reuses existing CLI/endpoint machinery and the same remote-auth posture as COMP-PARITY-3's read endpoint; no new lifecycle. Surfaced by COMP-PARITY-3 (shipped read-only by design). | COMPLETE |
| 11 | COMP-PARITY-8 | UI launchers for build-all and gsd. The cockpit can start a single build but has no trigger for `compose build --all` (build every PLANNED feature) or `compose gsd <CODE>` (per-task fresh-context dispatch); both are CLI/headless-only. Add cockpit controls reusing the existing build-start dispatch so a UI-first user can run a roadmap-wide or GSD build. | COMPLETE |
| 12 | COMP-PARITY-3-2 | Mobile-surface environment-health indicator. COMP-PARITY-3 added the health dot to the desktop cockpit header only; the mobile PWA (`src/mobile/`) is a separate surface and got no signal. Add a lightweight health indicator to the mobile shell consuming the same `GET /api/environment-health` endpoint (read-only). Surfaced by COMP-PARITY-3 (mobile was an explicit non-goal). | COMPLETE |
| 12 | COMP-PARITY-9 | UI feature scaffolding. No cockpit affordance scaffolds a feature folder (equivalent of `compose feature <CODE>`); the only UI path is ideabox promote (COMP-IDEABOX-6), which requires an existing idea as the entry point. Add a New Feature dialog that scaffolds docs/features/<CODE> plus feature.json plus the ROADMAP row directly from the cockpit. | COMPLETE |
| 13 | COMP-PARITY-10 | qa-scope cockpit panel. `compose qa-scope <CODE>` (changed files to affected routes) is terminal-only; COMP-QA shipped the diff-to-route mapper as a build-phase step but there is no standalone cockpit view. Surface affected-route analysis in the cockpit backed by the existing qa-scoping logic so UI-first review can see what a change touches. | COMPLETE |
| 14 | COMP-COMPLETION-GATE | **Route completions through the lifecycle guard.** Audit finding: the guard had never guarded a real feature — 321 managed features, 31 registered guard resources, ZERO overlap (all 31 are leaked test fixtures), 230 COMPLETE features none of which passed a guarded transition. `COMP-MCP-ENFORCE/report.md:8,52` claims "no caller can effect an unverified transition"; that has always been false (AC-14, still outstanding). Cause: the writers that actually complete features never call a guarded transition at all — registration was always possible (`guardedTransition` registers lazily), it simply never happened. Design rev 6 after five Codex rounds (8→8→7→7→7 findings, flat — the pre-registered stopping criterion fired, so the work was sliced instead of reviewed harder). Slice 1 SHIPPED @753ed47: `lib/completion-gate.js` gates `record_completion` (MCP + CLI) — evidence verification, write-ahead intent, guarded transition; `roadmap add --status COMPLETE` refused; `--tests-pass` default removed (BREAKING). Slice 2 SHIPPED @4625b2b: the build runner. Exactly one completion, at terminalization, AFTER the health gate — previously the terminal block wrote COMPLETE before the health gate that can fail the build, and ship had already written a second record. Tests hoisted above the non-git branch (which returned before running them and hard-coded tests_pass:true); `deriveTestsAttested` tri-state; accumulator v1→v2 with `tests_attested`/`evidence_root`. Slice 3 SHIPPED 2026-08-30: the gate owns the §2.3a write sequence (record → status via `persistFeatureRaw` → ROADMAP → vision → events; projection failures reported `partial:true`); `setFeatureStatus` refuses COMPLETE unconditionally; `recordCompletion` delegates its completing path to the gate (`COMPLETION_REFUSED`, nothing written); `server/completion-projection.js` is the self-verifying predicate (§2.3b) with four transports (REST endpoint, in-process `applyVerifiedProjection` for cockpit + reconciler, `VisionWriter.completeItem` direct, startup seeding) and three tiers stamped as `completion_projection.verified_by` (guarded / canonical-status-only / document-derived; only `not_found` means legacy, everything else fails closed); refusals on paths 5/7/8/14 keyed on MANAGED build items (bound + build + feature.json exists — the `compose new` kickoff item and fix/plan items keep their paths); cockpit `/lifecycle/complete` goes through the gate; `roadmap migrate` exemption named + logged on both branches (AC-17); AC-19 two-sided allowlist scan test; AC-14 report correction. Correct sentence now: build-mode completions of managed features are evidence-checked, ledgered and single-doored — NOT lifecycle-enforced. Deferred: paths 9 (GitHub half)/15 → COMP-COMPLETION-GATE-REMOTE; fix/plan modes → COMP-COMPLETION-GATE-MODES. | COMPLETE |
| 15 | COMP-GUARD-CLAIM-1 | **Correct COMP-MCP-ENFORCE's false guard-coverage claim (COMP-COMPLETION-GATE AC-14).** `docs/features/COMP-MCP-ENFORCE/report.md:8` states "No caller — skill, human cockpit, or rogue MCP/REST client — can effect a transition the guard refuses", and the Slice 3 section repeats it. This has never been true: the COMP-COMPLETION-GATE audit measured 321 managed features against 31 registered guard resources with ZERO overlap (all 31 leaked test fixtures), and 230 COMPLETE features none of which passed a guarded transition. The report describes the MCP boundary it genuinely closed and then generalises that to ALL callers — the CLI and build runner ran in-process, never called a guarded transition, and were never covered. Replace the absolute claim with what was actually delivered (the MCP/REST boundary), state the measured coverage, and forward-reference COMP-COMPLETION-GATE for the paths that remained open. Doc-only, no code. Scope note: state slice-1+2 reality only — after those slices `setFeatureStatus`, the vision PATCH endpoint, stratum-sync and direct `updateItemStatus` are STILL unguarded, so the correction must not swap one overclaim for a smaller one. | COMPLETE |
| 16 | COMP-COMPLETION-GATE-1 | record_completion ledgers the guard transition before the writer rejects a short commit_sha, leaving an unrecoverable intent; validate the full-SHA rule before the guard. | COMPLETE |

---

## Features — PARTIAL

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| — | COMP-BUILD-SPLIT-1 | Split lib/build.js (7845 lines) into cohesive modules so the build orchestrator fits in an agent context window and concurrent briefs can touch disjoint files | PLANNED |
| — | COMP-CLI-HONEST-EXIT-1 | Four standalone CLI commands exit 0 while doing less with no error-level signal (COMP-HOST-PORTABILITY-1 host C SD01-04): roadmap prints nothing for a populated roadmap; experiment reports complete with nCompleted 0/1; remote status omits server health when COMPOSE_API_TOKEN is unset; migrate-anon --non-interactive changes nothing and returns 0. Each must render its result or report the incomplete state distinctly (message + exit code). Gap G7. | COMPLETE |
| — | COMP-CODEX-PROVIDER-1 | Compose has no first-class Codex lifecycle provider path: COMP-HOST-PORTABILITY-1 measured BOTH lifecycle hosts spawning only Claude via @anthropic-ai/claude-agent-sdk (lib/local-claude-connector.js), with Codex present only as the OUTER driver on host B, never as an implementation child. There is no lib/local-codex-connector.js; existing Stratum Codex support alone is insufficient, and COMP-CODEX-IMPL (COMPLETE) flips build-step agents in a spec variant rather than supplying a Compose-side provider. Implement or choose a first-class Compose Codex connector, route every phase, repair, gate and review through it, and supply host-neutral prompts and real install targets (Codex currently shares Claude skill paths; custom agents and plugin management stay Claude-oriented). Sized L and BLOCKS a genuinely Codex-executed lifecycle. Prerequisites G1-G4 (gate addressing, failed-phase resume, review prompt size and bounded provider recovery, authoritative lifecycle state bridge) are all M, all BLOCKS-level, and all still unfiled. Acceptance is the report's pilot test: design through ship, real Codex dispatch evidence per required phase, gates controlled without a web UI, verification and dependencies preserved, and resume from a deliberately failed review with recorded cost and provenance. Gap G5. | PLANNED |
| — | COMP-EXPLORER-EVIDENCE-1 | The design phase prompt requires 2-3 explorer subagents but the accepted design ran one or none on both hosts (COMP-HOST-PORTABILITY-1 SD05) with no cardinality check or warning. Specify the required exploration evidence in the PhaseResult, validate it before accepting the phase, and make the subagent dispatch host-portable instead of Claude Agent/subagent_type semantics. Gap G10. | COMPLETE |
| — | COMP-FABLE-CALIBRATE | Receipt-calibrated task estimation for Fable-led teams. COMP-FABLE-ASTRA has Fable assign a tier per task (critical / standard / fast) from its own judgment. Close the loop: after each wave compare every task's planned tier with its receipt (STRAT-USAGE-SPLIT token split, cost, retries, review findings against that task), record the miss, and feed a compact calibration table into Fable's planning prompt for the next wave and the next run. Consumer of STRAT-LEARN-COST; the E3 complexity-triage idea in the ideabox is the shape. Depends on COMP-FABLE-ASTRA shipping. COMP-TEAMS: Agent Team Presets M medium KILLED 2026-09-11: superseded by COMP-MODEL-ROUTE (receipt join lands in slice S1b, the planning-prompt calibration table in slice S2 behind `calibration_feedback`). See docs/features/COMP-FABLE-CALIBRATE/killed.md | KILLED |
| — | COMP-GATE-HEADLESS-1 | A gate delegated to the web UI has no headless resolution path and no application timeout: COMP-HOST-PORTABILITY-1 host C waited after 'Gate delegated to web UI. Waiting for resolution...' until an operator killed it, while gate queries returned 'HTTP 400: Unknown workspaceId: proj' because that server could not resolve the scratch workspace ('forever' means no built-in termination was observed, not an infinite-duration measurement). Host B resolved the same gate externally through Stratum, after which the foreground Compose runner tried to resolve an already-resolved gate and failed loudly. Every headless or external gate client is affected. Needs stable workspace, run and gate IDs, an explicit headless resolution path, a single wake-and-reconcile step, and a visible failure when the UI is unavailable instead of an unbounded wait. Sized M and BLOCKS. Gap G1. Workspace-aware delegation and poll deadline: 47b657b4; headless answer path: COMP-NOTIFY-GATES-1. | PARTIAL |
| — | COMP-HOST-PORTABILITY-1 | Host portability audit across three hosts (Claude Code baseline, Codex CLI host, standalone compose CLI). Classify every CLI command as works/degrades-loudly/degrades-silently/fails per host; inventory Claude-coupling and silent fallbacks with file:line; verdict on whether the Stratum connector layer is genuinely host-agnostic; ranked gap list. Audit only, no porting. | COMPLETE |
| — | COMP-LIFECYCLE-BRIDGE-1 | Two lifecycle state planes disagree, so a host cannot discover or control its own running build: COMP-HOST-PORTABILITY-1 host B saw the Compose tracker return count:0 gates and 'Item not found: HOSTB-HELLO' during a LIVE design_gate, while Stratum flow poll and audit exposed the real active flow (SD06). Process-local workspace selection succeeded without making session binding usable. An outer driver can connect both MCP servers and still not rely on Compose to find its own CLI lifecycle. This is SD06 plus the loud bind, reconciliation and recovery failures, and is NOT a claim that every tracker tool fails. Establish one source of truth, or a run-ID bridge, across tracker, flow, session and active-build state. Sized M and BLOCKS reliable host control. Gap G4. | PLANNED |
| — | COMP-OUTCOME-ENUM-1 | Agents return outcome success/done/approved/pass where the PhaseResult contract allows only complete\|skipped\|failed, forcing a full extra dispatch per occurrence (measured on host B and host C in COMP-HOST-PORTABILITY-1; 23 occurrences across stratum+compose via learn harvest). Decide: fix the step instructions/schema vocabulary, or normalize equivalent completion words before the costly retry. Check the steps first; do not loosen the contract blind. Gap G6. | COMPLETE |
| — | COMP-PROMPT-SECRETS-1 | Scan and redact assembled prompt bytes for credentials before any provider dispatch. lib/step-prompt.js concatenates every docs/context/*.md in full into the prompt and ships it to a paid provider; nothing in compose scans or redacts prompt CONTENT (stratum scrubs env vars only, ts/src/connectors/base.ts:16). A credential in any context doc silently leaves the machine. Needs a pre-dispatch scan of the final assembled bytes, redaction with a visible marker, and a loud local failure rather than a silent send. Sized S. | PLANNED |
| — | COMP-RESUME-CHECKPOINT-1 | Checkpoint the build flow at the post-merge pre-triage boundary so a failed review can be recovered by revert without losing completed implementation work | PLANNED |
| — | COMP-RESUME-FAILED-PHASE-1 | Terminal review failure strands completed implementation work with no recovery path: COMP-HOST-PORTABILITY-1 host B lost a 18m51s, 208080-token, $14.04 flow at review and could not resume it by any measured route. Compose MCP resume failed; CLI --resume exited 1 with 'Nothing to resume'; stratum_resume completed at the Stratum layer but did not restore Compose resumability, so the Stratum call itself did not fail; --fresh restarted from design rather than review. Earlier post-gate CLI resume DID work, so this is specific to a terminal failed phase and is NOT covered by COMP-RESUME or COMP-BUILD-RESUME (both COMPLETE, both about crash and environment resume). Preserve the failed cursor and phase history and reconcile Compose against Stratum resume rather than forcing a fresh design. Sized M and BLOCKS recovery. Gap G2. | PLANNED |
| — | COMP-REVIEW-BUDGET-1 | Review lenses send unbounded prompts and treat a bounded provider rate limit as terminal: COMP-HOST-PORTABILITY-1 host B selected three Claude lenses (claude-sonnet-5); two failed with 'Prompt is too long', their automatic retries then failed with a visible provider rate-limit error, and because the fanout is require:all the whole review failed loudly and terminated the first lifecycle flow after $14.04 of completed work. The third diff-quality lens returned normally, so this is a prompt-size and retry-policy defect, not a lens defect. Every review using the require:all path is affected. Budget lens context against a real prompt ceiling, and handle a bounded provider retry with resumable state instead of assuming the rate limit is permanent. Loud, not silent. Sized M and BLOCKS the measured host B run. Gap G3. | PLANNED |
| — | COMP-REVIEW-BUDGET-2 | COMP-REVIEW-BUDGET-1 wired its prompt budget to consumer review items only (lib/build.js:1923-1928, gated on reviewOpts.reviewMode); ordinary review and build steps (lib/build.js:5350-5372) pass no promptBudget, so the unbudgeted-prompt failure that feature was filed to prevent can still kill a run on the more common path. Pass a budget at the ordinary dispatch site with an ambient-free requiredPrompt built the same way the consumer path builds it. Sized S. | PLANNED |
| — | COMP-ROADMAP-ARCHIVE-GH | Two-document transactional publication for the GitHub tracker provider. COMP-ROADMAP-ARCHIVE v1 is local-provider only: GitHubProvider regenerates and publishes one roadmap document with a Contents API SHA check, and two independent Contents writes cannot claim atomicity. Publish the active/archive document set as one Git tree and one commit with a guarded ref update and conflict retry; an issue status transition may already be committed when publication fails, so report and repair that projection without repeating the transition. Provider parity for archival is complete only when this ships. Features M medium | PLANNED |
| — | COMP-ROADMAP-ARCHIVE-LINKS | Incoming-link rewriting across registered consumer roots after archival. COMP-ROADMAP-ARCHIVE v1 rewrites links inside the two roadmap documents and leaves redirect anchors for everyone else. Extend relocation to explicitly registered consumer roots (feature folders, docs, journal) using the relocation map, confined to configured roots, excluding generated and vendor trees, never sweeping other repositories or external issue bodies. Features S low | PLANNED |
| — | COMP-ROADMAP-ARCHIVE-NARRATIVE | Automatic row moves for narrative-owned roadmaps. COMP-ROADMAP-ARCHIVE v1 leaves narrative-owned workspaces (forge-top) to the manual split because the narrative guard exists so no writer edits hand-authored prose. Design identity-based, lossless row and owned-note moves against explicit narrative status tokens, with an ambiguous identity blocking the move with an actionable diagnostic and the existing regeneration guard untouched. Fixture: the forge-top ROADMAP.md / ROADMAP-ARCHIVE.md split of 2026-09-09. Features M medium | PLANNED |
| — | COMP-SUPERVISOR-OWNER-1 | compose start SIGTERMs whatever supervisor the machine-wide PID file names (server/supervisor.js:80-93 killExistingSupervisor) before binding :4001, so starting the app from any project replaces another project's running server. Took down the owner's server during COMP-HOST-PORTABILITY-1. Verify ownership (same target project) and require explicit takeover, or scope supervisor identity per project. Gap G8. | COMPLETE |
| — | COMP-VERIFY-POLICY-1 | Build triage silently downgrades a feature's requested verification: feature.json needs_verification true became false at runtime and Stratum recorded the step skipped with no warning (COMP-HOST-PORTABILITY-1 SD08, host B). Preserve explicit feature requirements, or require a visible recorded override before skipping verification. Gap G9. | COMPLETE |
| 290 | COMP-BUILD-QUICK | Build-mode Quick path (`/compose build --quick`) — symmetric to the existing `/compose fix --quick`. Collapses the 10-phase build lifecycle to design → implement → ship (single gate) for small-but-real additive work, so a one-flag-plus-test change stops paying full-lifecycle tax. Enforcement (TDD, verification-before-completion, review loop) preserved; only phase ceremony shrinks. Explicitly does NOT adopt OpenSpec's no-gates model. Promoted from ideabox IDEA-18; scoped carve-out of IDEA-15. | COMPLETE |
| 291 | COMP-CLI-GLOBAL-FLAGS | Pre-subcommand flag parser to enable compose --workspace=X build syntax | COMPLETE |
| 292 | COMP-MOBILE | Mobile PWA at /m route — fully functional companion to the desktop cockpit. Phone-first; tablet inherits. 5 phases: shell, roadmap, ideabox, agents, builds. Remote transport (auth + tunnel) deferred to COMP-MOBILE-REMOTE. | COMPLETE |
| 293 | COMP-MOBILE-REMOTE | Remote-reachable transport for COMP-MOBILE: 0.0.0.0 binding (opt-in), short-lived JWT access tokens with refresh, QR + URL + cockpit pairing modal, BYO tunnel (Tailscale/Cloudflare/ngrok). Server-side auth and pairing UI; tunnel layer left to user. | COMPLETE |
| 294 | COMP-WORKSPACE-HTTP | Foundation for HTTP workspace track: Express middleware reading X-Compose-Workspace-Id, GET /api/workspace bootstrap, Vite frontend context provider. Behavior-preserving substrate for COMP-WORKSPACE-{VISION,SESSIONS,AGENT-SVR,FILES}. | COMPLETE |
| 295 | COMP-WORKSPACE-ID | Workspace identity detection (parent vs child) across CLI, MCP, and hooks | COMPLETE |
| 296 | COMP-WORKSPACE-RESUME | Persist MCP workspace binding across restarts via CLAUDE_SESSION_ID env (when injected) | PLANNED |
| 297 | COMP-WORKSPACE-WATCHERS | Runtime workspace rebinding for long-lived watchers (file-watcher, cc-session-watcher) | PLANNED |
| 298 | COMP-ROADMAP-SHARD | Decompose oversized ROADMAP.md files into smaller shard files an LLM can process. A single ROADMAP grows unbounded — SmartMemory's is ~662KB, past LLM context limits (compose's own is ~172KB and climbing). Split a roadmap into multiple files (active + archived/COMPLETE shards, or per-phase shards) fronted by a slim index that links them. Parser, generator, deterministic roundtrip (fixed-point + losslessness), `compose validate`, `get_roadmap` MCP read, and roadmap-graph must keep working across shards (read = concatenate-by-index; write = route a row to its owning shard). Idempotent, opt-in (threshold-triggered or explicit `compose roadmap shard`), byte-identical when single-file. Generic across all compose-using projects. Trigger: SmartMemory ROADMAP at 650KB+ too large to process (2026-06-17). Boundary decided 2026-09-09: the active/archived shard shape is superseded by COMP-ROADMAP-ARCHIVE; this feature retains size-triggered and per-phase splitting, layered on the document-set loader ARCHIVE introduces. | PLANNED |
| 299 | COMP-BUILD-QUICK-1 | Exempt `--quick`-built features from the MISSING_COMPLETION_REPORT validator warning. The quick lifecycle omits the report phase by design, so every quick-built COMPLETE feature would otherwise trip the report-completion check. Ship stamps `built_via:'build-quick'` onto feature.json (via recordCompletion, before the status flip) and feature-validator skips the finding for marked features. Only the report check is exempted — a journal entry is still owed. Follow-up to COMP-BUILD-QUICK. | COMPLETE |
| 300 | STRAT-HERMES-CONNECTOR | Add a Nous Hermes Agent backend to Stratum so compose pipelines can dispatch steps to Hermes (e.g. `agent: hermes`) the way they already do `claude`/`codex`. New `HermesConnector(AgentConnector)` in stratum-mcp/src/stratum_mcp/connectors/ modeled on the existing opencode.py template (spawn-and-translate): drives Hermes headlessly via `hermes -z "<prompt>"` (one-shot, final-text-out), scrubs Nous/Hermes key vars into SENSITIVE_ENV_VARS, implements interrupt() (SIGTERM→SIGKILL). Tier A = text-return (usable as a Codex-style reviewer immediately, and as an executor without live tool narration); Tier B = streaming per-tool envelope events for full cockpit narration, GATED on an unverified Hermes structured-event-stream capability (hermes chat -q gives transcript but JSON event stream unconfirmed). DEPENDS ON T2-F5-OPENCODE-DISPATCH: the connector factory currently hard-restricts to {claude, codex} and raises ValueError for any other type, so the multi-connector dispatch path must be finished first (opencode connector exists but is likewise gated). Compose-side follow-on (small): allow agent:hermes in stratum_agent_run type-validation + pipelines; tier→model mapping (model-tiers.js is Claude-centric) and caps profiles need a hermes branch. Connectors are owned by Stratum (stratum-mcp); tracked here in compose's unified roadmap alongside STRAT-PAR/REV/GUARD. | PLANNED |
| 301 | COMP-CODEX-IMPL | Let Codex be the implementation agent (instead of all-Opus), keeping cross-model review. Codex is already a dispatchable backend, so a `build-codex.stratum.yaml` variant (or `--agent codex` flag, mirroring `--quick`) flips implementation steps to `agent: codex`. Must pair Codex-implements with **Claude**-reviews (not codex reviewing its own work). Frictions: role-aware fix-routing (build.js:3124 codex→claude swap would hijack codex fixes), codex Seatbelt vs the execute step's worktree isolation (spike — start non-parallel), Claude-centric caps/tool enforcement, tier→model mapping. All compose-side; no Stratum work. | COMPLETE |
| 302 | STRAT-AGENT-INTERP | Make Stratum's per-step `agent:` field interpolatable so a flow can select its executor at runtime. Today `Step.agent` is a literal string emitted verbatim by the executor (spec.py:102); `inputs` are rendered (`$.input.*` / `$.steps.*.output.*`) but the agent field is not. Resolve the agent field through the same resolver as inputs before `make_agent_connector`, so `agent: "$.input.executor"` or `agent: "$.steps.route.output.agent"` (a router/triage step emitting the agent for a later step) works. Stays in the data plane: the resolved value comes from recorded flow state, so audit/resume/result-cache replay identically — no control-plane hook, no non-deterministic external actor in the executor loop. Backward-compatible: literal agent strings (no `$.`) behave exactly as today; a resolved value must validate to a known agent type or the step errors before dispatch. Enables spec-controlled dynamic executor selection (e.g. claude vs codex per task) — the data-plane alternative to a mid-flow orchestrator override, and a natural enabler for COMP-CODEX-IMPL. Owner: Stratum (stratum-mcp executor/IR); compose consumes transparently since build.js already honors response.agent. **Correction 2026-09-09:** this shipped in the Python engine (stratum 4651933, spec.py/executor.py) and was retired with it at the TS cutover of 2026-07-18; the TS IR declares `agent: z.enum(["claude","codex"])` (ts/src/ir/schema.ts:41,65), so no interpolation exists today. Status left COMPLETE as history; the TS successor is STRAT-AGENT-INTERP-TS (stratum). | COMPLETE |
| 303 | COMP-BUILD-RESUME | Explicit `compose build --resume` / `--fresh` flags + crash-gap fix. Build already implicitly auto-resumes off active-build.json, but resume is non-deterministic and the main loop try (build.js:1006) has no catch — a mid-build crash leaves active-build.json stuck at status:'running' with no terminal record, blocking clean recovery. Add: (1) a pure decideBuildStart({active,opts,pidAlive,flowTerminal,sameMode}) helper returning resume\|fresh\|refuse\|error, table-tested; (2) CLI --resume (explicit, errors if nothing resumable) and --fresh (force clean restart, still refuses a live build) mirroring the compose fix/plan resume wiring; (3) a catch that terminalizes a thrown build to status:'failed'+failureReason (flowId preserved), feature.json->PLANNED, build-history append — so crashed builds are uniformly auto-resumable. Reuses the existing opts.resumeFlowId path + startFresh; no new resume mechanics. Single-feature build only (not GSD/checkpoint/--all). Codex-implemented, Claude-reviewed. | COMPLETE |
| 304 | COMP-ROADMAP-ARCHIVE | Automatic roadmap archival during normal feature processing (generated-mode workspaces, local provider, v1). One shared projection service replaces the three renderRoadmap() call sites so completion (live and backfill), park/kill/supersede and reactivation move rows between ROADMAP.md and ROADMAP-ARCHIVE.md with stable anchors, redirect anchors, archive-first recoverable writes and archive-aware reads/validation. No new status: PARKED plus the recorded reason covers deferral. Supersedes COMP-ROADMAP-SHARD's active/archived shape; GitHub two-document publish, narrative-owned automation and cross-root link rewriting are filed follow-ups. [Design](docs/features/COMP-ROADMAP-ARCHIVE/design.md) · [Plan](docs/features/COMP-ROADMAP-ARCHIVE/plan.md) · [Blueprint](docs/features/COMP-ROADMAP-ARCHIVE/blueprint.md). Blueprint verified 2026-09-09 (72 corrections, 3 Codex rounds); implementation has not started. | PLANNED |
| 305 | COMP-AGENT-DEVIN-1 | Compose accepts devin as a third agent where explicitly named (implementer/reviewer/steps/profiles): one derived provider list, swe-2 medium/high/max tiers, sandbox forwarded to devin, a reported $0 treated as a known cost, fixed reviewer fallback; routing ladders, defaults and UI unchanged. Follow-up of stratum STRAT-AGENT-DEVIN-1. | COMPLETE |

---

## Phase 6: MCP Writers — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-ROADMAP-RT | Harden deterministic roadmap roundtripping: prove gen↔parse fixed-point + losslessness, write-time auto-canonicalize-or-block guard, unified feature-code parsing, and hierarchy/drift validation findings. | COMPLETE |
| 2 | COMP-ROADMAP-XREF-SYNC | Reconcile external cross-references (GitHub/Jira/Linear issues) against their targets — turn read-only XREF_DRIFT warnings into verifiable sync. v1 PULL shipped: `compose roadmap xref-sync [--dry-run]` reconciles feature.json external links' expect= to live target state (github/local), never writing external. External-write (push) deferred to a separate ticket. | COMPLETE |
| 3 | COMP-ROADMAP-RT-GENFIX | Generator/parser roundtrip defects surfaced by checkRoundtrip (BLOCKS the full feature.json migration of ~169 historical compose rows): (1) parser SKIP_STATUSES phase-override rewrites sub-item rows, losing mixed item statuses under a rolled-up COMPLETE/PARKED phase; (2) malformed feature codes (e.g. lowercase) cause row duplication + non-convergence; (3) parser accumulates consecutive ### milestone headings into the phaseId ('Phase > M1 > M2 > ...') instead of resetting to the parent ## phase, producing false phase LOSSLESS_CHANGED on milestone-nested rows; (4) generator does not converge on strikethrough/renumbered rows (e.g. ~~COMP-TEAMS~~), breaking the fixed point; (5) unescaped pipes in a description cell (e.g. COMP-PARITY-1 '--approve\|--revise\|--kill') mis-split the markdown table so the parser reads a description fragment as the status. All pre-existing gen/parse defects, not roadmap drift. | COMPLETE |
| 4 | COMP-ROADMAP-XREF-PUSH | External-write counterpart to COMP-ROADMAP-XREF-SYNC's Pull: write GitHub trackers to match the local `expect=` declared intent. Dry-run by default, per-ref `push:true` opt-in, `--apply` to mutate, degrade-skip on offline/no-token/404. github provider only in v1. | COMPLETE |
| 5 | COMP-ROADMAP-XREF-PUSH-2 | Deferred extensions to COMP-ROADMAP-XREF-PUSH: (1) roadmap_xref_push MCP tool, (2) local-provider push (delegates to the sibling repo's own setFeatureStatus → respects its transition policy/lifecycle guard/ROADMAP regen, degrade-skip on rejection), (3) additive relabel via expect_labels (add missing labels, never remove). Same dry-run-default + push:true opt-in + degrade-never-write posture. | COMPLETE |
| 6 | COMP-ROADMAP-SILENT | No-op operations must fail loudly. A roadmap operation that matches nothing currently reports success, so a caller cannot distinguish 'applied' from 'affected nothing' — this is why SmartMemory's migration ticket sat mis-scoped from 2026-06-19 until 2026-09-11. Three instances found in one afternoon: (a) `roadmap_graph_check` returned matches:false plus 'stale … run compose roadmap graph' when the truth was that canon is 3% populated (19 feature.json across 642 folders, 0 deps.yaml) and regenerating would replace a 2,779-line 370-node hand-maintained graph with a 4-node 0-edge one — staleness and not-populated are different facts and it cannot tell them apart. (b) server/feature-scan.js:186-192 asserts the vision store 'is a managed projection of feature.json, not a thing that drifts from it (COMP-ROADMAP-GRAPH-2)', yet .compose/data/vision-state.json holds 644 features and 130 status conflicts with ROADMAP.md across 515 overlapping features, with records self-contradicting internally (for example status:complete, phase:verification, lifecycle.currentPhase:explore_design) — nothing detected it. (c) `migrateRoadmap` wrote 0 files and exited 0 (see COMP-ROADMAP-PROSE-READ). Precedent to follow: protectResidue() (lib/roadmap-residue.js:261) turns silent loss into a one-command fix. Source of record: /Users/me/work/SmartMemory/smart-memory-docs/docs/features/ROADMAP-MIGRATE-1/design.md. | PLANNED |
| 7 | COMP-TRACKER-FORGEJO | Extend COMP-ROADMAP-XREF-PUSH to Forgejo: transport (forgejo-api.js), read-time lifecycle→issue-state derivation (derive_expect), 4-surface provider registration, and a promotion command (issue → feature.json with acceptance write-back). Design/blueprint/plan done (5 Codex review rounds); implementation starting. | COMPLETE |

---

## Standalone — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-ROADMAP-GRAPH-1 | **Generated roadmap dependency graph (compose substrate).** Per-project `roadmap-graph.html` derived from compose lifecycle state + `deps.yaml` per feature folder + `design.md` (or `feature.json`) frontmatter metadata. Replaces hand-maintained graph HTML with a deterministic generator (`compose roadmap-graph` subcommand or `mcp__compose__roadmap_graph` tool). Generic across compose-using projects (SmartMemory, Maya, Coder-Config). Includes deps.yaml schema, idempotent generator, dangling-edge refusal, pre-commit hook + CI gate. Migrated from SmartMemory 2026-05-23 after recognizing the work is compose-substrate, not SmartMemory-specific. SmartMemory remains the first consumer via a thin adoption feature. | COMPLETE |
| 2 | COMP-ROADMAP-GRAPH-1-1 | Roadmap-graph enforcement templates: pre-commit hook + CI gate snippet + hand-edit sentinel lint (deferred P3 from COMP-ROADMAP-GRAPH-1 v1). | COMPLETE |
| 3 | COMP-ROADMAP-GRAPH-1-2 | Roadmap-graph compose-side dogfood + adoption recipe: generate forge/docs/roadmap-graph.html from forge's own ROADMAP and write docs/howto/roadmap-graph.md (deferred P4 from COMP-ROADMAP-GRAPH-1 v1). | COMPLETE |
| 4 | COMP-ROADMAP-GRAPH-1-3 | Provenance/history mode for the roadmap dependency graph — opt-in flag (e.g. --include-completed) that retains COMPLETE nodes (and the edges terminating on them) so a still-active feature's dependency on a now-completed feature stays visible, instead of being silently dropped. | PLANNED |
| — | COMP-CONFLICT-MERGE | Close two verified silent-loss paths in roadmap regeneration. (1) An unbalanced `preserved-section` open marker is discarded on purpose (roadmap-preservers.js:233) so a typo'd close marker deletes exactly the content it was meant to protect. (2) readPhaseBlocks keys blocks by phase id in a Map (roadmap-preservers.js:268), so two `##` headings with the same text collapse to the last one and the earlier curated block is dropped — reachable via the second generation pass the CLI writes (bin/compose.js:1256). Guard by computing residue against the FINAL canonical bytes, not the first pass, using an occurrence-aware multiset keyed by line plus containing block. NOTE: the original justification (roadmap generate clobbers hand-authored prose generally) was DISPROVED — spliceTableIntoBlock preserves typed-phase prose and roadmap-roundtrip.test.js:83 asserts it. Providers bypass the CLI (local-provider.js:101, github-provider.js:524), so the guarantee is CLI-scoped unless it moves into the render paths. Anchor: docs/features/COMP-CONFLICT-MERGE/design.md | COMPLETE |
| — | COMP-MIGRATE-ON-UPGRADE | Versioned, eager, idempotent feature.json state-migration runner wired into compose upgrade/init + explicit `compose migrate-state` verb. Durable stamp in .compose/data/migration-state.json. v1 normalizes legacy free-text complexity to the S/M/L/XL enum. Also fixes runInit silently dropping unknown compose.json keys (roadmap/tracker). | COMPLETE |
| — | COMP-MIGRATE-UNIFY-VISION | Fold the inline vision-state migrations (legacy featureCode→lifecycle.featureCode + gate-outcome normalize) into the shared state-migration registry as a single implementation reused by both the server load-time paths and the eager runStateMigrations runner. One stateVersion stamp now covers feature.json + vision-state; the eager runner walks cold vision-state too. Consolidation, not a correctness gap (vision-state already migrated on load). | COMPLETE |

---

## COMP-DEBUG: Debug Discipline — SUPERSEDED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| — | COMP-DEBUG-1 | **Debug discipline: agent capability profiles + enforcement.** Limits each agent type to a tool subset; emits capability_violation events; opt-in block mode rejects calls outside the profile. **SUPERSEDED by COMP-MCP-ENFORCE-1 (2026-06-04 reconciliation):** re-filed as COMP-MCP-ENFORCE-1 ("Was COMP-DEBUG-1") and shipped COMPLETE 2026-06-02 — phase-scoped MCP tool capabilities (profile × phase CallTool gate); agent-capability profiles in `server/agent-templates.js` are the substrate. | SUPERSEDED |

---

## COMP-RESUME: Environment-Based Resumability — COMPLETE

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-RESUME | Environment-based resumability: durable boundary checkpoints + reconcile-on-bind so interrupted builds resume from ground-truth env state, not reconstructed context. | COMPLETE |

---

## COMP-MCP-VALIDATE: Closed-Loop Hardening — PARTIAL

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-MCP-VALIDATE-1 | **Write-time schema validation in the typed writers.** Today the feature.json schema (link `kind` enum, `to_code` requirement, required fields) is enforced ONLY on read by `validate_*`; the writers (`feature-writer.js`, scaffold, link creation) persist whatever they are given with no `validateRoot` call. Invalid data lands on disk and is only caught later — e.g. link kinds `informs`/`unblocks` (not in the enum) and dangling `to_code` targets (COMP-SPECFLOW, COMP-BOUNDARY-MAP) sat in feature.json until the pre-push validator flagged them. Reuse the validator's `FEATURE_JSON_SCHEMA` + a cross-ref existence check at write time so the writer rejects (or normalizes) invalid kind/target/shape before commit — single rule set, enforced on write not just read. Closes the source of FEATURE_JSON_SCHEMA_VIOLATION + DANGLING_LINK_FEATURES_TARGET. Surfaced by the 2026-06-05 validate-backlog triage. | COMPLETE |
| 2 | COMP-MCP-VALIDATE-2 | **Reconcile / `compose validate --fix` — turn the validator from detect-only into a closed loop.** `validate_project` reports findings but offers no remediation, so every drift becomes manual JSON surgery (the 2026-06-05 triage hand-fixed 4 errors by hand and stalled on 9 more). Add a `--fix`/reconcile mode that applies the canonical fix for the mechanical finding classes: invalid link `kind` → repair to nearest allowed / reject, dangling link → drop, status-surface drift → project from the lifecycle source of truth, PARTIAL-without-artifact → age to PLANNED. Dry-run by default; `--apply` to write; per-class opt-in so judgment-heavy classes stay manual. Depends on COMP-MCP-VALIDATE-1 (write-time validation stops NEW drift) and COMP-MCP-VALIDATE-3 (projection gives the status classes a canonical source). Without it, a human keeps mopping a leak. Surfaced by the 2026-06-05 validate-backlog triage (13 errors, ~605 warnings). | COMPLETE |
| 3 | COMP-MCP-VALIDATE-3 | **vision-state projection from the lifecycle source of truth — close the COMP-MCP-ENFORCE back-projection gap.** Status lives in three surfaces (ROADMAP.md, feature.json, vision-state.json); the typed writers keep feature.json (canonical) + ROADMAP in sync but NEVER touch vision-state, so it drifts as an orphan — e.g. COMP-GSD / COMP-GSD-3 read COMPLETE in ROADMAP+feature.json but IN_PROGRESS in vision-state, indefinitely. COMP-MCP-ENFORCE made the lifecycle the intended single truth projecting to all surfaces, but historical vision-state was never back-projected and nothing reconciles it on write. Project vision-state status from the lifecycle/feature.json truth on every status mutation, plus a one-time back-projection migration. Eliminates STATUS_MISMATCH_ROADMAP_VS_VISION_STATE and STATUS_MISMATCH_FEATUREJSON_VS_VISION_STATE. Related to COMP-MCP-ENFORCE. Surfaced by the 2026-06-05 validate-backlog triage. | COMPLETE |
| 4 | COMP-MCP-VALIDATE-4 | **Validator escaped-pipe column-parse bug — `\\|` in a ROADMAP description produces false STATUS_MISMATCH / ROADMAP_ROW_SCHEMA_VIOLATION warnings.** The cross-artifact validator splits table rows on `split('\|')`, which also splits on escaped `\\|`. A description cell containing `\\|` (the standard markdown escape for a literal pipe) adds a phantom column, shifting status-column detection so the validator reads description prose as the row's "status" (e.g. ROADMAP says "FLAG", feature.json says PLANNED). Surfaced 3 false warnings on the live repo (COMP-PARITY-1, COMP-CAPS-ENFORCE-4, COMP-ROADMAP-RT-GENFIX) whose ROADMAP rows visually agree with feature.json. `lib/roadmap-parser.js` already splits on unescaped pipes only (`/(?<!\\)\\|/` + unescape); the read validator (`lib/feature-validator.js`) and `lib/feature-write-guard.js` use the naive split. Fix: share the escaped-pipe-aware splitter across all row-parse sites. Surfaced by COMP-MCP-VALIDATE-2 dogfooding. | COMPLETE |
| 5 | COMP-MCP-ROADMAP-READ | **Read-only `get_roadmap` MCP primitive — closes the read-side gap in the roadmap surface.** The MCP roadmap surface was write-complete (`add_roadmap_entry`, `set_feature_status`) but read-incomplete: no tool returned the rendered roadmap, so every reader — including the global `/roadmap` skill — fell back to `Read`-ing `ROADMAP.md` directly. On feature.json-backed workspaces that means reading a *rendered artifact* that can drift from canon. `get_roadmap` renders in-memory from canon via `generateRoadmap` (never writes), reads narrative-owned workspaces verbatim (no console.warn), reuses `parseRoadmap` for rows, reports a `stale`/`drift` flag vs on-disk `ROADMAP.md` (stripping the volatile `Last updated:` line), and defaults to a token-safe `summary` format. `/roadmap` skill rewired to prefer it when a compose MCP server is connected. Closes the direct-read leak and the `/roadmap` stale-view conflict. | COMPLETE |
| 6 | COMP-MCP-ROADMAP-READ-1 | **`get_roadmap` general filtered `rows[]` + `limit` — structured status lists so `/roadmap next` never re-parses markdown.** Follow-up to COMP-MCP-ROADMAP-READ. The shipped `get_roadmap` exposed PLANNED only as a count (`summary.planned`); the convenience `active`/`blocked` lists are fixed-status, so the `/roadmap` skill's "what to work on next" recommendation had no structured way to read PLANNED candidates and would fall back to `format:"markdown"` + re-parse — the exact direct-read behavior the primitive existed to kill. Adds a `limit` input (default 50, floored + clamped ≥0) and, when status/phase/limit is supplied, emits `rows` (named rows matching the status+phase filter, `_anon_` excluded), `rowsTotal`, and `rowsTruncated`. No-filter summary call stays token-safe (rows omitted). `/roadmap` skill's `next` path rewired to `get_roadmap({status:"PLANNED", limit:10})`. Codex caught a malformed-limit token-safety footgun (negative/float silently widened to 50) before REVIEW CLEAN. | COMPLETE |

---

## Standalone Tickets — COMPLETE

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-PAR-MERGE-QUEUE | Dynamic post-dispatch merge gate for parallel_dispatch (the dynamic complement to STRAT-PAR-2's static no_file_conflicts). **SHIPPED 2026-06-04.** Each task runs a configurable per-task **pre-merge verify gate** (`pre_merge_verify`, default `pnpm lint`+`pnpm build`) in its worktree BEFORE its diff is captured/merged; a non-zero gate marks the task failed and skips its diff. Both failure kinds — gate-failed (Stratum-side) and merge-conflict (Compose-side) — produce a structured ParMergeBounce record that is surfaced on `ensure_failed.bounced_tasks[]` AND injected into the re-dispatched task's prompt server-side (Stratum `ParallelExecutor._render_prompt`). Implementation discovered + fixed two blueprint-missed gaps (bounce delivery must be server-side; parallel-step retry routing) under the full-fix scope. Cross-repo: stratum (IR field + worktree gate + bounce channel + reprompt) + compose (conflict bounce + server-owned parallel retry loop + gsd wiring). v1 = server-dispatch only. Stratum 1409 + compose 3401 tests green; Codex review 3 rounds → CLEAN. **Closes COMP-GSD-3.** | COMPLETE |
| 2 | COMP-PAR-MERGE-QUEUE-CONSUMER | Per-task pre-merge gate + structured bounce on Compose's consumer-dispatch path (executeParallelDispatch -> stratum_parallel_done; the default for `compose build`, agents run in Compose not Stratum's _run_one). **SHIPPED 2026-06-04 (v1 = gate + surfacing).** Stratum surfaces the resolved pre_merge_verify on the parallel_dispatch dispatch envelope (shared resolver; omitted when empty -> byte-identical) and stratum_parallel_done accepts a structured merge_status {status, bounced_tasks}; _evaluate_parallel_results derives human-readable violation strings. Compose's runPreMergeGateLocal runs the gate in each task worktree before diff capture (gate-fail -> task failed + gate_failed bounce + skip diff), and passes gate+conflict bounces to parallelDone. Reuses the parent's ParMergeBounce contract + buildMergeConflictBounce + applyTaskDiffsToBaseCwd. The gate activates for any parallel_dispatch step declaring pre_merge_verify; compose build's default behavior is unchanged unless a step opts in. The retry-with-context loop (D4) + build.stratum.yaml default-OFF opt-in (D5) are DEFERRED to COMP-PAR-MERGE-QUEUE-CONSUMER-RETRY (the consumer retry state-model is heavier than the server path's — Compose applies successful diffs to base before parallelDone). Stratum 1413 + compose 3395 tests green; Codex design gate + impl review -> CLEAN. See report.md. | COMPLETE |
| 3 | COMP-PAR-MERGE-QUEUE-CONSUMER-RETRY | Consumer-path parallel retry loop — the deferred D4/D5 of COMP-PAR-MERGE-QUEUE-CONSUMER. **SHIPPED 2026-06-05.** `executeParallelDispatch` (the default for `compose build`) gains a bounded, bounce-injected retry loop (design model C): each round re-runs ONLY the failed subset (gate-failed + schema_failed + merge-conflict loser), replays the round's successful diffs onto a throwaway per-round anchor commit (buildAnchorCommit — dangling commit-tree via temp index, base/HEAD untouched) so re-run tasks see prior good work, and restores the real base to an entry snapshot (captureEntrySnapshot/restoreToSnapshot, tracked+untracked) between rounds so applyTaskDiffsToBaseCwd never double-applies a prior union. Apply-before-parallelDone every round; single terminal build_step_done after the terminal parallelDone (mirrors executeParallelDispatchServer). Retry is gated on a guaranteed-clean base (entrySnapshot != null; restore failure aborts) and is worktree-only (isolation:none review lenses byte-identical). The pre-existing single-agent MIS-ROUTE of a parallel ensure_failed is fixed via an explicit _parallelRetriesExhausted marker guarding both runBuild and executeChildFlow (isParallelRetriesExhausted). D5: build.stratum.yaml gains a default-OFF pre_merge_gate opt-in (resolvePreMergeGate, threaded through startFresh into planInputs ONLY when capabilities.preMergeGate is set — key omitted not [] when off -> byte-identical plan). Also fixes a parent-feature latent bug: the per-task .owner worktree marker is unstaged before diff capture (it was being captured into every task's diff, conflicting multi-task merges). No Stratum change. Compose 3426 node --test green (17 new tests); Codex impl-review CLEAN (4 rounds). See report.md. | COMPLETE |
| 4 | COMP-PAR-MERGE-QUEUE-CONSUMER-RETRY-1 | Fix undefined `response` reference in executeParallelDispatch review-scaffold branch (typo for dispatchResponse). **SHIPPED 2026-06-05.** Inside `executeParallelDispatch(dispatchResponse, ...)` the `if (isReview)` scaffold branch read `response.inputs?.task` / `response.inputs?.blueprint`, but `response` is unbound in that function (only `dispatchResponse` is in scope) — a latent ReferenceError swallowed by the per-task try/catch that silently failed any review/lens task reaching the scaffold on the consumer-dispatch path. Fix: `response.inputs` -> `dispatchResponse.inputs` (the two startFresh call sites at ~1109/~1734 legitimately keep `response`). TDD regression test in test/par-merge-consumer-retry.test.js drives an isolation:none lens dispatch with dr.inputs={task,blueprint} through the scaffold and asserts the task+blueprint thread into the dispatched prompt (the existing isolation:none test never set lens_name, so isReview stayed false and the bug stayed latent). Full suite green (3429 node --test + 146 + 100 vitest); Codex review CLEAN (1 round). | COMPLETE |
| 5 | COMP-AGENT-VENDOR-1 | Ship the compose-explorer/compose-architect subagents the SKILL.md depends on — author the two agent definitions and have `compose setup` install them to ~/.claude/agents/ (or switch the skill to built-in Explore/Plan). Today the skill's "Vendored" table references them but no definition file exists anywhere and syncSkills() never installs them, so any `subagent_type: compose-explorer` dispatch fails and the lifecycle silently falls back to built-ins. | COMPLETE |

---

## COMP-SESSION-COORD: Independent Session Coordination — PARKED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-SESSION-COORD | Make independently-launched `claude` sessions in the same working dir aware of each other at the file grain — warn+ask on same-file edits via a PreToolUse hook + local claim registry. No coordinator/daemon. Hybrid pid/heartbeat liveness, claim-then-check ordering, recency rule, canonical-path keys, best-effort Bash heuristic, events.jsonl audit. Design-complete + Codex-reviewed; parked. | PARKED |

---

## COMP-COCKPIT: Cockpit Completeness — COMPLETE

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-COCKPIT | Cockpit completeness and polish — close the gaps that keep a UI-first user from running their whole dev process in the cockpit without dropping to the terminal. Surfaced by the 2026-06-07 E2E UX sweep (docs/ui-cli-parity.md baseline). Sibling to COMP-PARITY (which covers CLI↔UI capability parity); COMP-COCKPIT covers in-cockpit action feedback, observability, onboarding, and correctness. Umbrella for COMP-COCKPIT-1 through COMP-COCKPIT-6. | COMPLETE |
| 2 | COMP-COCKPIT-1 | Cockpit action feedback and native-dialog replacement. Core actions fail silently (catch to console.error only): PipelineView approve/reject (PipelineView.jsx:49-66), TemplateSelector draft create (:38-43), DocsView save (:272), OpenLoops add/resolve, ItemDetail kill (:772), stop-agent (App.jsx:702). Two actions use blocking native dialogs: Feature Design start uses window.prompt (DesignView.jsx:93) and loop resolve uses window.prompt (OpenLoopsPanel.jsx:209). Add a general toast/banner system (desktop has only GateNotificationBar; mobile already ships a Toast) and replace native prompt/confirm with in-app modals. | COMPLETE |
| 3 | COMP-COCKPIT-2 | ChallengeModal hostname portability. The pressure-test and discuss actions hardcode http://127.0.0.1:4001 and 4002 (ChallengeModal.jsx:36,196,227) instead of the hostname-aware wsFetch the rest of the UI uses, so the entire pressure-test feature breaks on any non-localhost deploy (remote, staging, Docker) and fails to console.error only. Route these calls through wsFetch / the resolved host. | COMPLETE |
| 4 | COMP-COCKPIT-3 | Run history / past builds. The cockpit tracks only the single active build (active-build.json); SessionsView is a session browser, not a build-run history. Add a past-builds surface (per feature: outcome, duration, cost, failure reason) so a user can audit prior runs from the UI instead of terminal scrollback. | COMPLETE |
| 5 | COMP-COCKPIT-4 | Inline artifact content in gate review. GateView shows only artifact metadata (assessment percent, word count, missing sections); a reviewer must leave for the Docs tab to actually read design.md before deciding. Render the artifact body inline in the gate panel so a gate can be approved/revised/killed without losing context. | COMPLETE |
| 6 | COMP-COCKPIT-5 | First-run empty-state CTAs. Fresh-project views dead-end to the terminal: Graph shows "No items match the current filters" (wrong when the project is simply empty), Tree shows "No items to display", and Dashboard says "Run /compose in the terminal" (DashboardView.jsx:315) with no in-UI path. Add create-first-feature and onboarding CTAs to the empty states so a UI-first user is not stranded. | COMPLETE |
| 7 | COMP-COCKPIT-6 | Gate-kill guardrail consistency. DashboardView fires onResolveGate(id, killed) with no comment or confirmation (DashboardView.jsx:203) while GateView requires a non-empty reason before allowing a kill (GateView.jsx:127). Unify so killing a gate from any surface requires a reason, eliminating instant no-undo kills from the dashboard. | COMPLETE |

---

## COMP-COCKPIT Wave 2: UX Journey Gaps (2026-06-10 sweep) — PARTIAL

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-COCKPIT-7 | Failed-build retry from Past Builds. PastBuildsView (COMP-COCKPIT-3) shows failed/aborted builds with failure reason but offers no retry/rerun control (verified: no retry affordance in PastBuildsView.jsx) — the investigate-and-retry journey starts in the UI and dead-ends to the terminal. Add a Retry button on failed/aborted build records reusing the existing POST /api/build/start dispatch with the recorded feature code. P1: forces-terminal. From the 2026-06-10 UX journey sweep. | COMPLETE |
| 2 | COMP-COCKPIT-8 | Cross-view entity links. Entities referenced in one view are not clickable to their action surface: pending gate in ItemDetailPanel has no jump-to-Gates link, AttentionQueueSidebar overflow (+N more) has no view-all path, resolved loops in OpenLoopsPanel do not link back to their parent feature, and the no-selection ContextPanel summary says "1 pending gate" without identifying the feature. One pattern fix: every feature code / gate id / session id rendered anywhere becomes a navigable link to its home view. P2 friction cluster from the 2026-06-10 UX journey sweep. | COMPLETE |
| 3 | COMP-COCKPIT-9 | Journal and changelog cockpit surface. The MCP tools are complete (write_journal_entry/get_journal_entries, add_changelog_entry/get_changelog_entries) but the cockpit's only trace is a "journal" status badge in AgentPanel.jsx:182 — the project's narrative memory cannot be browsed or written from the UI. Add a read surface (journal + changelog browse, filter by feature) and a lightweight write form, backed by thin routes wrapping the existing tool logic. P2 from the 2026-06-10 UX journey sweep. | COMPLETE |
| 4 | COMP-COCKPIT-10 | Orphaned server routes — wire or remove. Three capabilities are built server-side with zero callers anywhere (verified against src/, bin/, lib/): GET /api/vision/blocked (vision-routes.js:1080 — blocked-items feed that would naturally power the attention queue), GET/POST /api/export/roadmap-graph[/save] (graph-export.js:322,332 — graph export with no Export button, not called by CLI either), POST /api/plan/parse (vision-routes.js:1123 — plan-text parsing with no paste-a-plan dialog). Also audit POST /api/vision/ui (telemetry, purpose unclear). For each: surface it in the UI or delete the dead route. P2 from the 2026-06-10 wiring sweep. | COMPLETE |
| 5 | COMP-MOBILE-1 | Mobile monitoring-loop completeness. Mobile handles gates, build start/abort, agents, and ideas well, but cannot complete its core monitoring journeys: (1) no notification badges on BottomNav and no top-level alert bar — gate/build events arrive over WebSocket but the user is never alerted (the alerted-and-able-to-act loop is half-missing); (2) failing builds show only the raw agent log (BuildDetailView.jsx) with no pipeline stage/step breakdown, so which-step-failed requires desktop; (3) no session/build history; (4) roadmap is read-mostly — ItemDetailSheet mutates only status/group/confidence, no create/delete/connections; (5) hygiene: 3 mobile files re-declare AGENT_PORT with a 4002 fallback (AgentCard.jsx:5, AgentDetailView.jsx:6, useInteractiveSession.js:14) instead of the shared agentServerUrl() helper — same drift class COMP-COCKPIT-2 fixed on desktop. P1 cluster from the 2026-06-10 mobile parity sweep. | COMPLETE |
| 6 | COMP-MOBILE-1-1 | Backend follow-ups from COMP-MOBILE-1: (1) COMP-HEALTH gate downgrade now re-persists active-build.json (identity-guarded by flowId/featureCode against last-writer-wins clobber) so the watcher re-broadcasts buildState with the real failed outcome; healthDowngradeReason threads into the history record's failureReason. (2) build-history.jsonl records gain compact per-step results (projectHistorySteps; shared stepOutcomeToStatus dedupes syncStepHistory's mapping; summary kept only for failed steps); mobile BuildHistoryList renders steps in expanded rows; useBuildHistory tracks rebroadcast status changes so the corrective post-checks alert no longer false-fires. | COMPLETE |
| 7 | COMP-COCKPIT-11 | ChallengeModal "Discuss" posts to /api/terminal/inject (ChallengeModal.jsx:38 via agentServerUrl) but no such route exists on ANY server — dead endpoint, 404s on localhost too (client-side counterpart of the COMP-COCKPIT-10 orphaned-route sweep). Found by the COMP-MOBILE-REMOTE review gate (flagged as a missing remote proxy; root cause is the endpoint never existing). Fix: wire a real inject path on the agent server + proxy it, or remove/disable the Discuss action. | COMPLETE |
| 8 | COMP-COCKPIT-12 | Multi-session status view in the cockpit. Show session busy/idle plus context size, open jobs plus running time, the owner question queue, disk free plus hourly spend, and the ledger tail, fitted to the Sessions tab, Ops strip and mobile /m view. Must reuse the SmartMemory status TUI data readers (sm_status.py, owner_queue.py), not write a second set. Decided 2026-10-30 (owner): stratum session JSON + sm_status.py --json + Cadence belt/shadow, read-only v1. | COMPLETE |
| 9 | COMP-COCKPIT-13 | Published status page + process-metrics view. A derived view from Compose state only (journal, judgment ledger, gate log, sessions, feature.json): a static one-file HTML snapshot (`compose status export [--project\|--all]` plus a cockpit "Publish snapshot" button), a process-metrics panel (per-unit time split authoring/review/fix/waiting/gate, first-pass CLEAN rate, review rounds per unit, gate minutes per land, waiting share), a master rollup across workspaces, and an "owner owes" list. Replaces the hand-kept per-project status builders in SmartMemory scratch. Sibling of COMP-COCKPIT-12 (live session view). Open: does the export embed data or link live. | COMPLETE |

---

## COMP-ROADMAP-GRAPH: Dependency Graph — IN_PROGRESS

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-ROADMAP-GRAPH-2 | Collapse the three roadmap-graph surfaces onto one: the cockpit vision model is the single source, lib/roadmap-graph the single renderer. Repoint graph-export + MCP + CLI + CI as thin callers; delete the dead SmartMemory seed and the pre-push staleness chore. | COMPLETE |
| 2 | COMP-ROADMAP-GRAPH-3 | Render external/cross-product nodes in the roadmap dependency graph so it can serve as the live cross-product dashboard (the surface that replaces foreign ROADMAP.md rows under COMP-ROADMAP-MIGRATE option C). Today the vision adapter drops external-prefixed nodes (lib/roadmap-graph/vision-adapter.js:85) — they're known-but-not-rendered. Add an opt-in mode that renders external/owned-elsewhere codes as reference nodes (resolving status read-only from the owning repo's feature.json), so forge-top's graph shows the full cross-product picture. Sibling of COMP-ROADMAP-GRAPH-2. Anchor: docs/plans/2026-06-21-roadmap-planning-model-design.md. LABEL PARITY (added 2026-09-11, from SmartMemory ROADMAP-MIGRATE-1): lib/roadmap-graph/template.html is 194 lines against SmartMemory's hand-maintained 2,779-line graph (370 nodes, 228 typed edges, leverage + trackRank scoring, search/filter/export). Node labels are hard-coded to folder name at server/feature-scan.js:538, so generated nodes render as `CODE\nCODE` — the 370 curated labels have no source field to come from. Generating over that graph today would lose them. Scope addition: a label source field on the node, and parity with the curated graph's scoring and filtering before any regenerate is offered as an upgrade path. | PLANNED |

---

## COMP-ROADMAP-MODEL: Structured + Composable Roadmaps — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-ROADMAP-META | Workspace membership for combined roadmaps. The Portfolio reader uses registered workspace IDs, child references and parent integration IDs. Shared milestones remain deferred. [Design](docs/features/COMP-ROADMAP-META/design.md) · [Plan](docs/features/COMP-ROADMAP-META/plan.md) | PARTIAL |
| 2 | COMP-ROADMAP-COMPOSE | Combine independently usable roadmaps in Portfolio with child status rollups, links and integration work. Follow prerequisites and direct dependents across owners. Compare open workspaces and read-only planning sources without assigning ownership. Block comparisons and rollups on invalid source configuration. Match held initiative steps to the exact records in each workspace. Trace a private shortlist through dependency lanes and waves into owner readiness. Guard parent integration edits, bulk approvals, narrative conversion, archiving and GitHub tracker sync. General child references, remaining writers and deployment verification are open. Depends on COMP-ROADMAP-META. [Design](docs/features/COMP-ROADMAP-COMPOSE/design.md) · [Plan](docs/features/COMP-ROADMAP-COMPOSE/plan.md) | PARTIAL |
| 3 | COMP-ROADMAP-MODES | KEYSTONE: mode-generalize the lifecycle data so `plan` can be a third lifecycle peer to build/fix. Today transitions/gate-policy/artifact-maps/phase→status are hard-coded to the build graph (lifecycle-guard.js:31, vision-server.js:42, artifact-manager.js:12) and the runner only branches feature-vs-bug (build.js:629,4632). Lift these into mode-scoped data; consolidate the split phase vocabularies (VisionStore.phase vs lifecycle.currentPhase vs feature-scan inference) onto lifecycle.currentPhase. This generalization is also what makes the integration ports pluggable. Unblocks COMP-ROADMAP-PLAN. Anchor: docs/plans/2026-06-21-roadmap-planning-model-design.md. | COMPLETE |
| 4 | COMP-ROADMAP-PLAN | The `plan` product-planning lifecycle v1, peer to build/fix, WITHIN compose (extractable later). Front half of goal-to-product: framing → research → product-level ideation → interactive discussion → estimation/prioritization → convergence to a build-ready spec, ending in a build-handshake artifact (promoted feature.json + approved spec docs) that `build` resumes from. v1 is native-state-only: ideabox funnel + vision-store types idea/thread/question/decision; NO provider-coupled steps (no Linear/JIRA import, no Notion push) in v1. Absorbs the existing `compose new` kickoff (lib/new.js + pipelines/new.stratum.yaml) — stop maintaining a separate kickoff system. Depends on COMP-ROADMAP-MODES. Anchor: docs/plans/2026-06-21-roadmap-planning-model-design.md. | COMPLETE |
| 5 | COMP-ROADMAP-MIGRATE | Migrate forge-top narrative→structured (precondition for retiring narrative). One-time standalone script. Foreign-owned (compose/stratum) rows leave the live ROADMAP.md (option C — ROADMAP.md becomes forge-OWNED-only; foreign codes declared via externalPrefixes so validate/roundtrip skip them); the live cross-product view is the roadmap dependency graph (COMP-ROADMAP-GRAPH-3). Owned-here rows get a real feature.json. Curated changelog/Roadmap-Model prose extracted to docs/preserved-sections (never dropped). Order: classify → scaffold owned-here + set externalPrefixes → preserve prose → dry-run checkRoundtrip → flip narrative:false → validate clean. NOT link-carriers (option B dropped: xref-sync reconciles links[].expect not top-level status, so they'd render placeholders). Depends on COMP-ROADMAP-GRAPH-3. Design: docs/features/COMP-ROADMAP-MIGRATE/design.md. ROUND-TRIP SAFETY VERIFIED (2026-09-11, SmartMemory ROADMAP-MIGRATE-1): lib/roadmap-gen.js:56 generateRoadmapFromBase was called directly on a frozen snapshot with the narrative guard (:214, :519) and the CLI residue guard (bin/compose.js:1329) bypassed. The unprotected write went 6,915 -> 6,995 lines: 80 additions, ZERO deletions. It patches base text rather than regenerating, so preservation is structural, not merely guard-enforced. This removes the main data-loss risk from the migration. | PLANNED |
| 6 | COMP-ROADMAP-PROSE-READ | Prose-roadmap reader: parse a hand-authored narrative ROADMAP.md into structured feature rows. `parseRoadmap` (lib/roadmap-parser.js:54) recognizes only `## ` headings, `### ` headings and `\|…\|` table rows; every other line hits `continue` at :125-131. A `### CODE — Title` section therefore becomes a phaseId STRING and never a feature. Measured on SmartMemory's docs/ROADMAP.md (6,917 lines): 114 entries parsed, 0 real feature codes, all `_anon_`, 0 files written, exit 0 — and it scraped prose tables out of feature bodies, one yielding {"code":"_anon_0","status":"enqueued `{}`"}. Scope: handle the 421 `### CODE — Title` sections whose bodies carry bold-label lines (`**Status:**`, `**Priority:**`, `**Depends On:**`, `**Blocks:**` — e.g. ROADMAP.md:2294-2299) and ~289 list-only entries (313,827 B) with irregular ordinals, some 3.6 KB single lines holding full implementation reports (ROADMAP.md:350, :627); never a silent zero-row parse. Bonus: those bodies hold 387 `Depends on:` + 130 `Blocks:` — the only place 228 graph edges exist outside the hand-built HTML, so the same reader also generates deps.yaml. forge-top never hit this because its 99 rows were already tables with real codes. Secondary compose-side finding (measured here 2026-09-11): compose/ROADMAP.md itself mixes table headers — 74 `Feature`, 7 `Item`, 1 `Layer`, 6 `Feature \| Items` — so header-synonym handling belongs in the same reader. Source of record: /Users/me/work/SmartMemory/smart-memory-docs/docs/features/ROADMAP-MIGRATE-1/design.md. | PLANNED |
| 6 | COMP-ROADMAP-RETIRE | Prohibit narrative roadmap mode — the structured-only end-state. Delete isNarrativeOwned/narrativeOwnedMessage and the 6 narrative gates (feature-writer.js:102, roadmap-gen.js:214/519, bin/compose.js:1164/1221, feature-validator.js:278 NARRATIVE_SUPPRESSED_KINDS). Clean removal (no prod users); structured is already the default for every non-narrative workspace, so removing the gates falls through to it — nothing new to build. MUST land AFTER COMP-ROADMAP-MIGRATE has moved forge-top (the sole narrative workspace) to structured and demonstrated validate-clean parity, else its ROADMAP breaks. Depends on COMP-ROADMAP-MIGRATE. Anchor: docs/plans/2026-06-21-roadmap-planning-model-design.md. | PLANNED |
| 7 | COMP-ROADMAP-ORDINAL | Preserve human force-rank ordinals through migration. feature.json has `position` (within-parent index 0-5) and `phase` (string), with no initiative/nesting type. SmartMemory's docs/ROADMAP.md carries 336 ordinals / ~170 distinct labels encoding a hand-maintained force-rank that exists in NO other artifact (roadmap-graph.html has no ordinal field; FEATURES.md is unordered). Sharp edge: the ordinals are used as IDENTIFIERS by documents that survive migration — a feature plan (:9, :174) and its design (:11, :292) all cite `25f6` by name (verified 2026-09-11). Dropping them breaks inbound references, not merely sort order. A flat `position` carries total order but cannot express sub-ranking under a parent (`19a`–`19v`), post-hoc insertion (`9b'''''`, `25a2`) or cluster tags (`3o-C3`). Minimum viable: a preserved `legacyOrdinal` string field. Source of record: /Users/me/work/SmartMemory/smart-memory-docs/docs/features/ROADMAP-MIGRATE-1/design.md. | PLANNED |
| 7 | COMP-ROADMAP-PROVIDERS | Integration ports & adapters (post-v1) — keep integrations modular at the domain boundary. TrackerProvider v2: generalize the existing tracker layer (lib/tracker/provider.js, today github-first-class) for Linear/JIRA/GitHub Issues — broaden capability fallback beyond JOURNAL/VISION, tolerate providers that can't natively own ROADMAP.md/CHANGELOG. New seams: DocumentPort (Notion/Confluence for feature docs), DesignPort (Figma/Canva), BuildTargetPort (Base44/Webflow) — none exist today (lifecycle writes local .md, artifacts[] is a local sidecar). Canon stays NATIVE + integration-agnostic; providers are opt-in adapters at REFERENCE/DRIVE/SYNC/SUBSUME depth, never imported by the core lifecycle. v1 ships REFERENCE-only attach (the xref enum reserves jira\|linear\|notion but they're inert pointers today, feature-validator.js:1044). Anchor: docs/plans/2026-06-21-roadmap-planning-model-design.md. | PLANNED |
| 8 | COMP-ROADMAP-EPIC | First-class epic/umbrella entity. Today an epic is a free-text phase string on each feature.json PLUS a status override smuggled into the ROADMAP.md heading (roadmap-gen.js:62); the override fights the computed rollup (phaseStatus, :33) and emits perpetual drift WARNs. Provenance (anchor doc, north-star, ordered constituents) lives in prose. The 'track' vision type (vision-store.js:10) exists but is stranded/unused. Promote the epic to a tracked node (likely by wiring 'track'): code+description+status(rollup-derived, authored-override as an entity field)+anchorDoc+northStar+ordered constituents; constituents ref epic by code (retiring the phase string); retire the heading-override hack and its drift path. Sibling of COMP-ROADMAP-COMPOSE. Anchor: docs/plans/2026-06-21-roadmap-planning-model-design.md. | PLANNED |

---

## Phase 11: Experimentation — IN_PROGRESS

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-MODEL-AB | Sandboxed model A/B experiment harness — run the same dev fixture through compose build across implementer/reviewer model configs in isolated sandboxes; capture cost/outcome/process/judge metrics; aggregate to results.json + report.md | COMPLETE |

---

## Phase 11: Model A/B — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-TEST-PORT-ISOLATION | Decouple test suite from live :4001: suite-wide dead COMPOSE_PORT so server-down-path tests get deterministic ECONNREFUSED and the dev server can stay up during npm test / pre-push | COMPLETE |
| 2 | COMP-MODEL-AB-DECISION | Substitution-decision layer on the A/B engine: fixture suite, workflow/tuning config dimensions, calibrated judge, baseline-relative tradeoff/Pareto frontier report, and confidence — to answer which models/params/workflows can replace the champion and at what cost/quality tradeoff | PARKED |

---

## COMP-SMARTMEMORY: SmartMemory Coupling (opt-in) — IN_PROGRESS

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-SMARTMEMORY-INGEST | SmartMemory ingestion behind opt-in flag (default OFF): compose decision events, gate-log, audit traces, journal entries, and feature artifacts → SmartMemory items with origin=cli:compose + per-project workspace_id; backfill from append-only logs; byte-identical degrade when OFF/unreachable. Unparked from forge-top 2026-07-03. | COMPLETE |
| 2 | COMP-SMARTMEMORY-RECALL | Cockpit recall via SmartMemory (opt-in, default OFF): on feature-folder open, auto-issue activation-based recall and surface ranked prior context (decisions, gates, journal mentions) in a cockpit panel; augments the Attention Queue. Depends on COMP-SMARTMEMORY-INGEST. Unparked from forge-top 2026-07-03. | COMPLETE |

---

## Phase 7: Stratum TS Cutover — IN_PROGRESS

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-STRATUM-TS | Flag-gated cutover of compose's stratum flow/gate monitor seam to the TS engine (STRAT-TS-PORT P7): engine-selectable stratum-client; guard stays on Python (STRAT-GUARD not ported); agent-authoring cutover deferred to COMP-STRATUM-TS-2 | COMPLETE |
| 2 | COMP-STRATUM-TS-2 | Post-soak follow-up to COMP-STRATUM-TS: agent-side execution-model cutover to the TS engine — v1 spec authoring, TS stdio MCP server registration in compose init (confronting the stratum-mcp bin-name collision), and default engine flip after the soak week; then PyPI deprecation notes (stratum repo) | PLANNED |

---

## COMP-AUDIT: 2026-07 Cockpit Wiring, Completeness & UX Audit — PARTIAL

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-AUDIT-1 | Fix ContractEditor infinite re-render crash: Pipeline Editor → step → Contracts throws "Maximum update depth exceeded" (uncached useSyncExternalStore snapshot returns a fresh ref each call). Reproducible 100%; recoverable only via PanelErrorBoundary retry. | COMPLETE |
| 2 | COMP-AUDIT-2 | Governance Settings modal fake-saves: SettingsModal.jsx writes settings.governance.phases but settings-store.js:134 rejects `governance` as an unknown top-level key, and the modal flashes 'Saved' without awaiting the result. Governance toggles never persist. | COMPLETE |
| 3 | COMP-AUDIT-3 | Gate surface trust bugs: nav 'GATES' badge counts resolved+pending (shows 9 when 1 is actually pending); the pending gate plus one historical gate render the phase transition as 'null -> null'. Undermines the approval surface the product is built around. | COMPLETE |
| 4 | COMP-AUDIT-4 | 'Pressure Test' button in the item detail panel is a no-op (ContextItemDetail.jsx:106 onPressureTest={() => {}}). Wire it to a real endpoint or remove the control. | COMPLETE |
| 5 | COMP-AUDIT-5 | Mobile agent list never clears finished/killed agents: useLiveAgents.js:61 listens for agentSpawned plus 3 never-emitted names while the server emits agentComplete/agentKilled. A done or killed agent shows as running forever on mobile. | COMPLETE |
| 6 | COMP-AUDIT-6 | Graph gate popover Kill resolves with no reason (GraphView.jsx:544) — one-click irreversible kill with no rationale, bypassing the kill-reason guard. Contradicts COMP-COCKPIT-6 (COMPLETE). | COMPLETE |
| 7 | COMP-AUDIT-7 | Ten build-stream events (qa_scope, step_usage, gate_tier_result/failed/summary, test_review, health_score, capability_violation, idea_suggestion, buildStreamEvent) are broadcast to the agent SSE stream but dropped by the desktop renderer (build-stream-bridge -> MessageCard.jsx:318). Route them to a canonical consumer: this alone revives the dead QA Scope view and surfaces build cost/health/test telemetry. | COMPLETE |
| 8 | COMP-AUDIT-8 | Empty-cockpit 'create your first feature' CTA opens the generic vision-item dialog (App.jsx:933), not the scaffold flow (NewFeatureDialog.jsx) — the created 'feature' has no feature.json/design/ROADMAP entry and cannot enter `compose build`. Contradicts COMP-COCKPIT-5 (COMPLETE). Worst flow to have broken: it is the first one a new user touches. | COMPLETE |
| 9 | COMP-AUDIT-9 | Cockpit completion marks the vision item complete (vision-routes.js:505) but without a commit SHA only projects to feature.json in guarded mode — a cockpit-completed feature can show done in the UI while feature.json/ROADMAP stay stale. | PLANNED |
| 10 | COMP-AUDIT-10 | `compose new` (lib/new.js, new.stratum.yaml) still ships alongside `compose plan` despite COMP-ROADMAP-PLAN saying to retire the old kickoff lifecycle — two goal-to-feature journeys with different artifacts and behavior. Retire or reconcile. | PLANNED |
| 11 | COMP-AUDIT-11 | Split phase model: VisionStore keeps a legacy phase enum (vision-store.js:13) and the cockpit filters on item.phase (App.jsx:689) while COMP-ROADMAP-MODES promised consolidation on lifecycle.currentPhase — lifecycle phase and UI filter state can disagree. Collapse during the stratum TS cutover rather than porting both. Also owns the three status controls on one item (status dropdown vs lifecycle phase vs confidence): resolve which one governs `compose build` and merge the models (moved from COMP-AUDIT-18 clause 3, owner pick 2a; the labels shipped in COMP-AUDIT-17/18 slice 1, `ItemDetailPanel.jsx`). Do the merge in the Stratum move. | PLANNED |
| 12 | COMP-AUDIT-12 | Persisted settings with no runtime effect (models.agentRun, models.summarizer, health.enabled, thinking) and decorative/never-written fields (assignedTo, item-level governance, session commits[], semanticId). Wire each to real behavior or remove so saved config is not a lie. | PLANNED |
| 13 | COMP-AUDIT-13 | docs/cli.md and `compose --help` omit shipped subcommands (plan, gsd, validate, experiment, remote, tracker, items, context, smartmemory) — installed capability is invisible unless users read source. Regenerate the reference and help from the real command table. | COMPLETE |
| 14 | COMP-AUDIT-14 | docs/mcp.md omits 9 registered MCP tools (set_workspace, get_workspace, get_roadmap, validate_feature, validate_project, roadmap_graph, roadmap_graph_check, roadmap_xref_push, propose_followup) — MCP clients and agents cannot discover them. | PLANNED |
| 15 | COMP-AUDIT-15 | ~20 uncalled server routes (Canvas subsystem + Canvas.jsx unreachable from App.jsx, 5 lifecycle/artifact routes, feature scan/seed, stratum bind/audit, agent gc/list, duplicate settings/summary reads) plus the legacy vision-track CLI defaulting to port 3001 while the server runs on 4001. Delete or consciously keep before the TS port carries the dead surface forward. | PLANNED |
| 16 | COMP-AUDIT-16 | Dead WS protocol: desktop vision handler retains never-emitted branches (decisionEventsSnapshot, visionUI, gatePending); mobile keeps 10 legacy handlers; lifecycleReconciled is emitted but unhandled; desktop interrupt failures are swallowed with no user feedback. Prune the dead branches and surface interrupt errors. | PLANNED |
| 17 | COMP-AUDIT-17 | Information architecture: 14 flat top-level views plus a ~10-icon unlabeled toolbar, with overlapping Dashboard/Graph/Items and confusing Pipeline vs Pipeline Editor. Built as seven labelled rooms (Home, Roadmap, Ideas, Review, Build, Fleet, Library) with a tab row inside each, the Settings gear, and one explicit Feature focus chip; the header and sidebar counts are labelled. | COMPLETE |
| 18 | COMP-AUDIT-18 | Land on Dashboard (and fatten it) instead of the Graph, which is unreadable at default zoom (use a fit-to-readable initial zoom); and remove or repurpose the permanently-inert 'Select a feature to see status.' global bar shown atop every view. The third clause (resolve the three competing status models on one item, status dropdown vs lifecycle phase vs confidence, so it is clear which governs `compose build`) moved to COMP-AUDIT-11 (owner pick 2a); slice 1 only labelled the three controls. | COMPLETE |
| 19 | COMP-AUDIT-19 | Roadmap-writer MCP tools return the full rendered ROADMAP (~190KB) in the tool result, exceeding the MCP token cap on EVERY call — add_roadmap_entry blew 193,821 chars while filing COMP-AUDIT-1 this session; per reference notes set_feature_status/propose_followup/roadmap generate\|status likely do too. addRoadmapEntry's declared return is small ({code, roadmap_path:<path string>} — writeRoadmap returns a path, not content), so the full markdown is injected somewhere in the MCP result path (compose-mcp.js dispatch / result wrapper). The blessed 'use this instead of editing ROADMAP.md by hand' surface is thus unusable at any batch scale and forces direct feature.json + `roadmap generate` workarounds (used for AUDIT-1..18). Fix: writers return only {code, roadmap_path, row} (never full markdown; cap any preview) and emit a small success signal so callers can tell success from a serialization overflow. Secondary: the roundtrip guard runs BEFORE the feature.json write, so concurrent fan-out can drop a feature — document as sequential-only or make write+guard atomic. Complements COMP-ROADMAP-SHARD (that shrinks the FILE; this shrinks the TOOL RETURN). | COMPLETE |

---

## COMP-PLAN-RIGOR: Front-of-Funnel Rigor + Parity — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-PLAN-IDEA-UNIFY | Unify ideation storage behind the fluid-store provider seam (owner ruling, PROVIDER-SEAM in what-to-build 8k): ideabox records become provider records on a zero-install local floor implemented over vision idea-type items; SmartMemory is the capability-rich reference provider backing the same records later. ideabox.md becomes a read-only generated view (ROADMAP.md<-feature.json pattern). Ideabox stays the funnel/UI/CLI. Pilot workload of the provider seam positions/joints/decisions adopt next. Honors COMP-ROADMAP Decision 4 (funnel interface pinned, not storage). One-time markdown->store migration; no bidirectional sync. Rung 1 (keystone) of COMP-PLAN-RIGOR. Anchor: docs/design/2026-07-20-front-funnel-rigor-design.md; ruling: docs/product/2026-07-20-what-to-build-vision.md 8k. | COMPLETE |
| 2 | COMP-FLUID-SEAM-GUARANTEES | Lift the fluid store's safety guarantees out of the floor provider and into the seam. S3b-1 put serialized mutation (lib/dir-lock.js) and restartable-import handle reclaim (reclaimAborted) in local-provider.js only, so smartmemory-provider.js has NEITHER while fully satisfying the seam interface: it takes no lock at all (unserialized allocation, and dir-lock is a local mutex that could never serialize the shared case anyway) and its issued-handle guard throws unconditionally, so an import interrupted by a network blip burns that handle permanently and can never be re-run. Latent today (no fluid block in compose.json, so the floor is used) and unsafe to enable until closed. Fix the seam, not the second implementation: state both obligations on FluidProvider and add a conformance suite every provider must pass, so a third implementation cannot miss them silently. Carries F6-1 (concurrent --cluster adds can duplicate a cluster) and F7-1 (a discussion author containing a space does not survive the markdown grammar). NON-GOAL: the SmartMemory service issues (reindex, PATCH-cannot-clear, _embed, supersession) are filed and owned upstream. | COMPLETE |

---

## COMP-FOH: Front of House (Maya + SmartMemory) — COMPLETE

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-FOH | Front of House: Maya (colleague) + SmartMemory (typed memory OS) as Compose's memory & interaction layer. Restaurant model: front-of-house = Maya+SmartMemory (fluid ideation/deliberation/conviction/challenge/calibration/worldview, workspace-per-product); back-of-house = Compose delivery + git feature.json (committed roadmap). Promotion=crystallization (fluid->git), completion=dissolution (exhaust->memory). Discovery Loop is ~80% prebuilt in SmartMemory (challenge_assertion, EvaluationEvolver calibration, decay/strength conviction, decision/plan/opinion types). Hybrid canon clarifies (not violates) COMP-ROADMAP Decision 2. Gaps: no cross-workspace/portfolio, no relational/ACID. Maya drive-vs-follow = gate/flag/skip dial. Anchor: docs/features/COMP-FOH/design.md; vision: docs/product/2026-07-20-discovery-loop-vision.md. | COMPLETE |

---

## Judgment Layer — PARTIAL

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-CANON-GUARD | **The write-guard for canonical artifacts — make TOOLS-OWN-WRITES and BLOCK-THE-BYPASS real.** Phase-1 review overturned the premise: a guard already EXISTS and is switched off. `lib/mcp-enforcement.js` declares guarded files + authorised typed tools and `lib/build.js:3963` runs a correlated pre-stage scan at ship — but `.compose/data/settings.json` is `{}`, so the mode resolves to `off`. UNGUARDED-WRITES survives; its diagnosis is amended (enforcement that ships disabled is the purest form of routable-around). Four real gaps: G1 it is disabled (a settings key); G2 it does not cover `docs/judgment/**`, where the worst failures happened; G3 it enforces at ship time only, so a whole session can go wrong before commit; G4 it verifies THAT a tool was used, not WHO wrote it — provenance is the genuinely new part, and the 2026-07-21 agent-claim-as-owner-claim failure is what it makes unrepresentable. Adds one `canon-registry.js` consumed by BOTH the existing ship-time scan and a new PreToolUse hook (complementary: the hook prevents, the scan backstops and already covers Bash/sed/git writes the hook cannot see). Registration is gated on an operation inventory — no tool can currently update a feature description/phase/tags, and roadmap prose needs a preserved-section bootstrap. Override is grant-then-write, ledger-first, single-use and path-scoped, per OVERRIDES-ARE-GOLD. | COMPLETE |
| 2 | COMP-JUDGMENT-WRITER | Typed writer + provider seam for judgment canon (COMP-CANON-GUARD S3): git-tracked records under docs/judgment/records/, markdown as fixed-point projections, 4 owner-locked judgment_* tools + read tool, v1 agent-only provenance, SmartMemory as enrichment layer (fast-follow) + two-part ontology RFC. Anchor: docs/features/COMP-JUDGMENT-WRITER/design.md | COMPLETE |
| 3 | COMP-JUDGMENT-STORES | Writer extensions — person/situation/goal/resolution-package record kinds, generated projections, invariants as rejected writes (the only door for every store; manual Writer box + ledger seq 112) | COMPLETE |
| 4 | COMP-JUDGMENT-PACKAGES | Resolution packages + transition coupling — seal-via-transition, joint-state×op matrix, intent fencing, method binding, prediction lifecycle (open→graded\|void). Split from COMP-JUDGMENT-STORES at gate round 5 (the finding-dense corner gets its own gate) | PLANNED |
| 5 | COMP-JUDGMENT-GOAL-MIGRATE | Intent-backed objective→goal migration: replay-durable compound op, dual-read cutover, intent-aware snapshot, position retirement. Split from COMP-JUDGMENT-STORES at gate round 5; depends on the goal store shipping first | COMPLETE |
| 6 | COMP-CANON-ATTEST | Content attestation for guarded canon (COMP-CANON-GUARD S6): typed writers record a hash of what they produced; the ship-time scan compares every dirty guarded path against its last attested hash, so an interleaved tool-call-plus-hand-edit is detected. Until this lands the Bash bypass is a known, documented gap — S4's PreToolUse hook cannot see Bash/sed/git writes and S5's scan verifies THAT a tool ran, not WHAT it wrote. | PLANNED |
| 7 | COMP-BUILD-CORRELATION | Repair build-correlation on feature events so enforcement can ever be promoted to 'block'. COMP-CANON-GUARD phase-1 forensics found all 777 real events across 2.5 months carry build_id: null (feature-events.js emits null outside a build runner; scanGuarded only considers events matching the current buildId) — so the ship-time correlated scan has never been satisfiable and S2b was retired on this finding. Fix the correlation model (or drop correlation as the matching key) before any 'block' promotion is re-specced. | PLANNED |
| 8 | COMP-CANON-INVENTORY | Full canon write-surface inventory (COMP-CANON-GUARD S2): every path that mutates canon outside a typed tool — roadmap-gen, feature-writer, migrate-anon, experiment, roadmap-graph, bin/compose.js (feature create + roadmap generate + init template), server/ideabox-routes — is routed through a typed tool, retired, or declared override_only with a reason, verified at registration. Adds the missing update_feature_fields tool (description/phase/tags/profile on an existing feature). NOTE: this no longer gates a 'block' promotion — S2b was retired on the build_id: null finding, so the payoff is hygiene until COMP-BUILD-CORRELATION lands. | PLANNED |
| 9 | COMP-CANON-OVERRIDE | RETIRED 2026-09-08 — the canon override grant and its ledger/token machinery were removed after audit found no production caller, no recorded incident needing it, and no implementation of its promised ship-time or guard-verify consumers. The surviving canon-guard PreToolUse hook denies direct writes unconditionally. Exceptional repair uses an authorized write outside the hook's reach; a restricted agent escalates. See docs/decisions/2026-09-08-canon-override-grant-retired.md. | KILLED |
| — | COMP-JUDGMENT-BITEMPORAL | KILLED 2026-08-08 — premise disproved. Filed on the belief that amending a judgment position overwrites the belief and the ledger is the only history. Both are false: judgment_position_amend writes a NEW revision (judgment-writer.js:2931+), and the store already carries rev numbering, a `supersedes: <slug>#r<N>` chain, and retraction tombstones. Amendment is already non-destructive by construction. The only true residual — position_revision carries transaction time (provenance.written_at) but no valid-time axis, while facts already have one (fact_at) — is a design question, not a data-loss fix, and is re-filed in the ideabox. See docs/features/COMP-JUDGMENT-BITEMPORAL/killed.md | KILLED |
| — | COMP-JUDGMENT-PRECEDENT | Surface the judgment history that already exists on disk but is invisible. Revisions (`rev`), the `supersedes: <slug>#r<N>` chain, and retraction tombstones are all persisted, but the only read surface — get_judgment_state (judgment-writer.js:3354) — returns the LATEST revision per position and nothing else. Slice A: a trace op that walks a position back through its revisions and supersession chain, exposing what it replaced and why. Purely additive, no schema change, no external dependency. Slice B (semantic precedent search) remains BLOCKED on the unresolved SmartMemory recall failure. Anchor: docs/features/COMP-JUDGMENT-PRECEDENT/plan.md | COMPLETE |

---

## Distribution — PARTIAL

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-UPDATE-NUDGE | **Tell the user they're behind — never update in place.** `compose update` already does the whole job (install-style detection, reinstall/ff-pull, skill refresh, state migration, `healStratumWiring`, MCP-restart warning), but nothing tells you to run it: you learn you're behind only if you happen to run `compose doctor`. A second gap opened when compose 0.3.7 moved stratum from an exact pin to `^0.3.3` — npm won't re-resolve a caret unless something triggers an install, so "compose is current" no longer implies "stratum is current" and a compose-only check calls that state healthy. This slice generalizes `lib/version-check.js` to any package, reads the RESOLVED stratum version from `node_modules` (not the declared range — the range is what drifts), and prints ONE line at three entry points (`init`, `doctor`, `build`/`plan`) naming whichever is behind. Silent when current or on any failure. Deliberately never self-updates: `bin/compose.js` + `lib/**` hold 109 lazy `await import()` sites, so an in-place npm reinstall over a running process lazily loads NEW modules into an OLD graph — mixed-version code in one process, with the long-lived MCP server most exposed. Safe auto-update needs a versioned install (COMP-UPDATE-VERSIONED-INSTALL), not a timing guardrail. | COMPLETE |
| 2 | COMP-UPDATE-VERSIONED-INSTALL | **Make auto-update safe by construction, not by timing.** Compose cannot update itself in place: `bin/compose.js` + `lib/**` hold 109 lazy `await import()` sites, so an `npm install -g @latest` over a running process leaves it importing NEW modules into an OLD module graph — mixed-version code inside one process, worse than stale code and undebuggable from outside, with the long-lived MCP server most exposed. No timing guardrail fixes it, because a CLI invocation cannot know what else is running. The approach worth copying is Claude Code's native install (verified 2026-07-25): versions side by side under `versions/<v>` with a symlink flip to activate, last 3 retained, so nothing a running process depends on is ever overwritten and the next launch picks up the new build. Adopting it means compose stops being a plain npm global: version-directory layout, launcher shim, migration for every existing npm/git install, retention + rollback policy, and version-scoped paths interacting with `healStratumWiring`'s `.mcp.json` entries. Stratum rides along inside the versioned tree, incidentally fixing caret drift. Filed rather than built — COMP-UPDATE-NUDGE ships the notify-only slice first. | PLANNED |
| 3 | COMP-SEMVER-STRICT | **`compareVersions` accepts malformed input and answers confidently.** `compareVersions('1.2.3garbage', '1.2.4')` returns -1 ("behind") instead of null, because the parser uses `Number.parseInt` per component and `parseInt('3garbage')` yields 3 — trailing junk is silently discarded rather than rejected. Reproduced 2026-07-25 during the COMP-UPDATE-NUDGE Task 1 review. Impact today is low: the only inputs are package.json `version` fields and npm registry responses, both well-formed, so the bad path is not currently reachable. It is filed rather than fixed inline because `lib/version-check.js:65-85` is pre-existing shipped code that `compose doctor` and its golden output depend on, and COMP-UPDATE-NUDGE Task 1 was scoped to plumbing — widening it to touch the comparator would have put doctor's output in the blast radius of an unrelated task. Fix: reject any component with non-numeric trailing characters (return null, matching the existing contract for unparseable input), with tests for `1.2.3garbage`, `1.2.x`, `v1.2.3`, and empty components, and a check that doctor's output is unchanged. | COMPLETE |

---

## COMP-AGENT-LANES: Per-subagent lanes for parallel fan-outs — COMPLETE

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-AGENT-LANES | Per-subagent lane visibility for parallel fan-outs in the cockpit. When the lifecycle runs 2-3 agents in parallel (Phase-1 research, Phase-3 competing mandates), the cockpit shows only an aggregate '3 running' counter instead of each worker's mandate label, live status, and streamed output. Completes ITEM-25a's explicitly-deferred agent_run/parallel-step tracking. Cross-repo: Stratum stamps each parallel worker's stream events with a stable scoped step id + human label; Compose renders one lane per worker, reusing the existing AgentPanel per-agent renderer. | COMPLETE |

---

## COMP-AGENTOUT: Dense Agent-Facing Tool Output — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-AGENTOUT-1 | Enforced per-tool output budget. `server/compose-mcp.js:19` declares a 2,000-token soft cap (mcp-connector design Decision 6) as a COMMENT, and per-tool `limit` params implement it ad hoc and inconsistently; nothing fails when a tool blows it. COMP-AUDIT-19 fixed exactly one offender (add_roadmap_entry, 193,821 chars) by hand, which is a treadmill: the next writer that injects a rendered document into its result is undetectable until an agent hits the MCP token cap mid-task. Slice: declare a cap per tool, render every tool's result against a realistic large fixture (compose's own ~190KB roadmap, 350 features) in a test, and FAIL the suite when a result exceeds its declared cap or when a tool has no declared cap at all (an undeclared tool is a failure, not a skip). Prior art: Axiom's `scripts/check-doc-drift.sh` — a claim the gate cannot find is a FAILURE, not a skip. | PLANNED |
| 2 | COMP-AGENTOUT-2 | One greppable line per finding for validate_project/validate_feature/roadmap check/doctor. Today every diagnostic surface renders prose an agent must re-parse, and findings carry no stable identity, so tooling cannot filter by kind and an agent re-derives severity by reading. Adopt Axiom's AXDL shape: all findings flow through ONE structured type with three renderers (human / agent / json-lines) off the same record, so the formats can never disagree about what went wrong. Each finding gets a stable code namespaced by producer plus a wording-independent kebab-case slug, an exact location, and machine-applicable fixes inline (`loc:"msg"~>"replacement"`) rather than as English. One line per finding, colorless, no re-rendered source: `grep -c '^E '` counts errors. A consumer meeting an unknown field must FAIL, not skip (see COMP-SHIP-CONTRACT). Enforced tail: a code with a construction site but no explanation entry, or an explanation entry with no construction site, fails the gate in BOTH directions. Prior art: Axiom docs/diagnostics.md, scripts/check-doc-drift.sh check 1. | PLANNED |
| 3 | COMP-AGENTOUT-3 | Success-path notation: `compose symbols` / a dense read tool answering "what does this feature already declare" in one line per fact. AGENTOUT-2 only fires when something is WRONG; the other constant agent question is what already exists, and today answering it means re-reading feature.json, the folder, the gate log and the links, then re-deriving facts compose already computed. Emit one line per fact — status, phase, complexity, artifacts present/absent, gate state, links and their expect/actual, lifecycle position — with a kind letter deliberately disjoint from AGENTOUT-2's severity letters so a merged stream is never ambiguous. Include the stable feature code as the coordinate (compose already has content identity where Axiom needed to invent NID). Payoff claim to test, not assume: Axiom reports that making the success path greppable immediately exposed a parser bug that pretty-printed output had been absorbing for the life of the project. Prior art: Axiom AXSYM, docs/diagnostics.md. | PLANNED |

---

## COMP-DIST-EXEC: Distributed Execution Across Machines — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| — | COMP-DIST-EXEC | Run a build's parallel agent tasks across multiple machines. Today every task in a parallel dispatch is a `child_process` on the orchestrator host, isolated by a git worktree (`server/agent-spawn.js`, `lib/build.js`), so a build's width is capped by one machine's cores and one machine's rate limits, and the host is a single point of failure mid-build. COMP-AGT-COORD deliberately scoped itself to a single host (design.md, Not-in-scope: "Multi-machine agent distribution"); this feature lifts that limit and inherits its debts. Three known dependencies, not hand-waving: (1) coordination currently goes through the parent or a shared blackboard in process memory, so a remote executor needs that channel over a network with the AGT-7 ordering and delivery guarantees restated for a partitionable link; (2) merge back into the shared build-stream is last-writer-wins today (batch builds share one build-stream), which is a tolerable gap on one host and a correctness bug the moment two machines finish concurrently — the merge queue (COMP-PAR-MERGE-QUEUE) has to become the only door; (3) worktree isolation assumes a shared filesystem, so task dispatch must ship a content-addressed workspace and collect a diff rather than assume a path. Open questions for design: executor discovery and enrolment (reuse the guard trust root, or a separate executor identity?), whether a remote executor is trusted to run lifecycle writes at all or only returns diffs for the orchestrator to apply, and what a partial-host failure does to an in-flight batch. | PLANNED |

---

## COMP-DEPS-AUTOINSTALL: Auto-install required plugin deps — COMPLETE

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| — | COMP-DEPS-AUTOINSTALL | Install the plugins behind missing REQUIRED external deps during compose setup/init/update instead of printing a hint and running degraded. A clean install reported '6 of 12 deps missing (4 required)' and warned the lifecycle would run degraded, so reaching a working state depended on the user reading the report. Manifest entries gain a structured `plugin` spec and `marketplace_source`; the human `install` string is never executed (several entries are prose, and shelling manifest text is an injection surface). Required only, deduped by plugin, marketplace registered and install retried once on a pristine machine, post-install rescan reported. Opt out via --no-install-deps / COMPOSE_NO_PLUGIN_INSTALL=1; doctor stays read-only. Also fixes a scanner bug found while building it: the plugin cache outlives `claude plugin uninstall`, so an uninstalled plugin read as present and auto-install would never have fired. | COMPLETE |

---

## COMP-PRICING: One effective-dated cost model — PARKED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-PRICING | Collapse three hand-maintained price tables into one effective-dated rates contract. `compose/lib/model-pricing.js`, `compose/lib/experiment-pricing.js` and `stratum/ts/src/judge/pricing.ts` are not three copies of one table but three different functions over two token dialects (OpenAI reports input_tokens INCLUSIVE of cached, Anthropic exclusive) and three cache models (derived 1.25x/0.1x multipliers; explicit per-model cacheRead with no write rate; no cache concept at all). That mismatch produced a measured 2.76x overcharge on a real call, caught only because the producer began stating its own amount (see COMP-MODEL-ROUTE `usd_source`). Ships an effective-dated `model -> [{from, until, input, output, cacheRead, cacheWrite, dialect, source}]` contract under `contracts/` with the existing `_source`/`_changelog`/`_consumers` convention, and one `priceCall(model, usage, at)` that takes dialect as DATA rather than branching on a model-ID regex; a receipt prices at its own timestamp, so the terra/sol table divergence becomes two query dates against one history rather than an owner ruling. Pricing stays REPRODUCIBLE, never live: receipts are tamper-evident evidence and a runtime feed would silently defuse the COMP-MODEL-ROUTE gate-5 falsifier. The only external touch is a scheduled CI diff of the pinned snapshot against the LiteLLM community registry, which opens an item and never reaches runtime. Stratum keeps its own copy behind a drift test (no new npm package, no stratum-as-library: its package.json exports nothing and compose consumes it by spawning its bin over MCP). Also folds in the prefix-precedence defect, where the legacy `gpt-5` key prefixes every gpt-5.x model and silently mispriced luna by 35.7x. Out of scope: spark (subscription-billed, no external source exists, stays flagged unverified) and Q3. | PARKED |

---

## COMP-COST-OWNER: One owner for the cost number — PARTIAL

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-COST-OWNER | One owner for "what did this cost", which every sink READS rather than re-derives. Supersedes COMP-PRICING: that feature was filed as a pricing problem, and tracing proved pricing is the small part. One measurement at the connector currently fans out to FIVE independent running totals over different event populations with nothing reconciling them — `usageTotals` (result-normalizer, per step), `accumulator.usd` (persisted sidecar, all nine `recordBuildUsage` sites), `buildCostTotals` (in-memory, ONE site: `build.js:5273-5275`, main steps only), routing receipts (per dispatch), and build-stream events. MEASURED on the retained live-fire run: the ledger and the accumulators agree to the cent at $1.4257732 (delta 0.0000000000) while `build-history.jsonl` reports $1.38900475 and 589,373 tokens against the accumulator's 808,002 — short $0.0367685 (2.6% of spend) and 218,629 tokens (27.1%). Evidence: `docs/features/COMP-COST-OWNER/evidence/three-totals-2026-09-12.md`. Cause: fix/revise/gate-fix/error-carried spend reaches the accumulator and the ledger but never `buildCostTotals`, and `buildCostTotals` is SEEDED from the accumulator at `:3746-3749` on every invocation including resume, so the history cost depends on whether the build was resumed (read-verified, not yet measured). Each sink arrived with a different feature (COMP-OBS-COST, COMP-MODEL-AB, COMP-MODEL-ROUTE, resume support), none found an owner to read from, and each added a defensive `?? 0` that silently converts "unknown" to "free" — five times between measurement and display, ending at `<$0.001` on the cockpit for a call of unknown cost. The receipt path (`build.js:2280-2283`) already does this correctly, stripping an unprovenanced dollar rather than inventing provenance, and is the model. Carries forward from COMP-PRICING: the dialect-as-data pricer, the pinned-registry freshness check (ccusage ships exactly this shape), and deleting the unreachable consumer-side fallback. | COMPLETE |
| 2 | COMP-COST-OWNER-1 | Every ordinary dispatch settles with stratum via an acknowledged receipt OR a usage-bearing stepDone; kickoff (lib/new.js) stops discarding usage | BLOCKED |

---

## COMP-OBS-STATS: Usage statistics — COMPLETE

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-OBS-STATS-1 | Usage statistics view (slice 1): cockpit Usage tab over the dispatch ledger (collectDispatchMetrics day buckets + build-history join): KPI tiles with three-state cost provenance, period comparison, day-bucketed stacked SVG chart, by-model table with an Unknown row | COMPLETE |

---

## COMP-SUBAPP: Sub-apps mounted in Compose — PLANNED

OWNER DECISION: Stratum, Cadence and the wiki stay standalone AND mount in Compose. Order is the row order below (306a-311, then FORGE-DS-1; 306b follows 306a, since 283-286 turned out COMPLETE). 311 is OWNER DECISION. Choir: no row (owner: parked for now). Cross-links: CADENCE-UI-AUTHOR-1 (F50, `cadence/docs/ROADMAP.md`), FORGE-DS-1 (`forge/ROADMAP.md`).

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 306a | COMP-SUBAPP-HOST-1 | One host contract every mounted sub-app receives: selected item (feature code, lane, unit), auth, an attention sink. The cockpit views pass it into each package's data provider; the rooms filter to the selection. No workspace plumbing (that is 306b). No dependency. Split from 306 on 2026-11-02 (owner-chat) so the COMP-SUBAPP rows can start without 283-286. | COMPLETE |
| 306b | COMP-SUBAPP-HOST-WORKSPACE-1 | Add the current workspace to the 306a host contract and pass it through to the three rooms. Depends on 306a and 283-286 (COMP-WORKSPACE-VISION, -SESSIONS, -AGENT-SVR, -FILES; all COMPLETE as of 2026-11-02, so only 306a gates it). | PLANNED |
| 307 | COMP-SUBAPP-ATTENTION-1 | Stratum GatesInbox rows and Compose's own pending gates publish into the cockpit inbox the way Cadence rows already do. One ranked list in the attention sidebar; each row opens the right room. Depends on 306a. | PLANNED |
| 308 | COMP-SUBAPP-CONTEXT-1 | The context panel shows, for the selected feature, its roadmap item, wiki hub, last Stratum run and Cadence unit, using the three existing data clients. Depends on 306a. | PLANNED |
| 309 | COMP-SUBAPP-STRAT-AUTHOR-1 | Mount the Stratum FlowBuilder as a "New pipeline" pane, and DagView + StepDrawer in run detail (existing exports, never mounted in Compose). Save through the Stratum data client. Depends on 306a. | COMPLETE |
| 310 | COMP-SUBAPP-CAD-AUTHOR-1 | Mount the Cadence chain/schedule/limit editor (CADENCE-UI-AUTHOR-1) in CadenceView. Fleet vs Cadence ownership of Sessions/Jobs/Daemon: Fleet is Cadence-fed (settled by D-0019, built in 311). Depends on CADENCE-UI-AUTHOR-1 and 306a. | PLANNED |
| 311 | COMP-SUBAPP-VERB-ROOMS-1 | OWNER DECISION: the cockpit organizes by verb, not by product. Retire the Stratum, Cadence and Wiki product tabs once their bricks are placed in the verb rooms: Roadmap gets Cadence ChainDags beside the graph; Build gets Stratum RunsList/RunDetail/DagView, the FlowBuilder pane (309) and the Cadence editor (310); Review gets the one gate inbox (307); Fleet becomes Cadence-fed (SeatStrip, UnitBelt, LiveLanes, Jobs/Daemon/Sessions) and Compose's own FleetView/FleetPanels merge into it; Library gets the WikiView panes. Product identity survives as a source badge on each row, an "open in <app>" link on detail screens, and a by-source filter in Fleet and Review. Depends on 306a, 307, 309, 310. **Fleet slice landed in COMP-UI-LINKS-1 (2026-11-03):** the Sessions tab Fleet pane is built from Cadence parts (SeatStrip, OwnerAsks, SessionsPanel, JobsPanel, GatePanel, ReadyUnits, VitalsPanel, LedgerTail; cadence `6bdfc58e1e8d`, `b5f32f6284c7`); FleetPanels stays for mobile, ProcessView and the no-Cadence build. **Link rows landed in COMP-UI-LINKS-2 (2026-11-03):** Day, Project home, Dashboard, timelines, Ideas, Journal, Sessions, Past builds, Item detail, Context panel, Decisions, Validate, QA scope, Inbox and Agent stream link through `EntityLink`; no room was retired or restructured. Remaining: source badges and by-source filters in Roadmap, Build, Review and Library, which need the merged rooms this row builds (each room holds one source today). | PARTIAL |

**306a COMP-SUBAPP-HOST-1: acceptance**
- [x] One host contract file defines selection (feature code, lane, unit), auth and attention sink (no workspace field yet): `contracts/subapp-host.schema.json` (new) (compose `contracts/subapp-host.schema.json`; `test/subapp-host.test.js:21`, node 8/8: Compose's host validates, a workspace field, a token in auth and a data value as the sink are refused)
- [x] `src/components/cockpit/StratumView.jsx` (existing) and `src/components/cockpit/CadenceView.jsx` (existing) pass the host into their package `DataClientProvider` (`DataClientProvider host`, read by `useHost()`: stratum e1ca769, cadence a72a07d; `test/ui/subapp-host.test.jsx:37`, `:75`)
- [x] `src/components/cockpit/WikiView.jsx` (existing) passes the host into `WikiDataProvider` (`WikiDataProvider host`, read by `useHost()`: wiki 82bc1c2; `test/ui/subapp-host.test.jsx:106`)
- [x] Each room filters to the selection when one is set, and shows everything when none is set (Stratum runs by feature, the Cadence Board by unit / feature / lane, the wiki opens the feature's hub; a "filtered to" chip with a one-click clear per room; `test/ui/subapp-host.test.jsx:37,47,75,83,106,119`, vitest 6/6)
- [x] Done = select a feature in Roadmap, switch to Stratum, only that feature's runs show (golden flow on the live cockpit) (2026-11-02, live cockpit :5195 after restart on compose 3def991b, Playwright system Chrome 1440x900 dark: COMP-TUI-4 selected in Roadmap Tree; Stratum showed 5 of 5 runs, every one COMP-TUI-4's per `GET /api/stratum-ui/runs`; the chip's clear showed all 515; Cadence Board and Wiki hub scoped to it; console errors 0; shots in `ops/units/COMP-SUBAPP-HOST-1/shots/`)

**306b COMP-SUBAPP-HOST-WORKSPACE-1: acceptance**
- [x] `contracts/subapp-host.schema.json` (306a) gains the current workspace (pinned by test/subapp-host.test.js:41, test/subapp-host.test.js:49)
- [ ] `StratumView.jsx`, `CadenceView.jsx`, `WikiView.jsx` (existing) pass the workspace from the Compose workspace provider (`src/contexts/WorkspaceContext.jsx`, existing) into the host (the builder and the rooms are tested; App's own wiring of the provider into the host memo needs the live cockpit)
- [ ] Switching workspace in the cockpit re-scopes all three rooms (the rooms' re-read on a changed host workspace id is tested; the switch in the live cockpit is not run)

**307 COMP-SUBAPP-ATTENTION-1: acceptance**
- [x] Stratum `GatesInbox` rows (`stratum/ui/src/components/GatesInbox.tsx`, existing) publish through the host attention sink (the same `listGates` read GatesInbox makes, polled by Compose on the notify cadence whichever room is open, so no package change: `src/components/cockpit/notify/gatePublishers.js` (new); mapper `test/notify-gate-sources.test.js:42`, a failed read keeps the last rows and is named unknown `:95`, Stratum absent is no source `:132`)
- [x] Compose pending gates (`src/components/vision/DashboardView.jsx` `PendingGates`, existing) publish through the same sink (App publishes the store's gates on change, PendingGates' own pending rule; `test/notify-gate-sources.test.js:59`, a disconnected store is named unknown `:121`, one row per gate when both sources hold it `:76`)
- [x] Both arrive as typed rows next to Cadence's `attentionAdapter` rows in `src/components/cockpit/notify/notifyLogic.js` (existing) (`sinkAdapter` in `collect`, kinds `stratum-gate`/`compose-gate`, one ranked order `test/notify-gate-sources.test.js:206`; the owner count unchanged `:214`)
- [x] `src/components/vision/AttentionQueueSidebar.jsx` (existing) shows one ranked list across all three sources ("Needs attention", the tray's rows and order: `test/ui/attention-sources.test.jsx:79`; a lost source is named `:132`, `:149`; not yet seen on the live cockpit)
- [x] Each row opens its room (Stratum gate, Compose gate, Cadence unit) (the tray `test/ui/attention-sources.test.jsx:97`, the sidebar `:117`; Cadence rows open the Cadence room, not a unit: the attention rows name a wall, not a unit)

**308 COMP-SUBAPP-CONTEXT-1: acceptance**
- [x] `src/components/cockpit/ContextPanel.jsx` (existing) shows, for the selected feature: roadmap item, wiki hub, last Stratum run, Cadence unit (rendered by `ContextItemDetail`, which mounts inside the panel: `src/components/cockpit/ContextSources.jsx` (new) on the overview tab; mounted data row `test/ui/context-sources.test.jsx:70`, the links `:176`; not yet seen on the live cockpit)
- [x] Data comes only from `src/lib/clients/stratum.js`, `cadence.js`, `wiki.js` (existing); no new fetch paths (clients injected, a `fetch`/`wsFetch` spy fails the test if called: `test/ui/context-sources.test.jsx:57`; no edit to `src/lib/clients/*.js`)
- [x] A source with no data shows an explicit empty state naming the source, never a blank (`test/ui/context-sources.test.jsx:91` empty, `:105` failed read is unavailable, `:128` not connected, `:139` all three fail; picking rules `test/context-sources.test.js:1`)

**309 COMP-SUBAPP-STRAT-AUTHOR-1: acceptance**
- [x] `@smartmemory/stratum-ui/builder` `FlowBuilder` (`stratum/ui/src/builder/FlowBuilder.jsx`, existing) mounted as a "New pipeline" pane in `StratumView.jsx` (compose d63d80a6, pane `src/components/cockpit/StratumBuilderPane.jsx`; post-land review H0 M1 L4, `ops/units/COMP-SUBAPP-STRAT-AUTHOR-1-REVIEW/report.md`)
- [x] `DagView` + `StepDrawer` (`stratum/ui/src/index.ts` exports, existing) mounted in Stratum run detail (already true, no code: `RunDetail` renders both, `stratum/ui/src/components/RunDetail.tsx:87,91`; live 2026-11-02 on the restarted cockpit, a run opened, step `research` selected, `step-drawer` open, console errors 0; shot `ops/units/COMP-SUBAPP-STRAT-AUTHOR-1/shots/2-run-detail-step-drawer.png`)
- [x] A saved pipeline goes through the Stratum data client (`src/lib/clients/stratum.js`, existing) and reopens unchanged (route `server/stratum-spec-routes.js`, node 23/23; review M1 reserved-name shadowing fixed in COMP-SUBAPP-STRAT-AUTHOR-FU-1)
- [x] `src/lib/stratum-ui-stub.js` (existing) covers the new exports so the gate builds without the package (builder exports stubbed in `src/lib/stratum-ui-builder-stub.js` (new); stub build re-run by the review: passed)

**310 COMP-SUBAPP-CAD-AUTHOR-1: acceptance**
- [ ] The CADENCE-UI-AUTHOR-1 editor mounted in `src/components/cockpit/CadenceView.jsx` (existing)
- [ ] `src/lib/cadence-ui-stub.js` (existing) covers the new exports
- [ ] Fleet is Cadence-fed (D-0019): Sessions/Jobs/Daemon render from the Cadence data client in Fleet; the Fleet merge itself is built in 311

**311 COMP-SUBAPP-VERB-ROOMS-1: acceptance**
- [ ] No product name in `src/components/cockpit/ViewTabs.jsx` (existing)
- [ ] Roadmap shows Cadence `ChainDags` (`cadence/ui/src/components/ChainDags.tsx`, existing) beside the graph
- [ ] Build shows Stratum `RunsList`, `RunDetail`, `DagView` (`stratum/ui/src/index.ts` exports, existing), the FlowBuilder pane (309) and the Cadence editor (310)
- [ ] Review shows the one gate inbox (307)
- [ ] Fleet is Cadence-fed: `SeatStrip`, `UnitBelt`, `LiveLanes` (`cadence/ui/src/components/`, existing) plus Jobs/Daemon/Sessions; `src/components/cockpit/FleetView.jsx` and `FleetPanels.jsx` (existing) merged into it
- [ ] Library shows the `WikiView.jsx` (existing) panes
- [ ] Every pane the three product rooms show today is reachable from a verb room
- [ ] Each row carries a source badge; detail screens carry an "open in <app>" link; Fleet and Review have a by-source filter
- [ ] `StratumView.jsx`, `CadenceView.jsx`, `WikiView.jsx` (existing) deleted or reduced to the placed bricks
- [ ] Standalone Stratum, Cadence and wiki shells untouched

---

## COMP-PROJECT: Project model v2 (groups and dependency graph) — PLANNED

OWNER DECISION: a folder is a project, with virtual groupings to sort its repos, and a PyCharm-style dependency graph among its sub-folders, repos and modules. Builds on the existing project model (COMP-COCKPIT-PROJECT-MODEL-1: `server/project-model.js:2-13` reads `<root>/.compose/compose.json` `project: {name, label, lanes, modules}`), never a second registry. Sequenced after the COMP-SUBAPP cycle (306a-311) unless a lane slot is free; neither row may delay it. 313 depends on 312 (nodes are colored and filtered by group); 314 depends on 312 and 313.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 312 | COMP-PROJECT-GROUPS-1 | Virtual groups in the project manifest: `project.groups` maps a group name to repo/module names; a repo in no group shows under "ungrouped"; no per-group store. Project home shows groups as collapsible rows; Roadmap, Fleet and Sessions filter by group. The `project` block gets a contract file (today it is documented only in a code comment). A `group` column in `SmartMemory/WORKSPACE.md` and `forge/ANATOMY.md`. Seed groups in the acceptance list (owner saw the SmartMemory table, not yet confirmed final). | PLANNED |
| 313 | COMP-PROJECT-GRAPH-1 | Dependency graph among a project's sub-folders, repos and modules, extracted deterministically (no LLM): pyproject/uv workspace deps and `[tool.uv.sources]`, package.json deps on sibling packages, Python/JS imports of sibling packages, docker-compose `depends_on`/`image:` refs, CI workflow checkouts of sibling repos, symlinks (`cadence -> forge`). Each edge carries its evidence (file:line). Rendered on the project home with the group filter, nodes colored by group, cycles highlighted; reuse the roadmap-graph render where it fits (`server/project-graph.js` merges feature graphs, not repo dependencies). Also served as JSON for the wiki and Cadence. Depends on 312. | PLANNED |
| 314 | COMP-PROJECT-FEATURE-REPOS-1 | Owner addendum (quote removed): each feature keeps its owning module (its folder's store, as `server/project-graph.js` stamps `module` today) and gains `repos: [...]` DERIVED, never typed: from its units' repo lists in `ops/units/<ID>/` and from commits and CHANGELOG entries that cite the feature code (reuse the `lib/xref-*.js` code parsing where it fits). Group follows from the owning module. The 313 repo graph overlays feature edges (feature -> repos it touches) so "what does 2.0 touch" is a filter. Feature detail shows owner module, touched repos and group. Same graph contract as 313. Depends on 312 and 313. | PLANNED |
| 318 | FORGE-ONTOLOGY-READY-1 | Owner (quote removed): forge apps line up with the project ontology pack while core builds it (ONTO-PROJECT-PACK-1 phases A/B), in parallel, not after. Draft source of truth: `SmartMemory/contracts/project-ontology-bundle.v1.json` + `.md` (identity `<project>:<type>:<key>`). (1) A mapping table per forge app (Compose, Stratum, Cadence, wiki) from its stored shapes to pack types and relations, every gap with file:line; (2) a validation pass of the 425 Compose features, the three manifests and the wiki's records against the pack's property schemas, pass/fail per type; (3) one `ontology/` consumer seam per app importing the pack's generated `.d.ts` and JSON Schemas by path (stubbed against the draft JSON until phase B lands), so no app hand-declares pack types; (4) the fix list becomes follow-up rows under 312-314, not this unit. | PARTIAL |
| 320 | COMP-PROJECT-ONTO-EXPORT-1 | One deterministic exporter in `lib/ontology/` (FORGE-ONTOLOGY-READY-1 seam) that turns the project manifest, feature.json, fluid ideas and the gate log into pack-typed nodes and edges with pack ids `<project>:<Type>:<key>`, the JSON the 313 graph and a core ingest read. Carries the renames the stored shapes need without changing them: `opsLane` to `ops_lane` (gap G3), fluid `handle` as Idea id, not the provider UUID (G5), gate `decision` to `verdict` and the round out of `gate_id` (G6), `links[]` plus the legacy top-level `depends_on`/`supersedes`/`surfaced_by` as `featureLink` (G13), pack ids instead of `project-graph.js` `<module>:<id>` (G4). Gaps in `docs/features/FORGE-ONTOLOGY-READY-1/mapping.md`. Depends on 312. Two inputs from FORGE-ONTOLOGY-READY-1-REVIEW: Feature `phase` comes from the vision store (`lib/lifecycle-modes.js`), never feature.json `phase` (that is the ROADMAP section heading; G1, decided on row 322); and key each Unit by its queue key, never a stored `id` field (two `main-units.json` rows carry `"id": null`, review L2). | PLANNED |
| 321 | COMP-PROJECT-UNIT-REPOS-1 | Derive each unit's repos (pack Unit `repos`, the declared input of 314's `touches`) from its report's Land section and `VERDICT: LANDED <repo> <sha>` lines, because 0 of 3,672 ops queue rows carry `repos` and 59 carry a singular `repo` (gap G2, measured by `docs/features/FORGE-ONTOLOGY-READY-1/validate.py`). Also gives landed shas their repo (pack Commit needs `repo`). Before 314. | PLANNED |
| 322 | COMP-PROJECT-ONTO-PACK-FIT-1 | Take the pack-side questions to core's ONTO-PROJECT-PACK-1 and apply the answers on the forge side: Feature `phase` is documented as lifecycle phase but feature.json `phase` holds the ROADMAP section heading, 67 distinct values (G1); **decided 2026-11-02 by the pack owner (sm20-lead, via main-coord): option (a)**, pack `phase` is the lifecycle phase read from Compose's vision store (values owned by `lib/lifecycle-modes.js`), the section heading stays Compose-only, and the pack's Feature `_source_of_truth` note is corrected core-side; this row's exporter reads `phase` from the vision store, never from feature.json; feature.json `group` is an epic code that collides by name with pack Group (G11); no Feature to Commit relation for `completions[].commit_sha` (G14); no slot for the 313 extractor `kind` on `dependsOn` (G15); Idea `attention` has no producer, is it `priority`? (G7); Seat key `seat<N>` does not fit the `codex` and `max` accounts (G10). Gaps in `docs/features/FORGE-ONTOLOGY-READY-1/mapping.md`. | PLANNED |
| 323 | WIKI-ONTO-KEYS-1 | Wiki records carry the pack keys next to their own ids: `wiki_feature` exposes `feature_id` as the Feature code and `roadmap_status` as status, `wiki_entry` decisions carry their `D-NNNN` and ideas their `IDEA-N` (today the entry id is a content hash and the key sits in the text), `wiki_doc` paths get a repository key (gap G12). Belongs with the record packs of WIKI-PROJECT-1 (316); depends on 316. | PLANNED |
| 324 | COMP-PROJECT-ONTO-GENERATED-1 | When core's ONTO-PROJECT-PACK-1 phase B ships generated `.d.ts` and JSON Schemas, the four `ontology/` seams (Compose `lib/ontology`, Stratum and Cadence `ui/src/ontology`, wiki `wiki-components/src/ontology`) take them instead of the stub rendered by `lib/ontology/gen-stub.js` (each seam's resolver already reports `source: generated`), and the four resolver copies collapse into one once the pack is published as a package the apps can depend on. Depends on ONTO-PROJECT-PACK-1 phase B. | PLANNED |

**312 COMP-PROJECT-GROUPS-1: acceptance**
- [ ] `contracts/project-manifest.schema.json` (new) defines the existing `project` block (`name`, `label`, `lanes`, `modules`) plus `groups` (name to member names); `server/project-model.js` (existing) validates against it and reports an unknown member visibly
- [ ] `server/project-model.js` (existing) returns each project's groups with an "ungrouped" bucket for members in no group
- [ ] Project home (`src/components/vision/ProjectsHome.jsx`, existing) shows groups as collapsible rows
- [ ] Roadmap, Fleet and Sessions views filter by group
- [ ] `SmartMemory/WORKSPACE.md` and `forge/ANATOMY.md` (existing) carry a `group` column matching the manifests
- [ ] Seeded (SmartMemory, owner to confirm): Platform = core, common, service, client, sdk-js, mcp, worker, connectors, graph, capture; Apps = studio, web, admin, viewer, insights, hub, smartmemory-hub, adapt-ui; Products = maya, video, comply, monitor; Integrations = cc-skills, obsidian; Quality = e2e, benchmarks, agent-security-evals; Ops and docs = ops, infra, docs, wiki, design-system; Frozen = hub-base44, wiki-base44, gtm, slides, video-editor, test. Forge: cockpit = compose; execution = stratum, cadence; knowledge = wiki (once moved)

**313 COMP-PROJECT-GRAPH-1: acceptance**
- [ ] `contracts/project-dep-graph.schema.json` (new): nodes (member, group, path), edges (from, to, kind, evidence `file:line`)
- [ ] Deterministic extractors, one per edge kind (pyproject/uv, package.json, imports, docker-compose, CI checkouts, symlinks), each with a test on a fixture project
- [ ] A read-only route serves a project's graph as JSON (for the wiki and Cadence)
- [ ] Project home renders the graph with the group filter, nodes colored by group, cycles highlighted, each edge's evidence on hover/click
- [ ] Done = the SmartMemory project's graph shows the service -> core and service -> common edges with file:line evidence, and any cycle it finds is highlighted

**314 COMP-PROJECT-FEATURE-REPOS-1: acceptance**
- [ ] `contracts/project-dep-graph.schema.json` (313) gains feature nodes (code, owner module, group) and feature -> repo edges, each with its evidence (unit file or commit sha / CHANGELOG file:line)
- [ ] A deterministic deriver reads unit repo lists and feature-code citations in commits and CHANGELOGs; no field is hand-typed, and a feature with no evidence shows "no repos found", never an empty silent list
- [ ] The graph has a feature filter: picking a feature (or a release tag such as 2.0) highlights the repos it touches
- [ ] Item detail (`src/components/vision/ItemDetailPanel.jsx`, existing) shows owner module, touched repos and group

---

## FORGE-WIKI: the wiki moves to forge and becomes project-independent — PLANNED

OWNER DECISION: the wiki moves to `forge/wiki`, Shape 1 of `ops/units/WIKI-TO-FORGE-1/inventory.md` (full move, GitHub rename to `wiki`), then the first project-config extraction. forge-lead owns both (D-0022 lane), with the handover from wiki-lead. Order: 315, then 316, then 317. 315 runs only when no job has a wiki worktree open: after 306a and WIKI-UI-LINKS-1 land (both edit the wiki), before 306b.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 315 | WIKI-TO-FORGE-1 | Move `SmartMemory/smart-memory-wiki` to `forge/wiki` with a plain `mv` (never a re-clone: 56 local branches, worktrees, untracked `.claude/`), rename the GitHub repo to `smartmemory/wiki` as smartmem-dev, repair worktrees, rebuild the venv and UI deps, reinstall the Mac wiki in the same unit (downtime minutes), and sweep the 32 reference sites in 9 repos (inventory section 6, 24 steps). One shared "where does repo X live" helper in the ops scripts (SmartMemory first, then forge) fixes inventory #30-#33 for compose and stratum too. No server touched, no data migration, Docker image and `~/.config/smartmemory-wiki` names unchanged, historical ledger and unit records untouched. | PLANNED |
| 316 | WIKI-PROJECT-1 | First config-extraction unit (inventory section 8, end): the wiki reads a project's `.compose/compose.json` for name, label, repos and paths (A1), a `wiki` key in the same manifest holds the instance profile (A2), feature seeds come from Compose `feature.json` (A6), enricher input paths come from the manifest (A7), the Mac install takes an instance name, the UI title comes from the project label (A15). The rest of section 8 (A3, A4, A9-A12, H15, H23) is row 317. Depends on 315. | PLANNED |
| 317 | WIKI-PROJECT-2 | The full path to a real second wiki instance (after 316 a forge wiki is Mac-only and reuses SmartMemory's workspace label internally): workspace and host labels declared by config instead of baked into the 7 contract schemas and 26 plugin manifests (inventory A3, H15), a per-project deploy profile (a server or none, A4), graph area colours and privacy lists from the project config (A11 via COMP-PROJECT-GROUPS-1, A12), and the ops-ledger parser plus the SmartMemory features index behind the record-type pack (A9, A7). Depends on 316 (and 312 for area colours). | PLANNED |
| 319 | WIKI-NOTE-SCREEN-1 | The wiki publishes its note reader as a screen in `@wiki/components` (it exports Search, Decisions, Sources, FeatureHub, AreaDocs and Ledger but no note reader, so Compose can show a doc only through an iframe), reading through the injected data client; Compose's Document pane renders it natively and the iframe goes. Owner shape 10-30 23:52 (screens as components, data client injected); gap raised by the owner; the interim embed route ships in WIKI-UI-LINKS-1. After 316/317. | PLANNED |

**315 WIKI-TO-FORGE-1: acceptance**
- [ ] Preconditions probed before step 1 (a false one stops the move): a Mac note id is unchanged before and after a path move (inventory section 2: ids believed scoped by `source_id` + repo-relative path, unverified); Compose's project check flags the dead `SmartMemory/.compose/compose.json` module path (inventory #21, unverified)
- [ ] `~/work/forge/wiki` is the checkout, moved with `mv`; every local branch and worktree survives (`git branch | wc -l` and `git worktree list` equal before and after)
- [ ] GitHub repo is `smartmemory/wiki`; the push URL starts with `git@github-smartmem-dev:smartmemory/`
- [ ] The Mac wiki answers on 8791 from the new path, and the bridge answers on 8792
- [ ] `wiki-components-link.js` (existing) finds `forge/wiki`; the Compose Wiki tab loads from it
- [ ] An ops-scripts repo-path helper (new) is used by `sync_main_checkouts.py`, `remote_job.py`, `batch_review.py`, `worktree_sweep.py`, `stamp_sweep.py` and `codex_attr.py` (existing), with tests covering a SmartMemory repo, a forge repo and the wiki
- [ ] `forge/.compose/compose.json` lists module `wiki`; `SmartMemory/.compose/compose.json` and `WORKSPACE.md` no longer do
- [ ] A server deploy dry run from the new path is clean; the server is not otherwise touched

**316 WIKI-PROJECT-1: acceptance**
- [ ] Preconditions (inventory section 8): a Mac instance with a non-SmartMemory config, its own reserved port and Mongo database serves `/health` and a search; it writes nothing to SmartMemory stores; `config/page_slots.yaml` and `contracts/screen_map.yaml` carry no SmartMemory specifics
- [ ] `wiki/spine/project.py` (new) reads the project manifest; for SmartMemory, generated plus extra sources equal today's 33 Mac sources (diff test)
- [ ] The manifest `wiki` key has a contract; hand-written `config/wiki.{mac,server}.yaml` keep working
- [ ] Done = a forge instance (`--project ~/work/forge`) shows compose, stratum and cadence docs and the compose feature folders with status from `feature.json`; a missing manifest path logs a WARNING (no silent empty hub)

**317 WIKI-PROJECT-2: acceptance**
- [ ] Workspace ids and host roles come from a `workspaces:` / `profiles:` config block; none of the 7 contract schemas or 26 plugin manifests names `wiki-eng` or a host directly (grep proves it)
- [ ] A project's deploy profile is `server` or `none`; a `none` instance installs and runs Mac-only with no server reference
- [ ] Graph area colours read the project's groups (312) with the `UNMAPPED` fallback; privacy deny lists and link hosts are per-instance config, the deny logic unchanged
- [ ] The ops-ledger parser and the SmartMemory features index load only when the instance enables the smartmemory record-type pack
- [ ] Done = a second instance under its own workspace label (not `wiki-eng`) runs, indexes its project and serves search; the SmartMemory instance's projection over the test fixtures is unchanged

**318 FORGE-ONTOLOGY-READY-1: acceptance**
- [x] `docs/features/FORGE-ONTOLOGY-READY-1/mapping.md` (new): per app, stored shape -> pack type/relation (feature.json -> Feature + featureLink/ownedBy/touches; `.compose/compose.json` project/modules/lanes -> Project/Module/Lane + partOf/inGroup; 313 graph -> dependsOn; ideabox -> Idea + promotedTo; Stratum runs/gates -> Session/Gate + gatedBy; Cadence -> Unit/Seat + inLane/assignedSeat; wiki records), and every gap (stored field with no home, pack type never produced) with file:line
- [ ] `docs/features/FORGE-ONTOLOGY-READY-1/validation.md` (new): pass/fail counts per type for the 425 Compose features, the three manifests and the wiki's current records, run through the pack's property schemas (core `record_schema` via a script until generated JSON Schemas exist) (run for 377 feature.json in 425 folders, both project manifests, the host manifest has no project block, and the wiki fixture corpus; live wiki records not run: the 8791 GET API needs the local owner token)
- [x] One `ontology/` seam per app (Compose, Stratum, Cadence, wiki) imports the pack's generated types and schemas by path from the core checkout, stubbed against the draft JSON until phase B (stubs rendered from the draft by `lib/ontology/gen-stub.js`, drift-checked against the pack each seam resolves: `test/ontology-seam.test.js`, Stratum/Cadence `ui/tests/ontology-seam.test.ts`, wiki `ui/test/ontology-seam.test.js`)
- [x] Zero hand-declared duplicates of pack types in forge after the seam lands (grep proves it) (Cadence `Seat` and Compose `FeatureJson` now import from the seam; the grep and every non-duplicate it hits are in the unit report)
- [x] Follow-up rows for the fix list filed under 312-314 (rows 320-324)

---

## COMP-VERIFY: Verification that proves the outcome — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-VERIFY-FLOW-1 | **C1, BUILD NOW.** A project can prove a user flow before a feature is called done: an opt-in, project-declared flow command (start, drive, inspect, clean up) with frozen expected outcomes, run by Compose and bound to the completion as evidence, so "tests pass" is no longer the only proof. Own-use incidents: pipeline edit lost all 62 dependency edges on save/reload (I17), builder Save missed a blur-committed edit (I18). Extends lib/completion-gate.js, lib/evidence.js and the compose skill. Out: a universal browser agent, a new daemon, any default-on gate. Real-use notes, plan and build brief in docs/features/COMP-VERIFY-FLOW-1/. Source: an internal review | PLANNED |
| 2 | COMP-SETUP-PREFLIGHT-1 | **C3, BUILD NOW.** Cheap setup failures are found before expensive verification and review: before a full test gate or a review stage, Compose checks the prerequisites that run truly depends on (engine artifact present and stable for the run, no other live verification run on the same repo, project-declared cheap checks) and reports a visible SETUP-FAIL instead of a product red; expensive stages actually wait for cheaper tiers. Own-use incidents: full gate red because the Stratum engine artifact was rebuilt mid-gate (I19), landing blocked after 2 full runs by a leak gate blaming a concurrent test's worktree (I13). Extends lib/build.js, lib/gate-tiers.js and the existing preflight/startup checks (lib/codex-preflight.js pattern, lib/hooks-status.js). Out: a new daemon, a rewrite of the COMP-GOLDEN-LEAK-RACE-1 repair, any default-on new gate. Notes, plan and build brief in docs/features/COMP-SETUP-PREFLIGHT-1/. Source: an internal review | PLANNED |
| 3 | COMP-EVIDENCE-OBSERVE-1 | **C6, ROADMAP.** Evidence refusals carry their reason and a new consumer can observe them before they block (per-consumer observe/enforce), and a receipt can record what was verified and any approved process exception. Own-use: true bridge-deploy claims refused because the sha receipt required the default branch, one class seen on 4 deploys (I12). TRIGGER: the next evidence-contract release, or the first consumer needing deploy-branch receipts. Fix receipt semantics before enforcement; no per-commit stamp, no automatic bypass of security checks. Extends lib/evidence.js, lib/evidence-cli.js, contracts/evidence.schema.json. Source: an internal review | PARKED |
| 4 | COMP-FLAKE-DISPOSITION-1 | **C9, ROADMAP.** An unreliable check gets a diagnosis and a disposition (original failure, cause, change, retain/delete reason), not another attempt; reruns use the failing ids, not an unqualified whole-suite retry. Own-use: leak-gate false blame (I13), push suite 2/1139 red under load then green alone (I14). TRIGGER: the next reproduced repeated test failure in dogfood use, or the next bug-fix pipeline revision. Never delete a valuable security check to finish; never label an unresolved product fault a flake. Extends pipelines/bug-fix.stratum.yaml and run history. Source: an internal review | PARKED |
| 5 | COMP-REVIEW-PROVENANCE-1 | **C5, ROADMAP.** A review result names the commit and diff it reviewed, where its criteria came from, why each finding matters, and whether a finding is new or pre-existing. 0 direct Compose incidents (ops I09/I10 are adjacent motivation only). TRIGGER: the next review-result contract revision, or a consumer asking to enforce candidate-bound review. Start with provenance and explanations; protected base criteria only on a demonstrated need; no new default custody gate. Extends lib/review-prompt.js, contracts/review-result.json. Source: an internal review | PARKED |
| 6 | COMP-VERIFY-DIFF-1 | **C2, ROADMAP.** Optional old-versus-new behaviour comparison: project-supplied baseline and candidate commands, comparator, normalization and approved expected differences, run through the completion-gate command path. 0 direct Compose incidents (SmartMemory demand only). TRIGGER: a migration or backend-comparison consumer supplies a real scenario and a deterministic oracle. Start with that one adapter; no production sampling, no global corpus service, no mandatory property-test lane. Extends lib/completion-gate.js, lib/evidence.js. Source: an internal review | PARKED |
| 7 | COMP-REVIEW-CARRY-1 | **C4, ROADMAP.** The review prompt carries prior-round findings and their dispositions, and a blocked verification run says how it resumes. 0 attributable incidents. TRIGGER: the next revision of the review-fix/history interface, or a lost-finding incident. Round policy unchanged; no automatic escape after two blocks; no unreviewed continuation through a security stop. Extends lib/review-prompt.js, server/vision-routes.js abort reason. Source: an internal review | PARKED |
| 8 | COMP-PRUNE-SCHEDULE-1 | **C10.** Schedule automatic cleanup of every consumer project's tests, instructions and Markdown. Source: an internal review **KILLED (2026-11-17):** C10 REJECTED 2026-11-17 (owner request): a universal scheduled cleanup of every project's tests, rules and Markdown has 0 Compose incidents behind it and the one harmful-cut incident argues for consumer proof, not more automatic deletion; the human-chosen cut list (lib/context-budget.js) and lesson retirement suggestions stay. | KILLED |
| 9 | COMP-LESSON-ADMIT-1 | **C8.** Universal incident checklist and lesson-admission system (PR/comment/revert ingestion, diff predicates, multi-agent admission votes). Source: an internal review **KILLED (2026-11-17):** C8 REJECTED 2026-11-17 (owner request): a diff-triggered lesson system with fixed PR, vote and critic admission rituals has 0 attributable incidents; lib/qa-scoping.js and Stratum learn (recurrence, candidate staging, reasoned retirement) already cover it and get extended only on a demonstrated consumer miss. | KILLED |
| 10 | COMP-REVIEWER-EVAL-1 | **C7.** Reviewer-quality evaluation product: labeled incidents, matched clean changes, replay snapshots, held-out tuning/test sets, recall before/after confidence filtering. Source: an internal review **KILLED (2026-11-17):** C7 REJECTED for now 2026-11-17 (owner request): a reviewer benchmark and grading service (labels, answer-key replay, held-out sets) has 0 reviewer-quality incidents and is large ongoing work at one owner plus agents; reconsider only on a measured reviewer miss or filter loss, or a paying consumer need. | KILLED |
| 11 | COMP-PRUNE-PROPOSE-1 | **C10b, ROADMAP.** A pruner that proposes and a person approves: on a schedule or on demand, Compose lists candidate cuts in a project's tests, rules and Markdown (dead, duplicate, never-loaded, permanently red or skipped), each with who still uses it and what covers it instead; nothing is deleted until a person approves that item, and an approved cut is reversible. Owner: (quotes removed) (to owner-chat's offer of a propose-and-approve version instead of the killed automatic scheduler COMP-PRUNE-SCHEDULE-1). TRIGGER: the next measured context-growth review or test-teardown round in dogfood use. Never auto-deletes; security, tenancy and ownership checks are never proposed without equivalent coverage named. Extends lib/context-budget.js, lib/learn-summary.js and Stratum learn/outcomes retirement reviews. Source: an internal review (C10). | PARKED |
| 12 | COMP-VERIFY-PROVE-1 | A bug fix proves itself mechanically: Compose runs the reproduce test (or a COMP-VERIFY-FLOW-1 flow) on the base commit and on the fix commit, and records a receipt only when it fails on base and passes on head (exit codes: proved / not proved / app failed to start / failed before its assertion). Today pipelines/bug-fix.stratum.yaml:126-134 asks the agent to write a test that "must fail before any fix" but its ensure only checks outcome == complete, so the fail-on-base half is self-reported. Opt-in evidence kind bound to the completion, not a new default gate. Extends lib/completion-gate.js, lib/evidence.js, the bug-fix pipeline reproduce/verify steps; builds on COMP-VERIFY-FLOW-1. Pattern from t3code scripts/prove-scenario.ts. Notes in docs/features/COMP-VERIFY-PROVE-1/source.md | PLANNED |
| 13 | COMP-PROMPT-EVAL-1 | Evals for the text models read: MCP tool descriptions and schemas, pipeline step prompts, review and brief templates. One eval first (compose MCP tool use or the review prompt): cases are data, each from a real incident and added before the fix (fails on the old text, passes on the new), control cases where the right action is ordinary work, several samples per case (fails at half or more), compared against a baseline on the same model; the eval imports the live text from source, never a copy; runs on demand, never in CI (paid). No shared eval library until a second eval needs it. Narrower than the killed COMP-REVIEWER-EVAL-1 (no reviewer benchmark, no held-out sets). Pattern from t3code evals/README.md. Notes in docs/features/COMP-PROMPT-EVAL-1/source.md | PLANNED |

---

## COMP-DOGFOOD-POSTLAND: post-land review follow-ups (forge-catch-1 2026-11-21) — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-LAUNCH-GATE-POSTLAND-FIX-1 | Bug: land n3/forge-fix-1 (ops a44219c30803 + compose 168408929346; Opus review HIGH=0 MEDIUM=0). Fixes 4 real MEDIUMs from COMP-DOGFOOD-LAUNCH-GATE-1 post-land review: refused worker shows RUNNING (F1), resume refusal lost after running (F2), spool replay erases a late event (F3, data loss, reproduced on ops main), duplicate launch events (F5). Verdict: ops units/COMP-DOGFOOD-LAUNCH-GATE-1/verdict-review-postland-codex.md | COMPLETE |
| 2 | COMP-DOGFOOD-BATCH-POSTLAND-FIX-1 | Bug: land compose n3/forge-fix-3 d70124d2a709 (Opus review HIGH=0 MEDIUM=0). Fixes 5 real MEDIUMs from COMP-DOGFOOD-BATCH-1 post-land review: tag accepted as branch tip, guarded completion drops the sibling repo, clean flag overrides a repeated class, old loops keep the old round cap, old receipts unreadable. Verdict: ops units/COMP-DOGFOOD-BATCH-1/verdict-review-postland-codex.md | COMPLETE |
| 3 | COMP-OWNER-QUEUE-POSTLAND-FIX-1 | Bug: land ops n3/forge-fix-2 ec3b603e7406 (Opus review HIGH=0 MEDIUM=0). Fixes 3 real MEDIUMs from COMP-DOGFOOD-OWNER-QUEUE-NAMED-1 post-land review: live tick skips an owner answer under a scratch queue env, scratch spool uses the live transport, outbox override reaches the live chat. Verdict: ops units/COMP-DOGFOOD-OWNER-QUEUE-NAMED-1/verdict-review-postland-codex.md | COMPLETE |

---

## COMP-LIVE-PLAN: Change a running work plan (owner) — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-LIVE-PLAN-EDIT-1 | Change a running work plan: the plan (a DAG of steps) lives in Compose, and every change to it while it runs is a logged record: add a step, remove a step not yet started, reorder, re-point a step (brief, model, seat, environment), hold and release, stop a running step. Cadence picks the next ready step from the plan; Stratum or the land tool runs it (earlier shape decision: Compose plans, Cadence picks, Stratum runs). Today the ops coordinator chains lands and launches as shell waiters that cannot be reordered once started. Compose already has a build DAG and ready pump (`lib/build.js`) for one feature's steps; what is new is an editable, logged plan across lands and launches. Owner (to owner-chat): (quotes removed). Default by owner-chat, not owner-set: a change never lets two lands run at once, never drops a security review, never loses a step silently (a removed step stays in the log with who and why). An owner order to stop or reorder passes with his quoted words, once, logged (owner request). Start HELD until the owner lifts the Compose hold (build work waits for the demo, bug fixes and hardening). Filing only, nothing built. Plan: docs/features/COMP-LIVE-PLAN-EDIT-1/plan.md Owner: (quote removed). Compose may create a workflow on the fly and hand it to Stratum to run. | PLANNED |

---

## COMP-UI-AUDIT-FIXES: UI wiring and UX audit follow-ups (COMP-UI-WIRING-AUDIT-1, 2026-11-24) — IN_PROGRESS

Source: ops `units/COMP-UI-WIRING-AUDIT-1/report-wiring.md` (row numbers `W<n>`) and `report-ux.md` (finding ids `UX-<id>`). The batch row fixes the 3 blockers, 4 dead controls and 7 broken contracts (owner request). The rest are filed here and not chased. Wiring rows 1, 3, 5, 6 and 26 get their error toast from COMP-APICALL-ERRORS-1 (`apiCall` notifies centrally), and rows 2, 4 and 7 are fixed there, so they are not filed again.

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-UI-AUDIT-FIXES-1 | Batch: tab focus ring (UX-X1), desktop New idea (UX-F6), Settings hook order (UX-F12), dead Canvas and three dead websocket branches (W8, W14-16), pipeline dots, timeline, Sessions tab, track, focus filter, graph overlays and phone save on their stored contracts (W19, W20, W22-25, W29), dev proxy follows PORT. Report: ops units/COMP-UI-AUDIT-FIXES-1/report-build.md | IN_PROGRESS |
| 2 | COMP-UI-AUDIT-W9-1 | Bug: build refresh and the 5 s build poll have no `r.ok` check and `.catch(() => {})` (`App.jsx`, `VisionTracker.jsx`, `useVisionStore.js`), and the server maps a corrupt `active-build.json` to `{state:null}`, so a server error shows a running build as no build. | PLANNED |
| 3 | COMP-UI-AUDIT-W10-1 | Bug: the header theme toggle PATCHes `/api/settings` with `.catch(() => {})`, so a failed save is silent and other devices keep the old theme. | PLANNED |
| 4 | COMP-UI-AUDIT-W11-1 | Bug: Colleague panel Repair posts `/api/ideabox/render` with `.catch(() => {})` and never shows the result. | PLANNED |
| 5 | COMP-UI-AUDIT-W12-1 | Bug: Ops strip and step detail set the iteration budget from the body with no `r.ok` check, so a 400 `{error}` becomes the budget. | PLANNED |
| 6 | COMP-UI-AUDIT-W13-1 | Bug: pipeline editor Clear chat wipes local messages without checking the DELETE result, so a refused clear comes back on reload. | PLANNED |
| 7 | COMP-UI-AUDIT-W17-1 | Bug: the Recorded Completion badge reads `r.json()` with no `r.ok` check and shows "No recorded completion." when the read failed. | PLANNED |
| 8 | COMP-UI-AUDIT-W18-1 | Bug: the item detail Sessions list sets `[]` on a read error, which looks the same as no sessions. | PLANNED |
| 9 | COMP-UI-AUDIT-W27-1 | Bug: Ideabox triage Priority, Kill and Promote use `try/finally` with no `catch`, so a refused action is an unhandled rejection with no message. | PLANNED |
| 10 | COMP-UI-AUDIT-W28-1 | Bug: QA scope shows "No feature found" for every `found:false`, including the server's `no workspace root` and `featureCode required` errors. | PLANNED |
| 11 | COMP-UI-AUDIT-W21-1 | Bug: the Day ribbon mark Reverse fallback navigates to `fleet`, which is not a view key, so the click does nothing when the inbox drawer is not mounted. | PLANNED |
| 12 | COMP-UI-AUDIT-W30-1 | Orphan route: `POST /api/agent/gc` has no caller. Wire a cleanup control or remove it. | PLANNED |
| 13 | COMP-UI-AUDIT-W31-1 | Orphan route: `GET /api/agents` has no caller (the UI uses `/api/agents/tree`). | PLANNED |
| 14 | COMP-UI-AUDIT-W32-1 | Orphan routes: `POST /api/canvas/open`, `/scroll`, `/close` have no UI since the dead `Canvas.jsx` was removed (COMP-UI-AUDIT-FIXES-1). Decide: show agent-opened files somewhere, or remove the routes. | PLANNED |
| 15 | COMP-UI-AUDIT-W33-1 | Orphan routes: `GET /api/features/scan` and `POST /api/features/seed` have no caller, so only a restart re-scans features. | PLANNED |
| 16 | COMP-UI-AUDIT-W34-1 | Orphan route: `GET /api/pipeline/templates/:id/spec` has no caller, so a template cannot be previewed. | PLANNED |
| 17 | COMP-UI-AUDIT-W35-1 | Orphan route: `GET /api/status` has no caller (the UI uses `/api/health`). | PLANNED |
| 18 | COMP-UI-AUDIT-W36-1 | Orphan routes: `POST /api/stratum/bind` and `/api/stratum/audit/:itemId` have no caller. | PLANNED |
| 19 | COMP-UI-AUDIT-W37-1 | Orphan routes: the `/api/stratum/flows` and `/gates/.../approve\|reject\|revise` API sits unused beside `/api/stratum-ui/*`, a second way to approve one gate. Remove or document. | PLANNED |
| 20 | COMP-UI-AUDIT-W38-1 | Orphan routes: `lifecycle/skip` and `lifecycle/branch-lineage` have no UI, CLI or MCP caller. | PLANNED |
| 21 | COMP-UI-AUDIT-W39-1 | Orphan route: `GET /api/vision/summary` has no caller. | PLANNED |
| 22 | COMP-UI-AUDIT-W40-1 | Orphan route: `GET /api/evidence/:id` has no caller, so the evidence chip cannot open a receipt. | PLANNED |
| 23 | COMP-UI-AUDIT-UX-X2-1 | UX: one view has several names (Dashboard / Project home, Items / List, Pipeline / Live build, Pipeline Editor / Flow editor, Ideabox / Ideas). One label per key across tabs, palette and mobile. | PLANNED |
| 24 | COMP-UI-AUDIT-UX-X3-1 | UX: helper text at `text-muted-foreground/30..60` falls under 4.5:1 (token-computed). Floor it or add a passing token. | PLANNED |
| 25 | COMP-UI-AUDIT-UX-X4-1 | UX: mobile bottom nav sets `aria-pressed` on `role="tab"` buttons. Use `aria-selected`. | PLANNED |
| 26 | COMP-UI-AUDIT-UX-F1-1 | UX: Day ribbon lane segments are SVG rects with mouse-only tooltips. Make them focusable or give lanes a list view. | PLANNED |
| 27 | COMP-UI-AUDIT-UX-F2-1 | UX: Day lane empty phrases "nothing in this window" and "not recorded in this window" differ by one word but mean different things. | PLANNED |
| 28 | COMP-UI-AUDIT-UX-F3-1 | UX: Project home empty state shows the terminal command at about 3.3:1 and does not say how it differs from the button. | PLANNED |
| 29 | COMP-UI-AUDIT-UX-F4-1 | UX: "No items yet." on Project home where the product says features. | PLANNED |
| 30 | COMP-UI-AUDIT-UX-F5-1 | UX: Ideas shows "No ideas yet" when a filter hid existing ideas, and Matrix mode has no empty state. | PLANNED |
| 31 | COMP-UI-AUDIT-UX-F7-1 | UX: the Graph toggle tooltip names the internal field `mapsTo`. | PLANNED |
| 32 | COMP-UI-AUDIT-UX-F8-1 | UX: Builds shows "No past builds yet" when a feature filter hides them, and uses the internal word "killed". | PLANNED |
| 33 | COMP-UI-AUDIT-UX-F9-1 | UX: Gates "Show all N resolved gates" shows at most 50, and the empty state does not say what a gate is. | PLANNED |
| 34 | COMP-UI-AUDIT-UX-F10-1 | UX: a `?view=cadence` link where the package is absent gets the unknown-view handling, not a "not installed here" screen. | PLANNED |
| 35 | COMP-UI-AUDIT-UX-F11-1 | UX: Wiki shows "grouping by feature aspect is not built yet" as a UI string. Hide the control until it works. | PLANNED |
| 36 | COMP-UI-AUDIT-UX-F13-1 | UX: mobile Status says "Fleet status is not available on this host." with no next step. | PLANNED |
| 37 | COMP-UI-AUDIT-UX-F14-1 | UX: mobile Status cards look tappable but have no actions. | PLANNED |

---

## COMP-ROADMAP-SCREEN: the roadmap screen (owner order) — IN_PROGRESS

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-ROADMAP-SCREEN-MAP-FINISH-1 | The map page is the roadmap screen: the list way is retired, the Map sub-tab stays; titles wrap, all drift chips show, counts are singular-aware, a flag filter and a server-side search work over the whole level, a feature row shows its roadmap file and line and a task row its unit folder with the existing local opener. OWNER PICK (to owner-chat): the new map page is the roadmap screen, the other one is deleted. The option wording is owner-chat's, not the owner's. Reads the test slice only: switching to the real roadmap is not built (see ops units/COMP-ROADMAP-SCREEN-MAP-FINISH-1/report.md). Builds on COMP-ROADMAP-SCREEN-TWO-WAYS-1 and COMP-ROADMAP-MAP-READ-1. | IN_PROGRESS |

---

## COMP-CONTEXT-ENGINE: Our own context engine — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-CONTEXT-ENGINE | **Our own context engine.** A standing index of a project's code across repos, with commit history, docs and tickets, kept current as files change and served to any agent as a retrieval tool over MCP, so a build step gets the relevant callers, types, tests and prior decisions without broad file reads. Built on SmartMemory code intelligence through the SDK and grown from STRAT-CODEGRAPH-1 to 3, which today are optional and warn-only. Filed from the 2026-12-13 competitive comparison, owner order the same day. Down the road, not scheduled. | PLANNED |

---

## COMP-CLOUD-AGENTS: Cloud agents with triggers — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-CLOUD-AGENTS | **Cloud agents with triggers.** Run a Compose lifecycle or a single step on a remote sandboxed machine with no laptop open, started by an event: a GitHub push, PR or issue, a chat message, a tracker ticket, a webhook or a schedule. Gates, postconditions and evidence receipts apply exactly as in a local build, and a gate can be answered from the mobile cockpit. Builds on COMP-DIST-EXEC (tasks across machines). Filed from the 2026-12-13 competitive comparison, owner order the same day. Down the road, not scheduled. | PLANNED |

---

## COMP-ENTERPRISE: Enterprise checklist — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-ENTERPRISE | **Enterprise checklist.** What a larger buyer asks for before a trial: single sign-on and user provisioning, roles and per-project permissions, an exportable audit trail of gates, approvals and agent actions, admin policy for agents and tools, a stated data-handling position (no training on customer data, where data lives, customer-held keys) and a SOC 2 report. Split into its own features when scheduled. Filed from the 2026-12-13 competitive comparison, owner order the same day. Down the road, not scheduled. | PLANNED |

---

## COMP-OVERVIEW: Compose home and room navigation — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-OVERVIEW-1 | Replace the three-tab home from COMP-TABS-ROOMS-1 with the redesigned Overview at the existing home address. Show decisions, work, dependencies and capacity together. Retire the separate preview and preserve tools and deep links. | COMPLETE |
| 2 | COMP-INITIATIVE-PATHS | Yes, this belongs in Compose. Show it as soon as the dependency graph is available, before dispatch. Put it in Overview → Dependencies (?view=first&tab=plan), with a short summary on home. Roadmap should open that same view with the selected initiative or milestone in focus. One calculation, one destination. I recommend a new PLANNED entry, COMP-INITIATIVE-PATHS, depending on COMP-OVERVIEW-1. Prioritize it directly after 1 without waiting for the room redesign. It needs the cross-effort model plus initiative-level plan status, shared-file checks and a target for the path. It can develop alongside 2 where file ownership permits. Keep the current correction brief frozen. This is not an amendment or build authorization. Current boundary at a846183b: src/overview/Paths.jsx:27–38 and model.js:92–119 lay out one effort by depth. COMP-OVERVIEW-1/plan.md:18–22,47 adds cited cross-effort links and a scoped draft. COMP-OVERVIEW-2/plan.md:21 covers Roadmap navigation. Neither plan promises a concurrency or critical-path calculation. AgentStream.jsx:79–80 shows worker slots during a run, a different question. First sketch, illustrative only, no live status implied: Select a step to see why it can start, what it unlocks, the cited prerequisites and any resource conflict. Show the same groups as a list on phones. All initiatives compares lanes across Studio, Compose and packs. Selecting a target highlights every tied longest unfinished path to it and the common blockers. Keep unrelated work visible separately. With no reliable durations label it "Longest remaining chain (steps)". Reserve a time-based critical path and finish estimate for credible remaining durations. Separate independent by dependencies from can start together now. Check transitive dependencies, external blockers, current plan state and declared file overlap. Flag unknown scope or conflicting edits. Show people, approvals and seat capacity separately. Same-depth nodes alone are insufficient. Missing links, cycles or stale inputs must qualify the result. Prefer plan step status and show conflicting record status with source and time. No auto-launch. Use the earlier internal graph brief as the comparison for parity. One change I recommend to the retirement timing in COMP-OVERVIEW-1/review-plan-r2.md:22: keep the interim report until Compose reproduces its lane, path and conflict evidence against the same inputs. Landing 1 alone would leave a gap. No files changed.  Priority not set by the owner (Astra recommendation). Full note with the sketch: docs/features/COMP-INITIATIVE-PATHS/design.md. | PLANNED |
| 3 | COMP-OVERVIEW-2 | Keep Monitor at home. Carry project, selection, history, search and approvals across Compose and optional tools. Preserve saved links and explicit preferences. | PLANNED |
| 4 | COMP-OVERVIEW-3 | Overview Unassigned efforts placement: keep efforts with no work-map block under Unassigned, each with the recorded reason it has no area; no guessed reassignment. Give the owner a way to place one by hand through the existing area records, and show what changed. Astra fix-r1 Q3. Came from: COMP-OVERVIEW-1. | PLANNED |
| 5 | COMP-OVERVIEW-4 | Answer packaged Decisions through the supported packaged authorization flow: in the packaged app an owner answer must go through the packaged sign-in or token flow, keeping confirmation, denial and cancel. A button that returns 503 (or 401) is not acceptance. Prove it in real use with a permitted and a denied answer. Astra fix-r1 Q5. Came from: COMP-OVERVIEW-1. | COMPLETE |
| 6 | BUG-COMP-FRAME-FIND-OTHER-WORKSPACE-1 | Find work still exposes A while the header names B. Came from COMP-OVERVIEW-2 (review-frame.md H1); details in docs/bugs/BUG-COMP-FRAME-FIND-OTHER-WORKSPACE-1/description.md. Filed, not holding: internal Compose v1, owner. | PLANNED |
| 7 | BUG-COMP-FRAME-WORKSPACE-RESPONSE-RACE-1 | A late workspace response can change the request identity after a newer switch. Came from COMP-OVERVIEW-2 (review-frame.md H2); details in docs/bugs/BUG-COMP-FRAME-WORKSPACE-RESPONSE-RACE-1/description.md. Filed, not holding: internal Compose v1, owner. | PLANNED |
| 8 | BUG-COMP-FRAME-WIKI-PROBE-CHECKING-1 | A failed Wiki probe leaves Checking on screen indefinitely. Came from COMP-OVERVIEW-2 (review-frame.md M1); details in docs/bugs/BUG-COMP-FRAME-WIKI-PROBE-CHECKING-1/description.md. | PLANNED |
| 9 | BUG-COMP-FRAME-KEYS-WRONG-SURFACE-1 | Keyboard shortcuts change the underlying room and close surfaces out of order. Came from COMP-OVERVIEW-2 (review-frame.md M2); details in docs/bugs/BUG-COMP-FRAME-KEYS-WRONG-SURFACE-1/description.md. | PLANNED |
| 10 | BUG-COMP-FRAME-BACK-LOSES-FILTERS-1 | Back loses room filters outside Overview. Came from COMP-OVERVIEW-2 (review-frame.md M3); details in docs/bugs/BUG-COMP-FRAME-BACK-LOSES-FILTERS-1/description.md. | PLANNED |
| 11 | BUG-COMP-FRAME-FLEET-USAGE-320-1 | Fleet Usage is off screen at 320 px. Came from COMP-OVERVIEW-2 (review-frame.md M4); details in docs/bugs/BUG-COMP-FRAME-FLEET-USAGE-320-1/description.md. | PLANNED |
| 12 | BUG-COMP-FRAME-WORK-TWO-PRESSES-1 | Returning to Work takes two presses on phones. Came from COMP-OVERVIEW-2 (review-frame.md M5); details in docs/bugs/BUG-COMP-FRAME-WORK-TWO-PRESSES-1/description.md. | PLANNED |
| 13 | BUG-COMP-FRAME-SLOT-NO-BOUNDARY-1 | Header and sidebar failures now take down the whole room. Came from COMP-OVERVIEW-2 (review-frame.md M6); details in docs/bugs/BUG-COMP-FRAME-SLOT-NO-BOUNDARY-1/description.md. Inferred, not reproduced. | PLANNED |

---

## COMP-ROOM: Compose room redesigns — PARTIAL

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-ROOM-ROADMAP | Understand the plan through roadmap search, evidence, dependencies and dated history. Compare approved planning factors, paths and overlapping work. Hold initiative readings and inspect tied chains. Inspect the first wave against shared seat evidence. Compare private cross-workspace shortlists. Review historical landings with Git evidence. Launch previews include planned people, files and prerequisite states. Executor recovery and production acceptance remain open. | PARTIAL |
| 2 | COMP-ROOM-PROJECT | 1B Understand the current state. Connect Portfolio and Current activity through shared project, work and attempt identity. Keep repository and module drill-down, freshness and return context. | PLANNED |
| 3 | COMP-ROOM-DAY | 1B Connect named work to the roadmap. 2 Monitor decisions, dependency risk and capacity through Flow, Skyline, Board and Lanes. Enable answers in 3. | PLANNED |
| 4 | COMP-ROOM-FLEET | 1B Match sessions to features. 2 Monitor lanes, jobs, ready work, usage, health and limiting capacity. Distinguish stale, missing and current readings. | PLANNED |
| 5 | COMP-ROOM-CADENCE | 2 Monitor handoffs, chains, queues and activity. Preserve unit scope in independent and embedded views. | PLANNED |
| 6 | COMP-ROOM-STRATUM | 2 Monitor workflow runs, dependencies and gates. 3 Control workflow definitions and connections independently or within Compose. | PLANNED |
| 7 | COMP-ROOM-BUILD | Inspect running steps and cost. Review filed launches and recover their saved decisions by request ID. Hold duplicate starts after ambiguous replies. Workflow versioning, exact attempts and recovery across lifecycle and batch starts remain open. | PARTIAL |
| 8 | COMP-ROOM-REVIEW | 2 Read evidence and decision history. 3 Control validation, test scope and gate responses against the reviewed revision. | PLANNED |
| 9 | COMP-ROOM-LEARNING | Inspect delivery trends, rework, time exclusions, lesson decisions and observed outcomes. Matched cohorts, trials and adoption evidence remain open. | PARTIAL |
| 10 | COMP-ROOM-WIKI | 2 Follow documents, decisions, sources, properties, activity and linked subgraphs in Wiki and Compose. Basic feature files are readable in 1A. | PLANNED |
| 11 | COMP-ROOM-MOBILE | 2 Read status on a phone. 3 Control pairing, builds and gates with explicit confirmation. 4 Plan and capture ideas on mobile. | PLANNED |
| 12 | COMP-ROOM-WINDOWS | 2 Inspect trackers, graphs and documents in separate windows with identity, scope, display preferences and return links. | PLANNED |
| 13 | COMP-ROOM-LIBRARY | 3 Control follow-up notes and open questions. Keep Journal and Changelog distinct and trace sources back to Wiki. | PLANNED |
| 14 | COMP-ROOM-SETTINGS | 3 Control appearance, pairing, phase policy, models and limits. Keep defaults, consequences, advanced controls and recovery accessible. | PLANNED |
| 15 | COMP-ROOM-ASK | 3 Open a scoped conversation from work. 4 Plan with source review, design discussion and revision history. | PLANNED |
| 16 | COMP-ROOM-IDEAS | 4 Plan from captured ideas and evidence. Compare, discuss, triage and promote without losing the original source. | IN_PROGRESS |
| 17 | COMP-ROOM-ACCEPTANCE | Check each release in order, then close all 128 flows and handoff recovery. [Wave audit](docs/features/COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence) · 1A Understand the plan → 1B Understand the current state → 2 Monitor → 3 Control → 4 Plan. [Production readiness](docs/features/COMP-ROOM-ACCEPTANCE/readiness.md) | PARTIAL |
| 18 | COMP-MESSAGE-REPLAY-1 | After a break (server down, computer asleep) messages between sessions and tools are sent again. Each keeps its source id, time and actor when doubles are removed, and a missed or partly sent message is visible and can be sent again. The sender is an operations tool outside the Compose package, so this was not checked in 2.0 (case B-RLY). Follow-up of COMP-ROOM-ACCEPTANCE. OWNER: (quote removed) | PLANNED |
| 19 | COMP-LIST-FRESHNESS-1 | Lists of efforts, decisions, owner questions, approvals and builds say which state they show, as items and the roadmap already do: revision, read time, coverage, error or stale mark, cursor. One shared contract, no second event log. Without it a program that reads them cannot tell whether it missed something (case B-OBS). Follow-up of COMP-ROOM-ACCEPTANCE. Accepted by the owner on 2026-12-26 for the version after 2.0 | PLANNED |
| 20 | COMP-SESSION-AUDIT | V2.2 · [Audit agent session monitoring during real use](docs/features/COMP-SESSION-AUDIT/plan.md) | PLANNED |
| 21 | COMP-UX-DOGFOOD-1 | V2.2 · [Improve existing workflows through everyday use, simplification and first-use validation](docs/features/COMP-UX-DOGFOOD-1/plan.md) | PLANNED |
| 22 | COMP-DESIGN-STUDIO-LITE | V2.2 · [Design Studio Lite](docs/features/COMP-DESIGN-STUDIO-LITE/plan.md) · Review interactive mockups and hand off accepted revisions | PLANNED |
| 23 | COMP-DESIGN-STUDIO-LITE-1 | V2.2 · [Build the isolated mockup review loop](docs/features/COMP-DESIGN-STUDIO-LITE/plan.md#first-working-review) in parallel with V2.1 delivery | COMPLETE |

---

## COMP-V21: Locked suite implementation — IN_PROGRESS

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-V21-1 | [Shared visual components and navigation](docs/features/COMP-V21-1/plan.md) | IN_PROGRESS |
| 2 | COMP-V21-GRAPH | [One dependency graph for planning and Build all](docs/features/COMP-V21-GRAPH/plan.md) | IN_PROGRESS |
| 3 | COMP-V21-2 | [Monitoring, planning and execution](docs/features/COMP-V21-2/plan.md) | IN_PROGRESS |
| 4 | COMP-V21-REPLAY | [Activity Replay in Monitor and Flow](docs/features/COMP-V21-REPLAY/plan.md) | IN_PROGRESS |
| 5 | COMP-V21-DECISIONS | [Decisions with inline actions and history](docs/features/COMP-V21-DECISIONS/plan.md) | IN_PROGRESS |
| 6 | COMP-V21-PROPOSAL | [Review a multi-feature proposal and its deliverables](docs/features/COMP-V21-PROPOSAL/plan.md) | IN_PROGRESS |
| 7 | COMP-V21-WAVES | [Simulate waves and explain capacity assumptions](docs/features/COMP-V21-WAVES/plan.md) | IN_PROGRESS |
| 8 | COMP-V21-PORTFOLIO | [Product-first Monitor with Landscape and Command center](docs/features/COMP-V21-PORTFOLIO/plan.md) | IN_PROGRESS |
| 9 | COMP-V21-REPLAN | [Compare and approve plan revisions without launching](docs/features/COMP-V21-REPLAN/plan.md) | PLANNED |
| 10 | COMP-V21-3 | [Delivery evidence and saved comparisons](docs/features/COMP-V21-3/plan.md) | PLANNED |
| 12 | COMP-V21-5 | [Suite entry, return and unavailable services](docs/features/COMP-V21-5/plan.md) | PLANNED |
| 13 | COMP-V21-6 | [Installed operational acceptance and performance](docs/features/COMP-V21-6/plan.md) | PLANNED |

---

## COMP-WORK: Work ownership and recovery — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-WORK-CONTROL-1 | Track each work request through a specific offer, acceptance, first progress and verified return. Preserve one current assignment and next check across restarts. | PLANNED |
| 2 | COMP-WORK-LINKS-1 | Keep typed work relationships and their correction history in Compose. Preview scoped changes, preserve independent work and verify each authorized correction. | PLANNED |
| 3 | COMP-WORK-RECOVERY-1 | Recover overdue handoffs in Monitor and Delivery. Reconcile an uncertain attempt before another start and verify each result against its assignment. | PLANNED |

---

## Unsorted / filed — PLANNED

### COMP-DESKTOP-APP-1 — Compose as a desktop app with its own icon and automatic updates

**Status:** `PLANNED` (filed 2026-12-23) · **Priority:** P3 · **Kind:** Feature

Today Compose runs as a local server and opens in the browser. This entry is a desktop app: an icon to double-click, its own window, starts and stops the local server by itself, updates itself.
Build it with Tauri 2, as our earlier apps are, no framework comparison (OWNER request). Start from ours: Marky (~/work/marky, updater, release workflow with optional Apple signing and notarization, builds so far not notarized), Lectern (~/work/books, window state, single instance), Harmonia (~/work/music-gen/desktop, read how its lib.rs starts processes). Same screens as the browser, no second interface. New for Compose: starting and stopping its Node server. Cover safe automatic updates with a way back and multiple projects.
Closing the window with jobs running: OWNER: (quote removed)
- [ ] On close with work running, ask: keep running in the background, or stop. The question names the running jobs and has "remember my choice" (agent default).
- [ ] Setting "When I close the window": ask (agent default), keep running, stop.
- [ ] Setting "When I open Compose again": reconnect to what is running or was stopped (agent default on), or start fresh.
- [ ] Keep running: a menu bar icon shows that work is running and can reopen or quit (agent default). Opening again attaches to the same server, never a second one.
- [ ] Stop: jobs end cleanly and their state is saved. On the next start each shows as stopped with Resume where its agent can resume, otherwise Start again; nothing restarts by itself (agent default).
- [ ] With nothing running, closing asks nothing.
- [ ] Quit, a crash, a Mac restart and an update follow the same rules, each with a test.
Session model: OWNER: (quote removed). Proposal by owner-chat, not owner-set, for Astra's design:
- [ ] Jobs belong to a small background host, not to the window. The window, a browser tab and a phone only attach and detach, several at once, and none of them ends a job by closing. This is what Herdr does (`hc run`, `attach`, `keep`, `machine`).
- [ ] The close question then means: detach (jobs go on), or stop the jobs. Opening again always attaches to live jobs; the "start fresh" choice covers only the layout and stopped jobs.
- [ ] The same host runs on another machine (rented box, mini, cloud session). Compose shows all jobs in one list with the machine named, and the same actions: attach, message, stop, resume.
- [ ] A lost connection is not a lost job: show "not reachable, last seen at", keep the last known state, reconnect by itself, never start a second copy.
- [ ] On close the question covers jobs on this Mac. Offsite jobs go on and are listed as such. Sleep or shutdown of the Mac stops only its own jobs.
- [ ] Decide before any build: use Herdr underneath, or our own host with the same behaviour. Seat, quota and session moves stay in Cadence (OWNER), so the machine list and the moves come from there. Offsite needs its own sign-in per machine, one security review.
Origin: OWNER: (quote removed), answering whether opening Compose in the browser is enough for this release. Filed only, not scheduled, not part of the current release.

Came from: COMPOSE-RELEASE-NPM-1

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| — | COMP-DESKTOP-APP-1 | Compose as a desktop app with its own icon and automatic updates | PLANNED |

---

## COMP-PRODUCT-KNOWLEDGE: Product knowledge and vision — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-PRODUCT-KNOWLEDGE | V2.3 · [Product knowledge and vision](docs/features/COMP-PRODUCT-KNOWLEDGE/scope.md). Connect research and ideas to a living product vision. Carry evidence, assumptions, decisions and open questions through product definition and planning. | PLANNED |
| 2 | COMP-PRODUCT-KNOWLEDGE-1 | V2.3 · Trace a product requirement back to its research, alternatives and decision history. Show what changes when new evidence revises that decision. | PLANNED |
| 3 | COMP-V21-4 | [V2.3 · Decision context and handoff preview](docs/features/COMP-V21-4/plan.md) | PLANNED |
| 4 | COMP-V22-SUITE-HISTORY | [V2.3 · Follow exact workflow, step and document revisions across the suite](docs/features/COMP-ROOM-ACCEPTANCE/release-scope.md#history) | PLANNED |

---

## COMP-TEST-MANAGEMENT: Test visibility and management — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-TEST-MANAGEMENT | V2.3 · [Test visibility and management](docs/features/COMP-TEST-MANAGEMENT/scope.md). Make test coverage, outcomes, reliability and maintenance costs visible across a project. Manage verification from a change through release. | PLANNED |
| 2 | COMP-TEST-MANAGEMENT-1 | V2.3 · Trace a release to its tested changes and original results, identify gaps and rerun selected checks while preserving earlier failures. | PLANNED |
| 3 | COMP-V22-DELIVERY | [V2.3 · Trace package contents, publication and recovery evidence](docs/features/COMP-ROOM-ACCEPTANCE/release-scope.md#delivery) | PLANNED |
| 4 | COMP-V22-LEARNING | [V2.3 · Compare forecasts with outcomes and manage correction trials](docs/features/COMP-ROOM-ACCEPTANCE/release-scope.md#learning) | PLANNED |

---

## COMP-EXECUTION: Reviewed start readiness — PLANNED

| # | Feature | Description | Status |
|---|---------|-------------|--------|
| 1 | COMP-REVIEWED-START | [Separate milestone · Verify reviewed starts and Cadence admission before activation](docs/features/COMP-ROOM-ACCEPTANCE/release-scope.md#execution) | PLANNED |
