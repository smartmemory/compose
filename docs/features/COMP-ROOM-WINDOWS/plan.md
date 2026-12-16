# COMP-ROOM-WINDOWS · Detached views and readers

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Open a tracker, graph or document in its own window. Keep identity, scope, display preferences and return links visible.

**Study reference** · `monitor/index.html?inspect=pages` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 116, 117

**Inspect first** · `src/components/vision/VisionTracker.jsx` (existing), `src/components/PopoutView.jsx` (existing)

## Acceptance criteria

- [ ] Open Graph, List, Pipeline, Sessions and Settings in separate tracker windows. Check their titles, active project, selected item and scope. Reopen a saved address and switch focus without losing the other window’s place.
- [ ] Open a product graph, an HTML document and a Markdown document independently. Preserve supported navigation, source and reader controls. Show missing or unsupported content with a return path.
- [ ] Verify that opening, refreshing or closing a window does not launch work or repeat an approval. Handle unavailable sources, changed access and workspace switches without exposing stale content.

## Open checks from the study

- [ ] 116 · UX review · Inspect the tracker in a separate window. Open selected views separately. Complete tracker behavior remains open.
- [ ] 117 · UX review · Read a standalone file or graph. Standalone reading for the selected Wiki article. Arbitrary HTML and Markdown need review.
