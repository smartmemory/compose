# COMP-ROOM-BUILD · Delivery from selection to recovery

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Prepare a launch from planned work, choose or adapt a workflow, inspect steps and cost, and recover from failure without repeating completed work.

**Study reference** · `delivery/index.html#studio` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 051, 055, 056, 057, 058, 059, 060, 097, 098, 099

**Inspect first** · `src/components/vision/StartBuildPopover.jsx` (existing), `src/components/vision/PipelineEditor.jsx` (existing), `src/components/vision/PastBuildsView.jsx` (existing)

## Acceptance criteria

- [ ] Start from a planned item, the global launch action or a batch. Show feature code, lifecycle, scope and the selected workflow. Distinguish fix, new work and resume. Explain a missing brief, ineligible filed unit or excluded wave step before confirmation.
- [ ] Explore available templates, imported definitions and a blank canvas. Follow branches and joins, edit prerequisites and inspect the proposed change before applying it. Use the chosen Stratum definition. No fixed agent sequence or mandatory fleet workflow.
- [ ] Confirm one controlled launch in an authorized environment. Check refusal, cancellation, duplicate submission and a lost response. Show the existing run if the request already succeeded. Opening a preview or changing tabs must never launch work.
- [ ] Inspect the active step, evidence, agent, elapsed time and usage. Trace a failed check to a previous attempt. Resume or retry only the affected work, preserving completed siblings, history and the original failure.
- [ ] Move from the run to Review and Learning. Keep the exact feature, run and step attached to the evidence on return.

## Product checks illustrated in the study

- [ ] 097 · Try `monitor/index.html?inspect=create` in the local study. Open Start work. Try a new outcome, a bug ID or an interrupted check. Review the workflow and scope before confirming. Cancel without a request.
- [ ] 098 · Try `delivery/index.html#start/filed` in the local study. Check the fixed lane, brief and model default. Compare a missing brief with a held step, then rehearse a refusal and a delayed receipt. Check the same reference before retrying.

## Open checks from the study

- [ ] 051 · Live check · Start from an existing item. Choose Feature or Bug fix, check the plan holds and review the steps. Live eligibility and dispatch need a running service.
- [ ] 059 · Live check · Investigate or retry a build. Review elapsed time, failures and previous attempts. The attachment retry is a rehearsal. A live retry still needs verification.
- [ ] 099 · Live check · Prepare a batch. Select Batch and two or more items. No dispatch.
