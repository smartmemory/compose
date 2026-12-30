# One roadmap model

[Roadmap](../../../ROADMAP.md) · [Room plan](plan.md) · [Backend sequence](../COMP-ROOM-ACCEPTANCE/backend-plan.md) · [Feature schema](../../../contracts/feature-json.schema.json) · [Import preview](import-contract.json)

## Products and projects

A workspace scopes access. A product groups projects. Each project has one roadmap, a stable ID and an explicit set of resources. The same file can serve multiple projects. A roadmap item belongs to one project and can refer to items in any other project that this workspace has loaded. An item keeps its identity when a product changes name or a repository moves.

### Configure membership

For a workspace with canonical records, put the [membership manifest](../../../contracts/roadmap-portfolio.schema.json) in `.compose/roadmap-portfolio.json`. The [example](portfolio.example.json) illustrates Compose, Stratum, Cadence and SmartMemory in a common workspace. Names, placements and folders are illustrative. Adapt them to the actual checkout. This setting selects the source and reserves its record directories for validated changes. The [operational roots and lanes](../COMP-COCKPIT-PROJECT-MODEL-1/project-model-contract.json) and [Fluid provider aggregation](../../../lib/fluid/portfolio.js) stay independent.

- Product roots are relative to the workspace. Use `.` for the whole workspace. Omit `projects` to get a single project with the product ID, its whole folder recursively and records in `docs/features`.
- Define projects explicitly to select resources. Paths are relative to the product. A `repo` or `folder` includes its descendants. A `file` is exact. Repo is a declared directory type. The reader does not run Git discovery. Overlap is allowed. [projectsForPath](../../../lib/roadmap-portfolio.js) returns every matching project. Unassigned files remain unassigned.
- Explicit projects default to `docs/features/<project-id>`. Set `records` to an existing product-relative directory to use a different location. Each project needs its own directory. Records remain `<CODE>/feature.json` and optional accompanying evidence. Resource lists describe membership. They grant no additional filesystem access.
- The [reader](../../../lib/roadmap-reader/portfolio.js) checks containment, file types and record identities. Use existing paths without symlinks. A missing directory or invalid binding fails the read. IDs for projects must be unique across the workspace, including case variants. A project can keep its ID while moving between products.
- Adding this manifest selects the canonical portfolio **in place of** the narrative adapter for the roadmap reader. Rehearse on a copy before activation. Removing it restores the prior read path. Existing workspaces without it continue unchanged. No background conversion runs.

### Workstreams and lanes

The optional workspace-level `execution` object registers `workstreams` and `lanes` by stable ID and optional name. Its `assignments` are explicit joins. A routing edit can change who handles work while leaving the item, its parent, and its prerequisites in place. Reuse a work ID across multiple links to represent one contribution to multiple items. Missing assignments mean unknown routing. They do not report idle seats.

```json
{
  "workstreams": [{"id":"release"}],
  "lanes": [{"id":"engineering"}, {"id":"review"}],
  "assignments": [
    {"project":"compose","code":"EDIT-1","workstream":"release","lane":"engineering","work":"JOB-1"},
    {"project":"stratum","code":"API-1","workstream":"release","lane":"engineering","work":"JOB-1"},
    {"project":"compose","code":"EDIT-1","workstream":"release","lane":"review","work":"JOB-2"}
  ]
}
```

The [assignment index](../../../lib/roadmap-execution.js) validates qualified references, supports multiple lanes per item and never infers project membership from queue routing. The older Projects launcher keeps its routing preferences. To inventory a source tree before activation, run `node scripts/roadmap-inventory.mjs WORKSPACE MANIFEST` and redirect stdout to a private file. The [inventory](../../../lib/roadmap-inventory.js) reports relative paths, source revisions, duplicate codes across project scopes, missing records and resource faults without changing the tree. Faults produce a nonzero exit.

### Read dependencies

**A → B means A depends on B.** An arrow points at the prerequisite. A build would do B first. The graph, link list and traced paths use that convention. The JSON export keeps its existing build-order pairs (`from` prerequisite, `to` dependent) and declares `edgeDirection`. The grouping map counts hard links between projects. Product use and optional advice never inflate those counts.

| Layer | Declaration | Effect |
| --- | --- | --- |
| Product | A product's `uses` lists product IDs | Shows architectural context. It creates no item prerequisites. |
| Roadmap | A dependent item's `links` contains `depends_on`, `to_code`, optional `to_project` and `strength` | Hard by default. Hard edges determine paths and unlocks. Soft links appear under Suggested first. |
| Execution | An item's `build_requirements` names a product, optional project, stage, kind, name and constraint | A native check supplies evidence at build, test or deploy time. No roadmap status implies the constraint passes. |

For example, a workflow editor can require a Stratum API, benefit from Cadence replay, and separately need an SDK for integration tests. These are example records, not actual release requirements.

