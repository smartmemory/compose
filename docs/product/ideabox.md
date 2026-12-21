<!-- GENERATED FILE — DO NOT EDIT.
     Projection of the fluid-store idea records (COMP-PLAN-IDEA-UNIFY).
     Edits here are overwritten on the next render. Change ideas with
     `compose ideabox add|pri|kill|discuss|promote`, then `compose ideabox
     render` if this file ever looks stale.
     The title and introduction above are not generated: they live in
     `<this file>.preamble.md`. Edit them THERE, not here.
     That file is the opposite of this one: it is yours, nothing
     regenerates it, and what you write there is kept. -->

# Ideabox

**Purpose:** Capture raw ideas before they're ready for the roadmap.

## Conventions
- **ID:** `IDEA-N` (sequential, never reuse)
- **Status:** `NEW` | `DISCUSSING` | `PROMOTED` | `KILLED`
- **Priority:** `P0` (promote now) | `P1` (next up) | `P2` (backlog) | `—` (untriaged)
- **Source:** Where the idea came from
- **Tags:** bare words, space-separated
- **Umbrella:** Ideas are grouped under thematic umbrellas. The umbrella name is a working label; ideas may move between umbrellas as they're discussed. IDs are stable.

## Ideas

---

### Umbrella A — Resilience: fail loud, recover fast

**Theme:** Compose treats too many failure modes as soft. This cluster makes failure visible, structured, and recoverable. Sub-ideas range from data integrity (byte-equal readback) through observability (typed errors, no silent fallback) to recovery primitives (continue.md markers, forensics commands, external-state reconciliation). Implementation order matters: typed errors (IDEA-2) underpin everything; readback (IDEA-1) and no-silent-fallback (IDEA-3) install the philosophy; resume + forensics + reconciliation (8/9/13) are the operator surface.

#### IDEA-1 — Byte-equal readback on persisted artifacts
**Status:** NEW | **Priority:** — | **Tags:** stratum integrity research-influence
**Source:** RealityLoopWhitePaper
**Idea:** Round-trip every JSON/text artifact (design.md, blueprint.md, plan.md, gate decisions, audit events) before allowing the next step to consume it. Reject mismatches with a typed error. Stratum builtin: `readback_matches(path)` usable in ensure clauses. Inspired by ContextGraph Reality Loop white paper (Royse, May 2026), where every persisted artifact is byte-equal-verified before it can influence the next decision. Catches partial writes, serialization regressions, and silent FS corruption before they propagate.

#### IDEA-2 — Typed GateError schema with structured fields
**Status:** NEW | **Priority:** — | **Tags:** errors gates contracts research-influence
**Source:** RealityLoopWhitePaper
**Idea:** Replace free-text gate decisions with a typed error shape: `error_code, field_path, remediation, details, source_of_truth`. Aligns with the canonical ReviewResult schema already at `compose/contracts/review-result.json` — extends the same pattern to all gate failures so the cockpit can render structured failures and audit traces become grep-able. ContextGraph paper makes every fail-closed gate a typed `RealityError` with these fields. **Foundation for IDEA-1, IDEA-3:** they all emit/consume this shape.

#### IDEA-3 — No-silent-fallback audit
**Status:** NEW | **Priority:** — | **Tags:** reliability tech-debt research-influence
**Source:** RealityLoopWhitePaper
**Idea:** Compose has multiple soft-fallback paths: stratum-mcp chunk-size error → general-purpose Agent fallback; codex unavailable → degrade; compose doctor missing dep → use fallback string; review_mode degrades when reviewer fails. Each soft fallback hides a real failure mode. Audit every fallback against "would I rather this fail loudly?" Convert genuine error conditions to fail-closed; keep only the fallbacks that represent legitimate degraded-but-correct operation. Pairs with IDEA-2: every kept-fallback emits a typed `Degradation` event with reason.

#### IDEA-8 — `continue.md` per-unit resume markers
**Status:** NEW | **Priority:** — | **Tags:** crash-recovery resumption stratum gsd
**Source:** gsd-build/gsd-2
**Idea:** Each active GSD-2 slice gets an ephemeral `continue.md` resume marker. On crash, the agent re-enters by reading this file directly instead of re-deriving state from the markdown checkboxes + DB. Compose has `checkpoint.md` for hard-bug fix mode (COMP-FIX-HARD); generalizing to all in-flight Stratum steps would make `compose <verb> --resume` work for every lifecycle, not just fix mode. Slot: writer in `lib/build.js` lifecycle-loop; reader in entry-scan. **Subsumes the existing checkpoint.md mechanism** as a generalization.

#### IDEA-9 — Doctor / Forensics / Recover commands
**Status:** NEW | **Priority:** — | **Tags:** diagnostics ops cli gsd
**Source:** gsd-build/gsd-2
**Idea:** GSD-2 ships `gsd doctor`, `gsd forensics`, `gsd headless recover` as first-class diagnostic commands for stuck/wedged runs. Compose has `compose doctor` for dep checks but not for active-build introspection. Add `compose forensics <feature-code>` (dump active-build state, last N journal entries, Stratum trace, hypothesis ledger if bug-mode) and `compose recover <feature-code>` (reconcile active-build with disk state, prompt to resume / abort / kill). Operator surface for IDEA-8 markers.

