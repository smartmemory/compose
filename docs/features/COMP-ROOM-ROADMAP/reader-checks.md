# Read-only roadmap · 1A

[Room plan](plan.md) · [Wave audit](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence) · [History contract](history-contract.json)

Open Roadmap → Map for Overview or Roadmap → Graph for Dependencies. Program, Records and History use the same snapshot. Map tools opens the earlier map. Existing node links open that view directly. Graph tools opens the separate workspace graph with its overlays and HTML export. List remains available in the room frame.

## Full-size rehearsal

The [full rehearsal](model.md#rehearse-the-entire-roadmap) on 19 December 2026 supersedes the earlier limited preview for verification scope. Both reads of the isolated destination returned 2,187 items including 101 aliases. Baseline dependencies numbered 383. A second simulation with eight disputed and six additional links returned 397. The private ledger retains every one of the original 241 candidates, 27 unresolved references and six new proposals. Of those 274, 190 were excluded with evidence, 70 were held, and 14 were simulated. Source status was retained throughout. The simulation is unsuitable for live activation while source conflicts and incomplete memberships remain.

All nine earlier exceptions received proposed classifications. The complete source ledger retains evidence for 601 work candidates, 37 skipped entries and 14 outside records. Of the work candidates, 494 share an identifier with a feature. Explicit work associations must precede any promotion. The temporary tree was removed on completion.

## Portfolio and arrow checks

A temporary workspace used the [example membership](portfolio.example.json), six canonical records and the real reader API. Chrome displayed four products and six projects at widths of 320, 390, 768 and 1340 pixels. Compose used three products while its example editor had one hard prerequisite, one suggestion and one test constraint. The arrow pointed at Stratum in Overview, the project drill-down and the traced path. Opening its evidence selected the correct API record despite a duplicate code in another project. Build order still put the API first.

On the running SmartMemory snapshot `45e7d6c2e39c`, Chrome found 23 overview arrows. All 383 detailed arrows matched the dependent and prerequisite returned by the API. The portfolio example was isolated. SmartMemory retained its previous configuration.

Repeat the checks with `node --test test/roadmap-portfolio.test.js test/roadmap-model.test.js test/roadmap-relationships.test.js` and `node_modules/.bin/vitest run test/ui/roadmap-arrow-direction.test.jsx`. The API test checks the project-scoped evidence and export. The UI test checks arrowheads, names and ordering.

## Relationship review

On 19 December 2026 the SmartMemory comparison used source revision `45e7d6c2e39c`. The earlier raw inventory below includes disputed claims. Use these counts for the new map.

- The same 2,117 current entries and 70 archived prerequisites yielded 383 mapped links among 371 connected entries. Of those links, 170 cross groups. The export lists 27 unresolved references separately.
- Review covers 241 candidate pairs. There are 171 additional graph claims, 43 record-only claims, 11 roadmap-only claims, nine involving duplicate IDs and seven retired prerequisites. The review control counts affected records including ambiguous IDs (162), not pairs. Open a record to inspect its evidence. Only the intersection of conflicting declarations is mapped. A path affected by missing or disputed evidence shows an unknown length.
- All 23 active entries without matching records received a classification. The private import preview checked 14 proposed additions against four supporting identities. Nine still require evidence or scope decisions. Original spellings remain aliases in the proposals. The full destination check, approval and migration remain open.

Chrome verified the 383 drawn dependencies and downloaded pairs against the API, a held link with an unknown path length, Back, selection after reload and widths of 320, 390, 768 and 1440 pixels. Opening the older workspace graph exceeded 23 seconds in one run. A separate check verified opening it and returning to the roadmap. Rendering performance remains open. The production build completed with a chunk size warning. Focused checks covered 45 Node and 62 UI tests. The source roadmap and HTML graph retained their checksums. Server startup updated the derived vision cache.

### Repeat the comparison

1. Run the [inventory](../COMP-ROOM-ACCEPTANCE/backend-plan.md#1a--inventory-and-controlled-import) on the target workspace. Preserve its raw claims separately. Keep private snapshots and proposals outside the repo.
2. Read `GET /api/roadmap/reader` with the selected workspace's `X-Compose-Workspace-Id`. Compare the source revision with the inventory. Use Export links or `GET /api/roadmap/reader/export?cut=<cut>` with that same header. An expired or wrong-workspace request must return 409.
3. Compare every resolved prerequisite/dependent pair with the JSON dependencies. Check that the review set is disjoint, that unresolved IDs remain visible and that the Overview bundles reconcile to the detailed links. The download covers the whole project even during drill-down.
4. Check group drill-down, a held link, path length, Back, narrow widths, and return from Graph tools. Keep the workspace HTML export separate. Do not save over source evidence.

## Backend verification

On 19 December 2026 the full local Compose app used its workspace API against SmartMemory. The browser and independent inventory returned snapshot `45e7d6c2e39c` for narrative digest `242921d6af6e`. This dated comparison supersedes the initial preview counts below.

- 2,117 current roadmap entries in 23 groups, plus 70 archived prerequisites. 1,788 matching feature records. The 329 without a record include 279 closed, 27 parked and 23 planned or partial entries. All 23 fall outside the current strict code pattern. Preserve the exact IDs for classification.
- 548 dependency references included 437 from the roadmap and 111 additional open graph links. 518 connected two known IDs. 30 references to 25 distinct IDs remained unresolved. An unresolved link can be a disputed archive entry, cross-project reference or ambiguous prose. 83 distinct entries showed duplicate IDs or conflicting declarations. These sets overlap. Of 304 features with prerequisites, 167 supported a structural path length.
- The backend considered the four archive texts. Their JSON index declares itself derived. An unambiguous completion ends a branch. Open graph links are supplemental and concurrent edges are excluded. Explicit dependencies take precedence, and contradictory sources prevent a path estimate. A graph-only link has no implied approval.
- Chrome verified the full map, program groups, a suffixed entry, an archive citation, a design document, path navigation and two overlapping Git pages with 19 distinct revisions. The map fit widths of 320, 390, 768 and 1440 pixels. The local check covered 69 Node and 43 UI tests. The production build completed with a chunk size warning.
- The reader does not write project records. Starting the wider Compose server refreshed its derived vision state. No roadmap records were migrated. Full history, live activity, external mirroring and owner acceptance remain separate checks.

See the [backend plan](../COMP-ROOM-ACCEPTANCE/backend-plan.md) for the repeatable inventory and migration sequence.

## Initial preview evidence

### Dependency map

The default view groups the entire project. Arrows point to prerequisites. A → B means A depends on B. Each number on a line counts the underlying links in that direction. Open the line for the feature pairs or select a group to see its internal links and direct neighbors. All features opens the full connected network. Features without mapped links have a separate list. Use Program for the group status list and evidence coverage.

The preview runs the local reader endpoints against the configured workspace. Reload takes a new snapshot. It does not subscribe to fleet activity. In the checked SmartMemory snapshot 277 of 2,055 features participated in 304 resolved links. Of those links, 69 crossed group boundaries. Another 159 references could not be resolved. This measures links in the source, not the completeness of project planning.

Chrome checks covered the group-to-feature drill-down, the numbered link for 20 feature pairs, feature search, keyboard selection, Back and the original target trace. Both themes fit 320, 390, 768 and 1440 pixels. See `test/roadmap-network.test.js` for group boundaries, cycle detection and independent records.

### What was checked

On 19 December 2026, the local reader opened SmartMemory's configured narrative roadmap. The roadmap text digest began with `242921d6af6e`. Repeated reads during testing used the same source text. Each load has its own capture time and document manifest. Private captures and source files stay outside the repository.

| Flows | Observed behavior |
| --- | --- |
| 039, 045 | Counts reconciled across 23 groups and 2,055 features. Searching within a group, selecting by keyboard, opening paths and going back retained the selected ID and filter. |
| 041, 050 | The selected roadmap entry contained the requested code at its source line. The displayed design and plan matched their files. An unavailable or redirected document was refused. Changing a document after capture required a new read. |
| 042, 013, 005 | The same seven feature IDs appeared in the graph and rows in the same order. A separate target showed tied longest chains. A disagreement suppressed the length. Missing links and cycles also return unknown. No durations, seat availability or start times were inferred. |
| 118 | Dated entries showed time and zone. Expanding revealed source and attribution. A date outside coverage produced an explicit gap. Compared parsed fields at verified revisions. An ambiguous ID and a missing baseline were excluded in the regression checks. |

The local Chrome walkthrough checked the four views at 320, 390, 768 and 1440 pixels in light and dark. All fit the room width. The graph itself scrolls and offers Fit and rows. At narrow widths the detail view has a keyboard return to the selected record or event. The isolated room requested only reads. A separate run of the built Compose shell on a disposable workspace verified the reader, Back and Map tools with the live fleet unavailable.

### Evidence boundaries

- The program contained 601 linked tasks, 174 unplaced features, 83 excluded source entries and 159 unresolved prerequisite references. Fourteen matching records disagreed with the roadmap about prerequisites. Fourteen additional feature files fell outside the program. These are different checks. No source data was repaired.
- For narrative projects, membership and edges come from the configured text. Follow the workspace status preference and disclose missing or different status records. File reads are scoped to named evidence and verified against the manifest. A snapshot is a read over multiple files, without a transactional guarantee across repositories.
- The history view reads dated feature mutations and up to ten recent committed roadmap revisions. Change pairs cover parsed fields only. It cannot establish an exhaustive history, intent, approval, or a past workspace layout. No historical reconstruction from launch messages.
- Recheck with `node --test test/roadmap-reader.test.js` and the roadmap map and live records suites. Run the room and roadmap UI suites and `npm run build`. The local pass covered 54 Node tests and 43 UI tests. The production build reported a chunk size warning.
- Owner walkthrough and independent visual acceptance remain open. The project spend report had no attribution for this unit. Cost is unknown. Do not use this pass alone to forecast later work. The room also has later Monitor and Plan tasks.

## Controlled import check

A disposable destination started with 2,173 projected records. Fourteen individually reviewed missing records were previewed, imported, read back and replayed with the same request IDs. One incoming edge needed its missing target and was withheld from the starting projection. Revisit that edge after the target exists. The destination reached 2,187 records. Reversing all 14 in reverse order restored the exact initial feature projection with 28 history entries. Source roadmap and HTML hashes were unchanged. This checks the mechanics of a staged import. The outstanding evidence holds and live cutover remain separate.

Run `node --test test/roadmap-service.test.js` for a real HTTP to MCP round trip, workspace and actor checks, cross-record drift, duplicate submissions, preimage rollback, pending receipt recovery, invalid graph rejection and scoped history.

## Focused network

From Dependencies, select a node or search result and choose **Focus network**. Neighbors includes the first hop in either direction. Prerequisites and Downstream follow the two directions separately. Inside this item follows the recorded hierarchy and marks adjacent items outside the family. The anchor stays in the URL while inspecting another item. Browser Back restores the previous view. A shared prerequisite alone cannot put a sibling into downstream work.

The local browser check compared all 383 mapped SmartMemory links to the reader response, independently walked the three dependency scopes, restored a focused URL through Back and reload and checked widths from 320 to 1,360 pixels. The isolated four-product run also checked the project boundary, export and evidence drawer. Run `node --test test/roadmap-network.test.js` for hierarchy, sibling, unresolved and cyclic cases.
