# COMP-ROOM-MOBILE · Phone companion and pairing

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Check status, inspect the roadmap, capture an idea and review work from a phone. Preserve explicit confirmation and device controls.

**Study reference** · `mobile/index.html#today` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 110, 111, 112, 113, 114, 115

**Inspect first** · `src/mobile/tabs/StatusTab.jsx` (existing), `src/mobile/tabs/RoadmapTab.jsx` (existing), `src/mobile/tabs/IdeasTab.jsx` (existing), `src/mobile/pages/PairPage.jsx` (existing)

## Acceptance criteria

- [ ] Start with owner requests, active sessions and jobs. Inspect spend, ready work and the activity ledger with scope and freshness. Reach detailed usage without losing the selected day.
- [ ] Filter the roadmap and inspect an item in a sheet. Create or edit within the phone layout, handle validation and return to the same list. Capture an idea offline and show its save state until it is available on desktop.
- [ ] Inspect current and past builds, steps and failures. Preview the scope of a start or retry. Check safe cancellation and a controlled confirmation. Preserve safeguards and prevent duplicate submissions on reconnect.
- [ ] Distinguish spawned agents, interactive sessions and gates. Open evidence before an answer. Return to the originating phone tab with the right pending count.
- [ ] Pair, expire and revoke a test device using the authorized flow. Verify the disconnected and expired states. Check keyboard, screen reader, touch targets, focus restoration and readable charts at narrow widths.

## Open checks from the study

- [ ] 110 · UX review · Check status remotely. Condensed status. Full usage is in Fleet.
- [ ] 111 · UX review · Work with a roadmap item on a phone. Filter and inspect a work item. Create opens the desktop planning form.
- [ ] 112 · UX review · Follow or start a build. Review scope and save a draft. No remote build.
- [ ] 114 · UX review · Check an agent or a gate. Inspect a session and its work. Decisions open through Today.
- [ ] 115 · Live check · Pair a device. Simulated pairing and revocation only.
