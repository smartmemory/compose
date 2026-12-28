# From idea to delivery

An idea can stay in Ideabox. Promotion creates one feature with an origin link and records the target on the idea. Open it in **Roadmap → Work → Planning → Backlog**. Choose **Active plan**, give a reason, preview and confirm. The decision is reversible through the same journal. The map still includes prerequisites outside the filter.

Selection is separate from progress. An open record with no explicit selection belongs to the backlog. A legacy PLANNED value means unstarted. Running work remains visible in Monitoring even if nobody has selected it for the current plan. The enrolled writer requires an earlier selection to change PLANNED to IN_PROGRESS. Recording a selection never launches work. Filing, job admission, review, landing and subsequent verification remain separate actions with their existing evidence and approvals. See [work views](work-views.md) and [activity](activity.md).

## Check an existing Ideabox

Use the [source check](../../../scripts/check-idea-source.mjs) before changing providers or capturing an idea in an upgraded workspace. Run it from Compose with the workspace root as the argument.

```sh
node scripts/check-idea-source.mjs /path/to/workspace --review
```

Add `--roadmap` to check explicit promotion claims against the current workspace. Without `--review`, the comparison reports counts and revisions. With both flags it also lists IDs, source lines and target outcomes. Keep both revisions and any membership revision with your decisions. Recheck when one changes. Review flags do not change the import guard's exit code.

**Check roadmap** in Ideas uses the [same comparison](../../../lib/fluid/idea-reconciliation.js). Review all IDs on shared lines. A matching code alone cannot establish a promotion. An explicit back link for one ID does not cover another. Missing means absent from this reading. Check the archive and the owning workspace before assuming a feature was lost. A combined parent cannot confirm a child link from its own copy.

For each missing or historical target, expand its archive entry. Check the cited Markdown line and the surrounding paragraph. **Archive mentions idea** means the entry mentions that exact ID. **Archive code match** means only the destination code matched in the portion checked. Neither establishes the promotion. Keep the archive revision with the source, membership and roadmap revisions. If the archive is unavailable, incomplete or has duplicate codes, leave the claim unresolved. No archive entry becomes an execution prerequisite through this check.

Run `node scripts/check-idea-source.mjs /path/to/private-copy --review --roundtrip` on a disposable workspace containing the prepared file at `docs/product/ideabox.md`. The check compares parsed fields by ID, group membership and metadata, serializes the generated Markdown again, then imports it into another empty local store. Exit 2 indicates refused input, including repeated promotion fields. Exit 3 indicates a difference. Inspect `roundtrip.differences` for IDs and field names. A changed field order may also trigger review. Exit 0 covers only the parsed records. Check other sections, preamble, original line identities, skipped claims, raw history, provider events and attachments separately.

For mixed dialects inventory every heading with its section, source line, original ID, body digest, group and status. Preserve joint promotion references in a separate ledger with one claim per ID. On a rehearsal copy only, give every side of a collision a temporary unused handle above the largest observed ID. Retain the original reference and handle mapping. Place complete entries under Ideas with H4 headings and their own H3 group context. Keep recorded statuses, check text between headings separately and preserve any closing history section verbatim outside the trial. Compare the prepared copy with the source ledger before treating a passing restore as meaningful. Temporary handles do not resolve ownership.

1. Keep the report private. It gives the source revision, counts and optional IDs with line numbers for repeated or joint headings. It imports a copy into a new local store, checks a second pass and removes the temporary store. Exit 2 means the readability guard stopped import. Other errors need investigation. A successful rehearsal says nothing about the state of a separate active provider.
2. Open **Ideas** or **Ideas** on mobile. An empty local store with a source file shows headings separately. Filter by section and compare repeated IDs across sections. The count refers to headings. Multiple headings may describe one idea, and a single heading can reference multiple ideas.
3. Preserve the original bytes, the provider records and events, open import manifest, preamble and related attachments together before remediation. Make a private working copy. For each repeated ID record the source revision, lines, intended distinct identities, prior links, proposed mapping and evidence. A matching number alone cannot establish a duplicate. Keep separate claims for joint promotions. Recheck decisions if the source revision changes.
4. Rehearse the corrected copy again. Compare titles, descriptions, grouping, priority, scores, discussions, killed reasons and promotion links against both the original source and the existing records. Retain unknowns. Require a verified restore and a reviewed mapping before replacing any live state. Do not run render as an import repair.
5. On interruption, stop edits and retain both copies and the manifest. If live recovery is required, restore the complete matched set in isolation and compare counts and identities before switching readers back. Never replay an old projection over shared records.

