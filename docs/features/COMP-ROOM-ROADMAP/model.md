# One roadmap model

[Roadmap](../../../ROADMAP.md) · [Room plan](plan.md) · [Backend sequence](../COMP-ROOM-ACCEPTANCE/backend-plan.md) · [Feature schema](../../../contracts/feature-json.schema.json) · [Import preview](import-contract.json)

## Project today, product grouping later

A project owns one roadmap. A workspace scopes access. Repositories are locations where work happens. One item can span several repositories. Moving code between them leaves the item's identity intact.

A future SmartMemory product could group independent projects for Core, Studio and their shared services. Give a shared component one home project. Other projects should reference the same qualified item. Count it once when aggregating a product, even if several projects use it. Membership belongs in Portfolio, outside individual records. A product rename, a new grouping or membership in two products should require zero changes to item IDs or file locations.

This version validates one project at a time. It has no product table or cross-project resolver. A bare dependency code always means the current project. Before enabling cross-project edges, require an explicit target scope, authorized lookup and cycle checks across the participating projects. Preserve local references for standalone use.

## One Map, two modes

**Agreed direction.** Overview shows groups, progress and relationships across a project. Dependencies drills into the selected scope, showing parallel paths, blockers and the limiting chain when supported by evidence. Both modes use the same records, revision, filters and selection. Keep a keyboard-accessible list, evidence and history. A layout change never edits a dependency.

The [Map and Graph addresses](../../../src/App.jsx) now open Overview and Dependencies in one [reader](../../../src/components/roadmap/reader/RoadmapReader.jsx). Both use the same [relationship selection](../../../lib/roadmap-reader/relationships.js) as the inspector and project-wide JSON export. See [verification](reader-checks.md#relationship-review). Fully classified record-owned projects use the canonical model. SmartMemory still reads its configured narrative and supporting sources during reconciliation.

Graph tools retains workspace activity, ideas and the earlier HTML export. Its [Save HTML](../../../server/graph-export.js) writes under the project root's docs directory, while the [legacy input](../../../lib/roadmap-reader/sources.js) sits alongside the configured roadmap. These locations differ for SmartMemory. Keep the original graph for evidence until each claim has a disposition. An HTML export cannot settle a disagreement between sources.

- [x] Keep uncertain relationships visible for review. Exclude disputed edges from the map and withhold path lengths when evidence is incomplete.
- [x] Compare the project map and downloaded JSON against the same API revision. Keep classic tools reachable while reconciling legacy inputs.
- [ ] Move legacy HTML extraction into import only after every candidate has a disposition. Generate exports from the selected revision. Never read exports back as live authority.
- [ ] Verify identical prerequisite sets for the same item across both modes, detail and export. Preserve scope on drill-down, Back and reload. Preserve classic URLs, grouping, status filters, ideas, agent overlays, zoom, layout preferences, legend and export before retiring the old entry.
- [ ] Address graph rendering after the shared data and navigation checks.

## Authority

The logical model is independent of file locations and rendering. Use the existing [feature schema](../../../contracts/feature-json.schema.json) for every roadmap item. Its `definitions.roadmapItem` applies stricter rules to the same record. The root remains compatible with existing files during migration. `definitions.roadmap` collects those records for one project in memory. There is no second persisted catalog.

| Question | Record or rule |
| --- | --- |
| Which item? | Workspace, project and stable code. A code is unique across the project's repositories. Preserve old spellings in aliases for exact lookups. Reject names that collide on a case-insensitive filesystem. Never derive an ID from the product, title, folder, display order or repo. |
| Where does it belong? | An optional initiative groups features. A feature may group tasks directly or through phases. Only a task or phase needs a parent. Group colors, map clusters and filters are presentation choices. |
| What blocks it? | The dependent stores a typed prerequisite link. Derive the inverse and paths. Require existing canonical targets, reject duplicate edges, self-links and cycles. A parent is never implicitly a prerequisite. |
| What is happening against it? | [Work associations](../COMP-WORK-LINKS-1/relationship-contract.json) reference the project, feature and catalog revision. Multiple work records can contribute to one feature and one work record can serve several features. Keep observations, approvals and retries with the work, outside roadmap status. |
| What is its status? | Store one item status. An agent running, a job exiting, or an archived reference does not change it. Preserve priority and existing evidence. |
| How does it appear elsewhere? | The [old roadmap rows](../../../contracts/roadmap-record.schema.json), maps, Markdown summaries and search results become projections. Keep authored prose, original evidence and Git history. Existing readers still use legacy sources until a verified cutover. |

The [index](../../../lib/roadmap-model.js) checks the full project and derives exact lookup and reverse links. For example, a task could have code `TRAJECTORY-LOG-1`, alias `RLM-1a` and parent `RLM-1`. This illustrates the format only. The project must establish whether that legacy item is a task or its own feature.

## Migration contract

Run `node scripts/roadmap-migration-audit.mjs PROJECT_ROOT` for the inventory. Add `--preview` to list current items still requiring decisions. Both commands print private JSON to stdout. The command supplies no classifications, so every candidate stays on hold.

1. Read the bound workspace, project and source revision. The current adapter uses the configured workspace ID or directory name, and the project directory name. Pin stable project bindings before any live import or directory move.
2. Supply existing canonical records and explicitly classified candidates to [previewImport](../../../lib/roadmap-import.js). The [preview schema](import-contract.json) refers directly to the feature schema. Eligible changes only create missing active records. Existing records, parked items and closed history remain untouched.
3. Keep the old ID, source citation, status and prerequisite set. Check the proposed project including all additions. Require a decision for ambiguous identities, disputed links, unresolved targets and graph-only evidence. Never guess a parent from indentation or a suffix.
4. Rebuild with fresh inputs using `checkPreview`. Reject scope or revision drift, changed proposals, missing exceptions and unknown fields on the envelope. The digest binds the contents for comparison. It grants no authority.
5. A future writer must check the actual destination is absent, obtain approval against the reviewed digest, persist one receipt per change and verify by reading back. Resume only unfinished changes. Reverse a creation only while its version still matches and no new references rely on it. Retain the evidence and record the reversal.

This increment supplies validation and dry runs only. It neither applies changes nor enables canonical writes from UI, CLI or MCP. The [reader verification](reader-checks.md) records the original counts.
