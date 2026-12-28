# COMP-ROOM-WIKI · Wiki as a knowledge workspace

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Feature record](feature.json) · [Shared design](../COMP-ROOM-ACCEPTANCE/design.md) · [Flow register](../COMP-ROOM-ACCEPTANCE/flows.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md)

Find ideas and documents from every stage. Explore sources, properties, decisions, activity and linked subgraphs in Wiki alone or in Compose.

**[Delivery order](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence)** · 2 Monitor (082, 083, 084, 085, 086, 087, 088, 089).

**[V2.1](../COMP-ROOM-ACCEPTANCE/plan.md#ui-implementation-from-december-21)** · Use embedded Wiki for the document outline and feature return. Keep activation deferred.

**V2 functional example** · `modules/index.html#wiki/ledger/7/Northwind` in the private 16 December study. See the [access notes](../COMP-ROOM-ACCEPTANCE/design.md#study-access).

**Inventory** · 082, 083, 084, 085, 086, 087, 088, 089

**Inspect first** · `../wiki/ui/packages/wiki-components/src/Search.jsx` (existing), `../wiki/ui/packages/wiki-components/src/FeatureHub.jsx` (existing), `../wiki/ui/packages/wiki-components/src/Ledger.jsx` (existing)

## Acceptance criteria

- [ ] Start in a standalone library with its own workspace picker, search and navigation. Find independent notes, research, ideas, designs, requirements, decisions, runbooks, meeting notes and lessons. Documents without a feature must remain discoverable.
- [ ] Browse by folder, area, feature, source or date. Inspect the selected revision, provenance, backlinks and original properties. Retain Obsidian and OKF frontmatter, including unfamiliar fields. Keep classification suggestions separate from source edits.
- [ ] Open several subgraphs from one document. Pin a parent, expand another branch and switch between 2D, 3D and a keyboard-accessible list. Restore camera, filters, selected nodes and sibling graphs on Back. Exercise a large collection and partial indexing.
- [ ] Change the ledger time window and select a day. Open a source document, then return to the same day and workspace. Show upcoming calls beside the history without counting them as edits. Preserve a usable ledger without a calendar feed.
- [ ] From Compose, follow linked material across research, planning, delivery, operations and learning. Return to the source object. Verify restricted, missing, stale and disconnected sources without leaking another workspace’s results.