```json
{
  "code": "EDIT-1",
  "description": "Workflow editor",
  "level": "feature",
  "status": "PLANNED",
  "links": [
    { "kind": "depends_on", "to_project": "stratum", "to_code": "API-1" },
    { "kind": "depends_on", "to_project": "cadence", "to_code": "RUN-1", "strength": "soft" }
  ],
  "build_requirements": [
    { "product": "stratum", "stage": "test", "kind": "package", "name": "stratum-sdk", "constraint": ">=2.0.0" }
  ]
}
```

A bare code resolves locally. In the portfolio response, qualified IDs such as `stratum:API-1` distinguish identical codes and aliases in other projects. The [index](../../../lib/roadmap-model.js) validates all projects together, rejects missing targets and hard cycles across products, and keeps parents local. Cross-workspace lookups remain unavailable. Workspace events without project identity cannot safely supply portfolio history.

The [buildReadiness helper](../../../lib/roadmap-portfolio.js) expects trusted observations already scoped to one work attempt. Only a single fresh pass matching all requirement fields satisfies a check. The native tool interprets the constraint. The reader displays declarations only. Wiring live observations and launch enforcement to Stratum remains separate work.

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

The index checks the full project or bound portfolio and derives exact lookup and reverse links. For example, a task could have code `TRAJECTORY-LOG-1`, alias `RLM-1a` and parent `RLM-1`. This illustrates the format only. The project must establish whether that legacy item is a task or its own feature.

## Rehearse the entire roadmap

Run `node scripts/roadmap-rehearsal.mjs PROJECT_ROOT [DECISIONS.json]` with stdout directed to private storage outside the source. The [rehearsal](../../../lib/roadmap-rehearsal.js) validates a full-size proposed graph and writes it to a temporary directory. The command compares identities, aliases, status, parents, descriptions, link sets and revision stability before cleaning up. It checks the original source revision again. It has no apply flag.

A decisions file pins `sourceRevision`. Each optional `records` entry names an original `id`, an evidence citation and optional proposed code, level, parent or description. Each optional `links` entry gives the prerequisite in `from`, the dependent in `to`, evidence and a disposition of `propose`, `hold` or `exclude`. Proposals can add a cited edge to the simulation. Unknown targets, conflicting identities, cycles and stale inputs fail validation. Omitted claims stay on hold. Exclusions remain in the review ledger. Simulations cannot approve a status change or a write. Keep the original documents, log, custom metadata and memberships until a complete migration has passed read-back.

## Migration contract

Run `node scripts/roadmap-migration-audit.mjs PROJECT_ROOT` for the inventory. Add `--preview` to list current items still requiring decisions. Both commands print private JSON to stdout. The command supplies no classifications, so every candidate stays on hold.

1. Read the bound workspace, project and source revision. The current adapter uses the configured workspace ID or directory name, and the project directory name. Pin stable project bindings before any live import or directory move.
2. Supply existing canonical records and explicitly classified candidates to [previewImport](../../../lib/roadmap-import.js). The [preview schema](import-contract.json) refers directly to the feature schema. Eligible changes only create missing active records. Existing records, parked items and closed history remain untouched.
3. Keep the old ID, source citation, status and prerequisite set. Check the proposed project including all additions. Require a decision for ambiguous identities, disputed links, unresolved targets and graph-only evidence. Never guess a parent from indentation or a suffix.
4. Rebuild with fresh inputs using `checkPreview`. Reject scope or revision drift, changed proposals, missing exceptions and unknown fields on the envelope. The digest binds the contents for comparison. It grants no authority.
5. The [roadmap service](../../../lib/roadmap-service.js) must check the actual destination is absent, obtain approval against the reviewed digest, persist one receipt per change and verify by reading back. Resume only unfinished changes. Reverse a creation only while its version still matches and no new references rely on it. Retain the evidence and record the reversal.

For a portfolio destination, pass the fourth argument `{config, peers, sourceProject}` to both preview functions. Supply the source project ID, membership manifest and all other canonical project plans. The preview binds the destination ID, membership and peer revisions. Repeat against fresh inputs after any change. Review one source and one destination at a time. The preview rejects a combined portfolio as a source and cannot invent cross-project links, soft advice or technical requirements during import.

## Controlled changes

The [local HTTP endpoints](../../../server/roadmap-changes.js) and [MCP tools](../../../server/mcp-tool-defs.js) call the same [service](../../../lib/roadmap-service.js). The map stays read-only. Run both hosts with the same private `COMPOSE_ROADMAP_POLICY` JSON. The physical workspace root and workspace ID must match. Each project grants access to one workspace-relative records directory. Only include a physical legacy source root for an authorized import. Keep the policy outside version control and restrict it to the operator running the host.

