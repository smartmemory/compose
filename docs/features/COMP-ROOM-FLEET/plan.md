# COMP-ROOM-FLEET · Fleet operations and resource use

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Connect live lanes, sessions, jobs, ready work, usage and health. Preserve unit selection across visual views and explain unknown capacity.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 1B Understand the current state (079) · 2 Monitor (022, 028, 076, 077, 078, 080, 081, 094, 103).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Compare Fleet launch history with the dated capacity reading in Cadence. Keep missing readings unknown.

**V2 functional example** · `fleet/index.html#live` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 022, 028, 076, 077, 078, 079, 080, 081, 094, 103

**Inspect first** · `src/components/cockpit/OpsView.jsx` (existing), `src/components/usage/UsageView.jsx` (existing)

## Acceptance criteria

- [ ] Read the lane timeline, select a wait and open the full lane, job, agent, session and related feature. Keep the same unit selected when moving between the graph and the record. Preserve access to builder reports and lane notices.
- [ ] Reconcile the owner queue, sessions, open jobs, ready units and occupied seats at one timestamp. Show why a ready item may still need a resource. Inspect eligibility before a controlled dispatch. Cancel must leave the queue untouched.
- [ ] Compare hourly spend and dispatched usage with provider allowances. Label units, project filters, time zones, five-hour and seven-day windows, remaining amounts and sample times. Never add unlike quantities.
  - [x] 080 and 081 · [Dispatch breakdown, quota and unmatched amounts](../COMP-ROOM-ACCEPTANCE/verification.md#dispatch-costs-on-december-20). The provider-wide allocation feed remains open.
- [ ] Exercise a stale seat, an exhausted allowance, an unavailable provider and a healthy connection. Follow the warning, refresh the affected reading and keep independent lanes usable. A missing reading cannot advertise a free seat.

## Product checks illustrated in the study

- [x] 078 · Follow a ready unit from Fleet to the lane-matched brief. Compare eligibility, launch gates and occupancy. [Checks](../COMP-ROOM-ACCEPTANCE/verification.md#fleet-and-board-on-december-20).

## Open checks from the study

- [ ] 022 · Live check · Compare owner and review waits with a connected lane. Keep unrecorded time distinct from idle capacity. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)
- [x] 094 · [Local recovery check](../COMP-ROOM-ACCEPTANCE/verification.md#day-and-status-on-december-20) · Tested the isolated agent service and SmartMemory Fleet independently. The [local service read-back](../COMP-ROOM-ACCEPTANCE/verification.md#local-services-on-december-20) subsequently verified the agent connection. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)
