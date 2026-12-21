# COMP-ROOM-ACCEPTANCE · Walk the complete Compose experience

[Production readiness checklist](readiness.md) · **Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md) · [Candidate review](verification.md) · [Work and handoff control](control.md) · [Approved V2.1 design](v2.1.md)

Use V2.1 for visual comparisons and V2 for functional parity. Check all 118 flows across the shared shell and room plans. Record design gaps and live validation separately.

[Backend plan and data migration](backend-plan.md) · **[Delivery order](wave-audit.md#wave-sequence)** · Check every increment independently. Final sign-off follows the room plans and work recovery. Shell tasks retain their existing COMP-OVERVIEW-2 owner.

**[V2.1](v2.1.md)** · Start in Monitor and follow the linked idea through the suite. Use the original index to check all 118 tasks.

**V2 functional example** · `review/index.html` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 001–117 plus [flow 118](../COMP-ROOM-ROADMAP/plan.md#roadmap-history)

**Inspect first** · `src/overview/Overview.jsx` (existing)

## UI implementation from December 21

**Use [V2.1](v2.1.md) immediately for every new Compose screen.** Bring an existing view to V2.1 when its area is integrated. Implement each interaction once. There is no intermediate V2 screen build or separate suite-wide reskin. V2 supplies functional requirements, including actions and recovery paths absent from the snapshot.

### Which reference to use

Open `smartmemory/index.html` (existing) in the December 21 private bundle and follow the **V2.1** instructions in the relevant room plan. Use the compact layout, linked visuals and transitions in that suite. The bundle root compares Monitor examples only. The older study links in the room plans preserve functional examples. If a task has no matching snapshot screen, use the shared design patterns and keep its original acceptance criteria. Flag material interaction gaps for Astra’s review.

### Implementation order

1. Continue the [isolated service blueprints](../COMP-WORK-CONTROL-1/phase-1/README.md) in their existing sequence. No UI changes or new prerequisites in slices 1.1–1.5. No need to restart or repeat completed service work.
2. Within each authorized UI increment, start at the existing room entry points. Reuse shared navigation, visual styles, scope controls and the inspector. Keep saved links, preferences, expert controls and the return path. Apply V2.1 in the same increment as the integration. Use the [wave sequence](wave-audit.md#wave-sequence) for functional dependencies, subject to current holds.
3. Connect the integrated Compose experience first. Follow a feature from its origin through planning, work, review, delivery and a measurable follow-up. Check embedded Stratum, Cadence and Wiki at the relevant handoffs. Preserve independent operation. Defer standalone redesigns until the integrated journey is accepted.
4. Keep the [current holds](readiness.md) in force. The snapshot does not reopen roadmap work, enable Wiki, connect conversation providers or authorize production actions. The screen examples describe how evidence should appear when available.

### Review each UI increment

- [ ] Identify affected [flow IDs](flows.md), the V2 actions to preserve and the V2.1 view or shared pattern to compare. Record the candidate revision and scope. Preserve prior evidence for unchanged paths.
- [ ] Load product data through the owning service. Use the existing [observation](observation-contract.json), [assignment](../COMP-WORK-CONTROL-1/assignment-contract.json) and [execution](../COMP-WORK-CONTROL-1/execution-contract.json) contracts where applicable. The [session view](../COMP-WORK-CONTROL-1/session-view-contract.json) is a design reference only. Never import the private HTML, data, paths or screenshots into the product.
- [ ] Compare a populated desktop and phone view with the approved snapshot. Check legible full names, native text sizing, expansion and keyboard access. Trace a visual count to its rows or a graph node to its neighbors, then reopen the selected subject by link and return with filters and focus intact.
- [ ] Verify identity, attempt and observation time against the service. Show missing, stale, restricted and unavailable states explicitly. A local draft or plan preview cannot dispatch work or change approval state. Preserve existing authorized commands and recovery.
- [ ] Hand Astra the revision, affected flow IDs, private comparison evidence and known gaps. Report visual acceptance, functional checks and deployed behavior separately. Escalate changes in scope, UX or authority to the owner before implementation.

## Acceptance criteria

- [ ] **1A · Understand the plan.** Run the [eight-task read-only experiment](wave-audit.md#1a--understand-the-plan) with real SmartMemory records. Record unassisted task outcomes, fidelity, cost and evidence gaps before using it to estimate later work.
- [ ] **1B · Understand the current state.** Verify Portfolio and Current activity against the same project, including a failed read, an old response and a return to a different project.
- [ ] **2 · Monitor.** Exercise the 55 monitoring entry points across Monitor, Fleet, Cadence and Stratum. Defer their actions to the assigned waves.
- [ ] **3 · Control.** Reconcile launches, approvals and recovery against the exact attempt and receipt. Preserve completed branches.
- [ ] **4 · Plan.** Verify authoring, relationship edits, planning scenarios and history read-back without implicit dispatch.

- [ ] Verify flow 118 across Monitor, Product Planning and Learning. Preserve the original 117 checks and the ten open connected checks.

- [ ] Walk one connected project from Monitor through research, planning, delivery, review and learning. Trace a lesson back to the original source and a new proposal. Reopen it from history. Record wrong turns, time to locate the next action and any evidence lost on return.
- [ ] Start a second walk from a blocked lane. Compare parallel paths and capacity, follow a unit to a run and source, check the pending decision and return to the same view. Repeat with a missing app, stale data and a restricted account.
- [ ] Exercise the three tools independently without the Compose shell or sibling files, then inside Compose. Check the same workflows, handoffs and documents in both modes. Keep standalone identity and host navigation distinct.
- [ ] Cover a large multi-repository project, an empty project and an interrupted workspace switch. Verify the selected module, hierarchy, graph focus and access boundaries. Inspect visualizations with real populated data and check the alternative row views.
- [ ] For every inventory ID record the build, environment, entry, action, observed outcome and return state. Collect keyboard, assistive technology, light and dark theme, narrow phone and desktop evidence. Preserve passing evidence across unchanged cases.
- [ ] Close the outstanding UX decisions with reviewed interactions. Run live checks against a controlled authorized installation. Record failures and retest the affected paths. An opened link or a successful mockup is insufficient for product acceptance.
- [ ] Verify [recovery integration](../COMP-WORK-RECOVERY-1/plan.md) and complete the [work and handoff walkthrough](control.md#acceptance-walkthrough), including a missed assignment, restart, stale route and conflicting links.
