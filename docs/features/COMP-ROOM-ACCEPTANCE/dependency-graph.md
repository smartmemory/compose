# Inspect dependencies

[Flow register](flows.md) · [Readiness](readiness.md) · [Roadmap plan](../COMP-ROOM-ROADMAP/plan.md) · [Source contracts](wave-audit.md)

## Dependency topology

December 20, 2026. Flow 042, branch `codex/graph-scope` based on `e83a9919`. Chrome read SmartMemory revision `efdeb640a` through the local server. The browser blocked writes and detected none. The roadmap journal digest stayed unchanged.

- At 1,360, 390 and 320 px, compare every SVG title and both endpoints of every row with the recorded prerequisites. All 421 directed pairs matched in compact and layered views, including after a reload. The 409 connected items and 1,805 unlinked items accounted for 2,144 current records and 70 archived prerequisites. No unresolved endpoints in this reading.
- At 1,360 px, the graph fit at 13% instead of 7%. The compact layout measured 7,132 by 4,473 layout units with zero overlapping cards. At 390 and 320 px the initial zoom was 29%, centered on a junction. Fit showed the entire network. The [layout tests](../../../test/roadmap-network-scope.test.js) cover routing, cycles, keyboard directions and equal codes across owners.
- Filter to blocked work. One connected item retained two neighboring prerequisites. Two other matches remained accessible outside the graph. Drill into a group, open a node with Enter, focus its neighborhood, go Back and select the opposite endpoint from a dependency row. Clearing status restored the group with 314 connected items including 96 neighbors and 296 links. Clearing the group restored the full network.
- Check the single tab stop, arrow navigation, Home, End, name preview, Escape, zoom, Fit, full screen and return. The browser reported no horizontal page overflow or script errors. The [render checks](../../../test/ui/roadmap-arrow-direction.test.jsx) cover the static SVG description, both endpoint names, stale groups and unfiltered impact.
- Open Graph tools on desktop. The workspace tracker showed 38 items and 7 edges for Blocked, 1,923 and 894 for Active, 2,362 and 1,728 for All. Toggle Group, Agents, Ideas and Legend, zoom, fit, enter full screen and return to the 409 connected roadmap items. Tracker totals use their own item and edge types.

This checks reading and navigation. Saving positions and export belong to 043. It does not verify the contents of every overlay, physical touch devices, multi-workspace scheduling or a remote deployment.