```json
{"root":"/example/sample","workspace":"sample","actor":"planner","projects":{"app":{"records":"docs/features","source":"/example/legacy/sample"}}}
```

1. Send a command to `POST /api/roadmap/preview` or `roadmap_preview`. HTTP requires the local sensitive token and matching workspace ID headers. MCP applies the session tool policy. The actor comes from the host.
2. Review the returned before and after values, evidence and digest. For an authorized change send the same command with its digest to `POST /api/roadmap/apply` or `roadmap_apply`. Protect the local token. Neither a preview nor a digest confers launch or completion authority.
3. Keep the receipt. After a disconnect retry that exact command and digest. A stale preview needs review again. If a change was interrupted after the durable intent, reads and new writes stay blocked until the exact request resumes. A conflicting edit requires manual comparison against the saved versions. Preserve the journal and the record.
4. Inspect History for the dated, project-qualified change. Undo the last unchanged record with a new request, `operation: "undo"` and `undo` set to the original request ID. Omit `values`. Revalidate all dependents before deleting any imported record. Reverse dependent edits first. Original supporting documents stay in place.

```json
{"workspace":"sample","project":"app","code":"APP-2","operation":"create","values":{"description":"Read a plan","dependencies":[{"to_code":"APP-1"}]},"request":"plan-2","reason":"Review prerequisite first"}
```

`create` starts planned. `edit` accepts description, level, parent, priority, permitted status transitions, dependencies and build requirements. Omitting dependencies preserves the entire list. Supplying it replaces only prerequisites. Existing unrelated links and metadata stay intact. Terminal lifecycle decisions remain outside this operation. `import` supplies the sourceId and a classified value with any required aliases. It must match the eligible source and pass the complete project and peer checks. Import supporting identities first, then links depending on them. Stop on conflicting evidence. Keep the [legacy reconciler](../../../lib/feature-reconciler.js) for legacy repairs before enrollment. Its inferred fixes cannot express a reviewed project-qualified migration.

For a [Planning scenario](../COMP-ROOM-ACCEPTANCE/work-views.md), send the displayed snapshot `revision` at the command level. An edit can set `values.dependencyEdit` to `{"action":"add","project":"engine","code":"API-1"}` or use `"remove"` for that target. This preserves unrelated links and notes. Supply either a single edit or a full replacement list. Review the preview and keep the same revision through confirmation.

The [journal](../../../lib/roadmap-journal.js) stores before and after images under `.compose/roadmap-changes/`. [Git checkpoints and recovery](durability.md) cover opt-in versioning, local-only data and restore checks. One cooperating writer holds the workspace lock, saves intent, replaces one record and reads the portfolio again before publishing the receipt. External editors do not share that lock. History covers recorded changes only. Never use the import time as the original completion date. [Verification](reader-checks.md#controlled-import-check) includes the rollback rehearsal.

### Record previously landed work

Use **Work → Control → Record completed work** for one open feature or task in the enrolled, Git-managed project. Completing a task leaves its parent and the other tasks as they are. An initiative cannot be completed this way. This action is for a reviewer who has checked the whole delivery. Use the normal lifecycle for guarded projects and resolve pending completion intents first. Ordinary edits still reject `COMPLETE`.

The trusted host policy may add this field under the specific project in `projects`. Keep repository paths and exact origin URLs in the local policy. Leave approval disabled for preview-only hosts.

```json
{"completion":{"approve":false,"repositories":{"client":{"path":"/example/client","origin":"git@example.com:team/client.git"}}}}
```

Fetch the latest main branch in each configured checkout first. Compose checks the local tracking ref `refs/remotes/origin/main`. It does not contact the remote. Enter one repository ID and full lowercase SHA per line, primary commit first. Each commit must change files and be reachable from the fetched tip. For each repository at least one message must name the code of the feature or task, or a recorded alias. Include every repository declared by the record. A reviewer must still establish that the changes delivered all of the work. Ancestry alone cannot establish tests, deployment or whether later work reverted a change.

Use the same [preview and apply](#controlled-changes) sequence for HTTP and MCP. The CLI reads JSON from standard input with `compose roadmap preview` and `compose roadmap apply`. For example, replace the sample identifiers, revision and commit before previewing.

```json
{"operation":"complete","workspace":"sample","project":"app","code":"APP-2","request":"delivery-2","revision":"current-snapshot-revision","reason":"Reviewed full client delivery","values":{"evidence":[{"repository":"client","commit":"0123456789abcdef0123456789abcdef01234567"}]}}
```

Review the before and after records, reason, commits and fetched tips. Approval requires `completion.approve` set to true on the trusted host and the exact preview digest. The host pins the actor. A changed tip or record requires another review. The primary SHA, all evidence and the approval receipt remain available in the record and journal. An exact retry returns the original receipt. Reversing the last unchanged completion also requires approval authority. Leave partial fixes open.
