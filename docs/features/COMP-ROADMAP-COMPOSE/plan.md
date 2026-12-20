# Combined roadmap acceptance

[Design](design.md) · [Record](feature.json) · [Membership](../COMP-ROADMAP-META/design.md)

- [x] Consume explicit child references from the [membership declaration](../COMP-ROADMAP-META/design.md) (new).
- [x] Read standalone table and feature records with [the snapshot reader](../../../lib/roadmap-reader/snapshot.js) (existing).
- [x] Test duplicate short IDs, unavailable children, a shared descendant, cycles and workspace binding in [composition tests](../../../test/roadmap-composition.test.js) (new).
- [x] Exercise the combined Portfolio view with real child sources in an isolated parent at desktop and mobile widths.
- [ ] Verify membership and classify outstanding parent rows before enabling the real parent. Keep unresolved rows visible.
- [x] Restrict parent edits, group changes, consolidation and undo in the approved [service](../../../lib/roadmap-service.js) (existing). Pin membership in previews and retain replay of committed decisions. Exercise this through [HTTP and MCP](../../../test/roadmap-service.test.js) (existing).
- [x] Explain child ownership in [scenarios and selection](../../../test/ui/roadmap-ownership.test.jsx) (new) while preserving planning across owners.
- [x] Refuse parent changes in local feature writes and completion preflight. Prevent a parent from using a standalone launch approval in [launch tests](../../../test/launch-scope.test.js) (existing).
- [x] Check ownership at [explicit source and destination paths](../../../lib/roadmap-reader/legacy-access.js) (new) for filing, status changes, conversion and archive operations. Preserve child rows, pointer stubs, embedded list items and earlier archive passes in [lifecycle tests](../../../test/roadmap-lifecycle-ownership.test.js) (new).
- [x] Check ownership before changing the [GitHub tracker](../../../lib/tracker/github-provider.js) (existing) and before sending pending work. Keep held operations in order without consuming retries. Check independent work, missing assignments, stale issue mappings and recovery in [tracker tests](../../../tests/tracker/github-provider.test.js) (existing). Use the shared test transport and a real on-disk queue.
- [x] Preserve the parent table during local and remote regeneration from partial caches.
- [ ] Verify live tracker delivery in an authorized repository and reconcile any held edits before publishing membership.
- [ ] Cover remaining lifecycle and external writers, resolve parent-to-child references for other consumers and check independent application navigation.

## Parent reconciliation

- [x] Preserve explicit matching plan references in the read-only CLI, snapshot and history while leaving automatic build selection unchanged.
- [x] Keep unclassified rows searchable and separate from the rollup. Do not infer ownership from a code prefix.
- [ ] Review actual ownership, verify the missing Wiki source, then compare the independent workspace totals and unresolved rows before publishing membership.

On December 20 a disposable Forge parent based on `58299cee` read 22 table rows. Nine matched child records by ID and status. Five were Compose benchmark entries and four were Stratum entries. The rehearsal counted only three explicit integration rows in the parent. Ten were left for review. Three of those had previously appeared as anonymous because of a local plan link or a plan annotation. No live parent configuration changed.

The combined view showed 753 records with 468 confirmed completions, one blocked and four to check. Wiki was unavailable. The ten parent rows awaiting classification were visible outside those totals. Chromium at 1370 and 390 pixels checked search and detail, full-screen navigation, Back, unavailable sources and horizontal overflow. Repeat with [the composition tests](../../../test/roadmap-composition.test.js) and [the UI checks](../../../test/ui/roadmap-composition.test.jsx) (existing).

## Searching an included roadmap

- [x] Show shared workspaces once. Include children in parent search, distinguish identical record IDs by workspace and follow declared dependencies in [the hierarchy](../../../src/components/roadmap/reader/WorkspaceTree.jsx) (new).
- [x] Verify keyboard entry and Back with focus restoration, expanded navigation and mobile layout. Exercise child identity and duplicate IDs in [the combined view tests](../../../test/ui/roadmap-composition.test.jsx) (existing).
- [x] Check the Wiki source. Its two feature directories contained design documents only. The SmartMemory roadmap records at least one Wiki item in SmartMemory. Keep Wiki unavailable as a standalone roadmap until a source is designated. Never infer a second owner from a prefix.

