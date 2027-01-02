# Compose

### Structured AI dev pipeline: goal to shipped code, with gates that hold

#### *Your agent writes the code. Compose makes it prove it.*

> Describe what you want. Compose decomposes it, forces the design decisions before any code is written, hands each step to the right agent, and refuses to advance until that step proves it is done. What comes back is a feature folder with the design, the blueprint, the plan, the code, the tests, and the full review trail. Auditable end to end.

![Compose Cockpit Shell](Screenshot.png)

## The problem

An agent finishes, reports done, and the suite is green. Weeks later you find the feature. It exists, it has tests, and nothing calls it. The tests exercise a path that real data never enters.

Nobody lied. The agent did what it was asked, the tests assert what they assert, and no step in between ever had to prove the thing was wired to anything. That gap does not show up in a diff review. It shows up in production, or it never shows up at all, which is worse.

Compose sits above Claude Code, Codex, and Devin rather than in place of them. It decides what the next step is, hands it to whichever agent should do it, and will not advance until the step proves it finished.

## Who it's for

- **Solo builders and small teams** shipping more code each week than they can personally review, who need something other than trust to decide when a feature is really done
- **Tech leads reviewing agent output** who keep finding work that passes its own tests and is wired to nothing
- **Anyone running more than one agent** (Claude for implementation, Codex for review) who wants the same standard applied no matter which model did the work
- **Developers who lose the thread at a session boundary** and want the plan, the decisions, and the open questions to outlive the context window instead of living in chat scrollback
- **Maintainers whose roadmap has drifted from reality** and want status derived from what actually shipped rather than from what someone remembered to update
- **Teams who have to explain a decision months later**, what was chosen, what was rejected and why, and cannot reconstruct any of it from a diff

## Why Compose

| | Prompting the agent directly | A plan.md or TODO list | **Compose** |
| --- | --- | --- | --- |
| **Definition of done** | Whatever the agent says | A checkbox someone ticks | Postconditions checked before the step can pass |
| **Design decisions** | In the chat, then gone | Sometimes written down | Recorded artifacts, gated before any code |
| **Survives a session boundary** | No, only scrollback | The text, not the reasoning | Feature folder: design, blueprint, plan, review trail |
| **Review** | Whenever you remember | Manual | Enforced at every gate, and runnable on a different model than the one that wrote the code |
| **Catches wired-to-nothing code** | No | No | Implementation review keyed to wiring, not only to tests |
| **Roadmap status** | Manual | Manual, and it drifts | Generated from what actually shipped |
| **Recovery mid-build** | Start over | Re-read and guess | Resume from recorded state |

## How it holds the line

- **Gates everywhere.** Every phase transition (design, plan, ship) is approve, revise, or kill. Human or Codex review at any point.
- **Stratum-backed.** Pipelines are declarative `.stratum.yaml` specs with typed contracts, `ensure` postconditions, and retry/`on_fail` routing. Specs are editable.
- **Multi-agent.** Claude (via the Anthropic Agent SDK) Codex (via the OpenAI CLI), and Devin (via Stratum on macOS) plug in through a uniform connector interface. Reviews can run on a different model than implementation.

## Quickstart

### Prerequisites

- **Node.js 24 or newer** covers both programs (`node --version` to check). Compose itself asks for 22.15 or newer. `@smartmemory/stratum`, the engine it runs on, asks for 24 or newer, and on an older Node.js `npm` prints an "unsupported engine" warning for it.
- **git** (optional to start, needed for `compose hooks install` and for builds to commit their work: run `git init` in a new project first).
- **Claude Code** (`claude`) for the agent steps. The OpenAI `codex` CLI is only needed for Codex review steps, and a Devin-capable Stratum for Devin agents.
- Compose 2.1.1 installs Stratum 2.1.0 and its UI 2.0.0 and bundles the 2.0.0 Wiki and Cadence screens. Run `compose init` to register the installed engine's MCP entry point. See the [installation guide](docs/install.md) for details.

### Install

Pick one.

**From npm:**

```bash
npm install -g @smartmemory/compose
compose setup        # installs the bundled skills (alias: compose sync)
```

**From a clone** (for development):

```bash
git clone https://github.com/smartmemory/compose.git
cd compose
npm install
node bin/compose.js setup
mkdir -p ~/bin && ln -s "$(pwd)/bin/compose.js" ~/bin/compose   # optional: a bare `compose` command (needs ~/bin on your PATH)
```

The rest of this page writes `compose`. From a clone without the symlink, read it as `node /path/to/compose/bin/compose.js`.

### Start a project

```bash
mkdir my-project && cd my-project && git init
compose init                                      # writes .compose/, .mcp.json (compose and Stratum), ROADMAP.md, pipeline specs
compose feature AUTH-1 "JWT middleware with refresh tokens"
compose roadmap                                   # lists AUTH-1 as PLANNED
compose build AUTH-1                              # runs the lifecycle: this step calls a model
```

`compose new "what you want to build"` starts from a goal instead: it asks questions, researches, then writes the roadmap and feature folders.

For a small change, use `compose build AUTH-1 --quick`. The documentation step updates the changelog. Compose maintains the roadmap and feature records. When an older project still has the original instruction to edit both files, Compose corrects that sentence for the agent without rewriting the saved workflow. If the agent changes a project record anyway, delivery stops and keeps the change in the private copy for inspection.

At the end of a build, Compose prints each step's status, elapsed time, retries and recorded usage, plus totals for wall time, tokens and cost. Missing usage shows as `n/a`.

Check what you are running with `compose --version`, and diagnose a setup with `compose doctor` (missing optional skills are reported, not fatal).

The [approved Compose V2.1 design](docs/features/COMP-ROOM-ACCEPTANCE/v2.1.md) compares the suite with V2 and describes the intended experience. See [production readiness](docs/features/COMP-ROOM-ACCEPTANCE/readiness.md) for implementation evidence.

