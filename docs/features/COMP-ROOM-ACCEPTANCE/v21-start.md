# V2.1 · First two builds

[Roadmap](../../../ROADMAP.md) · [Locked design](v2.1.md) · [Build guide](v21-build.md) · [Graph cases](roadmap-2a.md) · [V2.0 release notes](../../release-notes-2.0.0.md)

**Prepared against the December 28 source candidate.** Reconfirm the shipped revision and dependency set before landing. Compare the files below and retest affected paths. Keep the original UX assignments, private study data and release history separate. These are two independent changes. Each gets its own branch and focused review.

## Navigation and shared surfaces · COMP-V21-1

[Design](../COMP-V21-1/design.md) · [Plan](../COMP-V21-1/plan.md) · [Compatibility check](../COMP-V21-1/check-routes.mjs)

First demonstration: follow a bookmarked dependency map into the correct project, open its selected feature, expand the graph, close it and return to exactly the same place. A fresh visit starts in Monitor. An explicit address wins over defaults. Mobile retains a usable way back.

| Existing boundary | First change | Proof |
| --- | --- | --- |
| `lib/view-keys.js:15–59,162–218,228–240` and `lib/url-state.js:67–87,121–165` (existing) | Keep leaf identifiers, aliases, panes and selection serialization. Add presentation groups in one place, separate from stored route keys. Reuse the current settings resolver. | Round-trip the old URLs. Test a disallowed destination and same short code in two projects. Never substitute a different project. |
| `src/overview/Navigation.jsx:48–85`, `src/overview/RoomFrame.jsx:70–102` and `src/App.jsx:606,927–936` (existing) | Replace the three existing rail headings with the approved Operations, Lifecycle and Applications ordering. Reuse the desktop and drawer renderer. Keep every tool reachable, including Settings, existing saved links, keyboard commands, alerts and project switching. | Verify all 17 destinations in the [approved order](v21-build.md#navigation-and-visual-system) at wide and compact widths. Check the route and Back behavior after every transition. |
| `src/components/ExpandVisual.jsx:59–112`, `src/lib/savedViews.js:23–83` and `src/mobile/MobileApp.jsx:25–38` (existing) | First apply density, inspector and expansion to one real dependency map. Keep one mounted graph, full names by keyboard and touch, and workspace-scoped saved filters. Preserve the separate phone entry and pairing rules. | Verify zoom, pan, selection, scroll, focus and two named filters after refresh and in a second tab. At phone width verify return and unavailable actions. |

- [ ] Start with `node docs/features/COMP-V21-1/check-routes.mjs`. Keep 24 legacy views, 10 pane addresses, three map selections and four aliases working. The test permits new views.
- [ ] Extend `test/ui/first-rooms.test.jsx`, `test/ui/expand-visual.test.jsx` and `test/ui/saved-views-app.test.jsx` (existing). Their initial 16 passing checks cover parts of the current UI. Exercise the entire demonstration on installed packages and record keyboard and phone results separately.
- [ ] Preserve the current navigation until the new destination registry covers the old routes. Roll back grouping without rewriting previously saved addresses.

## Dependency truth · COMP-V21-GRAPH

[Design](../COMP-V21-GRAPH/design.md) · [Plan](../COMP-V21-GRAPH/plan.md) · [Proposed projection](../COMP-V21-GRAPH/plan-contract.json) · [Examples](../COMP-V21-GRAPH/check-contract.mjs) · [Order regression](../COMP-V21-GRAPH/check-order.mjs)

First demonstration: swap two rows in an ordinary roadmap, then reverse the table. The eligible set and hard links must survive both changes. Display order can break ties between ready items.

- [ ] Run `node docs/features/COMP-V21-GRAPH/check-contract.mjs`. Use the existing [work identity](../COMP-WORK-CONTROL-1/assignment-contract.json) for endpoints. Bind every source revision and an immutable graph revision. The sample contract checks shape. Validate the full graph, decisions and current source bindings in the service.
- [ ] Run `node docs/features/COMP-V21-GRAPH/check-order.mjs`. The synthetic fixture always has 24 records and 36 hard prerequisites. The V2.0 baseline returned **23, 7, 3** items across three permutations. Expected **23, 23, 23**, with all 36 edges in the full graph. The completed baseline stays out of the build list. The V2.1 fix now passes all three orders under the regular test runner.
- [ ] Reuse `lib/build-all-plan.js:110–171,252–280` (existing). Unify ordinary rows, mixed headings and enrolled rows before determining the sequence. Preserve missing endpoints and reasons through selection. Keep positional order only for an explicitly order-only source. An empty list of dependencies on a declared record can mean independent work.
- [ ] In `lib/build-all.js:77–82,128–145` (existing), propagate failure only across approved hard links. Recheck holds at start. In a controlled run, fail one root and prove independent roots can start. A preview does not prove that behavior.
- [ ] Extend `test/build-all-plan.test.js` (existing). Keep all 15 existing cases and add cross-source cycles, missing records, stale decisions and duplicate short codes. Require agreement across the [full graph cases](roadmap-2a.md#acceptance-cases) before handing the snapshot to proposals and waves.
- [ ] Roll back the reader independently of navigation. Keep saved approvals, claims, prior versions and user data. A disagreement between readers leaves affected launches on hold.

## Preserve V2.0 behavior and known limits

| Scope | Disposition |
| --- | --- |
| Existing build behavior | Keep the private clone and the controller distinct. Use [receipt meaning](../../private-builds.md#phases) for creation, retained work, delivery and cleanup. A removed folder alone cannot prove delivery. Carry a retained copy into retry with the same identity. Preserve approvals for the precise reviewed content and show subsequent changes. |
| Maintenance triage | Recheck the health threshold at retry and the killed Linux setup check before presenting either outcome as safe. Keep these in maintenance triage independently of visual work. Treat older decision attribution, workspace binding and changed defaults as migration checks before live use. Never infer the actor or remap a workspace by name. |
| Evidence still needed | The release notes identify a full live agent build, actual provider protections and physical phone use as unverified. Keep separate evidence for each. Use disposable projects for any writes. A browser simulation cannot close the device check. |
| Product decisions | Keep conversation, delegated replanning and learned estimates in [V2.4–V2.6 discovery](v2.2.md#sequence-and-decision-points). Do not turn a proposed dependency or a capacity reading into authorization. |

## First usage evidence

Use read-only observations of the actual V2.1 handoffs in Compose once available. Follow 20 consecutive eligible handoffs through a recorded cutoff, or all if fewer. Count successful cases too. Record qualified work and revision, expected next action, actor, time to acknowledgment, manual interventions, retries, interruption reason and outcome. Record unknown cost as unknown. Collapse duplicate receipts, keep unresolved cases in the denominator and store findings privately. Use these results to simplify V2.2 workflows and judge whether later automation would help.
