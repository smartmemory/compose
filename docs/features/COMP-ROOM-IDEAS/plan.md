# COMP-ROOM-IDEAS · Research and ideas before planning

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Capture evidence and ideas, compare alternatives, discuss and triage them, then follow promotion into a plan without losing the original source.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 4 Plan (032, 033, 036, 037, 038, 034).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Open Research & ideas. Trace a promotion to its feature and distinguish it from a reference.

**V2 functional example** · `research/index.html#analytics` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 032, 033, 034, 036, 037, 038

**Inspect first** · `src/components/vision/IdeaboxView.jsx` (existing)

## Acceptance criteria

- [ ] At phone widths, show a legible board column with a way to reach adjacent columns and restore the selected idea on return. [Candidate review](../COMP-ROOM-ACCEPTANCE/verification.md)

- [ ] Capture an observation with or without a project. Open the source and discussion, compare related ideas and review value against effort. Keep the existing inbox, filters and lifecycle actions available.
- [x] Trace an idea from research into a proposed plan and back. Preview the destination, confirm once and retain the source link. Cancel must keep the idea and discussion intact. [Local check](../COMP-ROOM-ACCEPTANCE/readiness.md#idea-promotion-and-return)
- [x] Compare the number of ideas considered, deferred and promoted with the underlying records. Explain the denominator, empty state and duplicate handling. Check that a [phone capture can be found on desktop](../COMP-ROOM-ACCEPTANCE/readiness.md#mobile-promotion). See [count checks](../COMP-ROOM-ACCEPTANCE/idea-comparison.md#matrix-and-analytics).
- [ ] Keep research upstream of Product Planning. The current brief covers this experience and the existing idea tools. A separate research service remains a future choice.


## Review and discussion

- [x] Recheck the submitted revision under the writer lock. Reject conflicting scores and priorities before changing links or creating a group. Keep the same triage selection on conflict.
- [x] Recover a comment once after loss of the HTTP response on both layouts. Check the [shared contract](design.md#review-and-discussion) through the API, CLI and MCP. See [results](../COMP-ROOM-ACCEPTANCE/readiness.md#editing-an-idea).
- [x] Compare every unscored page and group filtering on isolated copies of both projects. Preserve other records after editing one score.
- [ ] Verify remote provider concurrency, paired-device recovery and persistence through a real service restart.

## Capture recovery

- [x] Check concurrent saves, a dropped reply, reload and manual retry on a disposable workspace. Keep the original ID, optional attribution, open questions and subsequent edits. Reject changed input before creating another group. See [IE1 evidence](../COMP-ROOM-ACCEPTANCE/readiness.md#capture-recovery).
- [x] Read a phone capture in a separate desktop browser context. Check [mobile review](../COMP-ROOM-ACCEPTANCE/readiness.md#mobile-promotion) with a changed idea and a child-owned destination.
- [ ] Verify the [same contract](design.md#capture-recovery) against an enrolled SmartMemory provider, including a switch between two owners and restoration from backup. Repeat with a paired physical phone and a separate desktop.

## Implementation and remaining checks

The [promotion service](../../../lib/fluid/ideabox-ops.js) checks the owning workspace, feature destination and idea before accepting the reviewed change. The [shared review](../../../src/components/shared/IdeaPromotion.jsx) serves the board, triage, mobile swipe and mobile detail. The [combined roadmap](../COMP-ROADMAP-COMPOSE/design.md) can name a child source, but the user must visit the owner to open the idea. Preserve unverified destinations as text.

- [x] Walk a narrow board, move to another priority, cancel triage and return from a project-qualified feature after reloading.
- [x] Show an unmigrated local source separately from records on desktop and mobile. Keep edits blocked on an unreadable source. [Rehearsal](../COMP-ROOM-ACCEPTANCE/readiness.md#source-review-before-import)
- [x] Compare recorded statuses with section headings and promotion claims on desktop and mobile. Check the current workspace and [hold disputed targets](../../../test/idea-reconciliation.test.js). Keep joint claims distinct. [Results](../COMP-ROOM-ACCEPTANCE/readiness.md#promotion-claims)
- [x] Preserve source priority labels, status details, prior groups and unknown dates through import, edit and Markdown restore. Exercise the [round trip](../../../test/idea-projection.test.js) and [rehearse on private copies](../COMP-ROOM-ACCEPTANCE/readiness.md#idea-restoration).
- [x] Show historical evidence on desktop and mobile for unresolved targets. Separate exact mentions from code matches, preserve owner boundaries and verify that dependency results do not change. [Archive checks](../COMP-ROOM-ACCEPTANCE/readiness.md#archived-idea-targets)
- [ ] Reconcile repeated and jointly promoted IDs on a private copy, with evidence for each decision. Prove import, projection and restore preserve the source before considering activation.
- [ ] Verify the separate mobile capture surface with the desktop, including a lost response, provider outage and interrupted triage.
- [ ] Prove the promotion history and recovery path across both real stores. Confirm source-only and missing-record behavior on an upgraded workspace.

## Matrix and analytics

- [x] Verify [flow 033](../COMP-ROOM-ACCEPTANCE/idea-comparison.md#matrix-and-analytics) from keyboard scoring to selected detail and full-screen Analytics. Compare both workspace copies with the server.
- [x] Keep [group scope](design.md#matrix-and-analytics) separate from current status across the workspace. Preserve complete source labels and count missing promotion links.
- [x] For [flow 038](../COMP-ROOM-ACCEPTANCE/idea-comparison.md#promotion-destinations), distinguish a recorded promotion from an accessible destination in the owning roadmap. Preserve unresolved evidence.

## Finding ideas

- [x] Verify [capture and lookup](../COMP-ROOM-ACCEPTANCE/idea-comparison.md#capture-and-find-an-idea) across a local server restart with separate phone and desktop browser contexts. Keep discussion, attribution and rank attached to one handle.
- [x] Compare [board status filters](design.md#finding-ideas) with both imported copies. Preserve unknown labels and distinguish no matches from an empty workspace.
- [ ] Repeat on paired devices against an isolated workspace on the shared provider.

## Triage and restoration

- [x] Preserve the queue order, comparisons and per-item outcomes through a [same-tab interruption](../COMP-ROOM-ACCEPTANCE/idea-triage.md#decisions-through-interruption). Protect pending actions against Skip and automatic retry.
- [x] Check the [lifecycle contract](design.md#triage-and-restoration) against concurrent changes. Preserve the [reason and links](../COMP-ROOM-ACCEPTANCE/idea-triage.md#lifecycle-and-history) after restoration through the UI, HTTP, CLI and MCP.
- [ ] Verify the same history under concurrent shared-provider writers and after restoring the provider backup.
