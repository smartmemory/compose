# V2.1 implementation guide

[Approved study](v2.1.md) · [Flow assignments](v21-parity.csv) · [Panel checks](v21-panels.csv) · [Service inventory](wave-audit.md#backend-inventory) · [Original tasks](flows.md)

**Implementation in progress.** The [December 28 owner decision](v2.1.md#design-and-start-decisions) permits isolated work on navigation and dependency correctness while V2.0 publication proceeds separately. The Compose implementation references have been checked for file presence against the December 28 public-source candidate. See [first build checks](v21-start.md). Pin the actual accepted packages, revisions, configuration and data cut before integration. Move references with renamed files. Do not merge this older design branch wholesale into release work.

## What to build and in what order

**December 28 update.** [Roadmap planning](roadmap-2a.md) adds four functional records alongside the six UI increments. [Activity Replay](../COMP-V21-REPLAY/plan.md) is an additional monitoring feature alongside 2A, with installed verification in 6A. [Decisions](../COMP-V21-DECISIONS/plan.md) starts after 1 and connects to 4A. G1 can start with 1. G2 and G3 depend on G1 and can proceed together. UI step 2 starts after 1. G4 joins 2, G2 and G3 before 3 begins. Keep UI step 2A assigned to Monitor. The table below retains the original interaction IDs.

| Plan | Work in sequence | First proof before expanding |
| --- | --- | --- |
| [1 · Shared shell](../COMP-V21-1/plan.md) | 1A navigation → 1B surfaces | Open a saved view, expand a chart and return using only the keyboard. |
| [G1 · Dependency graph](../COMP-V21-GRAPH/plan.md) | In parallel with 1 | Changing only table positions preserves the full selection. |
| [2 · Operations and planning](../COMP-V21-2/plan.md) | 2A interval → 2B idea → 2C commitment → 2D attempt | Follow one recorded feature from a chart to its plan and attempt without searching again. |
| [Replay · Activity map](../COMP-V21-REPLAY/plan.md) | After 1, alongside 2A | Follow a recorded request through acknowledgment or an unresolved wait, then return to the same chart interval. |
| [Decisions · Decide in place](../COMP-V21-DECISIONS/plan.md) | After 1, before 4 | Answer in the row and verify receipt, history and unresolved work after reload. |
| [G2 · Proposals](../COMP-V21-PROPOSAL/plan.md) | After G1 | Propose several features without filing or starting work. |
| [G3 · Waves](../COMP-V21-WAVES/plan.md) | After G1 | Compare two capacity assumptions without changing the graph. |
| [G4 · Approved plan](../COMP-V21-REPLAN/plan.md) | 2 + [G2](../COMP-V21-PROPOSAL/plan.md) + [G3](../COMP-V21-WAVES/plan.md) | Hold one branch and preserve an independent launch and its evidence. |
| [3 · Assurance](../COMP-V21-3/plan.md) | 3A revision → 3B outcome | A merge without deployment proof leaves deployment unknown. |
| [4 · Decision context](../COMP-V21-4/plan.md) | 4A applicability → 4B handoff | A replacement changes only the affected scope and preserves the old rationale. |
| [5 · Suite](../COMP-V21-5/plan.md) | 5A workflow → 5B allocation → 5C document | Return from each app to the exact attempt. Prove standalone entry independently. |
| [6 · Acceptance](../COMP-V21-6/plan.md) | 6A full rehearsal | Reconcile every required action, exception and service dependency against installed packages. |

Keep each step independently revertible. Land a shared primitive with its first working consumer. Preserve previous readers, saved links and settings through rollback. If a change needs a persistent migration, separate it from rendering and prove restore before use. A failed step reopens its affected paths and shared consumers. Retain evidence for untouched paths at their tested revisions.

## Delivery checkpoints

The [release graph](roadmap-2a.md#build-sequence) has seven dependency stages. A stage groups parallel opportunities. Each item starts when its own prerequisites are accepted. For example, Monitor can proceed after the shell even if the graph still needs work.

| Stage | Work and acceptance |
| --- | --- |
| 1 | Finish the shared shell and G1 independently. Open a saved view, expand one visual and return to the same control. Prove the same qualified prerequisites in the map, preview and launch check. Isolate a failed or unavailable source. |
| 2 | Prioritize Monitor and Decisions together. Select one blocked task in Monitor, answer in place, verify one receipt after restart and return to the same attempt. Continue through idea capture, commitment and execution. Use the same identities for Activity Replay. Build proposals and wave comparisons against G1 in parallel. |
| 3 | Join operations, proposals and waves in G4. Approve one revision, authorize its start separately and change a prerequisite during a controlled run. Hold only affected work and preserve valid evidence. |
| 4 | Track the exact revision through review, merge, release, deployment and rollback. Record a failure, an intervention and an independently comparable later observation. |
| 5 | Connect the Decisions surface to scoped SmartMemory history. Show which decision applied at each attempt, which one replaced it, and what remained unchanged for a different project. |
| 6 | Follow the same attempt into Stratum, Cadence and Wiki and back. Check standalone use as well as the embedded experience. Keep activation separate. |
| 7 | Install the exact candidate and repeat required journeys and failure cases. Compare cold and warm performance with V2.0 and rehearse recovery. Record any remaining gaps before publication. Verify deployed behavior separately. |

For the first usable increment, wire one complete path before expanding the component set. Use a real project read to identify a blocked task. Exercise answers and approvals in a disposable copy. Check the affected work and receipt independently after a lost response. The recorded answer cannot by itself authorize a build.

| Starting point | Gap to close for the first Decisions journey |
| --- | --- |
| [Question controls](../../../src/components/first/shared/WaitingOnYou.jsx) and [owner answers](../../../server/fleet-routes.js) | Keep the existing send and error paths. Only offer choices or text replies the source accepts. Return required confirmation and the answered version, then reconcile the receipt after refresh. |
| [Approvals](../../../src/overview/Approvals.jsx) and [gate controls](../../../src/components/cockpit/notify/GateControls.jsx) | Replace the trip to Alerts with the allowed controls and current evidence on the row. Invalidate the action when its reviewed revision changes. Retain Alerts as another entry point. |
| [Decision history](../../../server/decisions-routes.js) and [efforts](../../../server/efforts-routes.js) | Keep the history reader separate from writes. Return the previous rationale, effective interval and affected work only when a source can establish them. Report an unavailable source consistently. |

Run `python3 -B docs/features/COMP-V21-6/check-delivery.py` from the repository root after a change to scope. This [offline check](../COMP-V21-6/check-delivery.py) compares the diagram with feature records, reconciles the journey and panel registers, and checks service references. A passing inventory check leaves runtime verification open.

## Reading the registers

The journey column preserves the original task sequence for comparison, including older labels such as All rooms. Implement the same outcome through the approved navigation below. Primary identifies the first accountable step for the full path. Also identifies other steps that must exercise the connection. When a later step owns an integration, retain the existing destination until it is ready. Local means no service dependency in the baseline. P01–P85 are panel examples in this register, separate from V2.0 acceptance issue numbers. For each panel check the actual outcome, then exercise the fault and recovery action. Check the parent flow again after returning.

For a component spanning multiple surfaces, amend the existing test nearest the reader first. Add a packaged browser check for each transition that crosses a route, restart or application. The file lists identify starting points, not an instruction to edit every file. Use the original plan’s full acceptance criteria even where the study shows only one example.

## Navigation and visual system

Use the approved December 21 SmartMemory suite and December 23 continuity studies plus the December 24 decision strip. Keep captures private. The following are presentation labels. Preserve existing route keys and aliases.

| Group | Approved order with primary implementation step |
| --- | --- |
| Operations | Monitor 2A · Flow 2A · Review 3A · Fleet 2A · Learning 3B |
| Lifecycle | Projects 2B · Research & ideas 2B · Product planning 2C · Roadmap 2C · Dependencies 2C · History 2C · Delivery 3A · Learning loop 3B |
| Applications | Stratum 5A · Cadence 5B · Wiki 5C · Agent workspace 2D |

Monitor opens by default. Explicit destinations win, then valid user preferences. Keep existing secondary rooms, settings, popouts, global search, alerts and actions directly reachable. Board remains a view. Learning compares outcomes. Learning loop follows one intervention over time. Preserve the Agent draft surface without introducing a chat dependency.

| Reuse boundary | Implementation rule |
| --- | --- |
| Shell and navigation | App and RoomFrame own destination and scope. Reuse the current URL parser, navigation history and saved view store. Never create a second router for the study. Back unwinds detail before changing rooms. |
| Display | Map semantic roles into the existing theme variables and display scaling. For the approved dark reference use canvas #0b1420, surface #111e2d, divider #263747, text #e8f1fc, secondary #a1b5cb, selection #76d0ff, positive #52cdb2 and attention #ffb75d. Preserve light and high contrast variants. Use text and shape with color. |
| Typography | Native system text at 13 px with 1.42 line height, 12 px supporting labels, 17 px section and 22 px page headings at default density. Use tabular numerals. Respect browser zoom and user scale exactly once. Avoid transform scaling. |
| Layout | Rail and gap 164/18 px, 132/14 at 1120 px and below. At 940 px and below keep operations visible and move remaining destinations into Compose suite. Stack adjacent detail at 820 px and below. Preserve logical focus order and a direct return. |
| Interactive visuals | Use ExpandVisual on the mounted surface. Selection drives the adjacent exact rows. Preserve zoom and viewport through inspection. Keep full labels accessible by focus, hover and tap. Offer keyboard rows for graph nodes and chart marks. On dense graphs draw the selected group first, fit visible bounds and open neighbors on demand. |
| Status and inspector | Render loading, fresh empty, partial, stale, unavailable, forbidden and failed independently. Retain a dated last good read only for the same authorized scope. Retry only the failed source. Never infer idle, zero cost, permission, a passing test or completion from absence. |
| App boundaries | Share visual tokens, selection semantics and return behavior. Each app owns its reader and actions. Standalone builds must work without Compose context, its router or a parent window. Avoid a second UI library or a copy of the study data. |

Normalize time to a half-open interval at the data boundary and label the displayed timezone. Preserve the selected instant through DST and day changes. Ignore late responses after a scope switch. Only preserve an exact selection across views when identity resolves. Show an unresolved reference otherwise. Restore focus to the originating control or nearest surviving row.

## Service decisions before coding

Use the existing [observation schema](observation-contract.json) for its roadmap scope. The 185 keys in the service inventory describe requirements. Presence in the register does not establish an implemented route. For every assigned key trace the actual reader, operation, stored result and refresh. Record reuse, extension or missing proof once per key with all consumers. Before extending any interface, first add or update its machine-readable contract in the owning feature folder, for example `docs/features/COMP-V21-4/decision-context-contract.json` (new if needed). Validate both ends before wiring UI. Keep canonical records and existing API, CLI and MCP semantics aligned.

| Step | Starting point in Compose (existing) | Evidence needed before the screen can make the claim |
| --- | --- | --- |
| 1A–1B | `lib/url-state.js`, `src/lib/savedViews.js` | Restore a named view within the correct workspace and tab. Do not store sensitive payloads or introduce server-side preferences for transient selection. |
| 2A | `server/activity-routes.js`, `server/fleet-routes.js` | Event membership, last successful visit and sample age. Independently compare displayed counts with source IDs. Keep arrivals during a read for the next visit. |
| 2B–2C | `server/research.js`, `server/roadmap-map-routes.js` | Prove persisted draft versus promotion, strict build prerequisites versus related links, historical coverage and read-only simulations. Do not promote a visual lane to a project. |
| 2D | `server/work-control-routes.js`, `server/process-routes.js`, `lib/build.js` | Match the work claim, assignment, immutable checkout and attempt to receipts. Compose owns retries for enrolled work. Cadence selects resources. Stratum supplies run evidence. Human stop takes precedence. |
| 3A | `server/review-evidence-routes.js`, `server/unit-record-routes.js` | Match the exact reviewed revisions to recorded decisions, every merge attempt, artifact and observed environment. If the decided list is missing, restore it before parity sign-off. |
| 3B | `server/process-routes.js` | Require inclusion rules, dated evidence, exclusions and comparable subsequent outcomes. Never treat unknown judge spend as free or an unmeasured outcome as improvement. |
| 4A–4B | `server/smartmemory-routes.js`, `server/decisions-routes.js` | Ranked recall by feature cannot alone establish approved replacement, effective interval or scope. Require authoritative history and a resolvable source. Keep conflicting or stale context visibly uncertain. |
| 5A–5C | `server/stratum-ui-routes.js`, `server/cadence-ui-routes.js`, `server/wiki-routes.js` | Prove recorded version, measured allocation and dated document independently from current defaults. Check disabled, unsupported and enabled states separately. No automatic activation. |

## V2.0 release additions

Keep [001–118](flows.md) and panels P01–P75 intact. The [four additional journeys](flows.md#v20-release-additions) bring the V2.0 baseline to 122 flows and 79 panels. The keys refer to the original service inventory. The operations below supplement those keys with the exact release interfaces. An implementation reference alone cannot verify an outcome.

| Flow and panel | Existing Compose interfaces | Required check in 2D and 6A |
| --- | --- | --- |
| 119 · P76 | BH, HIS, LR · [Read saved builds](../../../server/build-work-read.js) and [integrate](../../../server/build-work-actions.js) | Inspect the private copy and its expected revision. Reject a stale merge, preserve the copy and verify the actual destination and [receipt](../../private-builds.md#phases) after restart. |
| 120 · P77 | BH, HIS, LR · [Inspect contents](../../../server/build-work-read.js) and [discard](../../../server/build-work-actions.js) | Show unique files, preserve cancellation and refuse a changed copy. Exercise removal only in a disposable fixture. Verify the original and other builds survive. |
| 121 · P78 | BS, BA, BH, LR, LS · [Preview, start and reconcile](../../../server/build-routes.js) | Compare the order with the terminal. Recheck dependencies before each start, honor the confirmed selection and isolate failed branches. |
| 122 · P79 | BU, BA, BS, ABS · [Budget reads and ceiling changes](../../../server/budget-routes.js), [step checks](../../../lib/build-limit.js) | Verify warning and stop policies, stale edits, unpriced usage, exact-run continuation and persistence. Work already in flight may exceed the limit. |

## V2.1 activity addition

[123–125 and P80–P82](flows.md#activity-replay) extend the V2.0 baseline with three flows and three panels. [Activity Replay](../COMP-V21-REPLAY/plan.md) owns the map and event list. 2A supplies the interval and 2D resolves the attempt. Verify both directions in 6A. Keep playback separate from message delivery retries.

**ARP · Compose · new · L · 123, 124, 125.** Read a bounded activity window with receipts and a stable replay cursor. This is a V2.1 extension to the [185 baseline service requirements](wave-audit.md#backend-inventory). Use the same projection for both modes. The service reads existing sources. It cannot prove receipt or completion from a launch alone.

| Capability | Existing evidence | Additional proof |
| --- | --- | --- |
| Read activity at a time | [Activity reader](../../../lib/roadmap-activity.js), [launch events](../../../lib/launch-events.js), [work control](../../../server/work-control-routes.js) | Extend the existing observation service with the [replay projection](../COMP-V21-REPLAY/replay-contract.json). Pin the source revision and keep a stable event order across pages. |
| Follow a transfer | [Handoff receipts](../../../lib/work-handoff.js), [execution contract](../COMP-WORK-CONTROL-1/execution-contract.json) | Show only verified participants and matching receipts. Delivery alone cannot prove acknowledgment, progress or completion. |

## Decisions in place

[126–128 and P83–P85](flows.md#decisions-in-place) bring the V2.1 register to **128 flows and 85 panels**. [Decisions](../COMP-V21-DECISIONS/plan.md) owns the interactive surface. 3A owns approval evidence, 4A resolves scope and replacement, and 6A checks restart, partial reads and direct links.

**DCS · Compose · changed · L · 126, 127, 128.** Join question, gate, approval and history reads with explicit available actions. Preserve existing operation ownership, version comparisons and reply receipts. Keep unknown sources visible. Use the [shared service inventory](wave-audit.md#backend-inventory) and extend its contract before integrating. ARP and DCS supplement the original 185 keys. AR remains the artifact read.

## Required regressions from V2.0

These are inherited release checks. They remain V2.0 responsibilities until verified. Add later acceptance findings to the release evidence even if absent here.

| Reference | Exercise on clean packages | Independent observation |
| --- | --- | --- |
| A02-N1 | Land work less than two minutes before opening Home. Refresh and revisit. | The first successful view names the landing once. Failed reads cannot advance the visit marker. |
| A07-X1 | Launch Fix from the header with a repaired file and a new regression test. | Read both files from the actual commit in a clean checkout. A report-only commit cannot satisfy the fix. |
| E-1 | Run a check-only workflow without tests or a new commit. | No passing test assertion, invented revision or unsupported feature completion. Inspect the persisted record and reopened UI. |
| E-2 and E-2b | Install using the declared dependency range with no sibling checkout or local override. | Record resolved Stratum UI version, project names and learning attribution. Verify harmless synthetic sensitive text stays masked in labels and errors. |
| A06-N1 | File and start a disposable unit in a different home without the developer’s folders. | Resolve the configured project, perform exactly one authorized start and show actionable setup guidance if unavailable. |
| A14, A06 and P19 | Reopen decided approvals, distinguish a healthy empty Cadence source from a broken one and read the rotation instructions. | Verify historical access, explicit state and accurate wording about which credential changes and what must reconnect. |
| R01–R05 | Run the extra checks in 1B, 2B and 2C. | A preserved filter is insufficient for a named view. A draft is distinct from a write to the plan. Check both simulations against independent calculations. |

## Release rehearsal

- [ ] Pin accepted V2.0 and candidate packages on the same device, browser, display settings and data cut. Record versions and enabled services. Use authorized reads of SmartMemory and Compose plus isolated writable copies. Never make live releases, approvals or provider calls as a side effect of review.
- [ ] Follow one promoted idea through a backlog item already in progress, plan preview, dependency comparison, approved disposable execution, handoff, review, delivery evidence, learning and Wiki return. Repeat with duplicate short IDs across projects, a changed revision and an interrupted attempt. Match persistent results after restart.
- [ ] Capture stable states at 320, 390, 850, 1280 and 1440 px, with keyboard, touch, 200% zoom, reduced motion and light, dark and high contrast checks. Compare the same selected records and dates. Mask only volatile values. Inspect clipping, focus return, full names, scroll and chart-to-row agreement. Verify real device behavior separately from emulation.
- [ ] Proposed performance gate for 6A. Measure cold start to usable Monitor, warm room switch to usable detail, full graph to first selectable node and selection to corresponding rows. Alternate versions for 20 paired trials per metric and data size. Report median and nearest-rank p95, raw timings, node and edge counts. Investigate a regression over 10% and 50 ms at either percentile. Reproduce before disposition. Any lost input, stalled render or incorrect selection fails regardless of timing.
- [ ] For each flow and panel save the candidate revision, environment, expected behavior, observed result, evidence location and disposition. Test the normal action, failure, retry and return. Reconcile additional acceptance criteria and later V2.0 fixes outside the 128 rows. A screenshot cannot establish persistence. An unavailable integration remains unverified.
- [ ] Record PASS only on direct evidence. FAIL, GAP, BLOCKED, HELD and untested cases need an owner, next check and explicit resolution or deferral by the owner. Keep deferred cases distinct from passes. Independently check fixes, then verify the deployed version separately after authorized release.