## Review the backlog

Open **Roadmap → Grooming** or **Work → Planning → Review backlog**. This view uses the same open work as Planning and excludes selections in the active plan. Choose a project if several are available. Select a group to narrow the counts or choose **Items** to work across groups. Search matches group names, titles, IDs and aliases.

Bar length compares group totals. Amber shows the flagged portion or, with a filter, the matching portion. An item with multiple flags counts once in the flagged total. Select a reason to filter, then select it again to clear that filter.

- **No priority** identifies missing priority values.
- **Possible duplicates** includes ambiguous roadmap IDs and matching backlog titles within a project. The title check ignores case, punctuation and spacing. Check the source and related records before deciding.
- **Check work class** compares the recorded class with a bug filing, BUG identifier or an explicit title prefix such as Fix, Docs or Review. Inspect the evidence before changing a class. A group name never determines it.
- **Check placement** covers unassigned records, missing parents and open items in parked groups. A group name does not determine whether an item is a bug.
- **Check completion** surfaces open IDs seen in the landed-work register at import and items with status notes. The register alone cannot establish closure.
- **Change 90+ days ago** uses the newest dated change found in the feature log, Compose events and first page of Git history for this snapshot. Coverage can be partial. Missing dates never count as old. Inspect **History** before acting.

Select an item to see why it was flagged, trace its dependencies or open **Plan work**. Back returns to the filtered view. Reviewing flags leaves the backlog unchanged.

## Plan a selection

Check a whole group to include all of its backlog items, even those hidden by filters. Choose **Plan selection** to trace prerequisites or **Promote groups** to review a move into the active plan within one writable project. Group selection uses the reviewed revision. Reselect after a revision change. The 100-item limit applies to individual picks. The 2 MiB journal limit still applies to every batch, including whole groups.

