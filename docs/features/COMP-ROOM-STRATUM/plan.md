# COMP-ROOM-STRATUM · Stratum as a workflow tool

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Inspect and define arbitrary workflows in Stratum alone or within Compose. Compare runs, inspect dependencies and preserve the original definition.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 2 Monitor (067, 068, 069) · 3 Control (070).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Use embedded Stratum. Distinguish the recorded run and its steps from the current workflow definition.

**V2 functional example** · `modules/index.html#stratum/compare/18/2` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 067, 068, 069, 070

**Inspect first** · `src/components/cockpit/StratumView.jsx` (existing), `../stratum/ui/src/components/RunDetail.tsx` (existing)

## Acceptance criteria

- [ ] Open the standalone app without a Compose project. Find a run by state or subject. Read progress, timing and cost when available. Inspect a directed graph with branches, joins, data links, approvals and revisions. Offer the same steps as an accessible list.
- [ ] Compare two runs step by step. Show the first status change, underlying outputs and skipped steps. Distinguish a failed verification from a later wait for an owner decision.
- [ ] Start with a blank definition or adapt an existing workflow. Try a research synthesis and a scheduling example without a build lifecycle. Preview copied steps and prerequisites before appending. Do not transfer approvals, run history or permissions with a sketch.
- [ ] Keep the current run separate from an edited definition. Starting another run requires explicit review and confirmation. Check a real authorized start and a rejected start independently of the sketch preview.
- [ ] In Compose, move from Delivery or Learning to the exact step, gate and linked evidence. Return to the originating comparison. Standalone operation must offer its own navigation, local context and an explanation when the owner decision belongs elsewhere.

## Open checks from the study

- [ ] 070 · Live check · Save and launch a workflow in an authorized setting. Reopen its version from the resulting run. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)

## Finding a run from Learning

On December 20 the standalone shell build opened a temporary Stratum store, rendered Runs and reopened an exact failed step on reload. The embedded Runs view read the local store (597 runs in that reading). Filtering to failed, searching by a recorded ID, opening it and returning kept both filters and the same single match. Stratum reads the configured run store. A Compose workspace switch remounts the view, but the store itself may contain runs from other workspaces.

In Process, open a revision and compare two results. Inspect the recurrence with Enter and check the step, time, failure and full record. Escape returns to the same comparison and trigger. The separate full-run action navigates away. Chrome passed at 1440, 390 and 320 pixels using a disposable engine history. [Real route checks](../../../test/ui/lesson-history.test.jsx) cover a missing run and an absent step. Neither falls back to another step. The attempt list alone does not verify branch and join navigation for 068.

Standalone Cadence and its embedded counterpart both read the SmartMemory board, chains, diary and live panes. No launch or decision was submitted. The Wiki standalone build and its 16 screen contract tests used the fixture server for data. The local SmartMemory workspace reported Wiki disabled. Live document access, approval changes and provider setup remain unverified.
