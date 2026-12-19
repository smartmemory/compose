# Follow one roadmap item through work

[Backend plan](backend-plan.md) · [Portfolio and activity](activity.md) · [Project model](../COMP-ROOM-ROADMAP/model.md) · [Work controls](../COMP-WORK-CONTROL-1/local-operations.md)

Open **Roadmap → Work**. Choose a project or search across projects. Selecting a feature keeps its qualified ID in the address through Monitoring, Planning and Control. Reload restores the selection. Changing project clears it. **Focus network** opens the same feature in the graph. Existing Map tools, Graph tools and their deep links remain available.

## What the three views mean

- **Monitoring** shows the latest verified attempts by state. Select a column to filter, or include earlier attempts for context. A dash means the reader cannot establish a current count. The coverage summary covers the entire workspace. Check the evidence time before acting. Handoffs have their own reading and can be stale independently.
- **Planning** follows required roadmap links across project boundaries before filtering the resulting stages. A stage is one unfinished prerequisite step deeper than the preceding stage. Blocked paths and unresolved paths have their own columns. Priority orders peers within a stage. Time, available seats, build requirements and approvals remain separate decisions.
- **Control** shows declared requirements, linked work and the next recorded handoff action. A configured participant can preview a filing against the selected feature, check the deliverable and acceptance criteria, then file it unassigned. A separate review request needs the request role and a permitted reviewer. Automatic delivery requires the host's explicit monitor setting. The existing launcher and approval process still govern starts.

### Changing the plan

With a feature selected, try changing priority or adding or removing one prerequisite. Compare the current and proposed path lengths. Drafts stay local. Changing graph layout never edits the plan. An enrolled project with a [host write policy](../COMP-ROOM-ROADMAP/model.md#controlled-changes) also offers a server preview. Review the before and after values and rationale, then confirm the exact request. Keep its receipt. Reload to see the new revision in History. Preview undo from the receipt before leaving, or use its request ID with the same service later.

A lost response may follow a successful change. Retry the same request, or inspect History and work status before preparing another. Reload after a revision conflict. Keep the same evidence and approvals when recovering a handoff. Submission to a different project requires a new preview.

## Repeatable checks

1. Inventory product roots and project records. Follow the [migration rehearsal](../COMP-ROOM-ROADMAP/model.md#rehearse-the-entire-roadmap) in a disposable workspace. Save the input revision and exceptions privately. Leave ambiguous project membership unassigned.
2. Verify a cross-project prerequisite with identical feature codes in two projects. Run `node_modules/.bin/playwright test --config e2e/playwright.config.js e2e/roadmap-work.spec.js`. This starts an isolated workspace, server and cockpit. Check selection, reload, project switch, disabled filing and zero roadmap or work mutations.
3. Run `node --test test/roadmap-schedule.test.js test/roadmap-activity.test.js test/roadmap-service.test.js`. Check stale edits, unrelated link preservation, HTTP and MCP retry, rollback, duplicate events, incomplete coverage and cross-project order.
4. In a disposable enrolled project, preview and confirm a priority edit. Check the receipt and History, reverse it, reload and verify the original record. File linked work, then request review with an isolated participant. Leave notification delivery off. Repeat on a read-only source and verify the write actions are unavailable.
5. Check a scoped launch against an independent unit receipt and Stratum run using the [observation contract](observation-contract.json). Complete the step and read again without another launch event. The same attempt should move from requested to ended. A finished step alone cannot establish shipment.

## Local evidence and rollout limits

The December 19 checks exercised editing, undo, history, filing and a review request in isolation. A separate temporary run used the Stratum engine with test job data and confirmed the same attempt before and after step completion. A read-only SmartMemory snapshot showed 1,751 open planning items. Its 14,010 legacy launch events lacked scope. The live reader could not confirm running jobs or free seats from them.

Production enrollment still needs reconciliation of held links and a fresh backup and comparison. Check the actual producer and clock before relying on live activity. Work monitor activation, launcher replacement, the broader Learning walkthrough and deployment have separate acceptance criteria in the [backend plan](backend-plan.md).
