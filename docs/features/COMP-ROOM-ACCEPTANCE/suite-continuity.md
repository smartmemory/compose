# V2.1 suite walkthrough and proposed additions

**Related documents** · [Approved direction](v2.1.md) · [Monitor](../COMP-ROOM-DAY/plan.md) · [Learning](../COMP-ROOM-LEARNING/plan.md) · [Flow register](flows.md) · [Acceptance status](readiness.md) · [Pass 1 · Follow one work item](work-continuity.md) · [Pass 2 · Execution visibility](execution-visibility.md) · [Pass 3 · Delivery assurance](delivery-assurance.md) · [Pass 4 · Measurable learning](measurable-learning.md)

**Design walkthrough.** Follow a promoted idea through a multi-repository project, keeping the original work visible when moving between apps. Exercise the following examples with isolated data.

## What needs to survive

Compose owns project decisions, claims, retries, stops and the permanent history for enrolled work. Stratum owns workflow definitions, step execution and recovery. Cadence proposes eligible placements, schedules, quota decisions and transfers. Wiki maintains ideas, specifications, runbooks, reviews and learning material. Each app must also open a valid subject directly. A return to Compose is optional when used independently.

Keep the [existing observation contract](observation-contract.json), [work history](../COMP-WORK-CONTROL-1/execution-contract.json) and [session views](../COMP-WORK-CONTROL-1/session-view-contract.json). Treat workflow, local Git and third-party observations as evidence with a scope and time. Never replace the enrolled state silently. Extend validated shared services before enabling writes. The prototype uses only local readings.

| Handoff | Example to exercise | Required behavior and Wiki context |
| --- | --- | --- |
| Idea to planning | An idea links to a feature whose design describes an earlier plan. | Link the source discussion, decision and versioned design both ways. Distinguish a promotion from a mention, commitment from status, and a planning edge from an execution gate. Keep historical statements. |
| Plan to workflow | A completed run lacks a workspace reference. | Bind the approved definition, effective inputs and run. Show where the link came from. Recover missing workspace metadata only with independent corroboration, otherwise hold the candidate apart. Reopen the same step and instructions through structured object or YAML. |
| Workflow to allocation | A staffing scenario conflicts with a required sequence. | Compare the exact graph to the scenario, including changed prerequisites, extra work and the operating guide. Bind an actual schedule to a version, decision time, eligible resources and measured constraints. |
| Allocation to build | A resource link opens without the selected requirements. | Carry the step, checkout and resource needs. Record machine lease, input revision, artifact, checks and outputs separately. A required test can run on any eligible machine. Preserve verified siblings after a failed upload. |
| Monitoring to work | The readings cover a different time window or another lane uses the same ID. | Show source windows, waits and missing evidence. Scope work by project and lane as well as ID. Restore the selected attempt and linked brief on return, refresh and direct entry. An empty interval is not an idle fleet. |
| Review to decision | A proposed change differs from the revision reviewed. | Name the exact reviewed change, author, decision and outstanding follow-up. Keep pre- and post-landing checks distinct. Honor human stops independently. Use the existing non-author lead rule for explicitly accepted differences. |
| Merge to delivery | A change spans repositories and one destination is still unconfirmed. | Keep every landing attempt and link any follow-up. Compare expected repositories with actual destination commits. Distinguish local inclusion, remote verification, deployment and live behavior. Present the release manifest and rollback notes. |
| Delivery to learning | A cohort excludes work missing a timestamp. A draft may be transient. | Disclose exclusions and conflicts. Link a proposed lesson to a version, decision, later use and measured result. Retain dismissal, retirement and reversal. Show draft persistence before leaving the view. |
| Wiki throughout | A document opens outside its outline or returns to another unit. | Offer scoped documents plus the full library. Restore feature, lane, unit, step and reading position. Distinguish an outline, a pinned revision and the latest source. Recover from unavailable, moved, restricted or stale material without substituting another document. Wiki activation stays separate. |

## Lanes and worktrees

[Pass 2](execution-visibility.md) links the original views to recorded job intervals, test workers and handoff history. Match each remote test report to the exact tested merge. The worker reports alone cannot establish distributed build or deployment.

