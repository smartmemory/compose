# Start and recover work

[Roadmap](../../../ROADMAP.md) · [Feature](feature.json) · [Plan](plan.md) · [Room design](../COMP-ROOM-ACCEPTANCE/design.md) · [Acceptance evidence](../COMP-ROOM-ACCEPTANCE/work-views.md#recover-a-filed-launch)

## From selection to delivery

Open a feature from Planning, a filed unit from Launch, or a selected wave from Portfolio. Preserve the project, feature, selection and return address. Before approval, show what can run, which prerequisites or people it needs, what was excluded, and the exact workflow and inputs available for review. Keep the owner of each operation visible. A planning-only source can contribute a dependency but cannot start work.

Compose presents the decision and records the request. Stratum supplies workflow definitions and step evidence. Cadence supplies scheduling evidence. The configured launcher checks its current limits and policies. A proposed wave width alone cannot establish admission. Keep provider choices and workflow order in configuration.

## Filed units and issued wave steps

The [header](../../../src/components/cockpit/LaunchUnitsPanel.jsx) and [feature control](../../../src/components/roadmap/reader/LaunchControl.jsx) use the [same dispatch checks](../../../server/roadmap-dispatch.js). Review the unit, destination and execution details before submitting. Closing a preview sends nothing. The server binds the request to the selected target and checks the current inputs again before recording a claim. A stale preview requires a new decision.

When a reply disappears, show the request in place with **Check original request**. Preserve only identifiers in tab storage. Reopen the same workspace and tab to check again. The local [receipt service](../../../lib/roadmap-launch-receipts.js) reads one saved claim and its answer without consulting the live queue. The workspace, request, feature and unit must agree before the screen displays a decision.

- **Unknown** means the claim cannot be confirmed. Keep the original ID and investigate before submitting anything else.
- **Pending** means the server has a claim. Keep duplicate starts on hold and allow a read-only check.
- **Refused** shows the launcher's reason. The launcher must exit with a positive failure code and supply a single refusal with a nonblank reason. A signal, conflicting answers or diagnostic text alone leaves the request pending. Correct a confirmed hold and review a fresh proposal.
- **Accepted** shows the matching job label. Verify an exact attempt before claiming progress or success.

Dismissal removes the reminder from the tab. The server retains the original claim and outcome. A broken or mismatched record leaves recovery unresolved.

## Remaining acceptance boundary

The feature lifecycle, CLI build, batch approval and retry paths still need equivalent recovery evidence. For each, bind the accepted work to an immutable workflow revision and attempt. Show the active step, cost coverage, elapsed time and evidence. Resume from the failed step only after checking completed siblings. Link the original and successor attempts. Carry the same attempt through Monitoring, Review, delivery and Learning so an outcome can be compared with subsequent work.