For a roadmap spanning several products, see [Products and projects](docs/features/COMP-ROOM-ROADMAP/model.md#products-and-projects). The optional workspace manifest selects canonical project records for the read-only map. Existing workspaces keep their current source until configured. [Controlled changes](docs/features/COMP-ROOM-ROADMAP/model.md#controlled-changes) require a separate host policy.

Use [Roadmap → Grooming](docs/features/COMP-ROOM-ACCEPTANCE/enrollment.md#review-the-backlog) to inspect groups and check possible duplicates, priorities, placement, completion evidence and older changes. Choose [Plan selection](docs/features/COMP-ROOM-ACCEPTANCE/enrollment.md#plan-a-selection) to see dependencies, critical paths and parallel starts across projects. Select items in a writable project to [preview, approve or undo a bulk edit](docs/features/COMP-ROOM-ACCEPTANCE/enrollment.md#bulk-editing).

Follow the [production readiness checklist](docs/features/COMP-ROOM-ACCEPTANCE/readiness.md) with `node scripts/compose-readiness.mjs`. Use [queue review](docs/features/COMP-ROOM-ACCEPTANCE/work-views.md#reconcile-queue-identities) to inspect repeated IDs before dispatch.

In Dependencies → Initiatives, [hold a reading](docs/features/COMP-ROOM-ACCEPTANCE/work-views.md#held-initiative-readings) to compare paths without a refresh changing the evidence. The link lasts up to one hour on the same server. Return to live to check capacity.

To save something for later, open **Research & ideas → New idea**, give it a title and select **Add idea**. Search by title or idea ID when you return. Open a match with Enter. Close the details with **Close idea**, Back or Escape to return to the same search. Escape in a text field leaves the editor open. Saving an idea does not place it on the roadmap.

If **Ideas** shows **Source review**, inspect the existing file before importing. [Rehearse on a temporary copy](docs/features/COMP-ROOM-ACCEPTANCE/enrollment.md#check-an-existing-ideabox) and compare repeated IDs across sections. Use **Check roadmap** to inspect each idea in a joint promotion, find conflicting statuses and follow a match to the feature. **Code match** only confirms the destination exists. **Links back** means the feature also names that idea. Check child work in the owning workspace. A blocked import keeps the source read-only.

In **Check roadmap**, choose **Archive mentions idea** or **Archive code match** and expand an archived target to see its status, file and line. A mention is a lead for review. The archive cannot add a feature to the active plan or clear a dependency.

**Source priority** preserves a label such as P3 or HIGH until you explicitly triage the idea. Editing the title leaves that label alone. For an existing file, run `node scripts/check-idea-source.mjs /path/to/workspace --roundtrip` to compare parsed fields and restore the generated Markdown in a second temporary store.

In **Ideas**, expand **Source, author and open questions** to record the context. If the save response gets lost, reopen the form in the same project and tab and choose **Retry save**. The browser keeps the submitted fields in session storage until confirmation or **Discard local draft**. Discarding a draft leaves any saved record intact. If tab storage is disabled, keep the form open.

For automation, use `compose ideabox add "Example" --request-key intake-001` in the owning workspace. Use a fresh key per idea. The [same request](docs/features/COMP-ROOM-IDEAS/design.md#capture-recovery) can also be retried through the API or the orchestrator's `capture_idea` tool.

Search **Ideas** on desktop or phone by title, ID, tag, source, author, question or comment. Cards identify matches in detail fields. On desktop, choose **Other** in the status filter for unrecognized labels.

Close **Triage** to pause, then choose **Resume triage** in the same tab. Review any uncertain save before choosing another action. **End review** lets you clear the queue while keeping saved changes. Restore a killed idea from **Graveyard**, then open **Restoration history** in detail.

Open an idea and choose **Set aside** to pause it with a reason. It leaves triage and stays under **Deferred** in the status filter. **Reopen idea** brings it back, and its detail keeps the earlier reason. An idea with a comment counts as **Discussing**.

Choose **This is a duplicate** to point an idea at the one that says the same. Both then link to each other, and **Not a duplicate** undoes it. **Choose a module** records what an idea belongs to, and the name opens that module on the project map.

Use **Ideas → Matrix** to compare impact and effort. Filter by group, page through unscored ideas or select a dot and choose **Edit score**. Open **Analytics** to see how many ideas in the current matrix have both scores. Workspace totals include killed ideas and stay the same when you filter by group. Choose **Check roadmap links** to see which features link back to their original ideas. Use **Check again** after changing roadmap membership. If a record changes, check the updated values before saving again. To recover a comment after losing the response, reopen the same idea in the same tab and choose **Retry**.

Use `compose ideabox show IDEA-1` to read the saved revision. Pass it to `compose ideabox edit IDEA-1 --revision "$REV" --fields '{"impact":"high","effort":"M"}'` or `compose ideabox pri IDEA-1 P1 --revision "$REV"`. For removal use `compose ideabox kill IDEA-1 "Duplicate" --revision "$REV"`. Read the new revision before `compose ideabox resurrect IDEA-1 --revision "$REV"`. For a comment, use `compose ideabox discuss IDEA-1 "Check the evidence" --request-key note-001`. The [review contract](docs/features/COMP-ROOM-IDEAS/design.md#review-and-discussion) covers HTTP and the orchestrator's `review_idea` tool.

In **Ideas**, choose **Add to backlog** or **Promote** during triage. On a phone, swipe right or open the idea and tap **Promote**. Review the workspace, project and feature code. You can cancel before confirmation. Creating a backlog item leaves execution off. Linking an existing feature keeps its status and plan. A change after preview requires another review. Open the feature and follow **From Ideabox** back to its source. For a child roadmap, inspect the idea in the owning workspace. See [idea promotion](docs/features/COMP-ROOM-IDEAS/plan.md).

In **Roadmap → Records**, search by ID or title and filter by group, status or type. Expand the children of a record to see its hierarchy. Follow **Trace dependencies** for build order. If you open a parent outside your filters, choose **Show in records** to change the search or use Back to keep your original results.

In **Dependencies → Initiatives**, choose a target to see every tied longest chain and what holds it up. Counts measure remaining steps. **Dependencies → Effort** shows the same prerequisites in Graph and List. Switching views brings the selected step into focus. Open an unordered step to inspect a cycle. An unavailable prerequisite keeps a roadmap target's remaining step count unknown until the record can be checked.

In **Graph → Dependencies**, choose a group and status. Dashed cards show direct neighbors outside the filter. Use the arrow keys to move between nodes and Enter to inspect one. Expand the link rows to follow either endpoint by name. Large networks start compact. **Layered** restores the directed layout, and **Fit** shows the whole network even on a phone. A → B means A depends on B.

From a filtered roadmap, **List** keeps the current selection. **Tracker list** opens the workspace tracker and its creation tools. On phones, open **Tools** first. Existing tracker links still open the tracker. [Navigation checks](docs/features/COMP-ROOM-ACCEPTANCE/reader-continuity.md) describe which selections travel with the address.

In the tracker, select an item and open **Files**. Choose a filename to open it in Wiki, or **Read here** for a Markdown preview up to 1 MiB. The folder comes from the workspace’s configured features path. If a document moved or changed, refresh the list and choose it again. Configured folders outside the workspace use the direct reader.

Use [combined roadmaps](docs/features/COMP-ROADMAP-COMPOSE/design.md) in Roadmap → Portfolio to inspect independent workspaces together. Choose **Show dependency map** for the combined graph. **Map this record** follows a single record across owners. Expand **Links across workspaces** to inspect each recorded pair. Unresolved links remain separate. Open a record to follow **Depends on** to a prerequisite or **Direct dependents** to the work that uses it. Select **+** beside open items, then **Review shortlist** to trace dependencies across owners or try a different parallel limit. Choices stay in this browser tab. See the [membership example](docs/features/COMP-ROADMAP-META/design.md).

To compare independent roadmaps without publishing a hierarchy, open each project on the same local server. In **Roadmap → Portfolio → Compare roadmaps**, choose the other workspaces and run the comparison. The link remembers workspace names. The shortlist stays in this tab. Reopen projects after a server restart.

To include a roadmap for planning without switching projects, start the local server with `COMPOSE_ROADMAP_SOURCES` set to a JSON array of absolute workspace directories, for example `["/work/compose","/work/cadence"]`. **Compare roadmaps** marks these sources **planning only**. Choose **Switch project** separately to use an owning workspace for readiness. If any configured directory is missing at startup, correct the list and restart. Portfolio comparisons and combined totals remain unavailable until then. Individual roadmaps stay available. See [local source setup](docs/features/COMP-ROADMAP-COMPOSE/design.md#local-planning-sources) for limits and removal.

In **Projects**, a connected queue shows the latest landing on your first visit. On later visits, expand the total to see what landed in this project. Switching browser tabs keeps the list open. Projects and Day remember separate visits, so checking one leaves the other’s count alone.

For more than 24 entries, search by title, unit or lane or page through the results. Select a unit to open its record. When the same ID refers to multiple records, compare their lanes and titles before looking them up. A failed reading offers **Retry** without advancing the visit time.

Compose reads the lists of filed units (`<lane>-units.json`) from one queues folder, named by `COMPOSE_PROCESS_QUEUES_DIR`. When a lane keeps its list somewhere else, name that file in the `.compose/compose.json` of the project the server starts on, with a path relative to the project: `"fleet": { "queues": { "docs": "../docs-site/units.json" } }`. `COMPOSE_PROCESS_EXTRA=docs=/work/docs-site/units.json` (several with commas) does the same from the environment and replaces the project setting, and an empty value turns the extra lists off. Most projects need neither. If a list you named is not there, Compose names it and the setting, and starts no unit until you correct or remove the entry, because the same unit could be in two lists. Restart Compose after a change.

When your operations records are in a folder of their own, name it once with `ops_root` in `.compose/compose.json`. When other sessions than `owner-chat` and `desk-chat` write the owner's decisions in the ledger, name them with `decisionWriters`. See [both settings](docs/configuration.md#ops_root-and-decisionwriters).

For a snapshot of an initiative, open **Dependencies → Initiatives → Hold reading → Review in Portfolio**. Include other open workspaces with **Compare roadmaps**. Expand a section to see matching records, holds and missing sources. Add individual items or the planning group to a private shortlist. **Back to Dependencies** returns to the held reading while it remains available.

In **Review shortlist**, choose the workspace to check. Switching projects is explicit. The readiness view rechecks the owning roadmap and shows the selected items with their prerequisites. Use the return button to reopen the combined selection. A changed owner or unavailable tab selection requires another review. Execution still requires the existing approval process.

Before grouping independent workspaces, run `node scripts/check-roadmap-combination.mjs <root> <other-root>` to compare dependency levels, blocked items and review holds. This read-only check reports counts. Inspect any differences before deciding which records a parent owns. Release holds and disputed statuses can intentionally make the combined plan stricter.

See [dispatch recovery](docs/features/COMP-ROOM-ACCEPTANCE/enrollment.md#restore-dispatch-protections) before restoring an enrolled roadmap or resuming launches on another machine.

In **Work → Readiness & waves**, expand [the first wave](docs/features/COMP-ROOM-ACCEPTANCE/work-views.md#shared-fleet-evidence) to compare work holds, conflicts and seat evidence from Cadence.

Use **Grooming** to review work classes, merge duplicates or promote whole groups. In [Work → Readiness & waves](docs/features/COMP-ROOM-ACCEPTANCE/work-views.md#review-a-wave), set a parallel limit, inspect bottlenecks and follow a wave into Monitoring. Control requires separate approval to launch each eligible unit. Learning shows the samples behind planning estimates.

[Promote ideas into Backlog and select the active plan](docs/features/COMP-ROOM-ACCEPTANCE/enrollment.md) before starting delivery.

Use the diagonal arrows in a visual’s toolbar for full screen. Escape or the inward arrows return to the same view. In embedded browsers, the visual can fill the available frame.

Open **Roadmap → Work** to [monitor a feature, explore parallel stages and inspect available controls](docs/features/COMP-ROOM-ACCEPTANCE/work-views.md). [Check current assignments](docs/features/COMP-ROOM-ACCEPTANCE/enrollment.md#verify-current-execution-assignments) separately from historical matches. Browsing and trying a scenario leave the plan unchanged. Work filing and review requests require a configured local project and role.

Open **Operations → Fleet** to see how much quota each seat has left over five hours and seven days. When Stratum reports **Detached Claude jobs**, those slots cover only that pool. To check a possible job, pick a seat under **Could another job start?** and adjust the two shares. The estimate shows what would remain. It cannot reserve a seat, start a job or confirm that a provider will accept it.

In **Fleet → Process**, inspect the flow diagram by keyboard or open its source rows. Use **Compare lanes** for paired stage times over matching UTC landing dates. Check the included counts and inspect either lane. Under **Time split per lane**, choose **Inspect** to see which observations contributed minutes and why others were excluded. See [delivery evidence](docs/features/COMP-ROOM-LEARNING/design.md) for the read-only reconciliation command.

If Wiki Graph fails to download, you can still use Search. **Reload Compose** reopens the Graph pane after reconnecting. If the workspace has Wiki disabled, the saved link stays open with a retry option. In other rooms **Retry panel** retries the failed panel. You can also switch rooms to continue working.

Under **Learning loop**, choose **Load lesson history**. When the last two guidance texts have comparable results, **Repeat failures** shows both windows beginning with the first offer of each text. The top row covers steps offered guidance and the second covers steps without an offer. Each count includes unknown outcomes. Select a count to inspect the individual steps. Matching wording, missing reports of use and differences between runs limit what you can conclude.

Use **Inspect run** on a source, result or comparison in Lesson history to read the latest Stratum attempt details. Escape returns to the comparison. **Open full run in Stratum** leaves Process. Within Stratum, returning from a run keeps your search and status filter.

Select **Save a baseline** to preserve the results for one workflow step during one guidance revision. Mark **Exclude** and enter the reason for any run that cannot be compared. The bars show recurrences among known results, with offered and unoffered runs counted separately. Unknown and excluded results remain visible. Open **Saved baselines** to inspect the original run or check whether the source has since changed. Saving does not edit guidance or start any work. [How comparisons are recorded](docs/features/COMP-V21-3/learning.md).

In the same reading, filter later results by run and step. You can also propose a text, decide on it, review it on its date and withdraw it. Use `compose lesson-history` or MCP `get_lesson_history` for [the same workspace snapshot](docs/features/COMP-ROOM-LEARNING/design.md#workspace-lesson-history). Requires Stratum with `learn evidence` support.

## What a code build uses

Commit the code you want a build to see first. Compose starts from the selected branch's committed revision in a private local clone. Staged changes, new files, other edits and your Git stash stay in the original project. The saved work description and selected design documents supply the build instructions.

Use **Batch build → Build all open features** to review the order and choose what to include. Unchecking a prerequisite leaves its dependents out. Expand the omitted count to see which ones. Select them again explicitly if you change your mind. A table without declared dependencies keeps its original order. You can inspect the full order in a terminal with `compose build --all --dry-run`.

Typing a search leaves your choices alone. **Select matches** replaces them with eligible matches across all pages. A matching feature that needs an unselected prerequisite stays out. Clear the search to add that prerequisite, then choose the feature. Use **Selected only** to check the final list.

If a start reply is lost, open **Past builds → Earlier starts** in the same tab. The first lookup can arrive before the original request. Compose keeps checking without resending it. Feature builds, Fix and GSD wait for the same code to clear. A pending **New** request blocks another **New** request. A pending batch blocks another batch. Check the project before choosing **Check request details → Stop checking this request**. That clears the reminder and allows another start without canceling the original. Starting again could run the work twice.

**Build all** rechecks each item against your confirmation before starting it. Mark a feature `PARKED` or `BLOCKED` in the generated roadmap before preview or while another item builds. Compose keeps the mark in its row, section or named heading when a build finishes or another feature is filed during the run. Removing a confirmed row or section also stops that item. Independent work can continue while the confirmed order and prerequisites still hold.

Once the batch has started, rewording a generated row or changing its label from `PLANNED` to `IN_PROGRESS` keeps the original instructions in effect. To change the work, edit the feature record, its plan or its prerequisites. Compose will hold the affected item for review. Rows without a record still require review for a wording change. Before the batch starts, the preview must match the roadmap.

The receipt identifies every skipped item and its reason, even after a lost reply. **Held only in the roadmap file** lists marks that differ from the feature record. A feature left out before confirmation does not count as a skipped build. Review these edits before any later regeneration or status change, especially after an interruption. A rewrite outside the run can replace them. To make a hold last, use the roadmap page or the command on the receipt. For example, `compose roadmap set-status EXAMPLE-1 PARKED` parks a planned feature.

Compose can add the first table before a preserved block or add a status to a feature’s phase heading during a run. Changes to the instructions in that block or the heading still require review.

A status command can lift its own hold. A different stop or a deletion made during the run stays in place. When two parts of the roadmap disagree, the preview and receipt name the location of the hold. Otherwise, the reason is simply “parked” or “blocked.” A finished row and record take precedence over an older section mark. [Build all checks](docs/features/COMP-V21-GRAPH/plan.md).

The build prints its folder and starting revision. A server already running in the project can still show the original code. Ports and databases may be shared. Check which copy a server is using before relying on a browser test.

Automatic merges require passing tests on the exact revision being delivered. A failure in one package still stops delivery when another package has no tests. Open **Settings → Phase Policies → Tests before merge** to check the command and its 120-second limit. If the test command is missing, runs zero tests or returns unreadable results, **Past builds** lets you retry or approve only the displayed revision without tests. A project with no tests can declare that once in Settings. Neither exception overrides a failed test, a timeout or a required check. [Merge checks and approvals](docs/private-builds.md#tests-before-merge)

If your computer lets only so many test runs go at once, name the command that hands out the slots. A build then takes a slot for its test steps and for the checks before a merge, and shows since when it waits. Without a slot no test runs and nothing is merged. [Test slots](docs/private-builds.md#test-slots)

Git can run commit and merge hooks in the private clone. Delivery skips the receiving project’s hooks and automatic maintenance. Review changes to the hook folder before running Git yourself. See [how to configure checks](docs/private-builds.md#git-and-hooks-in-a-build).

When delivery succeeds, Compose records the integrated revision and can remove the private clone. If delivery stops, open **Past builds** and choose **Review merge**. Compare the saved changes with the current destination before you confirm. **Discard** shows what the private copy holds before you delete it. If the copy changes, inspect it again. For the same check in a terminal, use [`compose builds inspect`](docs/private-builds.md#on-the-command-line).

## Fleet warnings and owner questions

Open a disk or context warning to see its Fleet source. Escape returns to the warning. Reading a question leaves it pending. Clearing an informational alert only changes the inbox. Answering a question does not grant a separate build or gate approval.

Send the question’s displayed `version` unchanged to `POST /api/fleet/owner-answer` alongside its ID and answer. After an ID has been reused, a request without a version is refused. The queue writer checks the version under its lock. An accepted reply includes the saved ID, version, answer and closure timestamp. On an unconfirmed response, refresh the queue before retrying. See [verification](docs/features/COMP-ROOM-ACCEPTANCE/verification.md#fleet-warnings-and-owner-questions-on-december-20).

## Understanding dispatch costs

Choose **Usage → Compose-dispatched**. The breakdown groups costs by ledger day, model, session, seat, build, step and attempt where recorded. Filter by day and model, then use **Compare seat quotas** to compare rolling allowances against the selected dispatch interval. Quota percentages cannot establish cost. A missing ledger means usage is unknown.

`GET /api/usage/stats` returns the ledger state, skipped line count and local time zone in `current.ledger`. The sum of priced `current.allocations` reconciles with the ledger total. Each group includes a dispatch count. Unpriced amounts are null. Dispatch producers can include explicit `session_id` and `seat_id` telemetry. Keep missing identifiers absent. See [usage checks](docs/features/COMP-ROOM-ACCEPTANCE/verification.md#dispatch-costs-on-december-20).

## Reading unit evidence

In Sessions, open Fleet and choose **Compare seat capacity**. Check the unit’s eligibility, the launch gates and the seat reading together. A remaining quota does not guarantee a free seat. Select a ready unit to open Cadence and choose **View brief and reports**. Compose checks the lane before showing the record. Back restores your Fleet selection. This uses Cadence UI `76974b6` or newer.

On the local API, read `GET /api/units/:id/record` before opening a brief, report or review. Send its listed `name` and `revision` on `GET /api/units/:id/file?name=…&revision=…`. A changed file returns 409. Refresh the listing and review the new revision before opening it. Access refusal (403), missing file (404) and binary file (415) are separate outcomes. Older clients can still request the current file by name alone.

The revision covers the complete file, including bytes beyond the preview limit. A matching review attempt requires recorded evidence for that project, unit, path and content. A file with no match is still readable as unit evidence.

## Commands

Every command in the dispatch, one line each (generated from `lib/cli-commands.js`, which a test keeps in step with `bin/compose.js`). `compose --help` prints the same list. Details are in [docs/cli.md](docs/cli.md).

**Getting started**

| Command | What it does |
|---|---|
| `compose init` | Initialize Compose in the current project |
| `compose setup` (also `sync`) | Install/sync global Compose skills |
| `compose install` | Legacy bootstrap, runs init + setup |
| `compose import` | Scan an existing project and generate a structured analysis |
| `compose doctor` | Check external skill dependencies |
| `compose preflight` | Cheap setup checks (engine, project checks), --gate wraps a test run |
| `compose update` (also `upgrade`) | Pull latest compose, reinstall deps, refresh global skill |

**Features & roadmap**

| Command | What it does |
|---|---|
| `compose new` | Kickoff a product (research, brainstorm, roadmap, scaffold) |
| `compose feature` | Add a single feature (folder, design seed, ROADMAP entry) |
| `compose roadmap` | Show roadmap status, generate/migrate/check ROADMAP.md |
| `compose triage` | Alias for `pipeline triage`: analyze a feature and recommend a build profile |
| `compose qa-scope` | Show affected routes from a feature's changed files |

**Build & implement**

| Command | What it does |
|---|---|
| `compose build` | Run a feature through the headless lifecycle (--preset fix\|plan for bugs and planning) |
| `compose fix` | Alias for `build --preset fix`: run a bug through the bug-fix lifecycle |
| `compose plan` | Alias for `build --preset plan`: plan work into a roadmap from a prompt |
| `compose gsd` | Alias for `pipeline gsd`: per-task dispatch from a blueprint + Boundary Map |
| `compose pipeline` | View and edit the build pipeline, runners: pipeline gsd \| experiment \| triage |
| `compose experiment` | Alias for `pipeline experiment`: run an A/B model experiment from a spec |

**Lifecycle, gates & review**

| Command | What it does |
|---|---|
| `compose gates` (also `gate`) | List and resolve pending gates |
| `compose loops` | Manage iteration loops for a feature |
| `compose guard` | Manage the canon guard and drift detection |
| `compose validate` | Validate feature/project artifacts against contracts |
| `compose record-completion` | Record a completion bound to a commit SHA (flips status to COMPLETE) |
| `compose verify` | Run the project's declared user flows (verify.flows), or --show what a completion proved |
| `compose lineage` | PROV-O artifact lineage: stamp \| stale \| show |
| `compose context` | Show the build decision log |

**Vision, ideas & tracking**

| Command | What it does |
|---|---|
| `compose items` | List vision items from local state (no server) |
| `compose ideabox` | Capture, review, and promote product ideas |
| `compose judgment` | Judgment records: trace a position's causal ancestry |
| `compose metrics` | Report dispatch, settlement, and triage metrics |
| `compose process` | Write the Process view pointer page (publish) |
| `compose tracker` | Tracker provider status and op-log sync |

**App, integrations & runtime**

| Command | What it does |
|---|---|
| `compose start` | Start the compose app (UI + API) for this project |
| `compose remote` | Manage remote access: pair, list, revoke, revoke-all, rotate-secret, status |
| `compose smartmemory` | Sync feature-events/journal/artifacts into SmartMemory |

**Maintenance & info**

| Command | What it does |
|---|---|
| `compose migrate-state` | Run pending feature.json state migrations |
| `compose migrate-anon` | Promote anonymous ROADMAP rows to typed features (interactive) |
| `compose hooks` | Manage Claude Code hooks (install \| uninstall \| status) |
| `compose version` (also `--version`, `-V`) | Print compose version, git SHA, and install root |


## 30-second example

```bash
compose new "REST API for managing team todo lists"
  -> questionnaire (interactive)
  -> research (claude) -> brainstorm (claude)
  -> [gate] approve / revise / kill
  -> roadmap (claude) -> [gate] -> scaffold (claude)
  -> done: feature folders + ROADMAP.md ready

compose build TODO-1
  -> design (claude) -> [gate]
  -> blueprint (claude) -> verification (claude)
  -> plan (claude) -> [gate]
  -> decompose + parallel execute (worktree isolation)
  -> claude review lenses + codex review + coverage sweep
  -> docs + ship -> [gate]
  -> done: feature implemented, reviewed, tested, documented
```

As the build reports changed files, the terminal shows the first ten distinct paths in sorted order. The build summary includes the total file count.

Starting from a fuzzy goal instead of a known feature? Use the planning lifecycle:

```bash
compose plan "a tool that summarizes my team's standups"
  -> frame + research + ideate (ideas go to the ideabox) -> [gate]
  -> converge + estimate -> writes build-ready feature.json + design.md -> [gate]
  -> handoff: each feature ready for `compose build <CODE>`
```

`compose build` then picks up a plan-authored feature and ratifies its design rather than rewriting it.

Bundled [team presets](docs/team-presets.md): `feature` (parallel implementation),
`research` (parallel exploration), `review` (parallel review), and `fable-astra`:

```bash
compose build FEAT-1 --team fable-astra
```

Fable plans independent tasks, Codex workers implement in isolated worktrees, and
a fresh read-only Astra reviewer checks the merged result after verification.
Fable then requests another implementation or repair wave, declares the work
blocked, or approves ship into one base-parent commit. Concurrency is 3, the
$150 cost ceiling is overridable with `--cost-ceiling-usd`. See the
[loop and limits](docs/pipelines.md#fable-astra-wave-loop).

Per-agent choices, such as `--implementer=devin::fast` or `--route-mode=off`, are covered in [Routing and Devin](docs/routing-and-devin.md).

### Browse the roadmap by group

Open Roadmap and choose **Map tools**. Search by ID or title and press Enter to reveal the containing group. Open a feature to read its plan. Back returns to the map. On narrow screens the details take the available width and Escape returns focus to the map.

For projects organized by feature folders, group bars count features marked complete. A group can have a name without a status. Missing task evidence stays unknown. In a portfolio the project ID distinguishes records that share a short code. A changed snapshot requires a reload before you can continue paging.

### Read a roadmap from the command line

Run `compose roadmap map` in a project for a summary. Use `--workspace <id>` when several projects are visible, `--block <id>` to inspect a group, or `--feature <id>` for tasks. Add `--json` for structured output. The MCP tool `roadmap_map` uses the bound workspace. Both read transferred records through the same map projection as the cockpit. Compare the workspace and revision across reads. Each independent capture has its own cut. For large results, set a limit and pass the returned `next_offset` and `scope.revision` to the next request as `--offset` and `--revision` (MCP `offset` and `revision`). Stop when `next_offset` is null.

For offline inspection, pass `--records <file>` or the MCP `records` argument. A project configured with only a records file continues to use it. Only offline records return a reusable `records_file`. Workspace reads identify their source in `scope.source`. A null task count means evidence is unavailable.

### Preview and approve a roadmap edit

In the bound workspace root, pipe a single JSON command to `compose roadmap preview`. The host must already allow edits for the project. For example, replace the placeholders with the actual IDs, revision and a unique request. Read the current record first. An edit replaces the entire [planning factors](docs/features/COMP-ROOM-ACCEPTANCE/work-views.md#planning-factors) object.

```json
{
  "workspace": "example", "project": "app", "code": "SHIP-1",
  "operation": "edit", "request": "plan-20261220-001",
  "revision": "<current revision>", "reason": "Account for the release check",
  "values": { "planningFactors": { "version": 1, "remainingMinutes": 45, "risk": "medium" } }
}
```

Review the returned before and after values. Only after approval, add the returned `digest` to the original command and pipe it to `compose roadmap apply`. Retry an uncertain result using the identical command and digest. The UI, HTTP and MCP clients share the same validation and receipt. Editing the plan never starts work.

**Reviewing a change to an existing plan.** On a bound portfolio, use the same preview command with [an owner and target](docs/features/COMP-V21-REPLAN/backend.md#reviewing-a-revision). A review shows held and unplaced work alongside the changed steps. The host must explicitly allow revision approval for that project. For this command, keep both the returned `scope` and `digest` with your approval. You can retrieve the original receipt from `plan-history` after another change. Approval leaves starts, completion, and manual holds separate.

## Run the cockpit

On macOS, [install Compose in the Dock](scripts/macos/README.md) to open a source checkout in its own window. The launcher reuses the current project or starts it in the background. Closing the window leaves the service running. Use the [app’s service command](scripts/macos/README.md#open-check-or-stop) for a Dock start and use the original command for a service you opened from a terminal.

The cockpit is the web UI. From a source checkout, `scripts/cockpit.sh start` runs the API server, the agent server and the Vite UI under `server/supervisor.js`, all bound to `127.0.0.1`, then waits until each port answers. Open `http://127.0.0.1:5195`. The ports are `PORT` (API, default 4001), `AGENT_PORT` (agent server, 4002) and `VITE_PORT` (UI, 5195).

```sh
scripts/cockpit.sh start    # pidfile + log in ~/.compose/run/
scripts/cockpit.sh status
scripts/cockpit.sh stop     # kills only the supervisor and its own children
```

It uses `node` and `python3` from your `PATH`. Set `PORT`, `AGENT_PORT` and `VITE_PORT` (or `COCKPIT_PORTS`) to move the ports, `COCKPIT_NODE` to pick a Node binary, and `COMPOSE_FLEET_PYTHON` for the optional fleet readers. Check a port is free first, for example `lsof -nP -iTCP:4001 -sTCP:LISTEN`. Do not click Run or Launch agent in the UI unless you mean it: the agent server spawns `claude -p`. From an npm install, `compose start` runs the same app for the current project.

In **Day → Live work**, choose Flow, Skyline or Board. Select an hour in Skyline to inspect its named records. **List** searches the same scope, including quiet units. Escape returns to the mark. The last inspected unit stays highlighted across charts. On a phone, switch between Summary and Live work.

The cockpit opens on **Monitor**. With local queue data, [Portfolio](docs/features/COMP-V21-PORTFOLIO/design.md) groups work by product and project. The controls at the top set the period, product and current queue state for all views. Pick 1, 7, 14 or 28 days and an end date. The default is 14 days. Use **Landscape** to compare charts side by side with the work, **Command center** for a sortable list and **Activity** for repository, lane and milestone analysis. An asterisk marks suggestions from work IDs. Unassigned records remain available in the product filter.

In **Activity**, use **Find work or feature** for a work ID, a name or a linked feature. For an exact code enter `feature:MAP-1`. Press Enter to reach the first result on the current page, then Enter again to expand it. A shared roadmap title appears once above the list. A ready item without a milestone can match a search or the **ready** state filter. The chart counts only recorded events. A landing alone does not establish that a feature shipped.

When you switch projects, Monitor clears the previous selection. To return to it, use browser **Back**, then **Open original project**. This restores your dates and selected work. **Reset selection** keeps the current project open. If another project supplies the workflow feed, its questions appear separately in Decisions. Answer them in their own project.

**Needs you** counts open questions and approvals for this project. One task can need several answers. **View task** opens the details in place. Select the question itself to open it in Decisions. The first two questions are visible on the task. Expand the rest as needed. When the task or attempt is uncertain, the shortcut stays unavailable. Return to the task after sending to see its current status and any remaining questions.

**Ready for your review** lists the first two project approvals. Expand the rest as needed. Select a report to read the exact version in Decisions. Approving requires confirmation. A request for changes keeps its own draft and stopping a gate requires a reason. Use browser Back to return to Monitor. When a request has changed or is ambiguous, check the current list before choosing again.

**Held steps** counts individual steps across the project. An effort marked **Needs you** can still contain a held step. Select the count to inspect one step directly or search multiple steps by name, effort, ID or reason. After answering a question, **Return to task** shows its receipt. **Back** restores the filtered steps. The separate **Held in view** count covers queue records in the selected chart period.

Choose **Monitor → Releases** to compare versions without leaving Monitor. Choose a major line such as 2.x, a minor line such as 2.1.x or an exact version. The roadmap lists version tags and the immediate children of version-named initiatives. A 2.1 tag belongs to the minor line. It says nothing about a specific patch. When several products have groups, the product selector narrows only the roadmap. The activity period does not limit this lookup.

Expand a package to check its recorded steps. Different builds can have the same version number. A package record lists only the changes proved to be inside that exact archive, by project, and everything else stays unknown. The roadmap groups show what is planned or complete, and a completed feature can still be unreleased. The product selector narrows the roadmap and the proved changes. Inside a record, each destination has its own lines, so a success at one never stands for another. **Show attempts** opens the earlier failures, claims and receipts there. A missing reading or a limit on older records appears separately.

For an earlier agent attempt, choose **Monitor → Find a build → Agent jobs**. The search carries over, even if the feature has no Compose builds. Search by work ID, feature, lane, agent, session or machine. Results cover verified job records across dates in this workspace. The bars compare the durations shown. A last known state cannot confirm whether a process is running now.

Select a job to check its machine, checkout history and source. The checkout labels identify folders recorded for that start. A later cleanup can appear even after the outcome. If the selected job disappears on refresh, select another explicitly. **Back to builds** returns to your original search.

Open **Find a build** beside **Monitor** or from a workflow step to search across the workspace. On a step, **Inspect execution** checks the jobs for that exact step. A failed step in Stratum can be unrelated to a failed build. In build history, search by feature, product, failed step or cause. The first reading covers up to 50 records. For an older build, enter its exact feature ID and search history for that ID. A unique roadmap match adds a display name. A confirmed roadmap status describes the feature separately from the result of this attempt. **Attempt details** shows the recorded sequence. If you came from a step, **Back** returns to it. A new attempt needs a fresh selection. Nothing starts or retries here.

In **Attempt details**, compare elapsed time, token counts, retries and violations where recorded. The bars compare priced steps with the most expensive visible step. A reported zero is different from an unknown price. A run can include fixes and checks outside the steps, so its recorded cost can differ from their sum. Older attempts keep the evidence they had.

For the latest failed or aborted build, open **What would run again?** to check the workflow, steps and earlier results. If a search hides a newer outcome, the earlier failure shows the latest result and time. Unreadable results stay unknown. **Review in Builds** opens the exact attempt in Delivery and checks it again. You can cancel and choose **Back to Monitor** to return to the same search. A changed or superseded attempt requires a fresh selection. Only the confirmation in Builds can start the retry.

If a failure says **See “Audio setup”**, select the quoted title to search the connected Wiki. One exact match opens immediately. For several matches, check the file paths and choose one. The text comes from the current catalog. A title alone cannot establish which version the build used. **Back to build**, Close and Escape return to the same results and expanded attempt. With Wiki off, the message remains readable.

Select the **dated landing count** above the cards to see the latest complete day in the period. A one-day view shows that date, including the day in progress. The popup keeps your product and queue state. Change its date or narrow it to one project. Each row shows the landing time, even when a later review changed its last update. Some records can share a task ID. **Held in view** covers the current state of records in the selected period. Older holds without activity in that period are outside this count.

Select a hold, a bar or the record count to inspect work in place. Use the arrow keys to compare the same interval across projects. **Back to records** restores the list and search. Escape closes the popup. Cards include work that became ready without a dated milestone. Charts count only recorded events in the chosen period. Current state can reflect a landing on a different date.

Select the **handoff count** beside **Monitor** for the recorded assignments in this workspace. One opens directly. For several, search by person, work, status or attempt. The popup shows who offered the work, who accepted it and the latest recorded progress for this attempt. For a local text or Markdown note, choose **Read progress note**. Compose checks the file against the version the person reported. If it has changed or is missing, you can check again. Older records may have only a reference. A progress report describes work at the time it was written. **Back** returns to your filtered results. The handoff count is independent of the chart dates.

A **Human stop** blocks the next matching start. Work already underway may still have a pending result. Wait for clearance even if a worker has accepted the assignment. Monitor checks the latest request for each step and any earlier request with an unconfirmed result. Before the first request, it shows stops that cover the whole work item or workspace. Clearing a stop leaves other stops, tool refusals, unconfirmed results and assignment blocks in place. Monitor cannot authorize a start.

A handoff can say **Accepted** and **Execution unconfirmed** at the same time. If a previous assignment had a merge attempt with no final result, check that attempt before continuing. Canceling or replacing the assignment does not settle a merge. A matching human stop still takes priority.

To follow a handoff, select a project bar and choose **Replay workspace activity**. Flow opens paused at that day or hour. It includes recorded activity across the workspace. A dispatch in the queue does not establish who received or accepted the work. Choose **Inspect attempt** to check the receipts. **Back to Activity** and **Return to Monitor** restore your chart and list, including the search and release comparison.

When the queue specifies target releases, compare them in **Landscape**. Selecting a series updates the comparison in place. **View details** shows the exact versions. A target describes intent. A landing records a code change. Look for separate evidence of a release or deployment.

If a shared Monitor link matches more than one product, choose its ID in **Product**. Roadmap links and queue events have separate reading times. Use **Refresh links** when the queue is newer or a refresh failed. A record stays open when its group changes, provided the same lane and record still identify it uniquely.

Look for **Needed for** beside a question in Monitor. It identifies work that directly depends on the linked feature. Choose the held or blocked record, then **View path** to see the prerequisites together. Back returns to the same record and filters. A release target by itself cannot establish a dependency. Answering a question leaves other holds and approvals in place.

In a Monitor popup or expanded Activity row, **Feature history** opens the recorded changes for that feature. The timeline includes changes from before the Monitor period. Use **Current group**, **From** and **Through** to narrow it. Open a change to see the old and new values, then expand **Author and recorded context** for the recorded reason. Back returns to the same record. The shortcut requires one confirmed roadmap link and a current reading.

The sidebar groups destinations under **Operations**, **Lifecycle**, **Applications** and **Tools**. Use Flow to inspect work by area, Review for checks and approvals, Fleet for capacity, and Learning for outcomes. **Decisions waiting** counts your questions and approvals for the project shown in this window. This includes folders and private builds in its modules. A private build belongs to the project that started it when the saved record matches both the run and the copy. Opening that project through a link gives the same count. If the project cannot be read, select **Check project again** in Decisions. Expand **Cadence follow-ups** to see overdue reviews of landed work. **Other approvals** keeps workflows from other projects and those with an unverified project available without adding them to your count. When multiple active tasks share a unit, open the question from any affected work area. Flow flags each possible match and Plan next waits for clarification. Completed steps stay in history. Under Lifecycle, Delivery leads to design, builds and history. Fleet tools opens the agent and session tools. On a small screen, **Navigation** opens the full menu. **All rooms** includes descriptions, seats and alerts.

When a project reports queue activity, **Monitor** shows dated milestones. Pick a bar to inspect its work records. Choose **Extend interval** and a second bar to include the time between them. Change to Trend, Calendar or Board without losing the selection. A lane record can have several reviews or fixes, so the event count can exceed the number of records. **Flow** opens recorded workspace activity during that interval. Use Back to return. Partial readings stay labeled and leave your last visit unchanged.

The header includes the project switch, search (Cmd-K), alerts and the Launch, New and Display menus. Choose a **Work area** in Work in focus, All work or Plan next. Under Dependencies, Initiatives shows what can start, what is blocked and the longest remaining chain. `compose initiative-paths --json` prints the same reading. Page addresses still use `?view=first&tab=<page>`. Old Briefing, Map and Storylines links open Monitor, Dependencies and Flow. Escape from a room returns to Monitor.

Select **held** on a Monitor card to inspect a queue hold. If several records are held, pick one in the list. The note explains what the queue recorded. A hold can be intentional and may require no action. When the question and active task match uniquely, select the question to open **Decisions**. If the link is unclear, check Decisions for the project.

You can also open a task under **Waiting on a decision** and select its question. Choose an option and confirm it, or type a reply and send it. **Return to task** shows which question was answered, the recorded task status and anything else still waiting. Answering a question leaves the task under the workflow’s control. If an approval document changes, review the new version in Decisions before approving.

After an approval, **View result** opens the reviewed version in History. Editing the original file later leaves the saved copy unchanged. If a reply is interrupted, Decisions checks the recorded outcome. An unconfirmed result means you need to reload and check before deciding again.

A revised question shows the latest wording and choices. If the same unit appears in multiple tasks, open its question directly. Compose leaves the attempt unspecified. If part of the question list cannot be read, replies pause until a complete reading. Choose **Retry** after the source is available.

In **Decisions → In effect**, select a project and repository. Choose a date or the time of the selected attempt to see what applied then. Compare earlier decisions and open the approved document. **History** shows which repositories still use the approved version and where a replacement applies. Choose **Earlier decision** to check the original reason across repositories. The **State** filter and **Record** refer to the record itself. An open record can already have approval. History also keeps unverified instructions and the operations ledger accessible. From a task question, Back returns from the evidence to your draft. A reply to a question does not set a standing rule. The full Decisions workspace is available on the local server. See [how Compose verifies a decision](docs/features/COMP-V21-DECISIONS/plan.md#what-counts-as-evidence).

In a local workspace, open **Flow → Activity** to follow recorded work. **Live** follows incoming events. **Replay** holds the current reading until you refresh it. Select a bar to jump by time or step by event to distinguish receipts with the same timestamp. A delivery receipt confirms delivery only. **Waiting at this point** lists open handoffs, holds and queued retries. A refused launch stays in the event list. It counts as waiting only if a retry is queued. A later attempt of the same step clears the earlier queue entry. Inspect an attempt, then go Back to keep your place. You can also replay an hour from Skyline or the interval shown in Live work. Copied links open paused.

Use **Find activity** to search by work, participant, wave or lane. Enter `wave winter` or `lane billing` to narrow the search. The map groups a job by its work item until a lane is confirmed. Select a receipt to see what was known at that point. **Inspect attempt** keeps the wave, lane and job identity separate.

In **Monitor → Flow**, open an effort and focus or tap an underlined statement to read its source. Press Escape once to close the citation and again to return to the effort list. Switching projects clears the previous project's source readings when the next project reads its own evidence.

Run `compose roadmap durability status` from an enrolled workspace root to check Git tracking and journal health. See [roadmap history and recovery](docs/features/COMP-ROOM-ROADMAP/durability.md) for local commits, portable history, private backups and fresh-clone recovery.

Choose **Roadmap** under **Lifecycle** for Map, Graph and List. The highlighted view follows the content. When you inspect History or Parallel paths, the heading names that screen and the three buttons become shortcuts. Choose **Map** to see the overview, **Graph** for dependencies or **List** for records. Back restores the previous visit. On the dependency map, hover, focus or tap a shortened group name to see its full title. **Graph tools** opens the workspace graph with group filters and agent and idea overlays. **Compact** starts on for workspaces with 150 or more non-document items. It packs visible groups and keeps manual adjustments separate from the original positions. Turn it off to use the saved arrangement. **Fit** shows the whole graph.

From **Roadmap → List**, select an open local feature and choose **Review build** or **Review bug fix**. Check the plan, prerequisites, commit and merge target. Expand **How the copy works** for details. If the feature is waiting on another record, open that prerequisite and use Back to return. Only **Confirm start** requests a build. Use **Tracker list** for custom instructions.

In a portfolio, select the project and feature together. **Work controls** opens the selected project’s filing and launch options. A roadmap entry may have no filed unit yet.

From Monitor, open **Dependencies → Roadmap paths**. The Effort view shows execution steps. Roadmap paths uses the feature plan, even when the project has no recorded steps. Type a title or code and choose a target. Read stage one for independent inputs. **Critical only** can hide a shorter branch that the target still needs. **Rows** gives you the full list of direct links. Use Back to return to the same search.

**Compare two targets** shows the work unique to each target and counts shared work once. A missing estimate leaves the total as a lower bound. **Try a decision** previews which work would still wait. If a prerequisite is missing, its ID appears on the path. When Compose cannot read every source of decisions, it keeps known holds visible and leaves clearance unknown. The chart shows the recorded plan throughout. **Return to the recorded plan** clears the assumption. The decision stays open until someone answers it.

In the roadmap reader, **Parallel paths** shows the longest unblocked chains by remaining steps. Select a stage, group or target to narrow the view. Amber marks critical steps. A → B means A depends on B. Dashed cards keep outside prerequisites visible. Blocked paths and records that need review have their own lists. The stages describe dependency order only. Timing, available seats and approval are separate.

Select a card to inspect its neighbors without changing the target. Use **Set as target** to trace that card, **Critical only** to hide shorter branches, or **Rows** for a text view. **Focus network** opens the local graph. Follow the hierarchy above the diagram to explore a parent, its children or the wider group. On a narrow screen, use the view selector to switch views and **Tools** to access snapshot controls.

In **Research & ideas → Questions**, record an observation and its limits, compare ideas and choose **Preview for planning**. Save the draft to keep the evidence, other options and remaining uncertainty. In **Roadmap → Research drafts**, choose the prerequisites and the work that needs this item. **Cancel placement** clears the unsent choices and keeps the draft. **Add to plan** creates one item without starting it. From the new work item, **Why this is planned** leads back to the question.

On the local desktop, choose **Research drafts → Planning proposals → New proposal** to describe proposed features, their prerequisites and the outputs each consumer would need. You can also start from an open research draft or choose **Draft a proposal** in a target simulation. **Save proposal** keeps a local draft. Use **Saved revision** and **Compare against** to inspect earlier versions. **Restore as new revision** keeps the original history. See [proposal recovery](docs/features/COMP-V21-PROPOSAL/plan.md#local-revision-history) for interrupted saves and changed sources.

Open a saved revision and choose **Review changes** in **File in backlog**. Check the new records, dependencies and effort for that project, then choose **File**. File new producers before their consumers. Each project gets its own receipt. Follow a feature code on the receipt to see the change in History. If a reply is lost, choose **Check filing receipts** before retrying. The [filing guide](docs/features/COMP-V21-PROPOSAL/plan.md#file-in-backlog) covers partial filing, CLI and MCP. Selecting a plan, starting work and accepting outputs are separate actions.

If a filing interrupted the roadmap, use **Recover filing** there or run `compose roadmap durability recover` in the workspace. You need current write access to the affected project. Recovery keeps a complete filing with its original receipt or undoes only the unfinished filing. Conflicting edits stop recovery. You can recover without the proposal draft.

If the roadmap changes between projects, choose **Continue with remaining work** on the saved proposal. Check the draft against the current roadmap. Previously filed features are still available as prerequisites. Save a new revision and review each remaining project before filing it.

If someone else saves while you edit, choose **Compare with latest**. Compose keeps fields you changed and updates untouched fields. Review the comparison before saving a new revision. **Resume unsaved edits** brings back a draft in this tab after you reopen a proposal. Save before closing the tab.

A direct sentence such as “API-1 needs WEB-1” in a brief suggests a dependency between existing items. Open **Suggested dependencies** on the saved proposal and give a reason to use or reject each link. Only a required link you use can extend the proposal's scope. [Review history](docs/features/COMP-V21-PROPOSAL/plan.md#review-a-suggested-link) preserves earlier decisions.

Enter **Remaining minutes** for a proposed feature or leave it blank if unknown. Choose **Simulate saved waves** to see when a consumer could receive each required output. Change the worker or machine limit in a new revision to [compare placements and estimates](docs/features/COMP-V21-PROPOSAL/plan.md#simulate-saved-waves). The forecast uses saved assumptions and leaves live capacity and approvals untouched. If the link belongs to another project, **Open original project** restores both saved revisions. **Stay in this project** clears the link.

### Wiki tab (`@smartmemory/wiki-components`)

In **Library → Wiki**, choose **Open in Wiki** to continue in the mapped workspace. A document opened from a result offers a return to its pane. When available, the selected indexed entry stays visible above the source during that visit. A reload can restore the document ID or graph focus for the same Compose and Wiki workspaces. Excerpts and search text stay out of the reload bookmark.

With the matching Wiki checkout, **Graph → List** lets you select a document without picking a node on the canvas. **Open in Wiki** carries the selected ledger window or UTC day and document link fragments into standalone Wiki. When you return to project context with browser Back, the originating run, unit or Wiki control regains focus if still available.

The read-only proxy accepts the graph views `top_level` and `everything` on both whole and paged requests. Search accepts either `workPapers` (`hidden` or `below_folded`) or a `container` to open one group.

The Wiki tab uses the list, feature hub, search, graph, decisions, sources, area documents and ledger from [`@smartmemory/wiki-components`](https://www.npmjs.com/package/@smartmemory/wiki-components). Compose bundles these screens into `dist/`. Readers still need access to a running Wiki service.

For development, `npm run build` tries the sibling `../wiki/ui/packages/wiki-components` and then the installed npm package. Set `COMPOSE_WIKI_COMPONENTS_DIR` to an absolute components directory to test a specific checkout, or to `none` to exercise an absent Wiki. A development build warns and hides the tab if neither source supplies the required screens.

For a release, run `npm install` and `npm run build:package`. The package build requires the exact public npm version pinned in `devDependencies` and checks both the main and graph exports. A sibling checkout cannot satisfy the release check. The Test, Beta and Stable workflows use npm and need no access to the private Wiki repository. When updating the screens, publish and verify the Wiki package first, then update the Compose pin.

The package build also requires the Cadence screens, from a Cadence checkout beside Compose or from the folder named in `COMPOSE_CADENCE_UI_DIR`, and stops when they are missing. It packs the screens together with their read-only server, so an installed Compose shows plans, live work and the diary of a Cadence on the same computer without a setting: it reads the folders Cadence's own settings name, or the usual ones. Cadence itself is not in the package. Where there is no Cadence, the Cadence tab is hidden and its address says so. Set `COMPOSE_CADENCE_UI_DIR=none` to pack without the Cadence tab on purpose. The Test workflow does so. Beta and Stable stop until their runner has the checkout or says `none`.

Enable a project with a `wiki` block in its `.compose/compose.json`. Set `tokenEnv` to the name of the environment variable supplied to the Compose server. Keep the value out of the file.

```json
{"wiki": {"enabled": true, "tokenEnv": "WIKI_OWNER_TOKEN", "baseUrl": "http://127.0.0.1:8791"}}
```

Compose restricts Wiki access to `wiki-eng`. With a compatible Wiki host, signing in from the document pane reopens the selected note. **Refresh Wiki** reloads the current pane after a service interruption. Compose checks the workspace grant when the browser becomes visible again. If access fails, the reader closes and **Retry Wiki** checks access again.

Open a review in **Overview → Work handoffs** to see its recorded intervals. In **Learning loop → Load lesson history**, expand a guidance revision and select **Compare runs** when a step has both a success and a recurrence. Select the run on each side. Unknown outcomes remain in the results list.

### Trace a waiting approval

In **Stratum → Runs**, open a workflow by its name to inspect the version that ran. The history view and its JSON export hide the same private values as the step details. Masking recognizes common field names and text patterns, so check the file before sharing it. To edit a workflow that contains hidden values, use **Open** to load the saved source. The historical copy has no save target.

Open the waiting step in **Stratum**. Compose focuses a matching pending approval in the current workspace. If it cannot identify a single match, Stratum lists the gates for that run and shows the step you requested. Opening a gate leaves its decision unchanged.

### Check capacity

**Fleet** explains whether another job can fit. **Queue** shows the scheduler decision and all supplied reasons for a hold. A launchable job can still lack a free slot or confirmed seat allowance. **Reading this view** explains the time and coverage of each reading.

### Review a build

Open **Builds → Attempt details** to inspect steps, run cost and failure evidence. **Retry** offers a new attempt for the latest failed or aborted feature or bug build. Review the old run and confirm separately. **Resume** in Launch continues the selected fix. On a phone, **Builds** keeps history available if the current run cannot be read. [Build checks and remaining limits](docs/features/COMP-ROOM-BUILD/plan.md#build-review-and-attempt-checks).

### Review a feature limit

On a feature that is on this project’s board, open **Budget** in its details. The meter shows measured cost. “At least” means part of the cost is unknown. Unpriced calls are listed separately. In project settings, **Warn** lets work continue. **Stop** checks the limit before the next step. Running steps can still exceed it.

Changing or removing a limit leaves a paused build paused. Check the run ID before choosing **Go on with the build**. The panel follows this feature even when a different feature starts. If the run or limit changes, review the new reading before saving. A missing run ID can never start a replacement from here. When editing a limit through the [API](contracts/feature-budget.schema.json), send the displayed `attempt` as `expectedAttempt` with the budget revision. Omitting it means you saw no active build.

If a continuation gets no reply, check **Earlier starts** in Builds. Changing a limit or reopening the feature does not confirm what happened. Stopping the lookup leaves the original request alone and can allow a duplicate start.

A damaged build record can look like no active build. If you know a build record is unreadable, verify the run before editing the limit.

### Check a filed launch

If a filed unit or wave step loses its launch response, use **Check original request** in Launch or Roadmap. Reopening in the same tab checks the saved request by ID. Keep the ID if tab storage is unavailable. A pending or missing receipt leaves the outcome unconfirmed. Verify the original job before considering another launch.

If you closed the original tab, open **More controls → Launch → Find a launch receipt** in the original workspace. Enter the request ID shown before submission. This checks the saved response without starting another job. An unknown ID leaves the outcome unresolved. Confirm the actual attempt separately.

The local API provides `GET /api/roadmap/execution/status?request=ID` with the current workspace header. In work-control projects, pass `{"launchRequest":"ID"}` alone to MCP `work_status` or on stdin to `compose work-control status --root DIR`. These are reads. See [recovery checks and limits](docs/features/COMP-ROOM-ACCEPTANCE/work-views.md#recover-a-filed-launch).

On a verified start, **View start details** opens the original record in place. Check the approved plan version and workflow revision, recorded run and step, and when the executor was reserved. The reference numbers distinguish attempts and executors within this project. They give no current status or result. Press Escape to return to the receipt. If details are unavailable, **Read again** checks the same saved record without calling the worker.

For a launch bound to an approved plan revision, keep the original request ID. Recovery checks the same executor, workspace and project folder. An offline executor or a missing local process leaves the request unresolved. A private backup preserves the launch evidence. Restoring it on another machine does not transfer permission to retry.

## Local work pilot

Compose can file unassigned work, check existing feature references and track a review through independent verification. Search with `work_status` before filing. Use `work_prepare` with `mode` set to `intake` for a new work record. Confirm the draft with `work_submit`. The CLI and local HTTP service share validation and receipts. Monitor shows who acts next. Open **Work → Work relationships** to inspect filed work, preview edits and reverse approved changes. Applying a preview requires a separate operator grant. The pilot is disabled by default and requires a private workspace policy. Filing requires the `file` role. Reviews also require a separate signer. See the [API and MCP plan](docs/features/COMP-WORK-CONTROL-1/api-mcp.md) and [local operations guide](docs/features/COMP-WORK-CONTROL-1/local-operations.md) for setup, reversible relationship edits, signed review responses and optional Claude notifications.

## Upgrading

One command, auto-detects whether compose was installed via npm or git clone:

```bash
compose update
```

Versions across the three published packages move together: `@smartmemory/compose-mcp` carries
compose's exact version, and `@smartmemory/compose` shares a minor with `@smartmemory/stratum`
(patches move independently). So compose 0.4.x pairs with stratum 0.4.x. See
[.claude/rules/versioning.md](.claude/rules/versioning.md).

For npm installs, this runs `npm install -g @smartmemory/compose@latest`. For git clones, it runs `git pull --ff-only && npm install`. Either way it then refreshes the global skill and (if invoked from inside a Compose project) re-runs `compose init` to refresh `.mcp.json` and add pipeline templates that are missing. It does not replace the ones your project already has. Use `compose update --force` to bypass the dirty-tree check on git clones.

Check what you're running:

```bash
compose --version
```

## Code graph (optional)

When a capable SmartMemory is installed, Compose indexes your code and uses the graph at two points in a build:

- **Before design (`explore_design`):** a "Possible Prior Art" block lists existing functions and classes that match the feature, with `file:line`, so the design starts from what already exists.
- **At the plan gate (`plan_gate`):** a reality check labels every backticked name and path in the plan as existing, new (marked `(new)`), unmarked-new (absent and not marked), or unknown (a path to a file the indexer skipped, or any absent name when the indexer ran out of its entity budget, so absence proves nothing). An absent symbol while some files were skipped stays unmarked-new, with the note "may be in N skipped file(s)". The result is shown in the gate summary and recorded under `.compose/codegraph/reality/`.

It is **warn-only**: it never blocks or decides a gate, and without SmartMemory it prints one warning and does nothing.

- **Producer.** The `smartmemory code bundle` CLI, version 1.5.26 or newer: `pip install 'smartmemory>=1.5.26'`. **1.5.25 is broken** (it segfaults on TypeScript repos) and is refused, as is anything older or a CLI without `code bundle`. Compose finds the CLI in this order: `"codegraph": { "smartmemory": "…" }` in `.compose/compose.json` (a path, relative to the project, or a command name), then `$COMPOSE_CODEGRAPH_SMARTMEMORY`, then `smartmemory` on `PATH`. Each run's stderr goes to `.compose/codegraph/<repo>/producer.log`, the console gets one summary line per run.
- **JS/TS needs the tree-sitter grammars.** `tree-sitter-typescript` and `tree-sitter-javascript` are not installed with smartmemory 1.5.26, install them into the same environment. Without them JS/TS files are skipped (`grammar_unavailable`): the reality check reports a path to such a file as unknown, not missing, and an absent symbol as unmarked-new with the note "may be in N skipped file(s)", since it cannot tell which file a symbol would live in.
- **Repos and timeout.** `codegraph.repos` in `.compose/compose.json` lists what to index (`[{ "name": "compose", "root": "." }, { "name": "stratum", "root": "../stratum/ts" }]`, default: the project root). `codegraph.timeoutMs` bounds one producer run.
- **Prebuild.** A build whose pipeline has `plan_gate` or `explore_design` starts the snapshots in the background at build start, so the gate usually hits the cache. Snapshots are cached in `.compose/codegraph/` (gitignored). A cached snapshot is reused only while git HEAD is unchanged, every file `git status` lists under the repo (ignored files, submodules and symlink targets included, `.compose/` excluded) is unchanged, and every resolution dependency SmartMemory recorded in the snapshot (`source.resolution_dependencies`: files, directory listings, globs, inside or outside the repo) still holds. Compose does not copy SmartMemory's read rules, so it errs toward rebuilding: a commit or an edited doc also rebuilds, a run in which a file changed in the last 3 seconds is used but not cached, and installing or removing a Python package beside the `smartmemory` CLI (a parser grammar, say), or putting `node` on or off `PATH`, also rebuilds. Touching a tracked file (or a checkout that rewrites it) rebuilds once, even when git says it is clean.
- **Disable** with `COMPOSE_CODEGRAPH=0` or `"codegraph": { "enabled": false }`. It is also off under `NODE_ENV=test` unless `COMPOSE_CODEGRAPH=1`.

## Jev gate defaults (optional)

At a review gate, Compose suggests a default answer, approve or revise, that you accept by pressing Enter. Without Jev, a keyword rule reads the step's summary and picks that default. It is often wrong: it misses steps that report a problem, and it flags clean summaries that happen to contain words like "error" or "missing".

[Jev](https://typesafe.ai), from TypeSafe, can pick the default instead. In our test on 51 real gate summaries, Jev matched a strong reference model on 45 of them, against 30 for the keyword rule.

- **Turn it on** by signing up at [typesafe.ai](https://typesafe.ai) and exporting your key: `export JEV_API_KEY=...`. It is on whenever the key is set. Nothing else to configure.
- **What you see.** The gate's recommendation ends with `(default by jev)` or `(default by keyword)`, so you always know which one picked it. You still decide. Jev only changes which answer Enter accepts.
- **What it sends.** Only when Stratum provides a step summary, Compose sends that summary text to `api.typesafe.ai`. Nothing else from your project leaves the machine. If that is not acceptable for a project, turn Jev off there.
- **Fallback.** Each call has a 1.5 second budget. On a timeout, an error or an unexpected answer, Compose uses the keyword rule and prints one warning per kind of failure.
- **Proxies.** Compose honors `HTTPS_PROXY` / `https_proxy` and `NO_PROXY` / `no_proxy`, and keeps one connection open between gates so later gates answer faster.
- **Turn it off** with `COMPOSE_GATE_JEV=0`. With no key, Jev stays off silently. Setting `COMPOSE_GATE_JEV=1` without a key prints one warning, which helps when you expected it to be on.
- **Tests.** Under `node --test` or Vitest, Jev stays off even when the key is exported, so a test run never makes paid calls.

## Bundled skills

`compose setup` (alias `compose sync`) mirrors compose-owned skills into your agent skill dirs (`~/.claude/skills/`, shared with Codex). Re-run it after a `compose update` or after editing skills locally, it's idempotent.

- **`/compose`**, the build/fix lifecycle orchestrator (idea → design → blueprint → implement, or triage → fix → verify).
- **`/context-budget`**, read-only audit of the session-start loaded surface (agents, skills, rules, MCP tool schemas, CLAUDE.md chain). Estimates per-component token cost, classifies each into always / sometimes / rarely needed, and prints a ranked cut list with estimated reclaim. Never auto-applies cuts.

`compose update` fetches a newer compose (npm or git) and then runs setup for you, use `compose sync` when there's no new version to pull, you just changed skills locally.

## Tracker providers

Compose can persist feature data to different backends via the `tracker` block in `.compose/compose.json`.

**Default (local), zero configuration required:**

```json
{ "tracker": { "provider": "local" } }
```

`local` is the default when no `tracker` block is present. All writes go to the filesystem exactly as before, no behavior change.

**GitHub provider:**

```json
{
  "tracker": {
    "provider": "github",
    "github": {
      "repo": "owner/repo",
      "projectNumber": 42,
      "branch": "main",
      "roadmapPath": "ROADMAP.md",
      "changelogPath": "CHANGELOG.md",
      "cacheTtlSeconds": 300,
      "auth": { "tokenEnv": "GITHUB_TOKEN" }
    }
  }
}
```

The GitHub provider syncs features to **Issues** (one per feature), **Projects v2** (`Status` custom field), and **Contents API** (roadmap + changelog files). Requires a token in the named env var (or `gh auth login` fallback) with `repo` and `project` scopes.

CLI verbs:

```bash
compose tracker status   # show provider health + pending op-log + conflict ledger
compose tracker sync     # reconcile op-log against remote provider
```

In a [combined roadmap](docs/features/COMP-ROADMAP-COMPOSE/design.md), edit child work in the child's workspace. Before changing membership, run `compose tracker sync` and confirm zero pending operations. Sync lists held features and exits with an error if the assignment has changed. Restore the reviewed membership only if it is still authorized, then sync again. Otherwise leave the queue intact for review. Other features can still sync. Compose preserves the combined roadmap file when rendering from a partial cache.

See [docs/configuration.md](docs/configuration.md) for the full `tracker` config reference.

## Backfilling a completion (guarded workspaces)

Sometimes a feature is finished before its lifecycle was ever walked: it shipped before Compose existed, or the guard was switched off at the time. Compose can record that completion with evidence instead of an override token. Call the MCP tool `backfill_completion` (or `POST /api/vision/items/:id/lifecycle/backfill`) with the completing commit, a test attestation, a reason, and dated phase occurrences. The gate verifies the evidence, merges the occurrences into the phase history by their real dates, and moves the guard to `complete_backfilled`. Readers and the UI show which entries were backfilled.

Features that were never registered with the guard need nothing else. Features registered before this release carry an older policy, and the guard will only accept the new one under a signed upgrade descriptor. The signature is the one thing an agent must never be able to produce on its own, so it is the one thing a human confirms:

- **Once per Mac:** run `compose guard enrol` from a terminal. It installs a root-owned signing key and signer under `/Library/Compose/guard/`, a `sudo` rule that always re-authenticates (Touch ID via `pam_tid`), enrols the public key in stratum's trust root, and verifies the round trip. Two Touch ID prompts, then `done`.
- **Every later signature is one Touch ID prompt.** When a backfill needs a descriptor that is not yet signed, the gate generates it, asks, verifies, and continues. Nothing else is manual. `compose guard sign` does the same explicitly and `compose guard status` shows custody, enrolment, descriptor freshness and whether the signed generations are committed.

Signed descriptors live in `.compose/guard-upgrades/<sha256>/` (immutable) with `current` pointing at the live generation, commit them like any other workspace canon. A backfill refuses with `signature_not_approved` when the prompt is cancelled or cannot be shown (SSH session, `tmux` without `pam_reattach`), and with `upgrade_descriptor_unavailable` on a machine that has not run `enrol`. Admins who want the "one approval, one signature" property to hold against their own other `sudo` use can add `Defaults timestamp_timeout=0` to sudoers. Without macOS custody (Linux, CI), `compose guard descriptors` still writes the unsigned candidate and prints the `ssh-keygen -Y sign` command for an operator key.

**Minting a receipt.** A state claim (`LANDED`, `DONE`, ...) quotes an `ev:<id>` the server has re-checked: from MCP call `record_evidence` with an `evidence` object and a `subject` (`unit` or `feature`, plus `claim`), from a shell run `node lib/evidence-cli.js record '<evidence json>' --subject '<subject json>'`. Both print the id and store the same record (`~/.compose/evidence.jsonl`), implementer and reviewer profiles cannot call the MCP tool.

## Remote access (mobile PWA from anywhere)

For a packaged local install, open the address printed by `compose start` and choose **New feature** in Overview. Compose checks the browser connection against the OS account running the server. Automatic access applies to desktop writes on that exact local origin. Workspace checks, approvals and device administration still apply. The browser receives no API key.

Automatic access requires a recognized browser and `lsof` on macOS or Linux. If verification is unavailable, choose **Pair browser to create features**. For a one-time fallback code, start the packaged server interactively with `compose start --pair-browser`. Enter the private code within five minutes and confirm the device. Only pair a trusted browser. This fallback grants the existing paired-device permissions. Remote servers and redirected terminals never print a code. To turn off automatic desktop access, restart with `COMPOSE_LOCAL_DESKTOP=off compose start`. Existing paired devices retain their separate permissions.

The mobile cockpit at `/m` can be reached from outside localhost, bring your own tunnel, compose handles auth and pairing:

```bash
npm run build                                  # source checkouts only; the npm package already ships dist/
COMPOSE_REMOTE_AUTH=enabled compose start --host=0.0.0.0
compose remote pair --public-host=https://your-tunnel-host   # prints a QR, scan it with your phone
compose remote status                          # asks the running server: address, sign-in, devices, tunnel
```

How it works: binding beyond `127.0.0.1` refuses to start unless `COMPOSE_REMOTE_AUTH=enabled` is set. In remote mode every request needs a credential, there is deliberately **no IP-based trust** (tunnel daemons connect from loopback). Phones pair once via QR (5-minute single-use code) and stay authenticated for 30 days through rotating refresh tokens + 15-minute access JWTs, reuse of a rotated refresh token revokes the device. A program on the same computer needs a credential too: start the server with `COMPOSE_API_TOKEN` set to a key of your own, and set the same key in the terminal where you run `compose build`, `compose new` or `compose gates`. Without it a build says so and its questions and progress are not on the pages. Devices are listable and revocable (`compose remote list|revoke`, or the cockpit's "Pair mobile" modal). Only port 4001 needs to be exposed, agent-server traffic is proxied through it.

Tunnel layer is yours: Tailscale (serve/funnel), Cloudflare Tunnel, or a reverse proxy on your own VPS+domain all work, the last is the most reliable from restrictive networks (e.g. mainland China, where `trycloudflare.com`/ngrok domains are commonly blocked, plain TLS on 443 to an unremarkable domain travels best). Pair the device *before* traveling: pairing needs a live round-trip, while an already-paired phone only needs refresh.

**A lost phone.** Only `compose remote revoke-all --yes` (in the pairing window: **Revoke all and make a new secret**) ends its access for certain. It ends every phone at once, and nothing one of them copied lets it back in. Pair the phones you want to keep again. Use it after a leak too.

A job that phone started goes on. Ending the access does not stop work that already runs: look under Builds and Agents and stop there what you do not want.

`compose remote revoke <device-id>` ends one phone and closes what it has open. It is meant for a phone you still trust and no longer use. `compose remote rotate-secret --yes` ends no access: every phone is cut off for a moment, and paired phones come back by themselves.

## SmartMemory coupling (opt-in)

Compose can feed its own lifecycle history (feature events, gate decisions, journal entries,
artifacts) into [SmartMemory](https://github.com/smartmemory) for relevance-ranked recall,
via a `smartmemory` block in `.compose/compose.json`:

```json
{
  "smartmemory": {
    "enabled": true,
    "baseUrl": "http://localhost:9001",
    "apiKeyEnv": "SMARTMEMORY_API_KEY",
    "timeoutMs": 3000
  }
}
```

`smartmemory` is absent by default, which means the coupling is fully off: no probes, no
network calls, no new log lines. With `enabled: true` and a reachable SmartMemory service,
compose ingests lifecycle events live (fail-open) and the cockpit gains a Recall tab on each
feature's detail panel.

```bash
compose smartmemory sync                 # idempotent backfill of events, journal, artifacts
compose smartmemory sync --dry-run       # preview counts without ingesting
compose smartmemory sync --feature CODE  # scope the sync to one feature
```

Dry runs report candidate counts. A sync exits nonzero if an ingest fails or the workspace quota stops it early.

### Records mirror (opt-in)

`"records_mirror": true` in the same block (with `enabled: true`) mirrors decision, ask and user observation records to SmartMemory, one item per record, queued while the service is down and sent by the API server every `records_mirror_interval_s` seconds (default 60). A void decision is linked to its successor through SmartMemory's supersede link. A user observation is stored there as an event (`episodic`), never as a decision. A team workspace holds such replacements for review by default and refuses the link, so a second setting says what to do about that:

```json
{ "smartmemory": { "records_mirror": true, "records_mirror_replacements": "apply" } }
```

- `"apply"` (the default): the drainer sets the target workspace (`smartmemory.workspaceId`) to apply replacements automatically (SmartMemory setting `review.supersession` = `retire`) and retries each link it refused earlier, once. This setting is workspace-wide: every "replaced" verdict in that workspace then retires the old note at once instead of waiting for a person. SmartMemory lets a key loosen it only when the key carries `admin:settings` (plus `read:teams` and `write:teams`) and was minted by a tenant admin; with any other key the drainer prints one WARNING and the links stay refused until a workspace admin sets it in SmartMemory (Workspace settings, Review, replacements: apply), after which the next check retries them.
- `"hold"`: the workspace setting is never read or changed, and refused links stay refused.

To undo `"apply"`, set `"hold"` here and set the workspace back to holding for review in SmartMemory (`review.supersession` = `propose`, or clear the override); `"hold"` alone does not change the workspace.

### Maya colleague panel (opt-in, requires the SmartMemory service stack)

With the SmartMemory fluid provider configured, a `maya` block summons Maya (the SmartMemory
assistant) as a colleague inside the cockpit: a slide-over panel where you discuss ideas while
Compose computes the memory findings (challenge, conviction, contradictions) and hands them to
her as per-turn context. Her replies about a focused idea append to its discussion trail as
`author: maya`.

```json
{
  "maya": {
    "baseUrl": "http://localhost:9005",
    "auth": { "mode": "provision" }
  }
}
```

`auth.mode` is `provision` (a dedicated colleague identity minted lazily against the local
smart-memory-service test surface) or `static` (paste a token in the panel, it is verified
against the service before being stored). The colleague never runs degraded: without the
SmartMemory provider the panel explains what to connect instead of falling back to plain chat,
and capabilities the provider does not declare render as visibly unavailable.

## Documentation

Topic-scoped reference:

- [docs/install.md](docs/install.md), prerequisites, `compose init`, `compose setup`, `~/bin` symlink, `compose install` compatibility shim.
- [docs/cli.md](docs/cli.md): the full command index plus deep-dives for the main verbs.
- [docs/routing-and-devin.md](docs/routing-and-devin.md): shadow model routing and explicit Devin agents.
- [docs/cockpit.md](docs/cockpit.md), web UI shell: zones, graph view, context panel, ops strip, agent bar, persistence.
- [docs/pipelines.md](docs/pipelines.md), kickoff and build pipelines, sub-flows, contracts, `on_fail` routing, Stratum IR v0.3.
- [docs/agents.md](docs/agents.md), agent connectors, message envelope, Claude/Codex/Opencode connectors, registry.
- [docs/lifecycle.md](docs/lifecycle.md), questionnaire, gate system, validation, recovery, progress logging, vision tracker, result normalization.
- [docs/configuration.md](docs/configuration.md), `.compose/*.json`, pipeline specs, `.mcp.json`, `ROADMAP.md`, environment variables.
- [docs/mcp.md](docs/mcp.md), MCP server tool list (vision, lifecycle, gates, iteration loops).
- [docs/examples.md](docs/examples.md), worked workflows and the full `compose pipeline` editing reference.
- [docs/command-flows.md](docs/command-flows.md), mermaid flow diagrams for every CLI verb (`build`, `fix`, `gsd`, `new`, `import`, `feature`, `roadmap`, `triage`, `qa-scope`, `pipeline`, `init`/`setup`/`update`/`doctor`).

### Specs and design

- [docs/PRD.md](docs/PRD.md)
- [docs/PRODUCT-SPEC.md](docs/PRODUCT-SPEC.md)
- [docs/ROADMAP.md](docs/ROADMAP.md)
- [docs/taxonomy.md](docs/taxonomy.md)
- [docs/compose-one-pager.md](docs/compose-one-pager.md)

## License

[Business Source License 1.1](LICENSE), licensed by Regression Analytics LLC. Free for non-production use by anyone, and for production use by organizations whose total annual revenue (with affiliates) was USD 1,000,000 or less in their last fiscal year. Larger organizations need a commercial license: help@smartmemory.ai. Each version converts to Apache 2.0 four years after its release.

Versions released before 2026-09-25 were distributed under the MIT License and remain available under those terms. See [NOTICE](NOTICE).

### Returning to Day

The landing count, phone summary and open drawer use the same visit time. In **Live work → Week**, a unit can appear on several days. The total includes quiet units in the folded group. Each lane and work ID counts once toward distinct units, even when the work spans several days. A landing counts on its recorded date. Moving and stuck counts describe today’s active group. Expand **Compare days** for the daily breakdown. Open the Day money meter and expand **Closed hours** for times and amounts in your local time zone. The open hour is separate.