#### IDEA-13 — External-state reconciliation mid-build
**Status:** NEW | **Priority:** — | **Tags:** reconciliation external-state safety symphony
**Source:** symphony
**Idea:** Symphony watches for ticket reassignment/closure externally and stops in-flight runs. Compose doesn't react to vision-item status changes during a build — if a user kills a feature in the cockpit while Phase 7 is running, the run keeps writing. Add a vision-state watcher in `lib/build.js`'s phase loop that polls or subscribes to changes; on `status: killed/blocked/parked` for the active feature, abort gracefully (write `continue.md`, log to journal, exit). Same pattern handles user-initiated cancel from cockpit.

#### IDEA-27 — Conflict-first merge instead of last-writer-wins
**Status:** PROMOTED | **Priority:** P0 | **Tags:** integrity concurrency roadmap merge research-influence
**Source:** Semantica (semantica-agi/semantica) teardown, 2026-08-08
**Idea:** Semantica's ingest pipeline DETECTS contradictory facts across sources and flags them for resolution rather than silently merging — 'conflict-first design' is their stated stance. Compose has two live instances of the opposite: the shared build-stream / active-build last-writer-wins race (project_compose_idempotency_gaps, IDEA-11/14), and roadmap generate clobbering hand-authored prose (reference_roadmap_generate_clobbers_prose). The borrow is the STANCE, not their implementation: any writer that merges two sources without a contradiction check loses data quietly. Concretely — before a write that supersedes an existing record, diff the incoming value against the stored one on the fields the writer does not own; if they differ, emit a typed conflict (pairs with IDEA-2 typed errors) and halt rather than overwrite. Cheapest first slice is the roadmap/prose writer, which is single-threaded and needs no concurrency primitives. Distinct from IDEA-11/14, which prevent the RACE; this makes the merge itself honest even when the race is already lost.
**Promoted to:** COMP-CONFLICT-MERGE

#### IDEA-36 — Idempotency: reserve the key before executing, with a lease for abandoned reservations
**Status:** NEW | **Priority:** — | **Tags:** resilience idempotency concurrency
**Source:** Nicolepcx/harness_engineering ch02_state_across_execution_boundaries.ipynb s7 + s13 (2026-10-05)
**Idea:** compose/lib/idempotency.js checkOrInsert holds a mkdir lock across check->computeFn->write. Two edges: the lock is stealable after LOCK_STALE_MS=20s, so a long computeFn can run twice; and a crash after computeFn but before writeEntries re-executes on retry. Book's shape: insert an in-flight reservation row first (winner alone executes, others get the committed result or 'in flight'), then commit; a lease timeout reconciles reservations whose process died. Low priority while the module only guards feature-file writes; matters once it guards external effects.

---

### Umbrella B — Multi-feature concurrency

**Theme:** Compose is invocation-scoped and serializes via active-build last-writer-wins. To safely run more than one feature at a time, three primitives need to land together: bounded concurrency control, isolated workspaces, and (optionally) a daemon to drive it autonomously. None of these are sound in isolation — daemon without bounded concurrency burns budget; concurrency without worktrees corrupts state. Treat as a single feature when scoped. **Depends on COMP-WORKSPACE-ID** for workspace identity.

#### IDEA-11 — Bounded multi-feature concurrency
**Status:** NEW | **Priority:** — | **Tags:** concurrency parallelism orchestration symphony
**Source:** symphony
**Idea:** Symphony runs N tickets in parallel with isolated workspaces, queue-managed. Compose currently serializes via active-build last-writer-wins (project memory `project_compose_idempotency_gaps`). Add a build queue with bounded N (configurable per workspace), worktree-per-ticket isolation (IDEA-14), and a queue-manager that picks the next ticket when a slot frees.

#### IDEA-12 — Long-running daemon mode
**Status:** NEW | **Priority:** — | **Tags:** daemon autonomy distribution symphony
**Source:** symphony
**Idea:** Symphony runs as a long-running daemon polling a board, dispatching autonomously. Compose is invocation-scoped — every `/compose` is a fresh agent. Add `compose daemon` mode that polls vision-state for IN_PROGRESS items the user has explicitly tagged `auto:true`, dispatches Stratum runs, and surfaces results when complete. **Requires** IDEA-11 (bounded concurrency) + IDEA-13 (reconciliation, so user-cancel works) + hard budget caps (already filed as `idea_budget_ceilings`).

#### IDEA-14 — Per-feature deterministic workspaces
**Status:** NEW | **Priority:** — | **Tags:** worktree workspace isolation symphony
**Source:** symphony
**Idea:** Symphony spawns a deterministic workspace per ticket; compose uses cwd. Worktree-per-feature would isolate concurrent builds, eliminate the active-build last-writer-wins race, and match the worktree pattern compose already uses for tier-2 hard-bug escalation. Cost: every feature triggers `git worktree add`, more disk, slower iteration when switching features. Worth gating behind a `--worktree` flag first; promote to default only if telemetry shows it pays. **Foundation for IDEA-11.**

---

### Umbrella C — Mechanical verification & decision provenance

**Theme:** Compose's contracts and decisions are too prose-y. Codex review catches what it catches, but a structured-table contract with grep-able axes (Truths / Artifacts / Key Links) is mechanically checkable in ways `ensure: result.tests_pass == True` is not. Same applies to architectural decisions and tool policy — each lives in scattered free text today; lifting to structured artifacts makes them auditable.

#### IDEA-5 — Truths / Artifacts / Key Links triplet for Stratum contracts
**Status:** NEW | **Priority:** — | **Tags:** stratum contracts verification gsd
**Source:** gsd-build/gsd-2
**Idea:** GSD-2 splits each task's must-haves into three orthogonal axes: **Truths** (observable behaviors), **Artifacts** (files with min line counts), **Key Links** (import wiring between modules). Reported as a structured table, not prose. Cleaner mechanical-checkability than free-text `ensure` postconditions. Could become a Stratum contract subclass (`ContractTAK`) — postconditions emit the triplet and a Stratum builtin verifies each axis automatically (truths via test runner, artifacts via fs probes, key links via AST grep). Replaces current "is the ensure expression abstract enough that the LLM rubber-stamps it?" failure mode.

