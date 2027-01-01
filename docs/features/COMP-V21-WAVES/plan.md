# COMP-V21-WAVES · Explain target scope, parallel work and capacity

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Planning sequence and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) · [Implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md)

**Release assignment · January 1, 2027.** V2.1 covers simulations, including absent or stale capacity. [Live admission](../COMP-ROOM-ACCEPTANCE/release-scope.md#execution) requires separate readiness and approval.

**IN_PROGRESS** · Local implementation follows the [G1 consumer review](../COMP-V21-GRAPH/plan.md#consumer-handoff). Integration and installed acceptance remain open.

## Implementation and acceptance

Use the [G1 projection](../COMP-V21-GRAPH/plan-contract.json) (existing). Consume validated draft or active snapshots without changing either.

- [x] Reuse `src/components/roadmap/reader/parallel.js`, `src/components/roadmap/reader/waves.js` and `src/components/roadmap/reader/planPair.js` (existing). Compute shared work once, show outside prerequisites, preserve tied longest paths and distinguish dependency stages, estimated effort and resource-constrained finish. Withhold unavailable estimates.
- [x] Show why each placement could not be earlier, displaced alternatives and the evidence that would change it. Separate dependency, priority, human hold, worker, machine and file conflicts. A limited width or a shared person changes placement without adding a dependency.
- [ ] Use dated capacity assumptions and expose stale or absent readings. Permit clearly labeled simulations offline. Ask Cadence for fresh admission on authorized starts through the existing dispatch boundary in `lib/roadmap-dispatch.js` (existing). A wave preview cannot reserve a slot or start an agent.
- [x] Extend `test/roadmap-reader.test.js` (existing) with the target, width and shared-resource cases. Compare proposed and active revisions side by side. Prove repeated previews leave records, claims and approvals untouched.

## Local implementation and checks

Open a record in Graph, Parallel paths or Work and choose **Preview target waves**. In **Readiness & waves**, choose **Compare capacity**. Use **Same selection** to isolate the effect of worker and machine limits. Select **Active plan** to compare a different scope. **Keep active plan across reload** retains its dated placements in this reader until released. A fresh browser session needs a new reference. Source revisions, start approvals and committed work remain separate.

- [x] Join the [checked graph](../../../lib/roadmap-reader/plan-contract.js) (existing) to its [matching records](../../../src/components/roadmap/reader/waveSnapshot.js) (new). Carry only accepted hard links into a simulation. A broken source leaves unrelated work visible. An expired selection never falls back to all work. See [owner checks](../../../test/roadmap-plan-selection.test.js) and [navigation checks](../../../test/roadmap-navigation.test.js) (existing).
- [x] Compare the [two schedules](../../../src/components/roadmap/reader/waveScenario.js) (new) using each recorded remaining estimate once. The longest path by time uses the maximum over prerequisite branches. The elapsed estimate adds the longest item in each successive wave. It assumes every item in the prior wave has finished. It excludes calendar delays and makes no claim of optimality. A held target has no forecast finish.
- [x] Show who took an earlier place, the shared person, lane, unit, repository or file and the constraint that would need to change. [Wave details](../../../src/components/roadmap/reader/WaveDetails.jsx) and the [comparison](../../../src/components/roadmap/reader/WaveSimulation.jsx) (new) distinguish assumed machine slots from observed free slots, launch checks and seat allowance. Offline comparisons use the open local snapshot and label the missing verification.
- [x] Exercise the [disposable project](../../../test/helpers/wave-project.js) and [HTTP journey](../../../test/ui/roadmap-wave-target.test.jsx) (new). The two paths share one producer. Four items require 60 minutes of work. Two places give three waves and a 40-minute estimate. One place gives four waves and 60 minutes. A proposed link changes placement only after its evidence and decision match. The approval fields and an existing claim stay unchanged.
- [x] Verify keyboard activation, Back, focus restoration and horizontal fit in local Chromium at 1300 and 390 pixels. Hold the active plan, change its source estimate from 40 to 55 minutes, reload the reader and compare the original and new source revisions. Both runs used local reads only.
- [ ] Repeat with live Cadence and installed packages under separate authorization. A simulation has no launch controls. The [admission checks](../../../server/launch-admission.js) (existing) and [start route](../../../server/roadmap-dispatch.js) (existing) still own rechecks. G2 owns durable proposal decisions. G4 owns [integrated approval and recovery](../COMP-V21-REPLAN/backend.md) (new). A hold changes placement while retaining membership. Never infer removal from the list of placed rows.

## Saved proposals

- [x] Replay the [saved proposal](../COMP-V21-PROPOSAL/plan.md#simulate-saved-waves) with each version's own target, worker count and machine limit. The [forecast checks](../../../test/proposal-forecast.test.js) (new) cover a changed source, a missing estimate, a shared repository, a held prerequisite and a reviewed dependency. A clear independent feature can still be placed.
- [x] Extend the [order check](../COMP-V21-GRAPH/check-order.mjs) (existing) with a proposed consumer after DEMO-122. All three source orderings preserve the target's 12 waves followed by one proposed wave. Existing work has no remaining estimates in this example, so elapsed time stays unknown.
- [x] Check the reader using 34 focused Node tests and eight UI journeys. At 1300 and 390 pixels, local Chromium placed four existing and two proposed items in five waves at two slots and six waves at one slot. The estimates changed from 55 to 75 minutes, with four items moving and two retaining their wave. Only explicit draft saves wrote to the isolated project.
