# COMP-V21-WAVES · Explain target scope, parallel work and capacity

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Planning sequence and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) · [Implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md)

**PLANNED** · Starts after [COMP-V21-GRAPH](../COMP-V21-GRAPH/plan.md).

## Implementation and acceptance

Use the [G1 projection](../COMP-V21-GRAPH/plan-contract.json) (existing draft). Consume validated draft or active snapshots without changing either.

- [ ] Reuse `src/components/roadmap/reader/parallel.js`, `src/components/roadmap/reader/waves.js` and `src/components/roadmap/reader/planPair.js` (existing). Compute shared work once, show outside prerequisites, preserve tied longest paths and distinguish dependency stages, estimated effort and resource-constrained finish. Withhold unavailable estimates.
- [ ] Show why each placement could not be earlier, displaced alternatives and the evidence that would change it. Separate dependency, priority, human hold, worker, machine and file conflicts. A limited width or a shared person changes placement without adding a dependency.
- [ ] Use dated capacity assumptions and expose stale or absent readings. Permit clearly labeled simulations offline. Ask Cadence for fresh admission on authorized starts through the existing dispatch boundary in `lib/roadmap-dispatch.js` (existing). A wave preview cannot reserve a slot or start an agent.
- [ ] Extend `test/roadmap-reader.test.js` (existing) with the target, width and shared-resource cases. Compare proposed and active revisions side by side. Prove repeated previews leave records, claims and approvals untouched.
