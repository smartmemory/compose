# COMP-V21-REPLAN · Approve the target and safely revise the active plan

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Planning sequence and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) · [Implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md)

**Release assignment · January 1, 2027.** Compare and approve in V2.1. Approval does not start work. [Reviewed starts and admission](../COMP-ROOM-ACCEPTANCE/release-scope.md#execution) remain a separate milestone. Preserve isolated recovery checks.

**PLANNED** · Starts after [COMP-V21-2](../COMP-V21-2/plan.md) and [COMP-V21-PROPOSAL](../COMP-V21-PROPOSAL/plan.md) and [COMP-V21-WAVES](../COMP-V21-WAVES/plan.md).

Private implementation began with reviewed plan persistence and approval replay in `5d4d403`. The comparison and history controls followed in `129726c`. The interruption checks below and installed verification remain separate.

Approving a plan starts no work. Starting from an approved plan is not connected. Plan review says so at the place of the Approve button, on an unconfirmed approval, in the receipt and on a computer without roadmap permission (commit `199a95a`).

## Backend sequence

[Replanning and recovery](backend.md) (new) · [Service draft](replan-contract.json) (new) · [Illustrative revision and attempt](example.json) (new)

- [ ] A and C can begin independently. Prove the difference between a member and its scheduled place. Rehearse recovery of one unanswered request without starting another worker.
- [ ] B follows A. Approve a single owner revision with durable replay. D connects B and C after current admission and start authorization can both be proved.
- [ ] Verify the [nine interruption cases](backend.md#crash-and-retry-matrix) before claiming integrated acceptance. Pass the approved attempt and result to [delivery](../COMP-V21-3/plan.md#itemized-release-evidence) for its later verification. The plan and example grant no new authority.

## Implementation and acceptance

Use the [G1 projection](../COMP-V21-GRAPH/plan-contract.json) (existing draft) and the [execution contract](../COMP-WORK-CONTROL-1/execution-contract.json) (existing).

- [ ] Connect the G2 and G3 results to the existing proposal, path comparison, history and launch surfaces of UI steps 2B–2D. Preview added, moved, unchanged and protected work with the old and proposed plans visible. Retain deep links to the previous revision. Refuse a stale write and offer a new comparison.
- [ ] Extend `lib/work-plan.js`, `lib/work-plan-graph.js` and `lib/roadmap-dispatch.js` (existing). Commit a reviewed plan revision once per owner. Preserve completed evidence, running claims, explicit human holds and approved independent branches. Invalidate only affected approvals. A lost reply or repeated approval must neither file nor launch a second time.
- [ ] Verify each separate authorization against the current target, hard links, exact prerequisite evidence and fresh resource admission. Carry qualified work identity and plan revision through Compose, Cadence and Stratum. Link actual attempts, revisions, accepted results and dated capacity to the original forecast for [learning](../COMP-V21-3/plan.md).
- [ ] Extend `test/work-plan-real-use.test.js` and `test/work-plan-review-r2.test.js` (existing). Rehearse the import hold, a missing machine, a changed prerequisite, conflicting approvals and a restart between filing and dispatch. Verify the integrated behavior through UI, API, CLI and MCP. Keep an unavailable write path disabled and report it as an open acceptance gap.
