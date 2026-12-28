# COMP-V21-1 · Shared navigation and return

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Implementation plan](plan.md) · [Approved suite](../COMP-ROOM-ACCEPTANCE/v2.1.md#visual-and-interaction-rules) · [Navigation and visual system](../COMP-ROOM-ACCEPTANCE/v21-build.md#navigation-and-visual-system)

## What people should be able to do

Open a saved dependency map, inspect the selected item in full screen, visit a different room and return to the same item. The project, filter, zoom, reading position and keyboard focus all belong to that visit. A second tab can follow a different path.

## Design boundaries

- Monitor is home. Respect explicit addresses and valid preferences. The [destination list](../../../src/overview/destinations.js) names the visible rooms in the sidebar, drawer and search. Keep the existing [view keys](../../../lib/view-keys.js), aliases and panes so links from V2.0 keep working. Fleet is the capacity view. Fleet tools keeps access to Ops and sessions. Wiki opens directly and retains the Library tabs.
- Show the same destination on entry, in the header and on the way back. If a destination becomes unavailable, identify it and offer recovery. Keep the previous location within the selected workspace. An unresolved selection in another project must stay unresolved.
- Give decisions needing attention a direct route. Separate checking, partial, failed and empty reads. An unreadable question source must never clear the count silently. The [Decisions plan](../COMP-V21-DECISIONS/plan.md) owns answering in place.
- Keep the same visual mounted when expanding it. Compact comparisons put the difference first in the status line and preserve a shape cue. The [preview](../../../src/components/roadmap/reader/GroupPreview.jsx) shows the full title and applicable state on focus, hover or tap. A feature absent on one side has no status on that side.

## Proof and recovery

Run the [address checks](check-routes.mjs) and [browser journeys](../../../e2e/suite-navigation.spec.js). Verify saved views and independent tabs after restart, then repeat with keyboard and touch on the installed candidate. A rollback of the presentation must leave saved keys and project records intact.
