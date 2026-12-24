# Roadmap and initiative planning

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Acceptance plan](plan.md) · [Data model](model.md) · [Source recovery](durability.md)

## Start with the question

- **What is planned?** Open Roadmap. Map groups work, Records searches it, and History shows the dates and evidence of changes. Each feature has one owning project. Portfolio combines [independently owned roadmaps](../COMP-ROADMAP-COMPOSE/design.md). Including a workspace creates no prerequisite or edit rights.
- **What must finish first?** Follow recorded prerequisites to a target. In the roadmap a dependent points to its prerequisite. Compare unfinished steps with remaining minutes only when the [planning inputs](../COMP-ROOM-ACCEPTANCE/work-views.md#planning-factors) support them.
- **What could run together?** Open Dependencies → Initiatives. The execution diagram reads in build order from prerequisites to the work they unblock. Its data includes plans, jobs and external conditions. Inspect the exact evidence in the drawer. A configured target may be outside its initiative root. Show its upstream steps as context without making them new start candidates.
- **What can start now?** Check current dependency, file, people and seat evidence separately. Held readings keep the earlier graph, warnings and blockers. They cannot authorize action. Return to live before deciding.

## Preserve context

Use Lanes for status by step, Graph to follow ties and List for a linear reading. Select a target to highlight all longest chains. Limit the diagram to the target and its prerequisites when other work gets in the way. Keep the wider graph available. Selecting an item opens the evidence without losing the path. A phone starts on List and honors an explicit Graph choice. Each visual can expand independently.

The [initiative reading](../COMP-ROOM-ACCEPTANCE/work-views.md#held-initiative-readings) and the [roadmap history](history-contract.json) cover different sources. A temporary reading ID cannot stand in for a committed roadmap revision, journal receipt or another workspace's history. Combined views must retain each source identity and flag unavailable members. Linking effort shortlists across those sources remains open.

## Several maps beside each other

In the combined roadmap, choose an item in the dependency map and select **Open a map beside**. From then on each map has its own item, scope, search and way back. Following an item or a link changes only the map it is in, and opening a record leaves all maps as they are. The address keeps up to six maps, so a reload or browser Back shows them again. A search and "Only this map" are not kept. Closing down to one map brings back the ordinary map, which follows the open record.

## Compare two saved plans

History offers Timeline and **Compare plans**. Both use one set of dates, group and feature, kept in the address. From a day compares with the plan as it stood before that day. Through a day counts to its end.

- **What is a plan.** The roadmap text of one commit. Where the text is generated, or the roadmap combines several roots, a plan is every committed `feature.json` of one commit, found through the committed portfolio file. It is never rebuilt from the event log. The [contract](history-contract.json) lists the fields and the refusals.
- **The picture.** The work of both plans is laid out once. Each item has the same place on both sides and an empty place stays visible as "Not in this plan". Marks name added, changed and removed work, new links and links that ended. A link comes only from a recorded prerequisite, so a new place in the plan never draws one.
- **No picture.** With fewer than two plans, reversed dates, a plan that cannot be read whole or plans kept in different forms, the page names the reason and the recorded rows stay.
- **Source.** Each side names its time, author, commit subject and commit. A missing author or reason is shown as unknown. Changes that were not committed are in neither plan.