## Source identity on restart

- [x] Reproduce the [startup fallback](../../../test/roadmap-sources.test.js) (existing) with a valid source, a missing directory and a later same-ID registration. Confirm both Portfolio routes report unavailability without leaking a path or returning the substitute. Verify individual reads and the normal registry with the setting omitted.
- [x] Check the error in Chrome at desktop and phone widths and verify the recovery instructions fit.

On December 20, the branch based on `65c7c564` reproduced the independent review finding. The comparison returned 200 with a conflicting registration after startup discarded the source list. With the correction, both views returned 503 on invalid configuration. A separate read of the local roadmap still succeeded. Chrome showed the warning at 1,390 and 390 pixels with no write requests. This check ran on an isolated server with the existing SmartMemory workspace and an intentionally missing source. The live configuration was unchanged.

## Direct dependents

- [x] Inspect [portfolio diagrams and rows](../COMP-ROOM-ACCEPTANCE/dependency-graph.md#across-roadmaps) at desktop and phone sizes. Distinguish missing evidence, child membership and explicit dependencies in both comparison and composition.

- [x] Open a child prerequisite, return to each parent or local record that directly depends on it and exclude unrelated or transitive work. Check duplicates, archived references, separate owners and unresolved assignments in the [combined view tests](../../../test/ui/roadmap-composition.test.jsx) (existing).
- [x] Verify keyboard drill-down, Back, focus, scroll position and narrow layouts against two real independent roadmap readings.

On December 20, the branch based on `94093c17` compared the displayed links for the most referenced prerequisite in each independent source with a separate count by owner in the comparison response. SmartMemory matched 10 direct dependents at 1,390 pixels. Compose matched 16 at 390 pixels. Enter opened the last link in each list and Back restored focus and scroll. Chrome sent only reads. The cross-owner link check used a test parent. Real parent classification remains open.

## Ownership and recovery checks

- [x] Check the active parent and child sources without publishing a membership file. A December 20 read of the parent used the same nine child references and three parent items as the disposable rehearsal. The 753 counted items agreed. The ten other parent rows still need an explicit disposition. None matched a skipped child ID.
- [x] Compare the IDs of the 45 parent feature files outside its narrative with the four readable child roadmaps. Thirty-three shared an ID and status. One was marked complete in an old file and superseded by the child. Ten completed files and one superseded file had no current match. These are evidence for review, not new work. A matching code alone cannot establish ownership. Child exclusions and the unavailable Wiki source remain outside totals.
- [x] Check unfinished batches before restoring any record through the service, snapshot recovery or explicit durability command. Preserve the pending receipt and both record images on a transfer or membership change. Verify recovery with the original assignment in [durability tests](../../../test/roadmap-durability.test.js) and [service tests](../../../test/roadmap-service.test.js) (existing).
- [ ] Review the ten unclassified rows, confirm where Wiki tracks its work and compare against the current source before publishing any parent membership. No project data or permissions were changed by this rehearsal.

## Parent sources before publication

- [x] Exercise a combined parent and two registered children at once with [the server runtime](../../../test/roadmap-composition-runtime.test.js) (new). Confirm parent totals, equal short IDs, crossed snapshot refusal and unchanged active workspace.
- [ ] Reconcile the working parent against the [backup](../../forge/ROADMAP.md) (existing). On December 20 the working table had three rows absent from the backup, FORGE-THROUGHPUT-1, FORGE-T3-HOST-1 and FORGE-ACP-1. The archives matched apart from their header. Check the approved destination before copying private planning details. A restore from the backup alone would miss all three rows.
- [ ] Of the ten unclassified rows, eight planned rows have no matched child record. FORGE-THROUGHPUT-1 links to a separate operations plan. COMP-SCHEMA-COMMONS is marked superseded. Keep all ten visible without adding them to the rollup until their assignments are confirmed.

## Private planning across owners

- [x] Bind the [draft](../../../src/components/roadmap/reader/useShortlist.js) (new) to every owner and the membership revision. Require review on refresh after sources change. Check [source revisions](../../../test/roadmap-composition.test.js) (existing).
- [x] Exercise repeated children, shared people, equal codes, missing sources, blocked work, release holds and cycles through the [scheduler](../../../test/roadmap-shortlist.test.js) (new).
- [x] Inspect, remove, reselect, change width and restore a private shortlist. Verify the [screen](../../../test/ui/roadmap-shortlist.test.jsx) (new) and [desktop and phone checks](../COMP-ROOM-ACCEPTANCE/work-views.md#combined-shortlists).
- [ ] Verify the real parent and approved work with immutable per-attempt receipts in every owning workspace.
- [x] Keep archived evidence out of workload counts and resolve explicit incoming links from the owning child. Exercise conflicts and compare [four independent sources](../COMP-ROOM-ACCEPTANCE/work-views.md#archive-and-planning-comparison) with the [comparison script](../../../scripts/check-roadmap-combination.mjs) (new).

## Compare without publishing membership

- [x] Compare opened independent workspaces through the existing [reader](../../../server/roadmap-reader.js) and [runtime](../../../server/workspace-runtime.js). Exclude parents, unknown IDs, collisions and moved or repeated physical roots. Verify the [runtime checks](../../../test/roadmap-composition-runtime.test.js).
- [x] Add the [Portfolio chooser](../../../src/components/roadmap/reader/RoadmapComparison.jsx) (new). Exercise search across equal codes, drill-down, Back, reload, closing and shortlist restoration in [the independent comparison](../COMP-ROOM-ACCEPTANCE/work-views.md#independent-roadmaps).

- [x] Include [local planning sources](../../../server/roadmap-sources.js) (new) without opening an editor. Test independent comparison, parent membership, collisions, moved roots and unchanged stores through [the local server](../../../test/roadmap-sources.test.js) (new). Verify [owner actions](../../../test/ui/roadmap-shortlist.test.jsx) (existing) and [real roadmap counts](../COMP-ROOM-ACCEPTANCE/work-views.md#local-planning-sources).

## Owner readiness

- [x] Bind [tab selections](../../../src/components/roadmap/reader/ownerPlan.js) (new) to exact IDs, workspace, source and membership revisions. Verify [owner checks](../../../test/portfolio-owner-plan.test.js) (new), including a changed assignment and identical local codes.
- [x] Open the [owner review](../../../src/components/roadmap/reader/OwnerReview.jsx) (new) through the existing project switcher. Confirm a [previously opened workspace](../../../test/workspace-switch-runtime.test.js) (existing) is required for an ID switch. Check [return and stale recovery](../COMP-ROOM-ACCEPTANCE/work-views.md#owner-readiness-from-portfolio).
- [x] Compare a held initiative with the current owner records through the existing [composition route](../../../server/roadmap-reader.js). Verify [physical identity and changed estimates](../../../test/initiative-portfolio.test.js) (new), [scoped selection](../../../test/ui/roadmap-initiative-review.test.jsx) (new) and [real workspace counts](../COMP-ROOM-ACCEPTANCE/work-views.md#initiative-review-in-portfolio).
- [ ] Verify mutable external planning inputs, real admission and a completed authorized attempt.

## Independent owners and queue evidence

- [x] Compare SmartMemory, Compose, Stratum, Cadence and Choir via [check-roadmap-combination](../../../scripts/check-roadmap-combination.mjs) (existing). On December 20 each matched its own dependency levels, blocked items and review flags in the combined index. Wiki remained unavailable when included as a sixth source.
- [x] Review the Wiki queue against the [enrolled assignments](../COMP-ROOM-ACCEPTANCE/enrollment.md#verify-current-execution-assignments). Of 340 rows, 156 declared WIKI-1 and 184 lacked a feature. No queue ID matched a current SmartMemory execution assignment. The queue describes activity and cannot designate a standalone roadmap.
- [ ] Confirm the future Wiki source with the owner before publishing parent membership. Do not duplicate or move the SmartMemory records to populate it.
