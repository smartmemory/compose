# Navigate from a roadmap to a work record

[Feature](feature.json) · [Roadmap](../../../ROADMAP.md#comp-roadmap-screen-the-roadmap-screen-owner-order-2026-11-30---in_progress) · [Coverage](../COMP-ROOM-ACCEPTANCE/readiness.md)

This retrospective records the original Map decision and the behavior carried forward. The earlier two-way experiment selected the expandable Map. Its alternate tree retired. The existing Graph and List remain separate tools.

## From overview to evidence

The [Map](../../../src/components/roadmap/RoadmapMapView.jsx) uses the same row structure for blocks, features and tasks. Expand a block to see its features and a feature to see its tasks. Allow the title two lines, keep its full text available and wrap all discrepancy indicators. Counts describe children at that level. A task without a verdict stays visibly undecided.

Search across levels and show each result in context. Selecting a result restores its ancestors and focus through the same `open` and `node` URL state used for refresh, browser history and Graph links. A discrepancy filter applies to the last opened level. The [level loader](../../../src/lib/useRoadmapLevels.js) keeps paging separate for each parent. The [server](../../../server/roadmap-map-routes.js) applies level filters before paging so counts include matching rows on later pages.

Show the source reference when known. Offer the local file opener only where the source is available and the row supports it. Use the work record for task drill-down. Preserve the distinction between a missing source and an empty level.

## Verification boundary

The [screen tests](../../../test/ui/roadmap-screen-two-ways.test.jsx) cover the sample hierarchy. [Route tests](../../../test/roadmap-map-routes.test.js) exercise filtering and source handling. These do not establish live coverage across registered workspaces or change the feature status.
