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

## Across roadmaps

December 20, 2026. The `codex/portfolio-network` branch based on `9637651b` used the [composition reader](../../../lib/roadmap-reader/composition.js) and the same [qualified record index](../../../src/components/roadmap/reader/shortlist.js) as the shortlist.

- Chrome compared SmartMemory and the planning-only Compose source through the local API at 1,360, 320 and 390 px. All 476 distinct resolved pairs in the response matched the arrows, row labels and 457 connected record IDs. SmartMemory supplied 421 links and Compose 55. There were zero resolved links across the two workspaces. Comparing them created none.
- Select a record with the keyboard, map its neighbors and switch to downstream work. The first sample had ten incident links and one additional link between neighbors. The second had seventeen incident links. Their downstream views had 17 and 32 links respectively. Inspect a node in the expanded map and use Back to restore focus. Check prerequisite scope across reload and close the record to restore all roadmaps. No browser writes, page errors or journal changes.
- In a disposable parent with real child checkouts, a test integration item shared its short code with an independent Compose item. Only the declared prerequisite pointed to Cadence. The graph at desktop width and a row at 320 px both opened Cadence. Back restored the correct owner. The unavailable Wiki source and ten unclassified parent records were explicitly excluded. The [composition tests](../../../test/roadmap-composition.test.js) check shared children and same-code siblings. The [render checks](../../../test/ui/portfolio-network.test.jsx) verify absent sources, archival labels and scoped arrows.

### Three unresolved references

All three are in Compose. The [BMAD record](../COMP-BMAD/feature.json) names the [design conversation section](../../../ROADMAP.md#comp-design-interactive-design-conversation--partial-1a1d-complete-2-planned). Its children have independent statuses. The portfolio cannot substitute a child for the whole section. The superseded [debug record](../COMP-DEBUG-1/feature.json) names two harness prerequisites that its [design](../COMP-DEBUG-1/design.md) calls optional. Keep those discrepancies visible until the owning records are reconciled. This check made no changes to membership, work status or dependencies.

## Limiting chains

December 20, 2026. Flow 005 on `codex/chain-review` based on `62f313ee`. Chrome used the local initiative and roadmap APIs. The [initiative screen](../../../src/overview/InitiativeChains.jsx) and [record path](../../../src/components/roadmap/reader/Paths.jsx) answer different questions. One includes configured blockers and timing conditions. The other counts recorded roadmap dependencies.

- From Dependencies → Initiatives, choose each of five targets across three initiatives. The completed target displayed zero remaining work. All six chains for the four open targets matched the source step by step, including three ties for a two-step target. The seven displayed blocker counts matched their target readings. The reading could not confirm an independent group because running work had unknown file scope.
- Check the scoped graph and chain list at 1,360, 390 and 320 px. Open a recorded step and an external blocker with the keyboard. Check the blocker text against the source condition. Close each drawer and verify return focus. Follow a direct step URL and expand and exit the initiative view.
- Compare the scheduler with each open target in 2,144 SmartMemory and 488 Compose records. Four SmartMemory targets previously showed finite counts behind parked prerequisites. After correction, no target held for review had a finite step count, no available target lacked one and no assigned depth disagreed. Sixteen SmartMemory targets retained ties. One six-step target with 19 records and nine joins had the same ten highlighted records in rows and graph at all three widths. Missing estimates stayed unavailable.
- [Planning checks](../../../test/roadmap-schedule.test.js) retain the complete topology, including retired work. Unavailable active inputs suppress estimates until resolved. Completed work ends a branch for the remaining effort calculation. The missing section reference still holds BMAD for review. Superseded debug work has no assigned stage. These results do not resolve the three historical links or authorize a start.

## Effort rows

December 20, 2026. Flow 013 on the same branch and base. In Dependencies → Effort, Chrome compared the live efforts response against the [diagram and list](../../../src/overview/Paths.jsx). Seventeen efforts had internal dependencies. Every one of the 118 distinct recorded pairs appeared with its arrow pointing at the prerequisite. All 197 rows in those efforts, including independent steps, matched the source. Owner questions stay separate.

The phone opened in List and allowed switching to Graph. At 1,360, 390 and 320 px, expand the longest displayed example, exit full screen and open a step with Enter. Return from its drawer, switch to List, inspect another row and return to Graph. The same selected node received focus inside the visible canvas. Only the canvas needed horizontal scrolling. No browser write requests, script errors or roadmap journal changes were observed.

The [cycle test](../../../test/ui/overview-path-rows.test.jsx) checks that unordered steps remain selectable and the [focus check](../../../test/ui/expand-visual.test.jsx) protects navigation while the browser exits full screen. These checks address the reading flows. Source freshness, citation coverage, live capacity and execution have separate acceptance criteria.
