# COMP-V21-GRAPH · One prerequisite answer

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Implementation plan](plan.md) · [Planning sequence](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md#build-sequence) · [Projection contract](plan-contract.json)

## What people should be able to do

Reorder the roadmap, select a goal and see exactly which work must come first. Map, Graph, build preview and the start check must identify the same prerequisites and the reason for each hold. A user can inspect the evidence behind a link. A different display order cannot authorize a start.

## Design boundaries

- Read the canonical records for each source and identify work by workspace, project and item. A project name and a folder name can differ. Keep qualified references intact across combined roadmaps. An unresolved reference stays visible. Explain how a written prefix was interpreted before allowing a correction.
- An arrow goes from the dependent to its prerequisite. Preserve hard prerequisites declared in the section and the record. Deduplicate equivalent links. Keep suggestions, product relationships, resource conflicts and order preferences separate from binding requirements. Only a genuinely order-only legacy source can use the legacy policy.
- The [build planner](../../../lib/build-all-plan.js) and [dependency traversal](../../../lib/build-dag.js) must preserve explicit holds, account for the current record state and limit the effect of a missing source or cycle to affected work. A completed item can satisfy a prerequisite without being selected for another build.
- Bind each preview to the inputs it used. Check authority and eligibility again before dispatch. A proposal, capacity projection or accepted plan alone cannot start work. Reconcile a missing receipt before retrying.

## Proof and recovery

Run the [example validation](check-contract.mjs) and [order regression](check-order.mjs). Also exercise the [planning cases](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md#acceptance-cases) on a disposable copy. Compare a configured section with its record, distinguish prose from project references, then disconnect one source. Restore it and recheck the held branch without repeating work that already succeeded.
