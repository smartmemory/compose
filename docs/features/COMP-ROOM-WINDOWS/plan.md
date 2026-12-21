# COMP-ROOM-WINDOWS · Detached views and readers

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Open a tracker, graph or document in its own window. Keep identity, scope, display preferences and return links visible.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 2 Monitor (116, 117).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Use expansion and return as shared patterns. Retain independent window behavior and reader tasks below.

**V2 functional example** · `monitor/index.html?inspect=pages` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 116, 117

**Inspect first** · `src/components/vision/VisionTracker.jsx` (existing), `src/components/PopoutView.jsx` (existing)

## Acceptance criteria

- [ ] Open Graph, List, Pipeline, Sessions and Settings in separate tracker windows. Check their titles, active project, selected item and scope. Reopen a saved address and switch focus without losing the other window’s place.
- [ ] Open a product graph, an HTML document and a Markdown document independently. Preserve supported navigation, source and reader controls. Show missing or unsupported content with a return path.
- [ ] Verify that opening, refreshing or closing a window does not launch work or repeat an approval. Handle unavailable sources, changed access and workspace switches without exposing stale content.

## Product checks illustrated in the study

- [ ] 116 · Try `monitor/index.html?inspect=pages` in the local study. Open a tracker window. Keep selection through Graph, List, Pipeline, Sessions and Settings, switch projects, reload and check the Graph fallback.
- [ ] 117 · Try `windows/index.html#reader/md` in the local study. Read a product graph, Markdown or HTML in a separate window. Inspect source, try local files, forget the file and recover from missing or unsupported content.
