# COMP-V21-GRAPH · One dependency graph for planning and Build all

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Design](design.md) · [Planning sequence and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) · [Implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md)

[First build and compatibility checks](../COMP-ROOM-ACCEPTANCE/v21-start.md)

**IN_PROGRESS** · [Isolated implementation authorized December 28](../COMP-ROOM-ACCEPTANCE/v2.1.md#design-and-start-decisions). Recheck V2.0 before integration. Work alongside [COMP-V21-1](../COMP-V21-1/plan.md).

## Implementation and acceptance

- [ ] Review the [proposed contract](plan-contract.json) (existing) and its [examples](check-contract.mjs) (existing). Extend existing roadmap identities, links, revisions, projection errors and approval receipts. Reference the [assignment](../COMP-WORK-CONTROL-1/assignment-contract.json) and [execution](../COMP-WORK-CONTROL-1/execution-contract.json) contracts (existing). Provide examples for one project, two owners, an unresolved source and a stale revision. Keep one canonical record per feature.
- [ ] Reconcile the model and composition reader in `lib/roadmap-model.js` and `lib/roadmap-reader/composition.js` (existing). Normalize supported table, section, enrolled and combined inputs. Show the owning workspace, product, project, record and source revision. Reject ambiguous roots, duplicate qualified IDs, self-links and hard cycles with a readable path. Isolate missing sources to affected branches. Allow advisory back edges.
- [ ] Replace positional dependencies where explicit links exist in `lib/build-all-plan.js`, `lib/build-dag.js` and `lib/build-all.js` (existing). Sort eligible nodes topologically. Use display order only for ties. Keep a named legacy order policy for genuinely order-only sources. Never silently fall back on a read failure. A scoped filter cannot satisfy an omitted prerequisite.
- [ ] Make Map, Graph, single selection, Build all, waves and launch checks use the same approved hard links. Retain separate representations for a product relationship, priority, resource contention and an execution prerequisite. Recheck eligibility at dispatch.
- [ ] Extend `test/build-all-plan.test.js`, `test/roadmap-model.test.js` and `test/roadmap-portfolio.test.js` (existing). Run the [synthetic order regression](check-order.mjs) (existing). Prove the permutation and failure cases in the shared acceptance table. Supply the validated contract and test vectors to both G2 and G3.

## Implementation checkpoint

The preview and sweep now share one dependency order for table rows and headings. Only order-only tables retain their legacy chain. Missing endpoints stay visible and scoped selections wait for excluded prerequisites. The confirmation identifies the policy and shows dependencies. Repeated short codes are disambiguated in the graph. Launch from a short code remains on hold when the project is ambiguous.

- [x] Reproduce all three row orders under the normal test runner. All 23 open items and 36 links survive. A controlled CLI failure skips the dependent and still attempts independent work.
- [x] Verify cross-project same-code prerequisites, advisory links, duplicate rows, mixed cycles and a stale state at start. 169 focused tests passed in 12 files.
- [ ] Finish immutable source binding through every planning consumer and verify the recovery path when a project becomes unavailable. Exercise approved dispatch separately before closing this record.
