# Roadmap navigation

[Roadmap plan](../COMP-ROOM-ROADMAP/plan.md#finding-records-in-a-combined-roadmap) · [Checklist](readiness.md) · [Wave audit](wave-audit.md)

December 20, 2026 · Branch `codex/reader-continuity` from `06e37c53`. Full Compose shell in Chrome with the local SmartMemory API, roadmap revision `efdeb640a`. The browser rejected non-GET API requests. It attempted none. Roadmap requests returned 200, the browser reported no page errors and SmartMemory journal hashes stayed unchanged.

## Find a record

Flow 039 · Repeat the [snapshot reconciliation and ID search](readiness.md#roadmap-search) before testing a changed import. That comparison covers every page, 25 groups, 2,144 items, 616 task placements, archived prerequisites and excluded entries. Only the current reader navigation was under test in this increment.

At 320, 390 and 1,360 px, open Map tools. Find a feature by a phrase in its title outside the open branches. Open the result, check the exact ID in the panel and close it. The containing group stayed open. The row title and status had separate, non-overlapping bounds. Expand the feature, focus its task and press Enter. The unit panel showed that task. Back closed the panel and returned focus to the same task. No page overflow occurred. The record ID can equal the task ID, so compare the row level as well.

## Scan and compare

Flow 045 · At all three widths, search a family name and collapse and reopen its four children. Choose the program group, Not started and Task. Three matching children retained their parent labels. Of the 2,144 records, six were tasks by declared level. The 616 supporting placements were outside that count.

Select a child, visit History, Program, Dependencies, then Records. The qualified item and four filters survived. Opening the parent kept the three results with a visible explanation. Back and reload restored the selected task. On a narrow screen **Return to records** focused the selected row. **Current activity** and **Feature detail** returned to the same task.

Use the shell to switch Map → Graph → List. Check the selected task and reload. Open **Tracker list**, then Back, Back and Forward. The tracker, selected record, graph selection and list returned in order. A plain `?view=tree` opened the tracker directly. The tracker retained its own item types and creation controls. The [navigation checks](../../../test/roadmap-navigation.test.js) cover identical short codes in two projects and changing workspaces. The [tree checks](../../../test/roadmap-record-tree.test.js) cover off-page parents, missing ancestors and cycles.

## Combined selection

At 390 and 1,360 px, compare SmartMemory (2,144 records) and Compose (488, planning only). Open a Compose record with a different SmartMemory task already selected. List showed the local task. Back and reopening Portfolio both showed the same Compose record. No project switch or plan write occurred.

This verifies navigation. It does not establish a shared milestone, an assignment, available seats, tracker write parity, remote deployment or production acceptance.