#### IDEA-6 — Append-only DECISIONS.md with supersession-by-ID
**Status:** NEW | **Priority:** — | **Tags:** journal architecture decisions provenance gsd
**Source:** gsd-build/gsd-2
**Idea:** GSD-2 keeps an append-only `DECISIONS.md` per project with columns `When | Scope | Decision | Choice | Rationale | Revisable?`. Decisions are never edited; superseding a prior decision means a new row with `Supersedes: D-NN`. Cleaner than threading architectural decisions through compose's session journal — provides a grep-able decision log without losing history. Slots in next to `feedback_*.md` memory but at project-scope. Could be regenerated from journal entries that match a `**Decision:**` pattern.

#### IDEA-7 — Unit-typed tools-policy manifest
**Status:** NEW | **Priority:** — | **Tags:** stratum tool-policy security gsd
**Source:** gsd-build/gsd-2
**Idea:** GSD-2 declares per-unit-type tool surfaces in a `UnitContextManifest` (planning units cannot Write; execution units can; researchers cannot Edit). CI guards the manifest. Stratum already has per-step tool restrictions but they're per-call; lifting them to per-step-type with a CI-checked manifest is the same shape, sharper. Prevents drift like "the planner agent silently gained Edit and started writing code from a planning step."

#### IDEA-16 — Peer-interrogation fault attribution for batch builds
**Status:** NEW | **Priority:** — | **Tags:** review fault-attribution concurrency stratum research-influence
**Source:** POIROT (arXiv 2606.02282, 2026-06-03)
**Idea:** When a parallel/GSD batch build fails (or before the merge queue commits), run a POIROT-style attribution pass instead of guessing: each slice-building agent (1) self-assesses its own trajectory, (2) interrogates peers' contract assumptions via structured exchange, (3) **privately** emits a binary blame vector over structural axes (which slice/step/contract/file), (4) distance-weighted aggregation picks the blamed component — a mechanically-checkable attribution, not prose. Three principles worth stealing even standalone: **private voting before aggregation** (prevents reviewer/lens herding — worth auditing whether STRAT-REV's Claude lenses + Codex leak verdicts to each other), **blame structural components not vibes**, and **the build-agents themselves audit** (complements, doesn't replace, the external Codex pass). Directly targets the known batch-build fault gap (shared build-stream, last-writer-wins, coverage-agent confusion — `project_compose_idempotency_gaps`) and the cross-feature contract mismatches per-feature reviews miss (`feedback_integration_review`). POIROT shows the layer only pays off at high complexity/fanout (a strong single model wins at low complexity), so gate it on agent-count. **Depends on** Umbrella B concurrency primitives (IDEA-11/14). BLAME benchmark (injected faults + ground-truth attribution annotations) is a template for *measuring* whether integration review catches what we claim it does.

#### IDEA-17 — Delta-spec review primitive (capability-organized ADDED/MODIFIED/REMOVED)
**Status:** NEW | **Priority:** — | **Tags:** review contracts verification provenance research-influence
**Source:** OpenSpec (openspec.dev / Fission-AI/OpenSpec) — comparison 2026-06-07
**Idea:** OpenSpec's signature move is the **spec delta**: a change proposal emits an interim document that marks requirement sections as `ADDED` / `MODIFIED` / `REMOVED`, organized by capability. Reviewers (human or agent) grasp a change at the *requirement* level without diffing code, and it fits existing codebases because you only describe the delta, not the whole system. Compose's review today is prose contracts + Codex lenses + roadmap-xref/graph machinery — heavier, and none of it produces a clean intent-level diff a reviewer can skim. Steal the primitive: a per-change `delta.md` (or structured artifact) with capability-keyed ADDED/MODIFIED/REMOVED requirement blocks, generated at design/blueprint time and checked at the review gate. Lighter-weight than the graph approach and directly serves the integration-review gap (`feedback_integration_review`) by making cross-feature requirement changes legible. Pairs with the parked **idea_plan_diffing** (diff artifacts across gate/iteration revisions) — delta-spec is essentially that idea applied to *requirements* rather than plans, and OpenSpec proves the shape works in practice. Sibling to IDEA-5 (Truths/Artifacts/Key Links): both replace prose contracts with grep-able structure; delta-spec covers *what changed*, TAK covers *what must be true*. Counter-note (see IDEA-15): OpenSpec's whole pitch is "no enforced gates"; adopt the delta *artifact* without adopting its no-gate philosophy — Compose's differentiation is enforced correctness, so the delta becomes gate input, not a substitute for the gate.

#### IDEA-28 — Bi-temporal judgment records (valid time vs transaction time)
**Status:** PROMOTED | **Priority:** P1 | **Tags:** judgment provenance temporal decisions research-influence
**Source:** Semantica (semantica-agi/semantica) v0.4.0 teardown, 2026-08-08
**Idea:** Semantica stamps every entity, relation, decision and provenance record with TWO timestamps: valid time (when the fact was true in the world) and transaction time (when the system learned it). This is the standard database answer to the problem the judgment layer already has — amending a position overwrites the belief, so the ledger is the only history and point-in-time reconstruction means replaying it. Two columns on judgment positions/goals/situations gives 'what do we believe now' and 'what did we believe when we made that call' as direct queries, and makes amendments non-destructive by construction. Sibling to IDEA-6 (append-only DECISIONS.md with supersession-by-ID): IDEA-6 is the append-only shape, bi-temporality is the query model that makes the append-only log answerable without a replay. Cheap to retrofit — it is a schema addition to the judgment store, not an architecture change. Prerequisite for IDEA-29 (precedent search), which needs to know what was believed AT decision time, not now.
**Promoted to:** COMP-JUDGMENT-BITEMPORAL

#### IDEA-29 — Precedent search over judgment records
**Status:** PROMOTED | **Priority:** P1 | **Tags:** judgment decisions recall smartmemory research-influence
**Source:** Semantica (semantica-agi/semantica) teardown, 2026-08-08
**Idea:** Semantica exposes decisions as first-class objects with three READ operations: trace_decision_chain (causal ancestry of a decision), find_similar_decisions (precedent search), and impact analysis (what depends on this decision). Compose's judgment layer is strong on the write side — positions, amendments, ledger, goal/situation/person stores all shipped — but has no similarity-retrieval surface. This is the operation that makes recording pay for itself: you do not write judgment records to have them, you write them so the NEXT similar call retrieves the precedent unprompted. Two slices: (a) trace — walk the ledger to reconstruct the causal chain behind a position, mechanical, no embeddings needed; (b) precedent — semantic similarity over position statements, the natural bridge to the SmartMemory coupling (project_comp_smartmemory) since recall is exactly what SmartMemory is for. Slice (a) is worth doing standalone even if (b) never lands. Depends on IDEA-28 for correctness: a precedent is only useful if you can see what was believed AT the time it was decided, not what is believed now. NOTE: SmartMemory recall is currently unreliable (project_livefire_recall_broken, 19/20 drop) — do not build slice (b) on it until that is root-caused.
**Promoted to:** COMP-JUDGMENT-PRECEDENT

#### IDEA-30 — W3C PROV-O as the artifact-lineage vocabulary
**Status:** PROMOTED | **Priority:** P2 | **Tags:** provenance lineage staleness artifacts standards research-influence
**Source:** Semantica (semantica-agi/semantica) teardown, 2026-08-08
**Idea:** Semantica emits W3C PROV-O for its lineage graph rather than inventing a schema. The parked idea_artifact_lineage (artifacts declare upstream _sources so staleness propagates: design.md changes => blueprint.md and plan.md go stale) is the same problem, and PROV-O already models it — the Entity / Activity / Agent triad plus wasDerivedFrom, wasGeneratedBy, used gives exactly 'this artifact came from those artifacts via that phase, run by that agent'. Borrow the VOCABULARY, not the RDF stack: name the fields after PROV-O terms in the existing artifact records so the concepts are already right if a graph export is ever wanted, and so the staleness rule is a standard graph reachability query instead of bespoke logic. Pairs with IDEA-21 (staleness-track multi-slice blueprints), which is the same staleness problem scoped to one artifact type — PROV-O is the general form. Read the spec before designing a custom _sources schema.
**Promoted to:** COMP-PROV-LINEAGE

#### IDEA-31 — Should judgment positions carry a valid-time axis?
**Status:** NEW | **Priority:** — | **Tags:** judgment temporal question open-design
**Source:** COMP-JUDGMENT-BITEMPORAL kill, 2026-08-08
**Idea:** OPEN QUESTION, not a defect. position_revision carries only provenance.written_at (transaction time: when we recorded it). There is no valid-time axis (when the belief was true of the world). The codebase already has the concept where it judged it necessary — fact_at is a date field on facts — so valid time was available and deliberately not applied to positions. The question is whether a position meaningfully HAS a valid time distinct from its written_at, e.g. 'we held this view of the architecture as of 0.3.x' vs 'we typed it on 2026-08-08'. If yes it is a small schema addition plus an as_of() read; if no, close it. Does NOT block precedent trace (COMP-JUDGMENT-PRECEDENT) — revision + supersedes already give decision-time reconstruction. Residual of the killed COMP-JUDGMENT-BITEMPORAL, whose framing (that amendment overwrites) was false.

#### IDEA-34 — Edge-ablation harness: replay a recorded run, remove one guard, assert the failure appears
**Status:** NEW | **Priority:** — | **Tags:** verification testing stratum harness
**Source:** Nicolepcx/harness_engineering ch02_harness_components.ipynb @46bbcd5 (2026-10-05)
**Idea:** Record one real agent trajectory (model turns + tool results) and replay it deterministically against the harness, swapping exactly one component per test (verifier, governor/gate, recorder, cache). Each swap must produce its expected failure; if the run still passes, that guard is not load-bearing. The book's 4 ablations: 3 of 4 failures were silent, run reported success. Direct control for unwired guards under green suites (memory: dead-paths-under-green-suites, review-loops-catch-unwired). No replay client found in compose/lib or stratum/ts/src on 2026-10-05 (grep replayClient|recorded run|cassette).

#### IDEA-37 — Code-fact scanner (AST): mechanically list every write/read/external call/entry point to ground planning and implementation
**Status:** PROMOTED | **Priority:** — | **Tags:** verification planning design ast inventory
**Source:** SmartMemory 2.0 FULL-ALIGN-1 Phase 0 boundary-atom scanner, via smartmemory-5a (2026-10-05)
**Idea:** Port SmartMemory's scanner. A static AST pass (Python ast; TS via the compiler API or ts-morph) enumerates every side-effect atom: store, op, file:line, enclosing function. Call-graph propagation finds the entry points that reach each atom, with edges marked exact vs name_only. A runtime pass instruments the real drivers under the existing tests, and a merge unions the two. LLMs (explorers, planners, reviewers) then annotate a given list instead of discovering it, so 'did the plan cover every write path' becomes a set check. SM measured precision 0.90 against runtime and byte-identical reruns; the scanner was Codex-authored and the merge run cost $0.57 / 16 min. Gotchas: exclude import-time reads; ContextVar .set and read-shaped queries false-positive as writes. Source: smart-memory-docs/docs/features/FULL-ALIGN-1/facts/sink_inventory.py + merge_atoms.py, phase0-ledger.md. Forge prior art (checked 2026-10-05): no AST tooling in compose/stratum; design exploration is LLM-only (compose-explorer, COMP-EXPLORER-EVIDENCE-1); ANATOMY.md is hand-written and stale (says build.js 1536 lines, actual 8147); COMP-CANON-INVENTORY (PLANNED) needs exactly this list for canon write paths and is the natural first consumer.
**Promoted to:** STRAT-CODEGRAPH-1
**Discussion:**
- [2026-10-05] human: Owner 2026-10-05: forge uses SmartMemory, so build this ON SmartMemory instead of porting a standalone scanner. SM already ships the base layer: smartmemory/code/{parser,ts_parser,indexer}.py, exposed as MCP code_index / code_search / code_dependencies / code_dead_code (smart-memory-mcp/.../tools/code_tools.py). compose/.mcp.json registers smartmemory-memory. The FULL-ALIGN-1 boundary scanner itself imports SM's CodeParser + SymbolTable (sink_inventory.py:37-39). Gap found 2026-10-05: zero code_* tool calls across all Claude Code transcripts (tools offered, never invoked), and no evidence forge has ever been indexed. So step 1 is to index forge with code_index and have compose explorers/planners call it. The forge-specific part is only the atom classifiers (which writes count as canon/state). Unverified: whether ts_parser covers forge's plain JS (compose is .js/.jsx).

---

### Umbrella D — Cockpit & loop ergonomics

**Theme:** The bits between agents and humans. Cheap polling for cockpit watchers; intelligent recovery from truncated review output. Both reduce the round-trip cost of "show me what's happening" and "I need more context."

#### IDEA-4 — Tee-recovery for review-fix loops
**Status:** NEW | **Priority:** — | **Tags:** review-loop ux research-influence
**Source:** rtk-ai/rtk
**Idea:** When a review lens or a coverage-sweep iteration ingests command output (`git diff`, `npm test`, etc.), feed the agent a compressed/filtered view by default but tee the full output to a recoverable artifact. If a later iteration's agent flags missing context ("the truncated log doesn't show line N"), the loop hands it the full saved output instead of re-running the command or asking the human. RTK already implements this with `tee.mode = "failures"` — we can either invoke RTK directly (see `COMP-RTK-INTEROP`) or implement a thin equivalent in `lib/review-lenses.js`. Cuts the "sorry, can you give me more context" round-trip that currently shows up in long fix loops.

#### IDEA-10 — Cheap query endpoint for cockpit polling
**Status:** NEW | **Priority:** — | **Tags:** cockpit performance ops gsd
**Source:** gsd-build/gsd-2
**Idea:** GSD-2's `gsd headless query` is ~50ms, no LLM, exit-code-driven status polling. Compose's cockpit currently polls vision-state and active-build via Express endpoints that touch the JSON store; fast enough for one tab, but not for many concurrent watchers (cron, CI, multiple cockpits). Add `compose query <feature-code> --json` with exit codes (0 ok, 10 blocked, 11 cancelled, 1 error) and a corresponding stripped-down REST endpoint that hits an in-memory cache only. Separates "show me state" from the heavier vision-state load path.

#### IDEA-38 — Run models with tools directly in Compose chat
**Status:** NEW | **Priority:** — | **Tags:** execution chat models tools mcp ux
**Source:** Ruze, Compose V2.1 visual discussion. Six UI references supplied for optional inspiration.
**Idea:** Let me open a conversation in Compose, choose a model, give it tools and take a build through review and recovery without needing a separate agent harness. Start freely or from a work item, branch or running attempt. Keep the session and its artifacts when I switch models or come back later.

Example: attach a failing build, give the model read and test tools, inspect the proposed fix, approve a scoped edit, then review the diff and test evidence in the same thread. Let me interrupt, resume or hand off the work. Show delegated tasks and their results.

Compose owns the session, tool calls and execution history. Reuse COMP-WORK-CONTROL-1 for attempts, decisions, evidence and recovery. Human stops take precedence. Offer native and MCP tools by session, role and workflow, with visible permissions and approval before actions that require it. Support direct model access alongside optional adapters such as ACP, Anthropic and OpenAI agent SDKs and OpenRouter. Stratum defines workflow policy. Cadence supplies seat availability, quota and usage where known.

Optional visual cues: compact session switcher, expandable tool calls and results, an inspector for tasks, files and diffs, inline artifacts, and usage charts with costs and reset times. Label estimates and stale readings. Adapt the patterns to Compose. This is a future execution workspace beyond contextual Ask, outside Phase 1.

---

### Standalone: counter-pressure

#### IDEA-15 — Operational simplicity audit
**Status:** NEW | **Priority:** — | **Tags:** simplicity scope ops symphony meta
**Source:** symphony
**Idea:** Symphony's SPEC.md fits in one head. Compose is intentionally a deeper tool for deeper work — that's a feature, but it's also a cost. Audit: which compose primitives are load-bearing for advanced features but pure friction for simple ones? Candidates: 10-phase lifecycle (overkill for a typo fix; we have `/compose fix --quick`, but `/compose build` has no quick path), Stratum yaml authoring, the cockpit, ideabox triage flow. Output: a `compose simple <description>` command that runs design → implement → ship in 3 phases for trivially-scoped work, plus a written distillation of "the 5 things you actually need to know to use compose." **Run this audit BEFORE promoting any of Umbrellas A-D** — every umbrella adds primitives; this one removes them. Counter-pressure to feature creep.

#### IDEA-18 — Build-mode Quick path (`/compose build --quick`)
**Status:** PROMOTED (→ COMP-BUILD-QUICK) | **Priority:** P0 | **Tags:** ux scope ergonomics symmetry
**Source:** OpenSpec friction comparison — empirical entry-path test, 2026-06-07
**Idea:** The carve-out of IDEA-15's broad audit into one concrete, shippable change. Compose has three work tiers: **trivial** (typo/`--version` alias — Mode Selection already says "skip Compose entirely, fix directly"), **small-but-real** (one flag + a test + changelog entry), and **non-trivial** (multi-file feature). Only the *middle* tier is underserved: it must walk the full 10-phase `/compose build` lifecycle (design → blueprint → verify → plan → execute → report → docs → ship), paying gate-proposal overhead at every phase even though half self-skip. Fix mode already solved this exact problem — `/compose fix --quick` collapses F1→F3 into one triage step → TDD → ship. **Build mode has no symmetric path** (the SKILL.md admits this verbatim). Add `/compose build --quick`: collapse to **design → implement → ship** (3 phases), single gate, TDD + verification-before-completion preserved (enforcement is NOT what's removed — *phase count* is). This is the home-grown answer to OpenSpec's onboarding-friction advantage: the differentiation stays "enforced correctness," but small additive work stops paying full-lifecycle tax. **Explicitly does NOT** copy OpenSpec's no-gates philosophy — gates remain; only the phase ceremony shrinks. Mirror the fix-mode Quick path implementation (`bin/compose.js` path-selection + a trimmed Stratum flow). Sibling/subset of IDEA-15 — promote this independently; the broader simplicity audit can follow.

