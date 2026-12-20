# Combine independent roadmaps

[Roadmap record](feature.json) · [Membership format](../COMP-ROADMAP-META/design.md) · [Acceptance](../COMP-ROOM-ACCEPTANCE/readiness.md)

A workspace owns a roadmap independent of its place in a hierarchy. A parent contributes its integration items and points to child work. The same workspace can appear under multiple parents. Count it once per rollup. Keep equal codes in different workspaces distinct. A child can participate in a combined view without making its work a prerequisite.

## Reading and reviewing the map

Select **Show dependency map** for all available roadmaps or just the selected workspace and its direct neighbors. Open **Links across workspaces** for the recorded pairs between owners. Select a record and choose **Map this record** to inspect its immediate neighbors, prerequisites or downstream work. Neighbor views also include links between the neighbors. Each arrow points at the prerequisite. Historical completions can appear in the map without increasing the active workload.

The [map](../../../src/components/roadmap/reader/PortfolioNetwork.jsx) qualifies endpoints with the same workspace IDs the shortlist uses. Unavailable sources and records awaiting classification stay outside the map. Unresolved prerequisites remain visible in rows. These are structural views. They do not grant approval or change the active workspace.

Open the children on the same local server to bind their IDs. In the parent, choose Roadmap → Portfolio. The combined view shows each workspace's inclusive totals. Select a workspace to inspect its own records. Follow a child link, search a code or title, inspect prerequisites and use Back to return. Refresh to take new readings. Counts are taken from independent snapshots and can differ in time.

The server checks the parent's snapshot and workspace header on `GET /api/roadmap/reader/composition?cut=…`. The [reader](../../../lib/roadmap-reader/composition.js) resolves only registered workspaces. It reads the existing records without recovering pending writes. The [view](../../../src/components/roadmap/reader/CombinedRoadmap.jsx) never submits a change. A missing or ambiguous registration, malformed child declaration or unavailable source remains visible. A child status wins over a parent reference. Drift and unclassified parent rows require review. No source file is synchronized.

Open a record and follow **Depends on** to the prerequisite. **Direct dependents** shows records that explicitly require this item within the available roadmaps. The list includes completed work and can open from an archived prerequisite. It uses the [same index as the shortlist](../../../src/components/roadmap/reader/shortlist.js). Each link carries the workspace and local record ID. A shared child appears once. Membership, an identical code elsewhere and an unclassified parent row do not establish a dependency. Missing or inaccessible sources can make the list incomplete. Back restores the selected link and position.

The parent view excludes unclassified rows only from its combined totals. Existing standalone views preserve all records. General cross-workspace graph editing and shared milestones remain open.

## Editing in a combined workspace

The [membership declaration](../COMP-ROADMAP-META/design.md) also limits existing write permission. In the local workspace a record must be listed in `integrationItems` to be changed. Use the complete record ID, such as `app:RELEASE-1` in a portfolio. Reserve that ID before filing new integration work. In a non-portfolio use the exact feature code. To change child work, open its workspace. A missing or invalid child reference never transfers its ownership to the parent.

The [roadmap service](../../../lib/roadmap-service.js) and [bulk service](../../../lib/roadmap-bulk.js) bind each new preview to the declaration. A changed declaration requires a new review. A mixed batch is refused as a whole, including any records changed indirectly by consolidation or undo. A completed request can return its existing receipt, without editing a record twice. Before a transfer, finish or recover pending writes against the original declaration. Restore the reviewed declaration from version control if a pending retry requires it. Do not delete the journal.

Scenarios and plans may span multiple owners. A copied status cannot clear a required child prerequisite at launch. Keep the launch on hold until verification in the owning workspace is supported. The local feature writer and completion gate also check ownership. Coverage of other lifecycle entry points, external writers and independent deployments remains open.

## Compare work across owners

Choose **+** beside an open record, change workspaces or search, then choose **Review shortlist**. Use **Paths** to follow arrows toward prerequisites, **Rows** for full names, or **Waves** to change the parallel limit. Select a step to inspect the source in Portfolio. Remove a choice with ×. An item may remain as a prerequisite of another choice.

The [combined reader](../../../lib/roadmap-reader/composition.js) provides one revision over the workspace declarations and each source revision. Source times remain independent. [Tab storage](../../../src/components/roadmap/reader/useShortlist.js) keeps only the selected owner and record IDs, width and revision. It falls back to this view if storage is unavailable. The URL and service receive no shortlist. After refreshing a changed source, review the current records and choose **Use current readings**. Restore missing sources or remove those choices first.

