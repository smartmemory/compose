# Combine independent roadmaps

[Roadmap record](feature.json) · [Membership format](../COMP-ROADMAP-META/design.md) · [Acceptance](../COMP-ROOM-ACCEPTANCE/readiness.md)

A workspace owns a roadmap independent of its place in a hierarchy. A parent contributes its integration items and points to child work. The same workspace can appear under multiple parents. Count it once per rollup. Keep equal codes in different workspaces distinct. A child can participate in a combined view without making its work a prerequisite.

## Reading and reviewing the map

Open the children on the same local server to bind their IDs. In the parent, choose Roadmap → Portfolio. The combined view shows each workspace's inclusive totals. Select a workspace to inspect its own records. Follow a child link, search a code or title, inspect prerequisites and use Back to return. Refresh to take new readings. Counts are taken from independent snapshots and can differ in time.

The server checks the parent's snapshot and workspace header on `GET /api/roadmap/reader/composition?cut=…`. The [reader](../../../lib/roadmap-reader/composition.js) resolves only registered workspaces. It reads the existing records without recovering pending writes. The [view](../../../src/components/roadmap/reader/CombinedRoadmap.jsx) never submits a change. A missing or ambiguous registration, malformed child declaration or unavailable source remains visible. A child status wins over a parent reference. Drift and unclassified parent rows require review. No source file is synchronized.

The parent view excludes unclassified rows only from its combined totals. Existing standalone views preserve all records. Writer enforcement, general cross-workspace graph editing and shared milestones remain open.
