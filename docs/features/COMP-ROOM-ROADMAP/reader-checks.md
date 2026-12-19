# Read-only roadmap · 1A

[Room plan](plan.md) · [Wave audit](../COMP-ROOM-ACCEPTANCE/wave-audit.md#wave-sequence) · [History contract](history-contract.json)

Open Roadmap → Map in a local Compose workspace. The program groups, records, dependency paths and history share a snapshot. Map tools opens the earlier view. Existing node links open that view directly. Graph and List remain available in the room frame.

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

The default view groups the entire project. Arrows point from prerequisites to dependents. Each number on a line counts the underlying links in that direction. Open the line for the feature pairs or select a group to see its internal links and direct neighbors. All features opens the full connected network. Features without mapped links have a separate list. Use Program for the group status list and evidence coverage.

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
