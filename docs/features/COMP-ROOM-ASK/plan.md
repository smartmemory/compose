# COMP-ROOM-ASK · Conversation in context

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Ask about a selected object across Compose. Support deeper design discussion, source review and revision history where the work warrants it.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 3 Control (104) · 4 Plan (048, 049, 053, 054).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Use the work inspector and Agent workspace as a design reference. Keep live conversation and tools deferred.

**V2 functional example** · `planning/index.html?ask=design#map/open/REP-24` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 048, 049, 053, 054, 104

**Inspect first** · `src/components/cockpit/ContextItemDetail.jsx` (existing), `src/components/vision/DesignView.jsx` (existing), `src/components/colleague/ColleaguePanel.jsx` (existing)

## Acceptance criteria

- [ ] Open Ask on a chart, feature, step, handoff, date and document. Show the actual subject and scope. Distinguish a quick explanation from a design session. Retain a usable non-conversational route for every action.
- [ ] Compare alternatives, challenge a proposal and follow citations to the source. Return to the same thread and selection. Mark missing or outdated context, and allow a retry without fabricating recall.
- [ ] Save reasoning with a revision, resume it and examine earlier choices. Preview a proposed edit against its source. Detect changes made while the discussion was open. Cancel, close or switch context without silently losing a draft.
- [ ] Keep questions scoped to the current workspace. Ask before carrying content into another context. Opening a conversation, accepting a suggestion or reading an example must never grant approval or dispatch work.
- [ ] Exercise the optional Maya entry when available and the unavailable state when absent. Meeting capture, CRM and new provider functionality are separate future work.

## Open checks from the study

- [ ] 104 · Live check · Open an installed colleague, check scope and access, then return to the same source. [Observed behavior](../COMP-ROOM-ACCEPTANCE/verification.md#ten-product-checks)
