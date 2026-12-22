# Compose UX replacement

**Related documents** · [Roadmap](../../../ROADMAP.md) · [Shared navigation](../COMP-OVERVIEW-2/plan.md) · [118 flows](flows.md) · [Acceptance plan](plan.md) · [Feature record](feature.json) · [Candidate review](verification.md) · [Work and handoff control](control.md) · [Approved V2.1 design](v2.1.md)

**December 21, 2026 · Approved** · Use [V2.1](v2.1.md#what-changed-from-v2) for the suite’s visual and interaction design. Retain V2 functionality and the full task inventory. Complete the integrated Compose experience before refining the standalone applications.

**19 December addition** · [Flow 118](../COMP-ROOM-ROADMAP/plan.md#roadmap-history) puts the date, time and change first. Actor and reason are available on demand. Earlier counts describe the original review.

## Delivery order agreed on 19 December 2026

[1A Understand the plan → 1B Understand the current state → 2 Monitor → 3 Control → 4 Plan](wave-audit.md#wave-sequence). Read-only Roadmap, Feature detail, Dependencies and History come first on real SmartMemory records. Portfolio and Current activity introduce shared identity and fresh or stale readings. Build the approved rooms incrementally in the accepted shell. The order of delivery is independent of the default landing page and the user journey below.

## Product direction agreed on 16 December 2026

Compose is the umbrella. Forge names the suite. Monitor opens at the existing home address unless a saved link or explicit preference chooses another start. The owner chose replacement and a simpler first view while retaining visual tools, actions, data, history and approvals. There is no trial gate or competing start page.

The order of work starts with Research and ideas, then Product Planning and Delivery. Learning brings observations and proposed improvements back to the relevant work. A person monitoring existing work can jump directly to a decision, blocker or resource constraint. Projects supplies scope throughout. Fleet explains capacity and execution. A workflow may use different stages or tools.

| Starting question | First view | Follow the evidence |
| --- | --- | --- |
| What needs me now? | Monitor | Choose a count, select an effort, inspect the step and open the decision. |
| Can this work proceed in parallel? | Product Planning | Compare initiatives, follow the limiting dependency and check eligibility against Fleet. |
| Why did this handoff stop? | Delivery | Inspect the run step, follow the unit through Cadence and read the source in Wiki. |
| Did a change help? | Learning | Follow rework to guidance, compare outcomes and review the next trial or product idea. |

## Navigation and visual behavior

Keep charts and the records behind them together. Start with summaries that reveal the relevant work. Retain Flow, Skyline, Board, the process flow and trend cards, roadmap topology, path rows and document graphs. Explain counts, filters, time windows, sources and unavailable data at the point of use. Keyboard and nonvisual access must reach the same evidence and actions.

Use hierarchy and focused subgraphs for large projects. Preserve a parent map when opening a child, show cross-repository links in context and keep a list alternative. Returning from an inspector restores selection, filters, layout, camera, scroll and keyboard focus in the same workspace. A workspace change clears private state from view.

Follow the existing standalone and embedded decisions D-0018 and D-0019 in the roadmap’s COMP-SUBAPP section. Place actions where the task occurs. Identify the source app and offer a direct way to open it. Product shortcuts in the study illustrate access and do not mandate another row of product tabs. Preserve the existing host, workspace, attention and context work under COMP-SUBAPP. The new briefs cover UX and validation. They do not duplicate the host implementation or authorize changes in sibling repositories.

| Tool | In Compose | Independent purpose |
| --- | --- | --- |
| Stratum | Choose, edit and inspect a workflow in Delivery. Review a gate through the existing owner route. | Define and inspect arbitrary workflows, including research and scheduling. |
| Cadence | Trace planning chains, delivery handoffs and Fleet activity. Keep schedule and limit editing accessible. | Monitor queues and handoffs across independent teams or execution sources. |
| Wiki | Find source material from any activity, open documents in context and reach the whole library. | Browse and connect all documents, ideas and decisions without requiring a feature or project. |

New modules should provide an entry, an object to open when known, availability and access states, a return path and an appropriate level of conversation. Keep the user in control of any consequential action. Meeting and Maya project integration, a separate research service, Ensemble CRM and common OKF library work remain future or separate scope.

## How to use the plans

The shared shell builds on COMP-OVERVIEW-1. Nine existing room records and seven additional UX records depend on COMP-OVERVIEW-2 for integrated acceptance. Follow the [V2.1 implementation instructions](plan.md#ui-implementation-from-december-21) in every UI increment. Preserve standalone operation and defer standalone redesigns until integrated acceptance. COMP-ROOM-ACCEPTANCE depends on all sixteen. Existing positions remain stable. Table order does not schedule builds or assign priority.

For each area, review the connected workflow and current information and action inventory, check populated, empty, filtered, stale and unavailable states, compare desktop and phone prototypes and agree the brief after peer review. Keep deep links, expert controls, permissions and existing tools available until the replacement covers them. Use the existing UI audit findings as regression cases. Record any unresolved behavior instead of marking it complete because a design was filed.

Astra owns UX specifications and visual acceptance. Claude owns functionality and implementation within the authorized scope. This filing supplies UX requirements and review paths. It grants no approval to start builds, change policy or publish screenshots. For a new cross-component interface, establish its contract in the owning feature folder before implementation.

| Plan | Focus | Mapped | UX review | Live check |
| --- | --- | ---: | ---: | ---: |
| [COMP-OVERVIEW-2](../COMP-OVERVIEW-2/plan.md) | Navigation and context across Compose | 9 | 0 | 1 |
| [COMP-ROOM-DAY](../COMP-ROOM-DAY/plan.md) | Monitor work, decisions and capacity | 17 | 0 | 1 |
| [COMP-ROOM-ROADMAP](../COMP-ROOM-ROADMAP/plan.md) | Product Planning and dependency maps | 14 | 0 | 0 |
| [COMP-ROOM-FLEET](../COMP-ROOM-FLEET/plan.md) | Fleet operations and resource use | 8 | 0 | 2 |
| [COMP-ROOM-PROJECT](../COMP-ROOM-PROJECT/plan.md) | Navigate a large project | 5 | 0 | 0 |
| [COMP-ROOM-IDEAS](../COMP-ROOM-IDEAS/plan.md) | Research and ideas before planning | 6 | 0 | 0 |
| [COMP-ROOM-BUILD](../COMP-ROOM-BUILD/plan.md) | Delivery from selection to recovery | 7 | 0 | 3 |
| [COMP-ROOM-REVIEW](../COMP-ROOM-REVIEW/plan.md) | Validation, QA and owner decisions | 5 | 0 | 0 |
| [COMP-ROOM-LIBRARY](../COMP-ROOM-LIBRARY/plan.md) | Journal, evidence and unfinished questions | 2 | 0 | 0 |
| [COMP-ROOM-SETTINGS](../COMP-ROOM-SETTINGS/plan.md) | Display, preferences and policy | 2 | 0 | 0 |
| [COMP-ROOM-LEARNING](../COMP-ROOM-LEARNING/plan.md) | Learning and self-improvement | 4 | 0 | 0 |
| [COMP-ROOM-ASK](../COMP-ROOM-ASK/plan.md) | Conversation in context | 4 | 0 | 1 |
| [COMP-ROOM-STRATUM](../COMP-ROOM-STRATUM/plan.md) | Stratum as a workflow tool | 3 | 0 | 1 |
| [COMP-ROOM-CADENCE](../COMP-ROOM-CADENCE/plan.md) | Cadence as an operations tool | 6 | 0 | 0 |
| [COMP-ROOM-WIKI](../COMP-ROOM-WIKI/plan.md) | Wiki as a knowledge workspace | 8 | 0 | 0 |
| [COMP-ROOM-MOBILE](../COMP-ROOM-MOBILE/plan.md) | Phone companion and pairing | 5 | 0 | 1 |
| [COMP-ROOM-WINDOWS](../COMP-ROOM-WINDOWS/plan.md) | Detached views and readers | 2 | 0 | 0 |
| **Total** | **117 original tasks** | **107** | **0** | **10** |

## Study access

The December 21 private V2.1 bundle opens the approved suite at `smartmemory/index.html`. Its root `index.html` compares the V2 and V2.1 Monitor examples. Use the suite for the current layout and the examples for a controlled comparison. The suite walkthrough and evidence are in `smartmemory/README.md` inside that bundle.

The earlier V2 study on branch `codex/compose-ux-study` uses generated project data. Build it with the instructions in `design/compose-ux/README.md` on that branch. Its preview directory has a review page at `review/index.html` and a text inventory at `inventory/index.html`. Open the local review page and look up a three-digit ID from the [register](flows.md). The number opens the original inventory. The destination opens the interactive example. Study references in each plan are relative to that private study root and are not production addresses.

Keep the offline bundle, captured workspaces, local paths and screenshots outside the product repository. The checked-in plans and task descriptions can be read independently. Sample data, scripted answers and local drafts illustrate intent. Real execution, persistence, source coverage and authorization need independent evidence.