The [planner](../../../src/components/roadmap/reader/shortlist.js) resolves prerequisites through declared links or the local owner. It compares longest paths by unfinished steps. Proposed waves separate shared people and product-relative files in one workspace. An unrecorded constraint can still prevent parallel execution. **Compare with shared fleet** reads Cadence once per poll for the whole proposal. Work holds, seat evidence, slot assignment and approval are separate decisions.

## Compare open projects

A workspace without a parent configuration offers **Compare roadmaps**. Choose other independently opened workspaces. Portfolio shows their totals separately, searches across the selection and uses the same private planner. The current project filter still scopes the local project cards. This comparison covers whole roadmaps. No ownership, integration items or prerequisite edges are created.

The [reader](../../../server/roadmap-reader.js) offers eligible workspace IDs on the empty composition response. Its local read-only comparison route accepts the same workspace header and snapshot token with a comma-separated list of up to 63 distinct peer IDs. The [runtime](../../../server/workspace-runtime.js) checks previously opened physical roots and aliases in one pass. A workspace cannot compare with itself. Ambiguous identities, moved shortcuts and configured parents are excluded. The reader checks bindings again before returning. An expired snapshot requires a refresh.

The address includes the workspace names so Back and refresh can restore the comparison. Item selections stay in tab storage. **End comparison** closes the view. Reopening it in this tab can restore those selections. Changes to the set or the source revisions require review.

## Check readiness in the owning workspace

**Review shortlist** offers a button for each workspace with eligible selections. A switch uses the existing local project switch action with an already opened workspace ID. No workspace path comes from the shortlist. The selected IDs remain in tab storage. The review link carries a random lookup key. Opening a feature or monitoring a wave still uses the normal feature and wave links.

The owning reader rechecks workspace identity, record revision, membership revision and exact feature IDs. An unavailable tab selection or a changed owner requires another review. The parallel limit is a proposal. The owning workspace checks its own resources and may reduce that limit. Cross-workspace order and shared resources remain visible in Portfolio. Local waves cannot reserve work across owners.

Only eligible picks transfer. The local scheduler calculates their prerequisites. Direct or indirect prerequisites owned elsewhere keep the affected target in Portfolio. The return control reopens the original shortlist, which checks all source revisions. Neither direction creates approvals, modifies features or starts a job.

## Review a held initiative

Hold a reading in Dependencies and choose **Review in Portfolio**. The link carries the revision, initiative, target, focused step and view. A focused step takes precedence, followed by the target and its prerequisites, then the distinct steps of the selected initiatives. A broken link cannot expand the selection. Closing the review restores normal Portfolio choices.

The existing composition and comparison reads accept an optional `reading` revision. The server checks the workspace and retained reading before and after the worker runs. A missing or expired reading returns HTTP 410. The [matcher](../../../lib/roadmap-reader/initiative.js) requires the same physical feature file, exact contents and recorded status. The file identity and digest stay on the server. Duplicate sources, source disputes and unassigned rows require review. In a configured hierarchy, membership still determines which workspace owns each record.

The [review panel](../../../src/components/roadmap/reader/InitiativeReview.jsx) separates open planning choices from held work and unresolved sources. A missing file list is a visible planning caveat. Adding steps requires an explicit action. The draft is private to the tab and the held scope. A removed or changed match cannot be accepted by refreshing the draft. A workspace readiness review has its own revision checks. Returning to Portfolio reopens the held selection while the reading is retained.

The dependency schedule uses owner records. External plans, file scope, people, approvals and live capacity can change independently of those records. The held reading cannot authorize or launch work.

## Local planning sources

Use the local server environment variable `COMPOSE_ROADMAP_SOURCES` for roadmaps that should appear without opening each project and initializing its board. Supply a JSON array of up to 63 absolute directory paths. Only include projects whose roadmap contents may be visible to users of this local instance. Omit the variable to restore the default behavior. Restart after changing the list. If the list is invalid, empty text or contains a directory the server cannot identify at startup, the server logs a warning and returns HTTP 503 with code `PORTFOLIO_SOURCE_CONFIG` for composition and comparison. Individual roadmap reads stay available. Correct the list and restart. An explicit `[]` selects the ordinary registry. A missing source may have its own workspace ID, so substituting a registered directory or guessing the ID from its name could show the wrong record. The remote server ignores this setting.

The reader pins each directory and workspace ID at startup. A moved directory, changed ID or collision cannot supply a substitute for an existing reference. A configured parent can use a source through explicit child membership. Independent comparisons still require an explicit selection. Opening the same workspace separately enables owner checks after a refresh.

Configuration adds no project switch destination, write binding, running service or ownership declaration. The [reader configuration](../../../server/roadmap-sources.js) passes the sources only to Portfolio. Normal workspace operations still use the existing workspace registry.
