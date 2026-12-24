# From idea to roadmap and back

[Feature](feature.json) · [Plan](plan.md) · [Acceptance](../COMP-ROOM-ACCEPTANCE/readiness.md#idea-promotion-and-return) · [Roadmap](../../../ROADMAP.md)

## What changes when I promote an idea?

The idea keeps its source, tags and discussion. The priority board and triage open the same review. Before confirming, check the workspace, project when present, code and title. A new record starts in the backlog. The outline is for reference. Promotion neither schedules a build nor grants approval. On a standalone roadmap, a link to an existing record leaves that record unchanged. In an enrolled project, a conflicting code stops the review.

Canceling the dialog returns to the same idea. In triage, only a confirmed promotion advances the queue. On a narrow screen, priority buttons and horizontal scrolling reach all four columns. Selecting an idea uses the available width. Close returns to the board.

## Which roadmap owns it?

One workspace owns the idea. The [promotion service](../../../lib/fluid/ideabox-ops.js) checks membership and the [roadmap service](../../../lib/roadmap-service.js) validates the enrolled project. The membership declaration must reserve each integration item for its owner. A child reference cannot be promoted over. A combined map keeps the source handle with its owner. An idea in another workspace must be opened there.

The [HTTP routes](../../../server/ideabox-routes.js) expose a preview at `POST /api/ideabox/ideas/:id/promote/preview`. The desktop sends the returned digest with its confirmation to `POST /api/ideabox/ideas/:id/promote`. A changed source, destination or approval scope requires review again. Older direct callers retain the existing command. An enrolled write uses a stable request per idea so a failed follow-up can resume against the same feature.

## Following the link

The record carries `promotedFrom` and the idea carries a typed `promoted_to` link. The [reader](../../../src/components/roadmap/reader/Feature.jsx) opens the original idea by workspace and handle. The reverse path uses the receipt's project and exact code to reopen Records even after the feature leaves backlog. A missing portfolio receipt leaves the code visible without guessing its project. Older status text is a fallback for legacy ideas.

Separate writes can still leave an incomplete link. After an interrupted submission, reload both records and review the same destination. Preserve the journal and recover a pending roadmap operation before retrying. The [remaining checks](plan.md#implementation-and-remaining-checks) track interruption recovery and independent provider verification.

## An empty local store can have a source

The [source review](../../../src/components/shared/IdeaSourceReview.jsx) lists the parser's own declarations by heading, section and line. It is separate from editable records. Do not count it in the funnel, make it a planning input or mix it with a populated or shared provider. The [rehearsal](../COMP-ROOM-ACCEPTANCE/enrollment.md#check-an-existing-ideabox) uses a temporary store. A readability refusal keeps the original file intact.

## Source evidence

Use the [fluid record contract](../../../contracts/fluid-record.schema.json) for the stored priority. A source label outside P0, P1 and P2 remains visible beside an unassigned rank. Preserve it until an explicit triage decision. Keep status wording separate from lifecycle decisions. An imported kill can lack a date. Native kill events still require a timestamp. Preserve a killed item's prior cluster so restoration returns it to the same group.

The [import check](../COMP-ROOM-ACCEPTANCE/enrollment.md#check-an-existing-ideabox) distinguishes an actual group named Unclustered from the generated heading for items without a group. It refuses multiple explicit promotion fields before writes. The source comparison remains read-only.

## Review and discussion

The [review schema](../../../lib/fluid/idea-review-schema.js) is shared by HTTP, CLI editing and MCP. The [service](../../../lib/fluid/idea-review.js) checks the workspace, action and allowed fields. Read a saved record before editing. Send its revision with the patch. The [provider operation](../../../lib/fluid/idea-revision.js) compares the normalized record under its writer lock, including discussion and source links. A stale revision returns a conflict. Review the current record before resubmitting.

The HTTP routes remain `PATCH /api/ideabox/ideas/:id` with workspace, revision and the changed fields at the top level, and `POST /api/ideabox/ideas/:id/discuss` with workspace, author, text and requestKey. Direct clients that omit both workspace and the concurrency fields retain legacy behavior. Use the [CLI commands](../../../README.md) or MCP actions read, edit and discuss. The comment key is scoped to the original idea in its workspace. Matching text and author recover the recorded submission. Use a new key to post the same words intentionally. The key travels with the [canonical trail](../../../contracts/fluid-record.schema.json). Markdown alone cannot restore retry identity. [Plan and checks](plan.md#review-and-discussion)

## Questions and proposals

A discussion belongs to one idea or one work item and to the version of it that was open when it was started. It is a [work record](../../../contracts/records.schema.json) of kind `discussion` in `records.json`, written by `server/discussions.js` over `lib/discussion.js` ([contract](discussion-contract.json)). Its entries are appended, never edited: messages, proposals with their alternatives, a note that a message arrived, the ending with its reason, and a note that an accepted change was made. The comments of an idea stay where they are and are not copied here.

- **It changes nothing else.** Accepting a proposal leaves the idea, the item, its status and its gates as they were. The change is made the ordinary way. Afterwards the discussion takes a note with the version after it, and refuses the note while nothing has changed.
- **The version** is the one a question carries (`server/work-version.js`) plus a hash of the idea record without its comments, or of the title, description and other fields a person edits on an item. The page sends back the `mark` of the version it showed. Starting, proposing and accepting are refused when the record has changed. Replying, answering and setting aside stay possible.
- **Delivery.** Compose sends a message to nobody. Whether it arrived is unknown until somebody notes it, and a reply is not taken as that note.
- **Sending again** with the same mark keeps one of each. The same mark with other words is refused.
- **Where.** On an idea and on an item of the open project, on the desktop page. The route is not mounted for a remote client. `node lib/records-cli.js list --kind discussion` reads them. A record without a version or entries shows its text, and the rest as unknown.

## Mobile promotion

Swiping right and selecting **Promote** both open the [same dialog](../../../src/components/shared/IdeaPromotion.jsx). A canceled pointer gesture has no effect. Cancel dismisses the review and returns to the list. The [request helper](../../../src/components/shared/ideaPromotionRequests.js) requires the reviewed feature code and digest before submitting. Verify the workspace shown by the preview against the one that opened the idea. From the phone receipt, open the full roadmap with the qualified feature identity. [Acceptance evidence](../COMP-ROOM-ACCEPTANCE/readiness.md#mobile-promotion)

## Capture recovery

[Capture](plan.md#capture-recovery) belongs to one workspace even when it contributes to a combined roadmap. The [submission service](../../../lib/fluid/idea-submission.js) accepts `workspace`, `requestKey`, `title` and optional `description`, `source`, `cluster`, `tags`, `author` and `uncertainty`. The key must start with a letter or digit and contain 8 to 128 ASCII letters, digits, periods, underscores or hyphens. Use the original values for a retry. The author is attribution supplied by the caller.

Both providers check the [original capture](../../../lib/fluid/idea-capture.js) under their writer lock before resolving a group. The original payload digest stays in record provenance. A match returns the current idea with `replayed: true`. A changed intent conflicts. The receipt lasts as long as the record and its provenance. A Markdown export alone cannot restore it. Unkeyed legacy clients have no retry guarantee.

The [shared form](../../../src/components/shared/IdeaCapture.jsx) stores only a submitted, unconfirmed intent per workspace in this tab. It never resends on page load. Keep fields locked until confirmation, a validation refusal or explicit local discard.

## Matrix and analytics

The [matrix](../../../src/components/vision/IdeaboxMatrixView.jsx) and [Analytics](../../../src/components/vision/IdeaboxAnalytics.jsx) share [score and group rules](../../../src/components/vision/ideaMetrics.js). A placement requires both an impact and an effort on the displayed scales. The selected group limits the matrix. Workspace status counts include killed records and use one current status per idea. Group bars compare size against the largest group. Promotion shares use each group's own denominator. Source names stay complete. A recorded link still needs a destination check. [Plan](plan.md#matrix-and-analytics)

## Promotion destinations

[Analytics](../../../src/components/vision/IdeaDestinations.jsx) compares the promoted subset with a workspace-bound `GET /api/roadmap/reader` on request. Use the project from the promotion receipt for a portfolio. Compare the stored target through the [shared index](../../../lib/fluid/idea-reconciliation.js) with [ownership holds](../../../lib/roadmap-reader/membership.js) intact. A code match without a reverse link can be inspected but still needs review. A conflicting source, disputed record or child reference cannot establish a destination. Changing the workspace or promoted cohort clears the check. Recheck after a membership or roadmap change. [Acceptance](../COMP-ROOM-ACCEPTANCE/idea-comparison.md#promotion-destinations)

## Finding ideas

[Search](../../../src/components/shared/ideaSearch.js) matches case-insensitive text within one field or one comment on a loaded idea. A card names the matching field when the title alone cannot explain the result. Desktop and phone keep priority independent of search. Status filters on the board and matrix share the [Analytics categories](../../../src/components/vision/ideaMetrics.js). Unrecognized labels remain in detail under their original spelling. The board excludes killed ideas. Search on the phone is scoped to the current workspace. [Checks](plan.md#finding-ideas)

## Triage and restoration

The [review checkpoint](../../../src/components/vision/triageSession.js) holds the workspace, queued handles and revisions, related handles, decisions and any pending action in this tab. Titles and discussion come from the current workspace. Choose up to three other records by shared tag count divided by the larger tag count, strictly above one quarter. Retain source order on ties. A new review recalculates comparisons.

The [dialog](../../../src/components/vision/IdeaboxTriagePanel.jsx) records intent before a write and the decision on success. A saved intent alone proves nothing. Show the latest state and keep a separate review outcome after a missing reply. Skip does not change a record. Ending a review only clears the local checkpoint.

[HTTP](../../../server/ideabox-routes.js) accepts POST `/api/ideabox/ideas/:id/kill` with workspace, revision and reason, or POST `/api/ideabox/ideas/:id/resurrect` with workspace and revision. Use [review_idea](../../../lib/fluid/idea-review-schema.js) with the corresponding action and ID or the [CLI](../../../lib/ideabox-cli.js) with `--revision`. Old unversioned calls remain compatible and cannot detect an intervening edit. Both writers check the revision before a transition. Restoration returns the idea to NEW and moves the prior reason and dates into the [record](../../../contracts/fluid-record.schema.json). Missing imported dates stay unknown. [Test results](../COMP-ROOM-ACCEPTANCE/idea-triage.md)

## Setting an idea aside

POST `/api/ideabox/ideas/:id/set-aside` takes workspace, revision and a one-line reason. POST `/api/ideabox/ideas/:id/reopen` takes workspace and revision. Both answer with the idea. A missing workspace, revision or reason is a 400, a changed idea or another workspace a 409. `review_idea` has the same two actions and the [CLI](../../cli.md) has `set-aside` and `reopen`. There is no unversioned form over HTTP.

The [record](../../../contracts/fluid-record.schema.json) gets status `deferred` and `set_aside` with the date, the reason and the state to return to. Setting it aside again keeps the first reason. Reopening restores that state and moves the date and reason to `set_aside_history`. Killing a set-aside idea does the same. A set-aside idea is out of triage and has to be reopened before it can go to the backlog.

Older files say DEFERRED, PARKED or HOLD as free text. Those ideas are set aside too, with the original word, an unknown date and an unknown reason. The status filter therefore has one entry, Deferred. An idea in NEW with at least one comment counts as Discussing. Nothing is written for that.

## Duplicates and what an idea belongs to

POST `/api/ideabox/ideas/:id/duplicate` takes workspace, revision and `of`, the original idea. POST `/api/ideabox/ideas/:id/not-duplicate` takes workspace and revision. `review_idea` has the same two actions and the [CLI](../../cli.md) has `duplicate` and `not-duplicate`. The refusals are those of setting aside. The link is one `duplicate_of` entry on the duplicate. The original is not written: its answer lists `duplicates`, read from the links. An idea has one original, an original cannot itself be a duplicate, and status and priority of both stay as they are. The file shows `**Duplicate of:** IDEA-n`.

"Belongs to" is the existing `mapsTo` text, set with an ordinary edit. A word that names a module of a known project [opens that module](../../../src/components/vision/ideaLinks.js) on the project map (`lane=module:<name>`). A name used by several projects gives one link for each. Any other word is looked up as a feature code, and stays plain text when nothing has it.

## The ideas behind a number on the map

GET `/api/roadmap/map/ideas?block=<id>` reads `idea-clusters.json` beside the map's records: which group of ideas belongs to which block. A row's `ideas` is a count, or the list of its idea ids. The ideas themselves are always read from the [idea records](../../../lib/roadmap-idea-refs.js), never from that file. The answer keeps `block`, `count` and `clusters` and adds `workspace`. Each group has:

- `ideas`: the count, or `null` when the file holds none. One unknown group makes the block's `count` `null` too.
- `refs`: `{id, title, status}` for each idea found, killed and set-aside ones included.
- `unmatched`: `{id, reason}` for each listed id with no record.
- `reason`: why the group itself matched nothing, or that its count no longer fits. Absent when there is nothing to say.

A group without a list is found by its number or its whole name. A name of 90 characters or more may be the start of one group's name, because the file's builder reads a table that cuts names there. A missing `block` is a 400, a block with no row a 404. Reading converts and writes nothing.

## A question before an idea

A person can look into a question before there is an idea or a feature. The question is a record of kind `discussion` in the project's records store, about a subject of kind `question`. It holds evidence (a user observation from Learning, a project document or an own note) with what that evidence does not show, a finding, what is still open, a next test and links to ideas. Every edit adds an entry, so earlier words stay. Closing a question does not answer what is still open. Linking an idea writes nothing to the idea.

A document keeps how it read when it was attached. A later change is said beside it. A file that may hold keys is never a source.

Code: `lib/research-question.js`, `lib/research-record.js`, `server/research.js`. Shapes: [research contract](research-contract.json). The routes need the desktop token to write and are absent in remote mode.

## A planning draft

An idea can get a draft for the plan before anything is planned: title, expected outcome, rationale, alternatives, uncertainty, evidence with its limits and the check that shows whether it worked. It is a `discussion` record about a subject of kind `draft`, one open draft for each idea. Every save adds the whole draft as an entry. Saving, setting aside and reopening write nothing to the idea or the roadmap. A draft made for an earlier title or text of the idea has to be saved again before it is placed. A new score or comment does not outdate it.

Placing is one confirmation. The person picks what the work is required for and which open items have to come first, or leaves both empty. Finished work cannot be picked, and neither can a prerequisite that waits for the target itself. The choice is recorded first, then the item is made through the existing promotion with `promotedFrom`, then the target gets its dependency, then the draft is marked as placed. The same choice sent again continues where it stopped and makes no second item. A different choice is refused once the item exists. The draft keeps its question, so the item leads back to it through the idea.

Code: `lib/planning-draft.js`, `lib/planning-placement.js`, `server/research.js`.
