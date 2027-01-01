# Monitor · second information architecture pass

[Usability plan](plan.md#approved-order-of-ux-work) · [Roadmap](../../../ROADMAP.md) · [Feature](feature.json)

**Design proposal · January 1, 2027.** The UX question sequence is approved. This arrangement is for comparison against the installed baseline. Keep existing routes and permissions.

## Why the page is hard to read

The current source gives the same work several starting points. [Overview](../../../src/overview/Overview.jsx#L281) puts blocked tasks, the activity profile, handoffs, a roadmap change and other content on home. [ActivityProfile](../../../src/overview/monitor/ActivityProfile.jsx#L144) appends another filter set, metrics, charts and records below the layout switch. [ProductViews](../../../src/overview/monitor/ProductViews.jsx#L69) repeats project panels in three layouts. Its project pagination and the table cover different sets. The state filter affects the list while the panels retain every state.

The result is a scope problem. A person can read a count from one part of the page and look for its underlying records in another part that uses different criteria.

## One starting point, four questions

Keep Monitor as the entry. Show the workspace and reading time once. Put product, project and period above the four views. Let the project lead to its release selector. Current status stays dated and independent of the period used for historical events. Identify partial sources, suggested associations, unresolved work and missing dates where they affect an answer.

| View | Question | Primary presentation | On demand |
|---|---|---|---|
| Portfolio | Where should I start? | Lead with the most consequential change or personal action. Show each project's purpose, current outcome, next handoff and release link grouped by product. | Open a change, project activity or release. Keep low-activity projects compact and discoverable. |
| Landscape | How does this fit together? | Map product → project → release or deployment. Separate containment from verified dependencies and observed collaboration. | Inspect a branch. Open Dependencies for full planning and graph editing. |
| Command center | Who needs to act? | Separate personal decisions and approvals, team handoffs and unresolved queue holds. Sort by consequence and waiting time where known. | Inspect the cause, authority, next actor and what would be unblocked. Retain the searchable work table as a secondary option. |
| Activity | What changed and when? | Compare dated readings, then show a time distribution and the matching chronological records. | Select an interval or event, inspect its evidence or follow it into Flow. Preserve the original filter and position. |

## Boundaries with the rest of Compose

- **Monitor and Day.** Monitor follows projects. Day organizes the person's day across projects. Their visit markers stay independent. A tab switch never acknowledges unseen work.
- **Flow, Queue and Fleet.** Flow follows an execution and its replay. Queue owns ordering. Fleet owns agents, sessions and capacity. Link to the precise attempt, queue entry or verified worker from the inspector. Preserve model and lane as detail filters.
- **Decisions and Review.** Show the actionable question once in context. Use Decisions for the full inbox and history, Review for examining changes, and Releases for candidate and delivery checks. A review assigned to another person never increases the personal count.
- **Planning and learning.** Dependencies owns future ordering. History owns roadmap revisions. Learning owns cost, quality and outcome comparisons. Keep shortcuts scoped to the selected work.

## Acceptance before changing the application

- [ ] From the first screen identify the project, latest change, next actor and any missing personal decision evidence. Test a confirmed personal blocker separately. A missing source must never mean zero.
- [ ] Compare an earlier returned worker with its accepted handoff and a later dispatch. Count one change in the handoff once even if several sources report it. Keep the original records accessible.
- [ ] Check large portfolios, unassigned records, same-name projects and parallel releases. Preserve explicit project identity. Keep counts comparable across pages. Never attach an old queue hold to a release based only on a prefix.
- [ ] Change the period and selection in each view. Follow chart → item → inspector → release → return on desktop and phone. Restore the view, filters, selected date, scroll and focus. Retain legacy activity links, expansion, tables, time grids, lanes, search, replay and keyboard access.
- [ ] Use the same data and permissions for both designs. Record first action, accuracy, clicks, scrolling, view changes and repeated information. Ask the owner before adopting the proposed layout.
