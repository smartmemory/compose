# COMP-V21-PROPOSAL · Review a multi-feature proposal and its deliverables

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Planning sequence and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) · [Implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md)

**IN_PROGRESS** · This implementation uses the [G1 consumer contract](../COMP-V21-GRAPH/plan.md#consumer-handoff). No filing, approval or launch authority has been added.

## Implementation and acceptance

Use the [G1 projection](../COMP-V21-GRAPH/plan-contract.json) (existing draft).

- [ ] Extend `lib/planning-draft.js`, `pipelines/plan.stratum.yaml` and `lib/roadmap-bulk.js` (existing). Turn a saved idea, brief or structured API request into one editable draft. Show scope, proposed identities, alternatives, required outputs, producers, consumers and acceptance criteria. Keep drafts resumable and inert. Do not require chat or a model to author a plan.
- [ ] In `lib/roadmap-graph/deps-gen.js` and `lib/roadmap-service.js` (existing), distinguish origin from strength. Show source revision, reason and confidence. Accept, edit or reject suggestions individually. Reuse rejections for unchanged evidence. Changed evidence reopens review. Run full validation on the proposed graph and show the exact delta before filing.
- [ ] Bind approval to the reviewed versions and target. Require a receipt from each affected owner. Show partial filing honestly, retry only absent writes and prevent duplicate IDs. Separate filing, active commitment, output acceptance and permission to start.
- [ ] Extend `test/roadmap-service.test.js` and `test/roadmap-plan-golden.test.js` (existing). Cover the extra prose suggestion, missing target, changed source and a partially approved cross-project proposal. Require frozen input hashes and independent outcomes for transfer. A command exit alone cannot satisfy that milestone.

## Local revision history

Choose **Research drafts → Planning proposals**. Start with a brief, open a saved research draft, or choose **Draft a proposal** from a [target simulation](../COMP-V21-WAVES/plan.md). A proposal keeps the worker and machine assumptions. Capacity readings, reservations and launch receipts remain separate. Saving uses the local desktop and requires no chat, model or external provider.

- [x] Store each named revision under its own proposal subject in the existing local records store. Keep the [research draft](../../../lib/planning-draft.js) (existing) independent, with its exact saved version linked when used. [Authoring](../../../src/components/roadmap/reader/ProposalEditor.jsx) (new) keeps the target, brief, alternatives, qualified work, prerequisites, outputs, producers, consumers and acceptance checks editable.
- [x] Rebuild the [checked reading](../../../lib/roadmap-reader/plan-contract.js) (existing) with the reader's current owner registry. Validate [scope and dependencies](../../../lib/proposal-scope.js) (new) before saving. A required output proposes a dependency on its producer. Reject missing endpoints, duplicate work, stale versions and cycles. Save source facts only for the selected work and its prerequisites. Compare work by qualified identity and keep the source revision visible separately.
- [x] Use the [revision store](../../../lib/planning-proposals.js) and [desktop routes](../../../server/planning-proposals.js) (new). A request ID identifies an exact save on one proposal. The current head is checked under the record lock. A stale edit cannot replace a later save. **Check saved revision** reads back a lost receipt. **Retry same save** sends the original request. Reopening after a restart lists saved proposals. Unsaved typing stays in this tab across reloads when tab storage is available. Save a revision before closing the tab.
- [x] Preserve [revision links and comparison](../../../src/components/roadmap/reader/ProposalReview.jsx) (new) through reload and Back. **Restore as new revision** copies the earlier content onto the current source after validation and preserves all earlier saves. After a source refusal, **Refresh source** keeps the open editor's changes for review.
- [x] Check [real local HTTP](../../../test/planning-proposals.test.js), the [reader journey](../../../test/ui/planning-proposals.test.jsx) (new) and [research handoff](../../../test/ui/research-drafts.test.jsx) (existing). Cover concurrent editors, restart, interruption, changed and disconnected sources, repeated short names in two owners and invalid portfolio configuration. The isolated runs passed 44 focused Node checks and 11 UI checks. Browser checks at 1300 and 390 pixels covered keyboard entry, comparison, reload, Back and restoration.

- [x] Bind each comparison to the [saved revision](../../../lib/planning-proposals.js) (existing) used by the editor. A second save in another tab updates fields that the current editor left alone. A reload keeps the draft and requires a fresh review. After setting aside and reopening, **Resume unsaved edits** returns to the original draft. Verify both pinned and current addresses in [reader tests](../../../test/ui/planning-proposals.test.jsx) (existing).
- [x] Keep the verified head and original revision numbers available after an older revision fails verification. Withhold the damaged text from selection, comparison and recovery. See [history tests](../../../test/planning-proposals.test.js) (existing).

### Local API

All routes use the current workspace header. Writes require the desktop guard. Read the current graph with `GET /api/roadmap/reader/plan?cut=…`. Use its exact revision as `source` and its workspace, project and work fields for each identity.

| Request | Result |
| --- | --- |
| `GET /api/research/proposals` | Latest saved revisions in the open project. The optional `draft` query selects an open research draft as the starting point instead. |
| `POST /api/research/proposals` | Supply a new UUID in `request`, the graph `source` and `content`. To edit, include the proposal `id` and previous head in `of`. To restore, add `restoredFrom` with the exact saved content. The reply identifies the saved revision. |
| `GET /api/research/proposals/:id` | Latest content and history. Supply `revision` for an exact saved version and `against` for a comparison. Use `request` alone to recover a save. |

The [request examples](../../../test/planning-proposals.test.js) use disposable workspaces. This increment leaves per-owner filing, independent acceptance of frozen outputs, CLI and MCP integration, and [G4 approved replanning](../COMP-V21-REPLAN/plan.md) open. G4 depends on [UI step 2](../COMP-V21-2/plan.md), G2 and G3. Installed and independent acceptance remain open.

## Review a suggested link

A direct statement in a saved brief can suggest one dependency between existing items. Each sentence starts with a code, for example `DEMO-102 needs DEMO-101`. Both short codes must be unique across the current reading. Use the structured feature and output fields for new work. The text match is deterministic. Its confidence describes recognition of the phrase only. A reviewer still decides whether the relationship is true.

- [x] Recognize direct statements with the [roadmap prose reader](../../../lib/roadmap-graph/deps-gen.js) (existing). Ignore questions, fenced examples and duplicate declarations. Flag unknown or ambiguous names for correction. The [generator checks](../../../test/roadmap-deps-gen.test.js) (existing) preserve the separate automatic generation behavior.
- [x] Show the cited sentence, source, reason and match confidence in [Suggested dependencies](../../../src/components/roadmap/reader/ProposalLinks.jsx) (new). Choose a required or advisory link, add a reason and choose **Use in proposal** or **Reject suggestion**. To correct an endpoint, edit the sentence and review the new suggestion. Each decision saves one revision. Review controls are available only on the current revision with matching source evidence.
- [x] Store [per-link decisions](../../../lib/proposal-suggestions.js) (new) using the existing [G1 review binding](../../../lib/roadmap-reader/plan-contract.js). To review via the local API, send the unchanged `content`, `id`, `of`, `source`, a fresh `request` and one `review` with the server's suggestion `key`, `disposition` of `accepted` or `rejected`, `strength` of `hard` or `soft` and a `reason`. The server supplies decision identity and author. No client-supplied approval is accepted.
- [x] Keep a rejection while the wording and both owner records still match, including after a restart or restoration of the same wording. Changing either owner's reading can reopen review. Only accepted hard suggestions extend scope. Check for cycles across source dependencies, proposed features and required outputs. Keep the original source links and historical decisions separately inspectable.
- [x] Add one candidate while preserving all 36 declared links in each [synthetic display order](../COMP-V21-GRAPH/check-order.mjs) (existing). The isolated checks passed 53 distinct Node tests and three [reader journeys](../../../test/ui/planning-proposals.test.jsx) (existing). Local Chromium at 1300 and 390 pixels exercised keyboard review, reloading a rejection, an advisory decision and return to earlier revisions.

[Scope checks](../../../test/planning-proposals.test.js) (existing) exercise draft-only evidence. Filing validation, applying a reviewed graph to an active plan and accepting real deliverables remain separate work.

## Simulate saved waves

Choose **Simulate saved waves** on a saved revision, then **Compare saved waves against** to select an earlier reading. **Return to proposal** preserves both revisions. Edit a proposal and save a new revision to try another limit. This comparison uses no live capacity, recent attempts or reservations.

- [x] Save optional `items[].remainingMinutes` in the [proposal record](../../../lib/planning-proposals.js) (existing). Use a whole number from 0 to 5,256,000, matching the [feature contract](../../../contracts/feature-json.schema.json) (existing). An omitted or null estimate is unknown. The [source snapshot](../../../lib/proposal-scope.js) (existing) also retains the priority and shared repositories of existing work. Earlier revisions remain readable and carry a warning about missing placement inputs.
- [x] Check the revision digest on read, recovery, comparison, restore and edit. Keep historical content after a source change. The digest covers saved work, source facts and author. The store stamps the display time separately. A verified draft gives no filing authority.
- [x] Use the [saved forecast](../../../src/components/roadmap/reader/proposalForecast.js) (new) to place new work, the target, every required output consumer and accepted hard dependencies through the [wave scheduler](../COMP-V21-WAVES/plan.md#saved-proposals). Preserve owner identity, held branches and ties. Advisory, rejected and unreviewed suggestions do not introduce dependencies.
- [x] Show dated source revisions, wait reasons, moved items, producer names and acceptance checks in the [comparison](../../../src/components/roadmap/reader/ProposalForecast.jsx) (new). Preserve the address on Back, Forward and reload. Verify [saved evidence](../../../test/proposal-forecast.test.js) (new) and [reader behavior](../../../test/ui/planning-proposals.test.jsx) (existing) with disposable projects.
- [x] When a [project switch](../../../src/components/roadmap/reader/RoadmapRoom.jsx) (existing) leaves a forecast in history, preserve the proposal ID, selected revision, comparison and forecast mode until the reader chooses the original project or dismisses the link. Check [two disposable projects](../../../e2e/planning-navigation.spec.js) (new) with identical feature codes and no selected roadmap item.

Owner-bound filing receipts, independent deliverable checks, installed acceptance and [integrated approvals](../COMP-V21-REPLAN/plan.md) remain open.