---

### Standalone: dogfooding & lifecycle adoption

**Theme:** Whether Compose's own structured lifecycle (ideation → plan → roadmap) is what people — and agents — actually reach for. If the tooling exists but gets bypassed, that's an adoption gap, not a missing feature.

#### IDEA-19 — Ideation/plan tooling isn't the default reach
**Status:** NEW | **Priority:** — | **Tags:** meta dogfooding ideation ux adoption
**Source:** compose-lab design session (agent self-observation, user-flagged) — 2026-06-27
**Idea:** In a Compose-native session, the agent developed a large multi-feature design (the compose-lab eval harness + stage archetypes + memory/workflow variant axes + opencode-dispatch) entirely via conversation + hand-written `design.md` + raw `add_roadmap_entry`, never invoking the ideabox→review→promote lifecycle or `compose plan`, despite repeatedly hitting ideation-trigger phrases ("what if we", "we should consider", "down the road"). If the agent itself bypasses the idea tooling in a native session, that's an adoption/UX gap in Compose, not a one-off. Scrutinize the cause: (a) the ideabox skill should auto-trigger on ideation phrases rather than wait to be invoked; (b) capture friction is higher than just writing a `design.md`; (c) the plan lifecycle is under-discoverable; (d) "ship X" task momentum suppresses the switch into ideation mode. Goal: make idea-capture the path of least resistance, so the structured lifecycle is what gets reached for by default.
**Maps to:** Umbrella D (cockpit & loop ergonomics); IDEA-15 (operational simplicity / friction audit)

