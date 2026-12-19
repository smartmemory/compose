# COMP-ROOM-STRATUM · Stratum as a workflow tool

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Inspect and define arbitrary workflows in Stratum alone or within Compose. Compare runs, inspect dependencies and preserve the original definition.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 2 Monitor (067, 068, 069) · 3 Control (070).

**Study reference** · `modules/index.html#stratum/compare/18/2` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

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
