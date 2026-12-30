# COMP-V21-DECISIONS · Decide in place

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [V2.1 design](../COMP-ROOM-ACCEPTANCE/v2.1.md#decisions-in-place) · [Release guide](../COMP-ROOM-ACCEPTANCE/v21-build.md#decisions-in-place) · [Flow checks](../COMP-ROOM-ACCEPTANCE/flows.md#decisions-in-place)

**IN_PROGRESS** · V2.1 · Begins after [shared navigation](../COMP-V21-1/plan.md). Build in parallel with Monitor. Coordinate revision checks with [3A](../COMP-V21-3/plan.md) and give [4A](../COMP-V21-4/plan.md) one surface for applicable decisions. Verify in [6A](../COMP-V21-6/plan.md).

## Experience

A person opening Decisions should be able to resolve the first item immediately. Show affected work, the choice, the consequence and how long it has waited. Keep the reason, author and full record available in place. Never require a trip through Alerts to answer a question.

| Section | Default row | Direct interaction |
| --- | --- | --- |
| Needs you | The actual question, project and linked work, wait time, what is blocked, recorded recommendation if present | Show named choices or a reply field and Send on the row. For an approval, show the exact revision, changed evidence and its allowed controls. |
| In effect | Applicable decision, scope, effective date, affected features and any exception | Jump straight to the affected work or source. Compare a replacement with what it supersedes. Separate unverified standing entries from confirmed applicability. |
| History | Outcome, date and change, ordered by time and searchable by project, work, state or text | Follow previous and replacement decisions and open cited evidence. Return to the exact filtered position. |

- [ ] Keep Needs you first. Use compact rows, short status labels, an elapsed-time indicator and explicit buttons. Show counts for questions, approvals and reviews, with one identity per item. No duplicated paragraphs or duplicate lists. Preserve full text, citations, untruncated choices and access to the originating tools.
- [ ] Put the common action on the row. A routine response may be sent directly when the source permits. Show required confirmations, material consequences and reviewed changes inline before submission. Never infer permission to skip confirmation from button text. Keep drafts on an error, prevent double submission, show what was recorded and move a resolved row out of Needs you on confirmed receipt.
- [ ] Show waiting time and affected work first. Keep nearby blockers visible after an answer. Do not label a request resolved until its authoritative source confirms it. A reply cannot create a permanent rule or approve another operation.
- [ ] Make each row usable by keyboard and touch, with clear focus after resolution, accessible names for actions and readable labels at 320 px and 200% zoom. Retain both previous Decisions addresses, project filtering, selection, browser history and direct links.

## Monitor and Decisions checkpoint

- [x] Distinguish questions, notices, project records and confirmed copies in [the request reader](../../../lib/decision-questions.js) (new). Disallow inline answers for conflicting and read-only sources. Show every allowed choice or a reply box directly on the row.
- [x] Verify the selection again on submission. Read [the original posting](../../../server/decision-receipt.js) (new) after a lost reply or restart. [Browser checks](../../../e2e/decisions.spec.js) (new) use a disposable project, the real queue writer and the local records service. Cover cancel, changed attempts, new postings, one answer on a narrow screen, unreadable receipts, a failed step and a ready step.
- [x] [Verify queue updates](../../../e2e/decision-queue.spec.js) (new). Treat the latest open posting as current. Count its explicitly marked copy only once. Explain paused replies and restore controls on a complete read. When a unit appears in several tasks, open the question without selecting an attempt.
- [x] Review the exact approval version on the row. A changed document stays pending until the new version is reviewed. Check both the approval and the resulting saved revision.
- [x] P84 in the local package. Open a [receipt](../../../src/overview/ApprovalReceipts.jsx) (new) after the pending row closes. Check the workspace, gate and exact approved copy after a restart. Verify an interrupted revision request reports the saved answer once, shows no inferred author and never repeats a write in the [packaged journeys](../../../e2e/decision-approval.spec.js) (new).
- [ ] Verify the installed workflow, remaining approval states and both historical views. Verify scope and replacement evidence in In effect and restore the filtered position in History. This checkpoint does not close all three journeys.

## What counts as evidence

[The history reader](../../../server/decision-context.js) (new) joins existing project records with completed approvals. A decision record needs an explicit approval link and a matching reviewed version under [the decision contract](decision-contract.json) (existing). [The scope reader](../../../server/decision-scope.js) (new) checks the approved copy of the document. The latest editable file, a remembered answer and an imported instruction cannot supply missing approval evidence. No live records are rewritten or approved by this reader.

- [x] [Resolve a replacement](../../../lib/decision-context.js) (new) by project, repository, topic and time. Keep an excluded repository on its earlier decision. Show uncertainty when two decisions conflict. Never revive an earlier instruction when its replacement expires.
- [x] Bind incomplete evidence to the approved project and topic where identifiable. Keep other decisions visible. A withdrawal before the start leaves the original decision in force. Keep the full warning for stale approvals or unreadable records.
- [x] BUG-COMPOSE-UNMATCHED-APPROVAL-EMPTIES-DECISIONS-1. Check both refused and approved version mismatches in two projects. Preserve unrelated decisions when a checked project and topic are available. An unidentifiable approval still prevents a reliable answer. See the [contract](decision-contract.json) and [service checks](../../../test/decision-context-routes.test.js) (existing).
- [x] Keep all dated project records and sources in [History](../../../src/overview/DecisionHistory.jsx) (new), including imported orders. Follow exact successor IDs in both directions. Show descriptive references as citations. Browse the ledger independently and keep the current reply draft while reading.
- [x] Verify the approved document after a later edit, a filtered return from related work, keyboard focus, a failed read and recovery, a narrow screen and a server restart in [the browser](../../../e2e/decisions.spec.js) (existing). Check two projects, exclusions and earlier dates through [the local services](../../../test/decision-context-routes.test.js) (new).
- [ ] Verify the same flow in the installed app. Connect reviewed scope to the other work views in [4A](../COMP-V21-4/plan.md). A record producer must supply the explicit review keys. Existing unlinked records stay unverified.

## Implementation and proof

1. [x] Create the [decision contract](decision-contract.json) (new) before extending service responses. Reference [work identity](../COMP-WORK-CONTROL-1/assignment-contract.json) and [execution evidence](../COMP-WORK-CONTROL-1/execution-contract.json) (existing). Retain the authority of each source. Return permitted actions and confirmation requirements explicitly. Read-only history must never become an answer endpoint.
2. [ ] Reuse `lib/efforts.js`, `lib/decisions-feed.js`, `server/fleet-routes.js`, `server/decisions-routes.js` and `server/review-evidence-routes.js` (existing). Join by source and stable identity within scope. Preserve the existing answer, review and gate operations. Use a common response for counts, stale reads and source failures. Do not add a second decision store.
3. [ ] Integrate `src/overview/Overview.jsx`, `src/overview/Approvals.jsx`, `src/components/first/shared/WaitingOnYou.jsx`, `src/components/cockpit/notify/GateControls.jsx` and `src/components/cockpit/DecisionsPane.jsx` (existing). Reuse working controls and linked evidence. Keep Alerts, day counts and the compact rail consistent on success, partial reads and refresh.
4. [ ] Verify [126–128](../COMP-ROOM-ACCEPTANCE/flows.md#decisions-in-place) and [P83–P85](../COMP-ROOM-ACCEPTANCE/v21-panels.csv) with `test/ui/first-unfold.test.jsx`, `test/ui/waiting-approvals.test.jsx`, `test/ui/decisions-pane.test.jsx` (existing) and `e2e/decisions.spec.js` (new). Keep 007, 030, 054, 063, 069 and 086 intact. Use a disposable workspace and real local services. Check the recorded result after restart and compare the receipt with the visible row.
5. [ ] Cover unanswered, empty, disabled, offline, unreadable, stale, conflicting, already answered and lost-reply states. On uncertain delivery reconcile before retry. If any required source fails, show its name, last good time and a direct retry. Never show an all-clear from incomplete reads. Confirm scope changes cannot submit a previous draft to a different item.
6. [ ] Verify replacement dates and exclusions in two projects. Show what applied at the time of an earlier attempt, even after a replacement, and keep earlier reasons available. A suggestion from recall alone never changes the applicable record.