#### IDEA-20 — Dogfood the GitHub tracker migration on the ideabox first
**Status:** RE-AIMED (2026-07-21) | **Priority:** — | **Tags:** dogfooding tracker ideation infra
**Source:** tracker-provider design review (2026-07-19) — [design doc](../design/2026-07-19-tracker-provider-and-reconciliation-design.md) §3.2/§5
**Idea:** _Re-aimed 2026-07-21._ The `PROVIDER-SEAM` substrate ruling ([what-to-build §8k](2026-07-20-what-to-build-vision.md#substrate-ruling-2026-07-21--where-the-fluid-layer-lives)) moves ideas off the tracker seam entirely: canon for ideas is the fluid-store provider (COMP-PLAN-IDEA-UNIFY is its pilot workload), and pre-commitment judgment material never lands on the committed/execution plane. The GitHub-tracker dogfood this idea wanted survives, re-aimed at committed work: **start at stratum (1 record), then compose (291 records)** — per the standing directive to migrate stratum+compose to the GitHub tracker at the next inflection point. The field-ownership insight (triage/promote as manager-owned fields) carries over into the fluid seam's design instead.
**Maps to:** GitHub tracker migration (compose ROADMAP); tracker-provider design doc §5 (re-ruled sequencing); COMP-PLAN-IDEA-UNIFY (fluid-provider pilot); IDEA-19 (ideation adoption)
**Discussion:**
- [2026-07-19] human: **Original framing.** The ideabox (`lib/ideabox.js`, this file) bypasses the tracker provider entirely, so the GitHub migration as scoped would leave ideation behind on a local file — yet ideas are the lowest-risk first workload (one file, staleness-tolerant, no atomic coupling to the feature aggregate) and the smallest real instance of the manager/engineer reconciliation vision: an idea is literally "discovered work," triage priority and promote/kill are literally the manager-owned fields, and `promoteIdea` is the identity claim-handshake in miniature. Sequence the dogfood ideabox → stratum (1 record) → compose (291 records), proving the field-ownership discipline in-house before any external transport exists.

---

### discovery-loop

#### IDEA-32 — CALIBRATION (loop rung 6): grade Compose's own promote/kill judgments over time
**Status:** NEW | **Priority:** P2
**Source:** COMP-FOH FOH-6 spike, shelved 2026-08-10
**Idea:** Meta rung of the discovery loop: grade the loop's own judgment over time (which promotions shipped-and-mattered, which kills a competitor later validated) and recalibrate. SHELVED 2026-08-10 as premature — captured so the spike isn't re-run (token spend). Two grounded blockers, do NOT re-derive: (1) NO SUBJECT — SmartMemory GET /agents/{id}/evaluation needs an AGENT-type row + written evaluations; Compose registers neither, and there is no reachable REST write path to create evaluations. (2) NO TRACK RECORD — Compose rarely records BOTH halves of a bet: predictions are written (feature triageConfidence/impact/effort in lib/feature-writer.js) but the later shipped-and-mattered OUTCOME never is; gate recommendations are rendered then discarded (only the human outcome persists). Sole exception: judgment-ledger reversals (superseded/retracted positions) — editorial, not scored forecasts. PREREQUISITE: start recording the missing half (tag feature confidences with a later outcome so prediction<->outcome pairs accumulate). SEQUENCING: build a lower rung first (pre-promotion wind-tunnel / standing adversaries) — it generates the very track record calibration later grades. Refs: docs/features/COMP-FOH/foh-5-substrate-findings.md, docs/product/2026-07-20-discovery-loop-vision.md (rungs 4/6).

---

### developer-experience

#### IDEA-33 — Pre-push runs the full suite that CI already runs; scope it to changed paths
**Status:** NEW | **Priority:** —
**Source:** session 122, 2026-09-28 — hit while pushing the favicon/Inter fix (bdf5c2d)
**Idea:** The pre-push hook runs a hard `npm test` gate (497 test files). CI runs the IDENTICAL suite: .github/workflows/test.yml, added 3d8d784 (2026-07-19), 'full suite on push/PR'. The hook predates it (afe1444, 2026-05-04), when there was no CI and a local suite was the only gate — correct then, duplicated for ~10 weeks since.

STRUCTURAL PROBLEM, not flakiness — the same drop measured 4 times, all with the suite green: 2026-09-11, 2026-09-12, 2026-09-18 (recorded in 80ab5b4) and 2026-09-28 (this session). A pre-push hook runs while git holds the connection to the remote, so max gate duration is bounded by GitHub's idle timeout, not by how much the gate is valued. Today's run exceeded 15 min and GitHub closed the connection after the suite went GREEN ('Connection to github.com closed by remote host'); the push did not land and needed a --no-verify retry. 80ab5b4 (2026-09-18) records the same drop measured three times (09-11, 09-12, 09-18) and caches a verified HEAD to work around it — that treats a structural ceiling as an intermittent annoyance, and the suite only grows.

TWO LIVE DEFECTS FOUND WHILE DIAGNOSING:
1. The installed .git/hooks/pre-push (Sep 7, 7542b) does NOT contain the 80ab5b4 cache — zero matches for 'pre-push-verified'; the template (Sep 18, 9029b) has it. The fix was never installed here.
2. HOOK_VERSION is "1" in BOTH the installed hook and the current template, so lib/hooks-status.js HOOK_VERSION_DRIFT provably cannot detect this drift. The one mechanism built to catch a stale hook is blind to the change that most needed catching.

PROPOSAL: scope pre-push tests to the paths the push touches, keep the full suite in CI. This is a refinement of the hook's own existing design, not a replacement — the docs-only skip (eba6ba9, 2026-06-10) is already this idea with two buckets. Then re-install the hook, and bump HOOK_VERSION to 2 in both the template and HOOK_VERSIONS in lib/hooks-status.js so drift becomes detectable.
TRADEOFF: a narrower local gate lets something reach CI; with commits going straight to main that means main can be red for a few minutes. If unacceptable, alternative is a full gate run detached from the push (more machinery).

FALSIFIERS (check before acting, all one command):
- defect 1 resolved when: grep -c pre-push-verified .git/hooks/pre-push  (0 = still stale)
- defect 2 resolved when: grep HOOK_VERSION bin/git-hooks/pre-push.template  (still "1" = undetectable)
- duplication resolved when: grep -n 'npm test' bin/git-hooks/pre-push.template  (unscoped = still duplicated)

PARKED 2026-09-28 at owner's request: demo was next day; changing the gate guarding main the night before is worse than a known-slow gate.

---

### Unclustered <!-- compose:ungrouped -->

#### IDEA-21 — Staleness-track multi-slice blueprints
**Status:** NEW | **Priority:** — | **Tags:** tooling staleness blueprints
**Source:** COMP-PLAN-IDEA-UNIFY S3b-1
**Idea:** Compose tooling hard-codes '<feature>/blueprint.md' in five places (gsd.js:78, staleness.js:61, lane-gate.js:35, triage.js:338, feature-validator.js:540). A feature built in slices names them blueprint-foh-2.md, blueprint-s3b-1.md and so on, and none of those are staleness-tracked or reachable by a gate. No gate breaks today, which is the problem: the slice blueprints carrying the live decisions are exactly the ones nothing watches.

#### IDEA-22 — Consolidate the six ad-hoc mkdir locks onto lib/dir-lock.js
**Status:** NEW | **Priority:** — | **Tags:** locking tech-debt concurrency
**Source:** COMP-PLAN-IDEA-UNIFY S3b-1 review round 2
**Idea:** S3b-1 extracted the hardened advisory lock (owner token, heartbeat, stale reclaim, ABA-safe release AND ABA-safe reclaim) to lib/dir-lock.js, but only wired the fluid layer to it. Five copies remain in lib/ and they do NOT agree: the weakest sets its stale threshold equal to its acquire timeout, so ordinary contention is indistinguishable from a crashed holder and a busy lock gets stolen from a live owner. judgment-writer.js also still has the pre-fix reclaim race.

#### IDEA-23 — lib/boundary-map.js is invisible to grep
**Status:** NEW | **Priority:** — | **Tags:** tooling dx footgun
**Source:** COMP-FOH / COMP-PLAN-IDEA-UNIFY
**Idea:** Two literal NUL bytes near line 313 make the whole file unsearchable by grep and ripgrep, which silently return nothing rather than erroring. Any agent or human searching for a symbol defined there concludes it does not exist. Costs real time every session that touches the Boundary Map gate; read it with the Read tool or python until fixed.

#### IDEA-24 — Bridge CLI ideabox writes to open cockpits
**Status:** NEW | **Priority:** — | **Tags:** cockpit fluid
**Source:** COMP-PLAN-IDEA-UNIFY S3b-2 design review (D24)
**Idea:** A CLI ideabox write does not refresh an open cockpit or mobile client. The REST API broadcasts ideaboxUpdated on /ws/vision (restored in COMP-PLAN-IDEA-UNIFY S3b-2), but the CLI writes records directly and the file watcher's fileChanged event goes out on a different socket (/ws/files) that neither ideabox client subscribes to. Bridging them is cross-server wiring: the docs watcher would need to recognise the ideabox path and reach the vision server's broadcast.
**Discussion:**
- [2026-08-05] human: Implemented: server/file-watcher.js now watches the ideabox projection non-recursively and raises ideaboxUpdated on the vision WS via a new onIdeaboxChanged hook, wired in server/index.js exactly like onSpecChanged. Trailing coalescer so the LAST write in a burst is the one announced. Covered by test/ideabox-projection-watch.test.js (8 tests) plus an end-to-end smoke against the real server. Not promoted to a feature folder: status is the owner's call.

#### IDEA-25 — File watcher does not rebind on project switch
**Status:** NEW | **Priority:** —
**Discussion:**
- [2026-08-05] human: server/file-watcher.js captures PROJECT_ROOT at module import (line 20) and every watch resolves against it once: docs, features, pipelines, .compose/data, the new ideabox projection watch, AND safePath() which guards GET/PUT /api/file. POST /api/project/switch (server/index.js) changes getTargetRoot() and reloads the vision store, but never rebinds the watcher. Verified: after switching, getTargetRoot() moves while safePath() still resolves under the old root. So after a switch the server watches the OLD project (spurious events) and is blind to the NEW one (no events) until restart, and /api/file's containment check guards the wrong tree. Found by Codex during IDEA-24 review; pre-existing and module-wide, not introduced there. Fix is a switch listener that closes and re-registers every watch, plus re-resolving safePath's root.

#### IDEA-26 — Two file watches over the same file silently suppress each other
**Status:** NEW | **Priority:** —
**Discussion:**
- [2026-08-05] human: startWatching() shares ONE debounceMap across every watchDir call, keyed by the prefixed relative path. The docs watch (dir=docs, prefix=docs) and the features watch (dir=docs/features, prefix=docs/features) both compute docs/features/X/y.md for the same file, so for any .md under docs/features/ the two watches collide: whichever fs.watch delivers second inside the 100ms window is dropped, and which one that is depends on the OS. The result is that either the fileChanged broadcast or the onFeatureChanged reseed is skipped, nondeterministically. Impact today is low (onFeatureChanged only fires for .md, and reseeding off a design.md edit is marginal) which is why IDEA-24 opted its own watch out with debounceMs:0 rather than changing this underneath existing callers. Fix is a per-watch debounce map, but it un-suppresses a duplicate fileChanged for feature files, so it needs its own look.

## Killed Ideas

#### IDEA-35 — Pipeline skips gates on bare file existence: skip only on a verified artifact
**Status:** KILLED | **Tags:** verification pipeline gates resilience
**Cluster:** Umbrella C — Mechanical verification & decision provenance
**Source:** Nicolepcx/harness_engineering ch02 ablation 3 'verification -> adaptation' (2026-10-05)
**Idea:** pipelines/build.stratum.yaml skips design_gate (L158), verification (L243) and plan_gate (L273) when blueprint.md / plan.md merely EXIST. Book's lesson: reuse only state written after verification, or a successful-looking run poisons later runs. Suspected hole (UNVERIFIED): a plan.md written, then rejected at plan_gate or crashed before it, lets a re-run skip the gate. Falsifier: check whether gate reject deletes the artifact or resume reads persisted gate state. Fix shape: skip_if keyed on a gate-approval record bound to the artifact digest, not file_exists.
**Killed:** 2026-10-05 — No hole (Codex sol/high static check 2026-10-05, spot-checked). The file_exists gate skips live only in forge-root pipelines/build.stratum.yaml, a retired v0.2 dialect that compose/lib/build.js:3885 quarantines before execution. The live v1 compose/pipelines/build.stratum.yaml design_gate (L130) and plan_gate (L200) have no when/skip_if. A skipped step is not approval (engine.ts:2929), and resume keeps a waiting gate waiting (engine.ts:1716).
