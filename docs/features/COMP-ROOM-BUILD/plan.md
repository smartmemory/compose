# COMP-ROOM-BUILD · Delivery from selection to recovery

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md) · [Work and handoff control](../COMP-ROOM-ACCEPTANCE/control.md)

Prepare a launch from planned work, choose or adapt a workflow, inspect steps and cost, and recover from failure without repeating completed work.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 2 Monitor (056, 060) · 3 Control (055, 057, 058, 051, 097, 098, 099, 059).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Open Delivery from a feature. Keep the work list scoped while inspecting a unit and its timeline.

**V2 functional example** · `delivery/index.html#studio` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 051, 055, 056, 057, 058, 059, 060, 097, 098, 099

**Inspect first** · `src/components/vision/StartBuildPopover.jsx` (existing), `src/components/vision/PipelineEditor.jsx` (existing), `src/components/vision/PastBuildsView.jsx` (existing)

## Filed launch recovery

- [x] Show the request before submission. Recover only the original workspace, unit, feature and request through the [receipt service](../../../lib/roadmap-launch-receipts.js) (existing). Verify [restart and partial history](../../../test/roadmap-execution.test.js) (existing).
- [x] Share the lookup across local HTTP, CLI and MCP. Check [the same stored decision](../../../test/work-control-mcp.test.js) (existing) from separate processes.
- [x] Reopen a private reminder in the [two launch surfaces](../../../src/components/LaunchRecovery.jsx) (new). Exercise [recovery with real HTTP](../../../test/ui/launch-recovery.test.jsx) (new) and [phone layout](../COMP-ROOM-ACCEPTANCE/work-views.md#recover-a-filed-launch).
- [x] Reproduce missing reasons, contradictory decisions and truncated output through the [launch routes](../../../test/launch-scope.test.js) (existing). Verify that replay and a fresh approval together still call the test launcher only once. Check a valid refusal separately.
- [ ] Verify an independently authorized launch with an immutable attempt receipt. Carry the same request lookup through build, retry and batch entry points.

### Returning after a lost response

- [x] December 20. [Launch](../../../src/components/cockpit/LaunchUnitsPanel.jsx) can look up a request in a fresh tab. A missing or damaged reminder cannot prevent checking another request. Each workspace gets a fresh selection.
- [x] The [HTTP test](../../../test/ui/launch-recovery.test.jsx) used an isolated ledger and checked unknown, pending and accepted results. After dismissing the reminder and reopening, a lookup returned the one original receipt. Only identifiers were stored in the tab. All requests were reads.
- [x] Chrome submitted a new, nonexistent lookup ID against the local SmartMemory service at 1,360, 390 and 320 px. All three showed an unresolved outcome with no launch and no journal change.

This check covers lost-response recovery. It does not establish a running attempt or authorize a retry.

## Acceptance criteria

- [ ] Lose the reply after an accepted start. Show the original attempt and the check in progress. Disable a second start until the outcome is reconciled. Resume the existing run if found and show the receipt when a replacement is safe.
- [ ] Start from a planned item, the global launch action or a batch. Show feature code, lifecycle, scope and the selected workflow. Distinguish fix, new work and resume. Explain a missing brief, ineligible filed unit or excluded wave step before confirmation.
- [ ] Explore available templates, imported definitions and a blank canvas. Follow branches and joins, edit prerequisites and inspect the proposed change before applying it. Use the chosen Stratum definition. No fixed agent sequence or mandatory fleet workflow.
- [ ] Confirm one controlled launch in an authorized environment. Check refusal, cancellation, duplicate submission and a lost response. Show the existing run if the request already succeeded. Opening a preview or changing tabs must never launch work.
- [ ] Inspect the active step, evidence, agent, elapsed time and usage. Trace a failed check to a previous attempt. Resume or retry only the affected work, preserving completed siblings, history and the original failure.
- [ ] Move from the run to Review and Learning. Keep the exact feature, run and step attached to the evidence on return.

## Product checks illustrated in the study

- [ ] 097 · Try `monitor/index.html?inspect=create` in the local study. Open Start work. Try a new outcome, a bug ID or an interrupted check. Review the workflow and scope before confirming. Cancel without a request.
- [ ] 098 · Try `delivery/index.html#start/filed` in the local study. Check the fixed lane, brief and model default. Compare a missing brief with a held step, then rehearse a refusal and a delayed receipt. Check the same reference before retrying.

## Open checks from the study

- [ ] 051 · Live check · Check eligibility, holds and the authorized start receipt after choosing Feature or Bug fix. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)
- [ ] 059 · Live check · Show whether Retry repeats a build or continues a step. Trace both attempts and preserve the failed evidence. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)
- [ ] 099 · Live check · Reconcile PLANNED and PARTIAL before confirmation. Show the exact selection, order, holds and external dependencies. Cancel must preserve the draft. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)

## Execution link provenance

- [x] Keep enrolled task history out of the shared [execution lookup](../../../lib/roadmap-dispatch.js) (existing). Preserve native tasks, approved assignments, filed links and ambiguous holds.
- [x] Reproduce a held match and a removed assignment in the [execution tests](../../../test/roadmap-execution.test.js) (existing). Reconcile real enrolled assignments with [the read-only audit](../../../scripts/check-roadmap-assignments.mjs) (new).
- [ ] Verify a separately authorized live dispatch through the full attempt and recovery lifecycle.

## Build review and attempt checks

December 20, 2026 · `codex/build-history-review` from `50172e61`. Local Chrome, isolated Compose API and temporary build records. The checks sent no dispatch to the running workspace.

- [x] 112 · On a 320 px phone, a damaged current record returned 503 and hid Start while history stayed readable. Restoring a running record showed the second run, its custom step and a separate earlier failure for the same feature. The full feature name fit. At 390 and 320 px, canceling bug review preserved the form with zero writes. The recovery pass used a fresh browser context with the service worker disabled to keep requests on the isolated service. [Phone behavior](../../../test/ui/mobile-builds.test.jsx) (existing).
- [x] BH · [History route](../../../server/build-routes.js) (existing) and [HTTP checks](../../../test/build-routes.test.js) (existing). A one-row page for a feature returned its successor, whose recorded predecessor was addressable by feature, flow and completion time outside that page. An unrelated feature gave no match. Ambiguous records returned 409. Older entries without run IDs retain timestamps. Existing records remain unchanged.
- [x] 051, 059 and 097 partial · [Build review](../../../src/components/build/BuildReview.jsx) (new) requires a separate confirmation. In Chrome, Escape restored Retry focus after inspecting the failure. On desktop and at 320 px, Cancel and Escape retained fix and new work drafts. The server refused missing, stale, conflicting and widened requests. A returned failure remained a failure even with HTTP 200. [History interactions](../../../test/ui/past-builds-view.test.jsx) and [driver checks](../../../test/build-decide-start.test.js) (existing).
- [ ] Independently verify an authorized dispatch, bind the eligible workflow revision and receipt to the selected subject, recover a lost reply and follow its successor. The phone check covers following work and reviewing a proposed start. The checks above do not demonstrate an installed release or successful live dispatch.
