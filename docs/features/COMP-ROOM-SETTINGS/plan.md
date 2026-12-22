# COMP-ROOM-SETTINGS · Display, preferences and policy

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Make defaults and consequences visible before editing appearance, pairing, phase policy, models or limits. Keep advanced controls and recovery accessible.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 3 Control (105, 106).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Apply the shared controls and density to settings. Retain the preferences and policy tasks below.

**V2 functional example** · `monitor/index.html?inspect=settings` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 105, 106

**Inspect first** · `src/components/cockpit/DisplayMenu.jsx` (existing), `src/components/vision/SettingsPanel.jsx` (existing)

## Acceptance criteria

- [ ] Distinguish personal preferences, workspace defaults and enforced policy. Preserve an explicit starting page and existing choices after upgrade. Explain what a change affects before saving.
- [ ] Preview theme, text size, density, contrast and reduced motion with the same chart and document. Check light and dark appearances, keyboard access, cancellation and restoration.
- [ ] Inspect phase policy, iteration limits, models and capabilities. Show inherited, locked and unavailable options. Verify effective behavior after saving through the existing controls. Keep prior values on failure.
- [ ] Reach device pairing and recovery from settings. Distinguish a preview from a connected device. Verify the device lifecycle in the mobile brief.

## Product checks illustrated in the study

- [ ] 105 · Try `monitor/index.html?inspect=settings` in the local study. Preview chart and text together. Change appearance, restore saved choices, inspect a preferred start and open the separate phone pairing preview.
- [ ] 106 · Try `monitor/index.html?inspect=policy` in the local study. Review inherited phase rules, change limits and compare enforcement modes. Preserve the required release gate. Reopen the draft and verify an invalid limit cannot replace it.
