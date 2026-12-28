# V2.1 suite continuity · Pass 2 · Execution visibility

**Related documents** · [Approved V2.1 design](v2.1.md) · [Suite walkthrough](suite-continuity.md) · [Pass 1 · Work](work-continuity.md) · [Production checklist](readiness.md) · [Pass 3 · Delivery assurance](delivery-assurance.md)

Design walkthrough. Start in Work, open Execution and move the time cursor to see which other jobs overlapped a review. Inspect an attempt, follow its documents and compare the tested revision to the intended destination. The selected work stays visible while the operator investigates a different job, checkout or test result.

## What the operator can see

| View | Interaction | Evidence boundary |
| --- | --- | --- |
| Parallel lanes | Select a day, lane, agent or the linked feature. Zoom to 3, 8 or 24 hours. Inspect a bar or move by one second. Open the overlapping item in Delivery, then return. | The clock uses recorded starts and exits, including jobs carried across midnight. Count a job at its start and exclude it at exit. Both peak controls select the earliest maximum. Waiting counts toward elapsed time. Utilization requires separate readings. |
| Agents | Follow a build, review, fix, landing or later check. Compare jobs by engine, open the selected brief or report and pin the next job explicitly. | A saved job can name a model and still lack reliable account, host or cost evidence. Keep elapsed time separate from billed usage. Adjacent jobs alone establish no change of responsibility. |
| Worktrees | Compare two dated inventories. Inspect a checkout, local main, tracked edits, detached state and divergence. Open the earlier map for the repository under inspection and return to the same checkout. | Historical report references remain separate. Reused paths, matching names, changed counts and clean tips cannot establish assignment or permission to delete. Show a failed edit reading as unknown. |
| Machines | Follow a worker to the tested repository and exact merge. Inspect collection time, target checks and the original report. Distinguish a separate job carrying a change from the job that authored it. Filter the wider runner history by worker and outcome. | A collected result can be partial. Even a passing test says nothing about where the change was authored, built or deployed. Link to Cadence for a labeled placement and recovery rehearsal. |
| Handoffs | Step through filing, offer, delivery, acceptance, progress, submission and verification. Show the responsible party, deadline and supporting files at each step. | Show review authority separately from execution permission. If the pinned work has no matching assignment, identify the separate example and keep it out of that work’s history. |
| Recovery | Inspect a failed landing alongside its retry. Rehearse a lost start reply, missing test upload, missed acceptance, unresponsive session, lost machine response or partial test result. | Show who checks next, which evidence survives and what remains held. A human stop takes priority over automated errors. Each forced exit requires individual confirmation. All rehearsal controls are inert. |

## Illustrative cases

- If a job begins as another ends, count the new job only. Exclude unmatched intervals from overlap and report the exclusions.
- When a retry reuses a report path, preserve the earlier attempt, outcome, evidence and decision independently.
- When a checkout changes hands, use its assignment at execution time. Keep missing edit or revision readings unknown.
- Match the worker’s checks to the tested revision and scope. A missing result leaves the check unverified.
- A handoff on a different task grants no authority over the selected work. Distinguish delivery, acceptance and verification.

## Integration requirements

Keep the [existing execution contract](../COMP-WORK-CONTROL-1/execution-contract.json), [observations](observation-contract.json) and [Monitor handoff view](../../../src/overview/Handoffs.jsx). Build on the [recovery plan](../COMP-WORK-RECOVERY-1/plan.md), [recovery contract](../COMP-WORK-RECOVERY-1/recovery-contract.json) and [distributed execution design](../COMP-DIST-EXEC/design.md). The prototype’s local references are specific to the capture.

1. Compose resolves the work, attempt and destination. It retains the claim, retry authority, decisions and human stops for enrolled work. Preserve independent browsing and reject incompatible selections. Keep Monitor as home and retain existing queue, wave and worktree links.
2. Stratum supplies the effective definition, step and run. Cadence supplies actual placement, machine lease, capacity and transfer evidence. Keep planned placement distinct from observed placement. Reconcile uncertain launches against the original request before permitting another attempt.
3. Preserve Wiki access to the exact brief, report and review. Keep a document’s captured fingerprint separate from the current file. Return to the same selected job, repository, time or recovery case.
4. Carry the expected change, tested revision, scope of checks and unresolved results into [delivery assurance](delivery-assurance.md). Required tests may run on any eligible machine. Release depends on the evidence for the released revision.

## Acceptance

- [x] In the design study, compare daily peaks against an independent interval calculation. Check queue destinations, job selection and checkout return.
- [x] Check report and handoff fingerprints, human stop precedence and Cadence return links across recovery cases.

- [x] Check direct entry, refresh, browser Back, Wiki return, keyboard navigation, expansion, stale selections and layouts at 390, 850, 1,280 and 1,440 pixels. Recheck previous Work journeys.
- [ ] On the running service, verify fresh observations and immutable checkout, assignment, workflow, worker and artifact identities through restart and transfer. Demonstrate one active writer and no duplicate start or provisioning after lost replies.
- [ ] Prove a distributed build, required release checks, deployment, rollback and live behavior against the corresponding revisions. Keep private reports and workstation data outside the repository.

The study changes no production flow counts, permissions, roadmap records or activation state.
