# Compose backend delivery and data migration

[Roadmap](../../../ROADMAP.md) · [Acceptance](plan.md) · [Wave audit and task dependencies](wave-audit.md#backend-inventory) · [Roadmap measurements](../COMP-ROOM-ROADMAP/reader-checks.md)

## Local data foundation

The [Work walkthrough](work-views.md) covers the implemented Monitor, Planning and Control views and their acceptance checks. The [model](../COMP-ROOM-ROADMAP/model.md) and [activity contract](activity.md) describe source enrollment and verified observations. The checklists below also cover live rollout and the wider product. Local verification leaves those items open.

## Delivery approach

Use the [single roadmap model](../COMP-ROOM-ROADMAP/model.md) for project planning. Define [product membership](../COMP-ROOM-ROADMAP/model.md#products-and-projects) in the workspace and keep project IDs stable across moves. Convert legacy data once per project, then validate new writes at the service boundary. Keep read adapters where another system is the authority. Deliver each increment with its API, its consuming UI and a comparison against the original evidence.

The [inventory](wave-audit.md#backend-inventory) estimates 154 Compose contracts or operations, 10 Stratum, 8 Cadence, 7 SmartMemory and 6 ops. These overlap across flows. They measure neither migration hours nor the number of services to deploy. Start in the existing Compose server. Introduce no separate database or duplicate job dispatcher in 1A.

| Source | One-time work per project | What stays in service |
| --- | --- | --- |
| Roadmap, feature files and relationships | Resolve identities and reconcile competing status and dependency declarations. Preserve original IDs, document locations and deep links. | Compose maintains validated records. Keep authored prose and display the source for every link. Retire inference from current prose and the HTML graph after verified cutover. |
| Archived documents and Git | Index exact archived IDs, dates, revisions and citations. Retain the originals. | Read original documents and committed changes on demand. An import timestamp never becomes a historical completion date. |
| Work, decisions and handoffs | Reconcile existing journals and stable IDs. Review contested associations. | Compose owns work and review state. Persist verified transitions and separate acceptance from completion. |
| Jobs, attempts, timing and capacity | Backfill only identities proved by source receipts. Mark the start of reliable coverage. | Ops tools emit events, Stratum owns workflow definitions and attempts, Cadence owns timing. Compose tracks last successful observations independently. |
| Wiki and SmartMemory | Preserve document references, source IDs and existing links. | Wiki owns documents across the lifecycle. SmartMemory supplies optional retrieval and mirroring. A failed mirror never counts as a successful write to the remote store. |

## First migration batch

The 19 December SmartMemory read found 1,788 matching status records among 2,117 entries. Keep those records. Audit their relationships separately. No source migration has run.

| Missing status records | Count | Treatment |
| --- | ---: | --- |
| Planned or partial | 23 | Classified for preview. Nine are list entries and 14 are headings. Eleven of the headings have feature directories. All 23 use suffixes rejected by the [current code rule](../../../lib/feature-code.js). |
| Parked | 27 | Preserve identity and evidence. Normalize when reactivated or needed by a current link. |
| Complete, superseded or killed | 279 | Keep historical evidence searchable. Only promote a record if a current workflow requires it. |

Three of the 23 also occur in the 83 duplicate or conflicting entries. Resolve those cases together. Investigate the 30 unresolved references by their 25 target IDs. The 111 graph-only links need a structured home or an explicit exclusion before retiring HTML as an input. Keep the distinct sets in the private audit output. Do not add these counts together as independent migrations.

## 1A · Inventory and controlled import

Use [feature records](../../../contracts/feature-json.schema.json), [roadmap records](../../../contracts/roadmap-record.schema.json) and [history](../COMP-ROOM-ROADMAP/history-contract.json). The [reader API](../../../server/roadmap-reader.js) is local and read-only. The rest of the host still performs normal startup reconciliation.

- [x] Run `node scripts/roadmap-migration-audit.mjs PROJECT_ROOT` (new) against the configured workspace. Save stdout outside the repository. Compare its revision with GET /api/roadmap/reader on the same workspace. The audit lists missing records by lifecycle, schema exceptions, disputed and unresolved links, graph-only links, extra records and skipped entries.
- [x] Define the canonical profile in [feature-json.schema.json](../../../contracts/feature-json.schema.json) (existing) and the [import preview](../COMP-ROOM-ROADMAP/import-contract.json) (new). Check original spellings, scoped uniqueness, hierarchy, status and dependencies before writes.
- [x] Classify all 23 active exceptions with source citations. A [read-only rehearsal](../COMP-ROOM-ROADMAP/reader-checks.md#relationship-review) checked 14 proposals against four supporting identities. Nine remain on hold for scope, status or dependency evidence.
- [x] Validate product roots, project resources and dependencies across canonical projects. Keep technical requirements separate from planning links. Bind the dry run to its project and peers.
- [ ] Confirm stable project bindings, reconcile the nine held entries and review the remaining project-wide conflicts before any live migration. Compare every proposed ID and alias against the full destination.
- [x] [Rehearse a full projection](../COMP-ROOM-ROADMAP/reader-checks.md#full-size-rehearsal) on a disposable copy and verify the baseline and proposed links independently.
- [ ] Start live import with planned and partial items, then parked items on reactivation. Keep closed history indexed unless it needs an editable record. Review group membership, status, explicit empty lists, dependency direction and ambiguous edges independently. A graph-only suggestion needs confirmation before promotion.
- [x] Use the [validated authority](../COMP-ROOM-ROADMAP/model.md#controlled-changes) for canonical writes and keep the legacy reconciler for supported corrections before enrollment. Require a preview and record the old and proposed versions. Reject changed inputs. Checkpoint each accepted record, resume failures independently and verify that a second pass writes nothing. Reverse only unchanged imported versions using retained preimages.
- [ ] Compare old and new reads per project. Check ID sets, counts by status, edge sets, cycles, unknowns, evidence links, dated history and legacy URLs. Preserve exclusions with reasons. Change the read preference only after reconciliation, retain rollback and discontinue dual authority.

## 1B · Identity and live activity

[Local implementation and repeatable checks](activity.md) cover the shared activity endpoint, launch scope and portfolio views. The wider rollout still requires verification with an upgraded external producer.

- [ ] Version [work records](../../../contracts/records.schema.json), [relations](../COMP-WORK-LINKS-1/relationship-contract.json) and [launch events](../../../contracts/launch-events.schema.json). Verify producers against the [shared observation contract](observation-contract.json). Resolve portfolio scope in `server/workspace-routes.js` (existing) before joining work. Keep shared work and disputed links out of confirmed totals.
- [ ] Repair the ops feed and replay first. Bind immutable project, optional wave, job, run, step and attempt identities end to end. Reconcile each attempt against Stratum and the unit receipt. Quarantine ambiguous legacy events. Never assign the latest attempt by arrival order.
- [ ] Serve the same evidence from `server/unit-record-routes.js` and `server/build-routes.js` (existing). Distinguish stale, failed, denied, filtered and verified empty. Test a project switch with a delayed reply, repeated events, out-of-order attempts, a disconnect and recovery without a new event. Roadmap browsing must continue throughout.

## 2 · Monitor and Learning

- [ ] Connect the 62 [Monitor tasks](wave-audit.md#2--monitor-tasks) in groups. Start with one build and its decisions, then portfolio rollups, Fleet, Cadence and Stratum, then documents and Learning. Reconcile Flow, Skyline, Board and Lanes against the same attempt set. Mark coverage gaps and derived numbers. Never infer spare capacity from missing telemetry.
- [ ] Link a finding to a reviewed guidance revision, actual adoption and later outcomes. Verify comparable populations before displaying improvement. Keep absent follow-up visible.

## 3 · Control

- [x] Integrate the separate work-control pilot against [assignment](../COMP-WORK-CONTROL-1/assignment-contract.json) and [recovery](../COMP-WORK-RECOVERY-1/recovery-contract.json) contracts. Route UI, CLI and MCP requests through one validated Compose service. Check authority, expected version and workflow capabilities before durable submission.
- [ ] Prove one start, receipt lookup after lost acknowledgment, safe duplicate submission, retry lineage and recovery. Keep the current launcher until proven. Stratum handles workflow and provider differences. The host must not assume every workflow follows one fleet's steps.

## 4 · Planning writes and final acceptance

- [x] Build reversible scenarios, dependency editing and priority changes on the same service. Separate layout changes from semantic changes. Reject invalid links and stale submissions. Preserve before and after, effective time when known, actor and recorded rationale when available.
- [x] A [reviewed proposal](../COMP-V21-PROPOSAL/plan.md#file-in-backlog) (new) can create backlog items through the shared service. Each writing project approves its own changes. Keep receipts for completed projects and recover interrupted writes only from the original approval. Filing leaves plan selection, work starts and deliverable acceptance separate.
- [ ] Verify the installed journey from research promotion to a saved proposal, the original evidence and each project's filing receipt.
- [ ] Complete the [118-flow walkthrough](flows.md), including independent sub-app use, return navigation, permissions, saved preferences and connected host checks. Record deployment and live read-back separately from local results.