Choose [Preview waves](work-views.md#review-a-wave) to compare the plan with available resources. A proposed wave never starts a job.

Open **Grooming → Items** or a group. Check up to 100 items across pages and choose **Plan selection**. You can include multiple projects and read-only items. The address keeps the selected IDs and filters. Reload uses the current roadmap, so a completed or unavailable selection can drop out of the open count.

- **Planning board** groups selected items by stage. A jump from stage 1 to stage 4 means the intermediate steps are outside the selection. Choose **Explore parallel paths** to see those inputs. The same action respects **Active plan** and **Backlog**.
- **Parallel starts** lists the first steps with no unfinished prerequisites, including inputs from other projects. A single starting point appears as **First step**. Check capacity, approvals and other execution constraints before starting work.
- **Execution order** includes the unblocked branches and their prerequisites. A dashed card falls outside the selection. Arrows point to prerequisites. **Critical only** highlights every longest chain by unfinished steps. Duration and available seats are separate questions.
- Open **Blocked** or **Needs review** to investigate excluded work. Select a card for its direct prerequisites and what it unlocks. **Set as target** isolates that item's paths. **All selected paths** restores the wider view.

Planning leaves the roadmap unchanged. Use **Back to grooming** to revise your selection. To commit it, use **Bulk edit** in one writable project and preview the move to **Active plan** before approval.

## Bulk editing

1. Open **Bulk edit** or a group in **Grooming**. Select individual rows or use **Select page**. You can select up to 100 items across pages of the same writable project. Changing a filter or switching groups clears the selection.
2. Choose **Bulk edit** and enter a reason. Set a priority or work class, add work to the active plan, or park unstarted items. Features can share a parent initiative. This preserves their IDs, links and history. Changing a parent does not change the imported program group.
3. Choose **Preview changes**. Inspect each changed field and the separate list of unchanged items. **Cancel** discards the proposal. **Approve changes** saves the batch without starting work. If the roadmap changed, reload and review again.
4. To reverse a batch, select its change number in Grooming, choose **Undo bulk edit**, then **Preview undo** and **Approve undo**. The server refuses the entire reversal if any affected item changed since the edit. Undo records a new change and preserves the original receipt.

For duplicates, select two or more unstarted backlog records at the same level in one project. Use **Merge duplicates** and choose which ID to keep. Review inherited links, repositories, build requirements, redirected children and dependent records. The other IDs retain their history as superseded records. Cross-project redirects, assigned duplicates, changes to active consumers and invalid dependency graphs require separate review. A single undo restores the original records together.

The existing preview and apply routes accept `bulk-edit` and `bulk-undo`. Approval binds the project, request, actor, reason, roadmap state and exact changes. Each batch has a single journal receipt and, with Git durability enabled, one local commit. The journal limit is 2 MiB including the original and new records. Split a selection if the preview exceeds this limit. After a lost response, retry the same request. On recovery a fully installed batch is recorded once and a partial batch is rolled back. Recovery stops on unexpected file contents. See [durability](../COMP-ROOM-ROADMAP/durability.md) for Git recovery.

## Enroll a project locally

1. Confirm the product root and project boundaries. This import handles one project rooted at the workspace. Keep a private copy of the source records, plans, archive, narrative and links with file hashes.
2. Capture the legacy workspace through the roadmap reader. Review the exact source revision, aliases and disputed edges using the [import model](../COMP-ROOM-ROADMAP/model.md). Give every candidate task its original fields plus a decision and an observed list of exact feature IDs. Only a verified decision with one unit and one matching target is an assignment. Preserve uncertain matches as candidates. Preserve lifecycle states, documenting conflicts in statuses with before, after and reason. Keep evidence of landed work separate from closure.
3. Run `node scripts/roadmap-enroll.mjs preview ROOT REVIEW.json`. The private review contains decisions, work, statuses and optional landed IDs. Check the item, archive, dependency and assignment counts against the sources. Rehearse on a private copy before applying. Reject unresolved holds and unexpected changes.
4. Run `node scripts/roadmap-enroll.mjs apply ROOT REVIEW.json DIGEST` with the reviewed digest. The pointer in .compose/roadmap-portfolio.json activates the checked records together. Repeating that digest recovers checkpoints. Read back the same features and links, verify original documents and preserve the receipt. Source edits after the import require reconciliation. The reader flags narrative drift. Check original feature files against the backup separately.
5. Configure local permissions outside the project. Set COMPOSE_ROADMAP_POLICY or use an owner-only file at ~/.compose/roadmap-authorities/HASH.json where HASH is the roadmap journal hash of the physical root string. Bind root, workspace, actor and projects keyed by project ID, each with records equal to the workspace-relative records directory. HTTP requires the matching workspace and sensitive token. MCP get_roadmap supports commitment filters active and backlog. Both writers share preview, digest, apply and receipts.
6. With no changes or outstanding journal entries, `node scripts/roadmap-enroll.mjs rollback ROOT DIGEST` removes the pointer and preserves the private evidence. After edits use journal undo or reconcile changes first. Never overwrite new work with a historical copy.

## Monitor attempts

The optional activity object in the host binding or COMPOSE_ACTIVITY_SOURCES pins absolute root, units, flows, claims, cadence and replay paths. The ops producer adds scope for explicitly attributed launches. The optional private replay index comes from running the ops compose_observation.py script with the workspace and a new output file. Sources and old events stay untouched. Missing or contradictory evidence stays unverified.

Use the reader cut for /api/roadmap/reader/activity, /api/units/:id/activity or /api/builds/activity with a job query. The latter two filter attempts and retain shared coverage information. A wave needs the corresponding claim and Stratum step. Gate retries have their own number within a workflow attempt. Cadence reports account readings and their age. Seat availability, delivery and successful verification each require separate evidence.

## Version control and recovery

Commit the active `.compose/roadmap-portfolio.json` and, in its selected `.compose/roadmaps/<digest>/`, the files `records/<code>/feature.json`, `catalog.json`, `receipt.json`, `aliases.json` and `manifest.json`. Keep the private import evidence, operational replay, host policy, writer locks and local journal out of Git. Use a narrow ignore exception for the selected directory. Commit new or changed records with the work they describe. Compose does not push work or commit unrelated changes. A clean checkout uses the tracked catalog for archive membership and grouping. Old source excerpts and local events require the private evidence backup. Provision write access independently on each host.

The standing `compose roadmap file` and `compose roadmap set-status` commands use the same validation and receipts as the API. The original `--roadmap` and `--features` pair selects the enrolled workspace. With `--dry-run` they only preview. Filing metadata and body text travel with the new record. Add reverse links on the dependent work. Lifecycle approvals and the active-plan prerequisite still apply.

`compose roadmap complete <CODE> --commit <repository>=<sha> --owner-said "<quote>"` records a historical completion through the same `complete` operation. It needs a `completion` block in the project's host binding (`projects.<id>.completion`): `approve: true` and `repositories` mapping each repository ID to its absolute `path` and exact `origin` URL. The command fetches origin/main and expands short SHAs. Each commit must be on origin/main and change files, and one commit per repository must name the feature or its alias. The quote and `--by` are stored in the completion notes and receipt. `set-status ... COMPLETE` refers to this command. The old Markdown and legacy feature files are frozen import sources. Older consumers must use the canonical reader for current state.

When a single enrolled project has a different work-control identity, set `roadmapProject` on its work policy to the exact enrolled ID. The work ID, project key and receipts remain intact. Both bindings must belong to the same physical project root.

After an interrupted enrollment edit, reads and previews stop without modifying the journal. Run `compose roadmap durability recover` from the enrolled workspace or resume the original write. Recovery takes the writer lock. Exact after bytes finish the receipt. Exact before bytes discard the uninstalled intent. If the record differs from both, preserve the journal and investigate before editing. Undo reverses only the latest edit on a record. An undo cannot itself be undone. Use a new reviewed edit for further changes.

For an untouched import, run `node scripts/roadmap-enroll.mjs refresh ROOT REVIEW OLD_DIGEST`, inspect the result, then append the approved new digest to apply. A changed record or a nonempty journal blocks refresh. Rebind the host and regenerate the scope-specific activity replay after switching. Verify the checkout with the private evidence withheld. Preserve earlier versions until the replacement passes read-back.

### Restore dispatch protections

Use `compose roadmap durability backup /private/path/to/new-copy` from the enrolled root. Keep the private directory with the matching Git revision and journal head. Version 2 includes the launch claims and outcomes under `.compose/data/roadmap-starts/`. Keep them private. A backup excludes host permissions, credentials, queue files, locks and live engine state.

Restore into an isolated checkout of that revision with `compose roadmap durability restore /private/path/to/new-copy`. Verify the journal, work events, claim count and the independently recorded job identities before enabling starts. Repeat the restore. The second pass should install zero files. A version 1 backup reports `launchClaims: null` because it cannot establish dispatch history. Version 1 restores and failed validation leave a persistent hold on dispatch and new backups. Check `launchHold` in `compose roadmap durability status`. Recover the original ledger, compare it with the executor, then restore a matching verified version 2 backup from the original workspace to clear the hold. If history cannot be recovered, keep starts disabled. Never treat an absent record as proof that a job did not run.

If an installation stops between files, rerun it from the same backup. The pending marker prevents new claims during an incomplete ledger restore. Preserve any conflicting file for investigation. Restored pending and accepted receipts still block another start. A refusal permits a new approval. Restoration launches nothing.

## Verify current execution assignments

Run `node scripts/check-roadmap-assignments.mjs ROOT [QUEUE_FILE]` against an enrolled main workspace. The [check](../../../scripts/check-roadmap-assignments.mjs) compares the execution lookup with current assignments before adding any live handoffs or queue declarations. It prints aggregate counts only. Repeated queue IDs count as repeated observations. Feature lists and roadmap IDs use the same parser and ambiguity checks as execution. An unmatched declaration calls for review and never modifies a record.

The enrollment archive preserves both accepted and held matches. A task verified at import cannot reinstate a subsequently removed assignment. Native tasks on a standalone roadmap retain their links. Live declarations and work handoffs remain separate sources. Multiple current owners still block automatic selection. A feature link alone cannot approve or start a job.
