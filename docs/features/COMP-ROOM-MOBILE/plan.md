# COMP-ROOM-MOBILE · Phone companion and pairing

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Check status, inspect the roadmap, capture an idea and review work from a phone. Preserve explicit confirmation and device controls.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 2 Monitor (110) · 3 Control (112, 114, 115) · 4 Plan (111, 113).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Use the phone layout, Compose suite menu and scoped record return. Preserve the separate pairing and recovery tasks below.

**V2 functional example** · `mobile/index.html#today` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 110, 111, 112, 113, 114, 115

**Inspect first** · `src/mobile/tabs/StatusTab.jsx` (existing), `src/mobile/tabs/RoadmapTab.jsx` (existing), `src/mobile/tabs/IdeasTab.jsx` (existing), `src/mobile/pages/PairPage.jsx` (existing)

## Acceptance criteria

- [ ] Start with owner requests, active sessions and jobs. Inspect spend, ready work and the activity ledger with scope and freshness. Reach detailed usage without losing the selected day.
- [ ] Filter the roadmap and inspect an item in a sheet. Create or edit within the phone layout, handle validation and return to the same list. Capture an idea offline and show its save state until it is available on desktop.
- [ ] Inspect current and past builds, steps and failures. Preview the scope of a start or retry. Check safe cancellation and a controlled confirmation. Preserve safeguards and prevent duplicate submissions on reconnect.
- [ ] Distinguish spawned agents, interactive sessions and gates. Open evidence before an answer. Return to the originating phone tab with the right pending count.
- [ ] Pair, expire and revoke a test device using the authorized flow. Verify the disconnected and expired states. Check keyboard, screen reader, touch targets, focus restoration and readable charts at narrow widths.

## Product checks illustrated in the study

- [ ] 110 · Try `mobile/index.html#today` in the local study. Check the owner queue, open jobs, sessions and eligible steps. Select a day in the spend chart, expand the model breakdown and open a ledger entry.
- [ ] 111 · Try `mobile/index.html#roadmap` in the local study. Filter a list, create a local roadmap draft and edit it in a sheet. Preserve the list filter and identify drafts outside its scope.
- [ ] 112 · Try `mobile/index.html#builds` in the local study. Inspect the current build and a failed check. Cancel a start, rehearse retrying only the failed step and verify its receipt prevents a duplicate.
- [ ] 114 · Try `mobile/index.html#agents` in the local study. Distinguish an agent, an interactive prompt draft and a pending gate. Inspect the evidence and return without changing approval.

## Open checks from the study

- [ ] 115 · Live check · Verify physical device expiry, revocation, reconnect and pairing again. Explain invalid codes in plain language. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)
