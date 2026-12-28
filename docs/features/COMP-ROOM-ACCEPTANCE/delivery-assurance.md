# V2.1 suite continuity · Pass 3 · Delivery assurance

**Related documents** · [V2.1 design](v2.1.md) · [Walkthrough](suite-continuity.md) · [Work](work-continuity.md) · [Execution](execution-visibility.md) · [Review](../COMP-ROOM-REVIEW/plan.md) · [Production checklist](readiness.md) · [Pass 4 · Measurable learning](measurable-learning.md)

Design walkthrough. Open **Assurance** from Work, Delivery or a matched worker result. Select a destination and follow the reviewed code to the deployed build. Before considering rollback, ask whether the earlier release already contains the change.

## Follow a revision

| View | What to inspect | Where the evidence ends |
| --- | --- | --- |
| Coverage | One row per work item and destination repository. Select a row to see its history or a cell to inspect the corresponding stage. On a phone, expand the selected row into the full comparison. | A local merge, a matched test, a published package and observed behavior each need their own evidence. Keep unknowns visible. |
| Review and approval | Compare the stated review base, common ancestor, reviewed tip and incoming tip. Inspect the changed files, report, decision and subsequent review. | Preserve the reviewer's scope even when a later receipt names another revision. Show acceptance of findings, approval of an exact difference and permission to merge separately. |
| Merge and tests | Trace both merge parents. When a separate job carries the change, show the original change and incoming revision. Follow the exact tested merge into Execution and back. | Keep every attempt and process exit. A later report at the same path cannot explain a failed attempt. Distinguish local ancestry, saved remote references and fresh remote observations. |
| Release and deployment | Choose a dated attempt. Compare all inputs, earlier versions, gate refusals, later exceptions and deployment readings. Follow another affected unit without losing the attempt. | The same version can name multiple input sets. Show the held candidate, the live baseline and the revised shipment. An SDK in a web build establishes no registry publication. |
| Verification | Inspect the first run and retry. Open the source of each check. Separate local tests, file comparisons, health, authenticated API calls and signed-in browser journeys. | Record environment and dependency differences. A passing retry preserves the earlier failure. Two samples establish the time between observations only. |
| Rollback | Compare deployed and prior revisions as a set. Inspect which merges remain, which are absent and which have no known earlier input. Rehearse scope, readiness, restoration and rechecking. | An unshipped candidate cannot be a restoration target. Ancestry alone cannot predict behavior, restore data or reverse publication. A simulated stop blocks the rehearsal. No action is sent. |

## Illustrative cases

- If a patch changes after review, show the exact difference and the decision it needs. A report on the earlier revision cannot approve a new one.
- For a merge, compare both parents with the expected inputs. Link checks and findings to their own revisions and dates.
- Reusing a version label must preserve separate attempts. Keep a hold in force until an authorized decision resolves it.
- A dependency in a bundle is evidence of inclusion. Require a separate publication receipt for the dependency itself.
- If a verification run uses different inputs, record that gap and repeat the affected journey against the shipped artifact. Check restoration separately.

## Production integration

Use the existing [execution contract](../COMP-WORK-CONTROL-1/execution-contract.json), [review rules](../COMP-WORK-CONTROL-1/phase-1/03-review.md), [decision policy](../COMP-WORK-CONTROL-1/plan.md) and [observation contract](observation-contract.json). Extend the shared service before exposing commands. Keep the private capture and its local identifiers outside the product.

1. Compose keeps the project, lane, work, job, attempt, repository and destination together. Pin the complete set of revisions and build inputs, artifact identity, target environment, effective configuration, policy and observation times. Reopen the same evidence after refresh or a Wiki detour. Reject stale or conflicting selections without choosing another record.
2. Preserve a permanent history of attempts, automated outcomes and human decisions. A changed proposal requires a fresh review, verified equivalent replay or explicit approval of that precise difference by an eligible non-author lead. Keep unresolved findings separate. A human stop prevails until the issuer or owner explicitly clears that stop.
3. Stratum evaluates the applicable workflow and required checks. Cadence supplies actual placement and runner evidence. Any eligible machine can run the tests. Bind results to the tested inputs and environment. Wiki retains the versioned report, decision, release notes and recovery instructions. A link or a historical success grants no permission.
4. Recheck active revisions before any authorized restoration. Verify the backup, data compatibility, configuration and affected consumers. Record partial outcomes independently. Stop on mismatch and repeat the failed workflow on the restored build before closing the incident. Pass retries, unresolved findings and measured outcomes to Learning with their original scope.

## Acceptance

- [x] In the design study, follow stage links, merge parents, worker round trips and review documents. Verify source fingerprints.
- [x] Rehearse rollback without sending actions. Keep a simulated stop across refresh, destination inspection and document return.
- [x] Exercise direct links, invalid selections, keyboard access, fullscreen, narrow and wide layouts and prior Work and Execution journeys.

- [ ] Verify fresh authority, the complete revision set, exceptions, history and policy changes on the running service. Recheck a changed revision and a human stop across restart.
- [ ] Trace a real distributed build through publication, deployment and the signed-in workflow on the same artifact. Rehearse recovery in isolation with a compatible backup, partial failure and verified restoration.

Production flow counts, roadmap status, deployment and activation remain unchanged.
