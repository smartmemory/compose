# COMP-ROOM-LIBRARY · Journal, evidence and unfinished questions

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Keep Journal and Changelog distinct. Follow open questions and source documents from a selected feature into Wiki and back.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 3 Control (102, 090).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Use History and the Wiki outline for evidence and return patterns. Retain the complete journal and library tasks below.

**V2 functional example** · `monitor/index.html?inspect=journal/all` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 090, 102

**Inspect first** · `src/components/vision/JournalView.jsx` (existing), `src/components/vision/OpenLoopsPanel.jsx` (existing)

## Acceptance criteria

- [ ] Compare Journal and Changelog for one feature. Search and open the original entry. Preserve source, timestamp, filter and return position. Add a note through the existing action and verify its scope.
- [ ] Add a question to a focused feature, reopen it in another session and resolve it with a note. Preserve the original text and history. Label an unsaved note or failed write and retain the draft.
- [ ] Open linked Wiki material from the same context. Handle optional installation, indexing delay, restricted access and disconnection without hiding local journal entries.

## Product checks illustrated in the study

- [ ] 102 · Try `monitor/index.html?inspect=work/0/questions` in the local study. Add an item question, resolve it with a note and revisit its dated outcome. Check that other items and the owner gate are unchanged.
