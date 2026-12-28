# Compose V2.1 · From request to approved build plan

[Roadmap](../../../ROADMAP.md) · [Release sequence](v2.1.md#release-sequence) · [Implementation guide](v21-build.md)

**Planning update · December 28, 2026.** Under the [December 28 start decision](v2.1.md#design-and-start-decisions), fix the dependency answers before relying on them for execution. Keep the existing Monitor home, visual language, flow IDs and approval controls. “Roadmap 2A” names this functional workstream. The existing UI step 2A continues to mean Monitor, Flow and Fleet.

A person selects a result, sees what must precede it and why, reviews one proposal, compares feasible waves and approves a revision. A separate launch decision hands eligible work to the configured workflow. A changed fact reopens the affected portion and preserves evidence elsewhere.

## Build sequence

The arrows below point **from work to its prerequisites**. The linked feature records are authoritative. Row order is for reading. This is a plan with no live reservations or job starts.

```mermaid
flowchart RL
  UI2["COMP-V21-2 · Monitor to attempt"] --> UI1["COMP-V21-1 · Shared shell"]
  D["COMP-V21-DECISIONS · Decide in place"] --> UI1
  R["COMP-V21-REPLAY · Activity Replay"] --> UI1
  G2["COMP-V21-PROPOSAL · Review proposals"] --> G1["COMP-V21-GRAPH · Dependency graph"]
  G3["COMP-V21-WAVES · Explain waves"] --> G1
  G4["COMP-V21-REPLAN · Approve and replan"] --> UI2
  G4 --> G2
  G4 --> G3
  U3["COMP-V21-3 · Delivery and learning"] --> G4
  U4["COMP-V21-4 · Decision context"] --> U3
  U4 --> D
  U5["COMP-V21-5 · Suite integration"] --> U4
  U6["COMP-V21-6 · Installed acceptance"] --> U5
  U6 --> R
```

| Work | Requires | First usable proof |
| --- | --- | --- |
| [G1 · COMP-V21-GRAPH](../COMP-V21-GRAPH/plan.md) | Same release baseline as [1](../COMP-V21-1/plan.md) | Reordering a table preserves membership. Selection, inspection and failure propagation agree. |
| [G2 · COMP-V21-PROPOSAL](../COMP-V21-PROPOSAL/plan.md) | G1 validated graph and examples | Review a proposed edge and a deliverable without filing or launching anything. |
| [G3 · COMP-V21-WAVES](../COMP-V21-WAVES/plan.md) | G1 validated graph and examples | Explain a delayed start under two capacity scenarios using the same links. |
| [G4 · COMP-V21-REPLAN](../COMP-V21-REPLAN/plan.md) | G2, G3 and [2](../COMP-V21-2/plan.md) | Approve a selected target, change a prerequisite, compare revisions and safely retry. |

The [seven stages](v21-build.md#delivery-checkpoints) include [Decisions](../COMP-V21-DECISIONS/plan.md) and [Activity Replay](../COMP-V21-REPLAY/plan.md). Exercise interval navigation, idea intake, read-only comparisons and attempt inspection on existing services while G1–G3 progress. G4 owns integrated acceptance. A draft may be simulated but has no launch controls. [3](../COMP-V21-3/plan.md) compares plan to actuals, [4](../COMP-V21-4/plan.md) preserves decision context, [5](../COMP-V21-5/plan.md) verifies independent app entry and return, and [6](../COMP-V21-6/plan.md) verifies installed behavior.

## Extend existing responsibilities

Reviewed the six existing records and implementation at the December 28 candidate. Recheck source references at the accepted baseline. The status in a roadmap record alone does not establish behavior. Retain each original record and its history.

| Existing scope | Reuse and remaining work |
| --- | --- |
| COMP-ROADMAP-PLAN | `pipelines/plan.stratum.yaml:63–135` and `lib/planning-draft.js:20–39` (existing). G2 extends individual filing with review across multiple related items. |
| COMP-ROOM-ROADMAP | `src/components/roadmap/reader/parallel.js:10–90` and `waves.js:123–150` in that folder (existing). G3 explains choices in Map, Graph, paths and rows with the same selection. |
| COMP-ROADMAP-COMPOSE | `lib/roadmap-reader/composition.js:14–45` and `lib/roadmap-portfolio.js:11–82` (existing). G1 keeps source ownership and unresolved external references visible. G2 preserves each owner's approval. |
| COMP-INITIATIVE-PATHS | `src/components/roadmap/reader/planPair.js:1–25` (existing). G3 retains shared work, ties and unknown effort when changing scope. |
| COMP-LIVE-PLAN-EDIT-1 | `lib/work-plan.js:184–218` and `lib/work-plan-graph.js:68–89` (existing). G4 applies logged changes only to the authorized revision. A feature prerequisite and a workflow step remain distinct. |
| COMP-WORK-LINKS-1 | `lib/roadmap-service.js:118–151` and `lib/roadmap-model.js:187–251` (existing). G1 and G2 reuse typed relationships, corrections and review history. |

**Contract boundary.** Review the [G1 projection](../COMP-V21-GRAPH/plan-contract.json) (existing draft) alongside the [assignment](../COMP-WORK-CONTROL-1/assignment-contract.json) and [execution](../COMP-WORK-CONTROL-1/execution-contract.json) contracts (existing). Use one Compose service across UI, API, CLI and MCP. Derive views from canonical records and keep prior approvals attributable to immutable revisions. Avoid copying the roadmap into a competing store.

Compose owns scope, dependencies, priorities, plan revisions and approvals. Stratum executes an authorized unit. Cadence supplies dated capacity and decides admission. SmartMemory contributes attributable decisions and observations. Wiki supplies pinned specifications. Distinguish suggested links, binding prerequisites, forecast placement, resource admission, start receipts, checked completion and accepted deliverables.

## Acceptance cases

The [portable order test](../COMP-V21-GRAPH/check-order.mjs) generates all records and relationships locally. It exercises the regression where changing only the display order changed which features Build all would select. Compare `lib/build-all-plan.js`, `lib/build-dag.js` and `lib/build-all.js` (existing). Checking the selection alone cannot prove dispatch or failure handling.

Use only this synthetic fixture for the numbers below. IDs are abbreviated after the DEMO- prefix. Run the launch and recovery checks in a disposable workspace.

| Case | Required outcome |
| --- | --- |
| Entire selection versus target | Across all three orderings, keep all 23 open rows and all 36 hard links. For target 122 alone, keep 22 open rows, 34 live links and ten stages. Start with 101, 102 and 103. Item 100 is complete. Item 123 follows the target. Count shared prerequisites once. |
| Independent failure | Fail 101 during a controlled sweep. Keep 102 and 103 eligible. Check the start and skip receipts against the hard links in the preview. |
| Proposed inference | A sentence suggesting 102 needs 101 adds one candidate. The binding edges remain unchanged pending review. Reject, regenerate and verify the rejection persists. Edit the source and offer fresh review. |
| Invalid graph | Add an unknown prerequisite to 101 and show the missing endpoint. Changing it to 118 exposes the cycle. Reject self-links, duplicate qualified records and cross-project hard cycles. A soft back edge stays advisory. Never shorten a path by dropping an unresolved edge. |
| Composed projects | Two products, three projects, repeated short codes and a shared repository remain independently identifiable. An ambiguous workspace name must prompt resolution. Losing one source holds dependent branches only. Check stage-specific evidence for freshness. |
| Waves | With ascending numeric tie breaks, two seats, one wave per item and no resource conflicts, the entire selection takes 13 waves. The target alone takes 12. Place each selected item exactly once after its prerequisites. Sharing one worker and file serializes the three starts even at width three. Display tied paths and unknown durations. Avoid promising a calendar finish or optimality. |
| Accepted output | The first handoff requires frozen inputs and independent positive and negative outcomes. An elapsed wave, a green command or old proof on a different revision is insufficient. |
| Revision and recovery | Holding 103 affects exactly 103, 107, 119, 120 and 122 in the target. Item 118 remains possible. Separately remove a machine and change a prerequisite. Compare moved and preserved work, prevent stale authorization and keep independent evidence. Replay the same request after lost acknowledgment without another dispatch. |

**Follow-up boundary.** V2.1 captures actuals, compares them with explicit forecasts and supports reviewed structured proposals. V2.2 evaluates conversation, proactive suggestions, adaptive estimates and delegated replanning against real V2.0 usage and controlled experiments. None gains authority by inference.
