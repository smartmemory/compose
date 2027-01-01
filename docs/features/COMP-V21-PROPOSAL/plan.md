# COMP-V21-PROPOSAL · Review a multi-feature proposal and its deliverables

[Roadmap](../../../ROADMAP.md) · [Record](feature.json) · [Planning sequence and acceptance](../COMP-ROOM-ACCEPTANCE/roadmap-2a.md) · [Implementation guide](../COMP-ROOM-ACCEPTANCE/v21-build.md)

**IN_PROGRESS** · This implementation uses the [G1 consumer contract](../COMP-V21-GRAPH/plan.md#consumer-handoff). The [filing contract](filing-contract.json) (new) uses existing project write authority. Saving a draft remains separate from filing, plan selection and launch.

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

The [request examples](../../../test/planning-proposals.test.js) use disposable workspaces. Use [per-project filing](#file-in-backlog) for a verified revision. Independent acceptance of frozen outputs and [G4 approved replanning](../COMP-V21-REPLAN/plan.md) remain open. Retain the owner receipts for [revision review](../COMP-V21-REPLAN/backend.md#b-approve-one-owners-revision) (new). G4 depends on [UI step 2](../COMP-V21-2/plan.md), G2 and G3. Installed and independent acceptance remain open.

## Review a suggested link

A direct statement in a saved brief can suggest one dependency between existing items. Each sentence starts with a code, for example `DEMO-102 needs DEMO-101`. Both short codes must be unique across the current reading. Use the structured feature and output fields for new work. The text match is deterministic. Its confidence describes recognition of the phrase only. A reviewer still decides whether the relationship is true.

- [x] Recognize direct statements with the [roadmap prose reader](../../../lib/roadmap-graph/deps-gen.js) (existing). Ignore questions, fenced examples and duplicate declarations. Flag unknown or ambiguous names for correction. The [generator checks](../../../test/roadmap-deps-gen.test.js) (existing) preserve the separate automatic generation behavior.
- [x] Show the cited sentence, source, reason and match confidence in [Suggested dependencies](../../../src/components/roadmap/reader/ProposalLinks.jsx) (new). Choose a required or advisory link, add a reason and choose **Use in proposal** or **Reject suggestion**. To correct an endpoint, edit the sentence and review the new suggestion. Each decision saves one revision. Review controls are available only on the current revision with matching source evidence.
- [x] Store [per-link decisions](../../../lib/proposal-suggestions.js) (new) using the existing [G1 review binding](../../../lib/roadmap-reader/plan-contract.js). To review via the local API, send the unchanged `content`, `id`, `of`, `source`, a fresh `request` and one `review` with the server's suggestion `key`, `disposition` of `accepted` or `rejected`, `strength` of `hard` or `soft` and a `reason`. The server supplies decision identity and author. No client-supplied approval is accepted.
- [x] Keep a rejection while the wording and both owner records still match, including after a restart or restoration of the same wording. Changing either owner's reading can reopen review. Only accepted hard suggestions extend scope. Check for cycles across source dependencies, proposed features and required outputs. Keep the original source links and historical decisions separately inspectable.
- [x] Add one candidate while preserving all 36 declared links in each [synthetic display order](../COMP-V21-GRAPH/check-order.mjs) (existing). The isolated checks passed 53 distinct Node tests and three [reader journeys](../../../test/ui/planning-proposals.test.jsx) (existing). Local Chromium at 1300 and 390 pixels exercised keyboard review, reloading a rejection, an advisory decision and return to earlier revisions.

[Scope checks](../../../test/planning-proposals.test.js) (existing) exercise draft-only evidence. Filing validates a separate proposal delta. Active plan changes and accepting real deliverables remain separate work.

## Simulate saved waves

Choose **Simulate saved waves** on a saved revision, then **Compare saved waves against** to select an earlier reading. **Return to proposal** preserves both revisions. Edit a proposal and save a new revision to try another limit. This comparison uses no live capacity, recent attempts or reservations.

- [x] Save optional `items[].remainingMinutes` in the [proposal record](../../../lib/planning-proposals.js) (existing). Use a whole number from 0 to 5,256,000, matching the [feature contract](../../../contracts/feature-json.schema.json) (existing). An omitted or null estimate is unknown. The [source snapshot](../../../lib/proposal-scope.js) (existing) also retains the priority and shared repositories of existing work. Earlier revisions remain readable and carry a warning about missing placement inputs.
- [x] Check the revision digest on read, recovery, comparison, restore and edit. Keep historical content after a source change. The digest covers saved work, source facts and author. The store stamps the display time separately. A verified draft gives no filing authority.
- [x] Use the [saved forecast](../../../src/components/roadmap/reader/proposalForecast.js) (new) to place new work, the target, every required output consumer and accepted hard dependencies through the [wave scheduler](../COMP-V21-WAVES/plan.md#saved-proposals). Preserve owner identity, held branches and ties. Advisory, rejected and unreviewed suggestions do not introduce dependencies.
- [x] Show dated source revisions, wait reasons, moved items, producer names and acceptance checks in the [comparison](../../../src/components/roadmap/reader/ProposalForecast.jsx) (new). Preserve the address on Back, Forward and reload. Verify [saved evidence](../../../test/proposal-forecast.test.js) (new) and [reader behavior](../../../test/ui/planning-proposals.test.jsx) (existing) with disposable projects.
- [x] When a [project switch](../../../src/components/roadmap/reader/RoadmapRoom.jsx) (existing) leaves a forecast in history, preserve the proposal ID, selected revision, comparison and forecast mode until the reader chooses the original project or dismisses the link. Check [two disposable projects](../../../e2e/planning-navigation.spec.js) (new) with identical feature codes and no selected roadmap item.

Independent deliverable checks, installed acceptance and [integrated approvals](../COMP-V21-REPLAN/plan.md) remain open.


## File in backlog

A saved revision is a proposal. **Review changes** shows each writing project's new work, effort, added links and required outputs. **File** confirms just those changes for that project. The host identifies the person and the writable project. No launch, active commitment, work assignment or output acceptance follows from filing.

- [x] Exercise [the service](../../../lib/roadmap-proposal.js) and [project ordering](../../../lib/proposal-delta.js) (new) through [roadmap commands](../../../lib/roadmap-service.js) and [the batch writer](../../../lib/roadmap-bulk.js) (existing). Match the latest verified proposal and target. Require an accepted suggestion before adding its link. Keep unreviewed and rejected suggestions out. Refuse held or active consumers, altered sources, conflicting strengths and project cycles. File new producers first.
- [x] Review the [backlog panel](../../../src/components/roadmap/reader/ProposalFiling.jsx) (new) on [a saved revision](../../../src/components/roadmap/reader/ProposalReview.jsx) (existing). Test changing scope, declining to file, inspecting History, reopening, losing the reply and checking the receipt. See the [reader journey](../../../test/ui/planning-proposals.test.jsx) (existing) and [two-project browser check](../../../e2e/proposal-filing.spec.js) (new).
- [x] Verify [receipt projection](../../../lib/proposal-receipts.js) (new) on the [existing desktop route](../../../server/planning-proposals.js). A reload reads the existing [journal](../../../lib/roadmap-journal.js) (existing). A write interrupted between records stays unconfirmed. Read-only lookup never settles it. Reapplying the exact approved command still checks the original approval. Separate recovery checks current write permission and can only settle the interrupted filing. A third value stops recovery.
- [x] Exercise [recovery](../../../lib/filing-recovery.js) (new) in the [roadmap](../../../src/components/roadmap/reader/FilingRecovery.jsx) (new) and through the [CLI service](../../../lib/roadmap-durability.js) (existing). Verify [recovery after a move or missing draft](../../../test/proposal-recovery.test.js) (new), changed access, conflicting images, a stale recovery request, the original receipt and the Git checkpoint.
- [x] Detect a changed roadmap before reviewing a second project and prepare only [the remaining work](../../../test/proposal-continuation.test.js) (new) on request. Test same-code projects, retained prerequisites and checks, cancellation, a separately saved revision and a fresh approval in the [packaged app](../../../e2e/proposal-filing.spec.js) (existing).
- [x] Confirm one receipt per owner despite duplicate sends. Validate [the proposal checks](../../../test/proposal-filing.test.js), [HTTP, CLI and MCP](../../../test/proposal-filing-interfaces.test.js) and [a Git-owned project and clone](../../../test/proposal-filing-git.test.js) (new). Corrupt receipts must leave the draft readable. Check the filing contract and runtime files inside a locally packed archive.
- [ ] Independently review the integration and verify the installed application. Confirm that approved backlog records survive reopening and that no work starts.

### Service and storage

Pass one [command](filing-contract.json) (new) to `POST /api/roadmap/preview`, `compose roadmap preview` on standard input, or `roadmap_preview`. Use `operation=file-proposal`, the current `workspace`, writing `project`, target work code in `code`, a unique `request`, `reason`, exact saved `revision` and `values.proposal` set to the saved proposal ID. The target project may differ from the writing project. The revision binds its full identity. Review the server-derived changes. Apply only that command plus the returned `digest` through the corresponding apply operation. One apply can add new features and extend links on existing unstarted consumers. The shared project policy is checked again at application.

`GET /api/research/proposals/:id?revision=…` returns `filing` with projects, pending project IDs and checked receipts where available. A hold explains when progress cannot be established. A listed owner without a receipt still needs approval. The same request and digest return the same durable change. If another write altered the evidence, keep all existing receipts and review the outstanding changes against a fresh source. A joined portfolio cannot write into its child workspaces.

### Interrupted filing

If the reader returns `FILING_INTERRUPTED`, use **Recover filing** on the roadmap or run `compose roadmap durability recover` in the workspace. The desktop sends only the reader's `workspace`, `project` and `checksum` to `POST /api/roadmap/recover-filing`. Both paths check the current host binding, permission and affected records under the writer lock. A move requires binding the new location to the same workspace and project. The private draft and the earlier reviewer's current availability are unnecessary.

If every replacement is in place, recovery keeps the original numbered receipt. Otherwise recovery returns that filing's exact changes to their previous state. An independent edit stops recovery before any replacement. Earlier project receipts stay intact. After a lost reply, reload the roadmap and inspect History. An unfinished project needs another preview and approval.

### Continue a partial proposal

After one project files, any intervening edit to the roadmap can invalidate the remaining review. The next reading checks the original records and receipt sequence. The page checks again when you return from another window. Preview and approval each check again for changes since that reading.

Choose **Continue with remaining work** to open an editable draft on the current source. Remove filed features from the list of proposed additions and keep their qualified references as prerequisites. Compose prepares these changes for you and retains output checks for remaining consumers. Check the target and dependencies, then **Save revision**. You can also discard the edits. Earlier approvals remain on their original revisions. Review and file each outstanding project separately.

A numbered journal receipt identifies the reviewed revision, changed records, request and target. Private checks stay in the saved proposal. The journal stores a digest of those checks. Git-managed projects checkpoint the records and numbered receipt together. A private draft is not reconstructed from a Git receipt. Review [backup and recovery](../../../README.md) separately. Use the existing active-plan and start controls when ready.