Preserve the [Day timeline](../../../src/components/ribbon/DayView.jsx#L270), [Cadence live lanes](../../../src/components/cockpit/CadenceView.jsx#L116), [initiative lane, graph and list choices](../../../src/overview/Initiatives.jsx#L68), [parallel agent visibility](../COMP-AGENT-LANES/design.md) and [isolated task worktrees](../COMP-GSD-3/design.md). They answer different questions. Link the following views under Monitor and from Flow and Delivery.

| View | Question and interaction | Limit |
| --- | --- | --- |
| Queue lanes | Which work changed? Compare counts by lane and day. Select a cell to see the distinct work records and their actual milestones. | Count each item once in a cell. Label partial days and show the time zone. Activity is independent of current status. |
| Parallel work | What overlapped? Compare dispatch to author completion intervals, move the time cursor and inspect the items at peak overlap. | State the cohort, boundary and excluded intervals. Concurrent windows can include waiting. Use actual resource readings for utilization. |
| Wave and jobs | What happened inside one unit? Switch between job order and elapsed time. Inspect a failed exit beside its retry, then open the exact step, reports and destination evidence. | A job file, a process start, a completed step and an approval are distinct. Keep follow-up work outside the original definition. |
| Worktrees | Which checkouts exist? Filter by repository, branch, detached state, tracked edits and comparison to a named local base. Show both ahead and behind counts. | Track historical checkout assignment separately from the current inventory. A branch name, matching tip, dirty state or lack of edits cannot prove ownership, inactivity or permission to remove a checkout. |

For future execution, pin the work attempt to its actual machine, repository, checkout, starting revision and resulting change. Keep the historical link after removal. Show ambiguity explicitly when a checkout is reused. Require independent checks before release or cleanup. Do not couple resource state to business status. See [distributed execution](../COMP-DIST-EXEC/design.md).

## Model benchmarks under Learning

Extend the [experiment engine](../COMP-MODEL-AB/design.md), [run contract](../COMP-MODEL-AB-DECISION/stage-run-contract.json) and [registry](../COMP-MODEL-AB-DECISION/registry-contract.json). The [body search](../COMP-MODEL-AB-DECISION/reports/skeleton.md) and [tag filtering](../COMP-MODEL-AB-DECISION/reports/discriminate.md) reports demonstrate different grading problems. The [registry implementation](../../../lib/experiment-registry.js#L28) lists the supported stages. Research is a proposed extension. No result should be invented for a missing stage.

- **Overview** compares supported stages and sample sizes, then plots quality against cost. Show individual trials, admission, the selected aggregate and the reason a cell cannot support a recommendation.
- **By problem** shows mean accuracy, each run’s passed checks, median cost and median time. Link each cell to the actual outcomes. A shared failure opens the visible brief, grader assumption and an informational comparison that leaves original scores untouched. Distinguish recorded failures from inferred causes.
- **By model and Compare runs** show the exact model, effective effort, tools, output, source differences and check results. A matching repetition number selects examples from independent runs.
- **Run history** separates completed, excluded and failed attempts. Preserve unsuccessful spend. A trend requires matched tasks, tools, grading and difficulty across releases.
- **New benchmark** proposes a bounded comparison on a catalog change. Wiki curates representative problems, references and held-out answers. Stratum pins and executes a reviewed definition. Cadence checks placement, prices and allowances. Compose records separate decisions for a paid run and any later routing change. The [existing meter](../../../lib/experiment-budget.js#L64) checks spend between dispatches. Show potential overrun while a trial is active.
- **Routing rules** keep controlled comparisons separate from observed production outcomes. Compare similar work including review, fixes, tool failures and delayed regressions. Show uncertainty, source coverage, owner, review date and rollback criteria. Use [lesson revision and outcome evidence](../../../lib/lesson-evidence.js#L11) for later adoption.

## Order of follow-up

1. Explain queue and merge differences, compare the approved graph to proposed schedules, surface unacknowledged handoffs and preserve checkout assignment history.
2. Measure unseen demand, review and correction load, grader quality and per-destination release evidence.
3. Replay alert policies, then measure adoption and later outcomes in matched cohorts before changing defaults.

## Acceptance still required

- [ ] Reopen the same selected work in each app from a direct link and from a return action. Exercise narrow screens, keyboard, expansion, refresh, stale data, a duplicate ID and a missing source.
- [ ] Reconcile a run without workspace metadata with corroborating records. Reject a conflict and demonstrate that the wrong workspace cannot inherit the match.
- [ ] Compare a recorded graph and a different staffing scenario. Verify that only the authorized version can drive execution and that a held step never starts.
- [ ] Prove a distributed build and required tests against exact revisions. Recover a missing artifact, interrupted session and lost response without duplicate starts. Leave forced exits subject to individual confirmation.
- [ ] Follow all repository destinations through deployment, live verification and rollback. Reconcile late evidence without rewriting prior observations.
- [ ] Measure a reviewed lesson in a later comparable case. Keep observational data separate from benchmark results and require explicit routing approval.

The [production checklist](readiness.md) remains authoritative. The private study is outside Git. These are design findings for review, with no change to Phase 1, live policy or frozen work.
