# Private builds

Every build that changes code works in its own copy of the project. The copy starts from the last commit of the branch you have checked out. Your staged, changed and new files stay where they are and are not part of the build.

When the run has ended and its checks passed, Compose merges the result into your branch, verifies the merge and deletes the copy. When something stands in the way, the copy stays and says why.

- Copy: `~/.compose/builds/<id>/repo`, with its owner in `~/.compose/builds/<id>/owner.json`
- Receipt: `<project>/.compose/data/build-work/<id>.json`
- Shape: [`contracts/build-work.schema.json`](../contracts/build-work.schema.json)

Servers you already have running still show your own checkout. Ports and databases are shared with the copy.

Planning (`compose plan`) writes documents and files items directly in your project, with or without Git. A run of the `research` pipeline does the same in a folder that has no Git commit yet. Such a run has no copy and no receipt. Nothing is committed or merged for you.

## The receipt

`buildId` and `flowId` name the attempt. One feature can have several receipts, so a reader never matches on the code alone. `seal`, `delivery` and `history` stay after the copy is gone.

Three fields answer three different questions:

| Field | Question | Example |
|---|---|---|
| `phase` | Where is the copy? | `retained` |
| `status` | How did the attempt end? | `complete` |
| `delivery` | Is the work in the project? | a commit, or nothing |

None of them says that the item is complete. The item's own record says that.

`seal.hookFiles` is there when a commit hook of the project changed files while the work was saved. That happened after the last review, so a page that shows the review names these files too. The tests ran again on them before the merge.

### Phases

| Phase | Meaning | A reader may say |
|---|---|---|
| `creating`, `setup` | The copy is being made | Preparing |
| `setup-failed` | It could not be made. No agent ran | Not started, with `reason` |
| `working`, `running` | Agents are at work | Building |
| `paused` | It waits for a decision | Waiting for you |
| `sealing`, `sealed` | The result is being saved, or is saved, in the copy | Saved, not merged |
| `checking`, `checked` | The combination with your newer commits is tested | Checking the combination |
| `delivering` | The merge has begun | Merging |
| `delivered` | The merge is verified | Merged as `delivery.commit` |
| `retained` | The copy is kept | Kept, with `reason` |
| `removing`, `removed` | The copy is being deleted, or is gone | See below |

`removed` with `delivery`: merged and cleaned up. With `discarded`: a person deleted it and nothing was merged. With `reclaimed`: it was never used, or the build ended well and changed nothing.

`ready` means that the run ended well and only the save and the merge are left. `seal` may still be missing: when the save was refused, for example by a commit hook, a later merge saves first. `completion` says what a merge meant for the item: `held` with the reason, or complete. A later merge adds a row with `mergedLater` to the build history. The earlier row stays as it was.

A receipt that cannot be read is listed with the phase `unreadable`, its file and the reason. That value is never written.

### What a reader must not show

- "Complete" or "approved" because of a phase.
- "Merged" without `delivery`.
- "Running" for a phase that only looks active. Ask `startIsClaimed(project, code)` in `lib/build-start-claim.js`: without a claim the program is gone.
- The size of a copy on every event. It is measured on request.

`workActions(work, { claimed })` in `lib/build-work/actions.js` returns `{ integrate, discard }`. Each is `null` when the action is possible, or the sentence that says why not. The requests use the same function.

## What the copy has, and when a build does not start

The copy holds the committed files of your branch. Files that Git ignores are not in it, with the exception of installed packages. When something is missing that the build would need, it is refused before an agent starts, and the message says how to go on.

- **Large files (Git LFS)** work. Their contents are taken from your project, never downloaded. If your project has only the pointer of a file, the build is refused: run `git lfs pull` and start again. If you chose to work without the contents (`lfs.fetchexclude`, or Git LFS set up with `--skip-smudge`), the build does the same and warns. Large files that a build makes are put into the LFS store of your project just before the merge.
- **Submodules** do not work. Their code belongs to another repository, so the copy does not have it and a merge could not bring changes back. A project with code in a submodule is refused. If the build does not need that code, set `COMPOSE_BUILD_WITHOUT_SUBMODULES=1` and start again. The folders are then empty. A build that writes in one of them is kept and not merged until you have moved those files.
- **A repository inside the project** that a build creates, for example with `git init` in a subfolder, is kept and not merged either. Remove its `.git` in the build folder and merge again to take the files as part of your project.
- **Installed packages** (`node_modules`) are copied, also those of each part of a workspace, and also when `node_modules` is a link itself. A package that you linked from another folder (`npm link`) stays a link. The build can read that folder and not change it. Links that lead to nothing are left out with a warning.
- **A part of a workspace that is not committed** is refused when a package link leads to it. Commit it, or let Git ignore it when it is generated. An ignored part is copied, without its `.env` files.
- **Other filters**, for example git-crypt, work only when they need no files of their own in the `.git` folder. Otherwise Git cannot write the copy, and the build stops there with the words of Git.

## Documents you have not committed

A build reads the documents of its item as they are in your project, also when you have not committed them yet. They are lent to the copy and taken out again before the work is saved, so your drafts are not committed for you.

- **The build changed one of them.** Then it is part of the result, and the build says so. After the merge your project has the version of the build. If your own text was a different one, it is kept in `.compose/data/drafts/<id>/` and the end of the build names the place (`draftsKept`).
- **You changed one during the build.** The merge waits once and says which one (`inputsChanged`). Merge again to take the result as it is, or start the build again with the new text.
- **You committed one meanwhile.** That is fine. If the build changed it as well, the version of the build is the newer one and wins. Your commit stays in the history.

## When the work could not be saved

A commit hook that refuses, or that takes longer than two minutes, does not cost you the run. Remove the cause and merge again: Compose saves the same work once more, without an agent. You may also correct files in the copy first. That change is saved with the build, its tests run again, and a build that was reviewed asks for your approval of that version.

The run itself stopped at the refused save, so it may not have reached its last steps. The later merge does not skip them in silence:

- **The health score.** The score of the run is kept in the receipt and compared with the lowest score your project asks for today. Below it nothing is merged (`hold.kind` `health`). The same holds when the project asks for a score and the run could not measure one. Start the build again, or change the lowest score in the settings and merge again. The score is looked at until you have approved the version. When the merge is tried again after that approval, for example because your branch had moved, it is not compared again, also when you have raised the lowest score meanwhile.
- **An approval after the save.** It is asked at the merge, for exactly the version that is merged. An approval that the rules of your project answer by themselves is not asked.
- **A step after the save.** A merge does not run it, because that would start an agent. The question for your approval names it, so that you can do by hand what you need from it.

`COMPOSE_GIT_LIMIT_MS` sets another limit for Git and its hooks, in milliseconds.

## A second guided run

A guided run (`compose gsd`) keeps the result of each finished task in `.compose/gsd/<code>/results/` of your project. `--resume` goes on with them. A run without `--resume` starts from the beginning and moves the earlier results to `.compose/gsd/<code>/earlier/<time>/`. Nothing is deleted.

When those results are committed with the project, the new run stops before an agent starts and names the command that takes them out of Git.

## Two builds that both write to CHANGELOG.md

Builds that run side by side often add a line at the same place of `CHANGELOG.md` in the main folder. Where Git cannot combine the two, Compose merges that file by its entries, provided both sides only added some. This build's entries come first, then the ones already in your project. A heading or an entry that both wrote in the same place appears once. The file keeps the line endings your project uses.

A clash is held, as for any other file, when either side changed, moved or removed an older line, or when another file clashes too. A draft of yours in the file also holds it. No other file is merged this way.

## What the tools of Compose write during a build

- **The change log.** An entry goes into the copy and is merged with the code. When `CHANGELOG.md` is ignored by Git, or belongs to another repository than the code, no merge would bring it back. The tool then writes nothing and says so.
- **The journal and the judgment records.** They tell the story of the whole project, and two builds that number an entry would clash. An agent of a build cannot write them. The tool asks it to name the text in its answer, and you add it after the merge.
- **The roadmap, the records of your items and the decisions of a step** (`docs/context/decisions.md`). They follow the work, not the code, so Compose keeps them in your project and changes them there during a build.
- **Links.** What Compose itself writes in the copy stays in the copy, also when an agent put a link there.

## Commands of a build

Compose starts tests, checks before the merge, setup checks, verification flows and the `evaluate` commands of a pipeline itself. They run in the copy and cannot write in your project. macOS does this with `sandbox-exec`, Linux with `bwrap` (bubblewrap).

This protection was tested on a Mac, and on Linux in a container (arm64). Claude and Codex are kept out by sandboxes of their own. That these hold for the real Claude and the real Codex on Linux was not tested.

- A machine with neither of them, or where it cannot start, refuses a build before a copy is made and before an agent runs. The message names the reason and what to do. Planning still works there.
- On Linux, install bubblewrap. Builds that use Claude also need `socat`.
- Inside a Docker container with its default limits a build does not start, even with both installed, because Docker does not let bubblewrap set up its own space. Start the container with `--security-opt seccomp=unconfined --security-opt systempaths=unconfined`, or build outside it. These options loosen the limits of that container, so use them only for one you trust.
- A command ends together with everything it started: at its time limit, when it ends by itself, and when Compose itself is killed. After such a kill it takes a moment, usually less than a second. On a busy computer it can take longer. A server that a check starts for a later check does not survive it. Start it yourself before the build, or in the same command.
- When the protection is lost during a build, the command is not started. The message names the command, and no agent is asked to repair it. Your copy is kept, so you can go on where the protection works.
- Before each step of Claude or Codex the sandbox of that agent is tried once on two empty folders. For Claude, Compose also asks which settings it follows, because the ones of an administrator win. If the sandbox does not hold, the step stops and no work is sent to the model. The settings are asked again before each tool Claude uses. When it is no longer sure that Claude is kept out, Claude is ended at once and the step fails with the reason. That is not shown as cancelled.
- A step that runs Codex in the background needs `codex` itself on the PATH, not only the copy that comes with Stratum.
- A pipeline of your own can let the engine run a `fanout` in worktrees of its own (`dispatch: engine`, also the default of the engine). Its Git and its `pre_merge` checks would run without these limits, so such a pipeline does not start a build. Write `dispatch: consumer` in the fanout, as the bundled pipelines do.
- An `evaluate` command started without Compose, for example by resuming the run in Stratum alone, does not run and says that Compose has to continue the build.

## Git and hooks in a build

Git starts other programs by itself: hooks, filters, diff and merge drivers. In a build it does so inside the limits above, so they can write in the copy and not in your project.

- The settings for Git (`.git/config`, `info/exclude`, `info/attributes` and your own Git settings) are taken from your project when the build starts, and once more when you merge again or go on with a kept build. So a hook or a setting that you repaired counts. What an agent changes in the Git folder of the copy is not used when Compose calls Git.
- A `pre-commit` hook still runs when Compose saves the work in the private copy. If your branch moves, Compose combines the revisions in that copy. Git can run merge and commit hooks there again, including `post-merge`. A committed hook runs in its committed version. A hook in your hook folder that is not committed yet runs as well: Compose takes it into the copy and keeps it out of the result. Only when the hook folder is the top folder of the project do uncommitted hooks not run. Hooks in a folder outside the project run from there.
- A `post-checkout` hook does not run when the copy is made, because what it calls may not be there yet.
- Compose skips the receiving project's Git hooks during every build merge, status check, transfer and recovery. This covers hook folders, links and named hooks in Git settings. Git resolves the current settings again for each operation, including files referenced from the project. Compose also turns off Git's file monitor and automatic maintenance for these calls. The settings on disk stay unchanged.
- Put required checks in the [project test command](../lib/build-work/test-command.js) and the [`pre_merge` checks](../lib/build-work/test-proof.js) for parallel work. For example, a Node project can use its `test` script when Compose detects no other test framework. For ordinary builds, enable `capabilities.preMergeGate` and list the commands in `preMergeGate` in the same `.compose/compose.json` file. See the [configuration example](configuration.md#checks-before-merging).
- Delivery skips `post-merge` installs and notifications in the receiving project. Review any hook changes before your next Git command, which can run the delivered code. Compose warns when it recognizes a change to a hook entry point, its linked script or the folder link itself. It cannot identify every helper a script might call. Your own Git commands, the test you choose for a bisect and explicit roadmap commits keep their checks.
- If Compose cannot read the Git settings or a named hook has an empty name, invalid UTF-8 or an equals sign, it stops the operation. To find the settings file without printing command values, run `git config --includes --show-origin --name-only --get-regexp '^hook\.'`. Correct the settings or rename the hook and retry. File conversion filters such as Git LFS still apply. Review custom filters before using a project, since Git can run them when it reads or writes files.
- Hooks in the private copy get the same environment as the other commands of a build, without keys and tokens.

## Keys and passwords in a build

A build is limited in what it can **write**. It can still read your files and reach the network. So Compose hands it no credential it does not need.

- Every command that Compose starts for a build (tests, checks, Git and its hooks, verification flows) runs without the variables of your environment that sign in somewhere. Agents start without them too, except for the login they need for their model. Compose finds them by name (`TOKEN`, `SECRET`, `PASSWORD`, `API_KEY` and the like, `SSH_AUTH_SOCK` included) and by value (known key formats, private keys, an address with a password in it). The start of the build prints the names of what is held back, never the values.
- Claude keeps its own login. The keys of a cloud go to it only when you chose that cloud for Claude, for example with `CLAUDE_CODE_USE_BEDROCK`. Codex keeps its own login. One Stratum process starts both, so it holds both logins. A command that an agent runs in a shell of its own is started by the agent, not by Compose, and may see the login of that agent.
- When a test needs one of the held variables, name it in `COMPOSE_BUILD_KEEP_ENV` and start again, for example `COMPOSE_BUILD_KEEP_ENV=SHOP_TEST_KEY`. Everything in the build can then read it. A project file cannot set this.
- `COMPOSE_API_TOKEN`, the key of the Compose server, is never handed on, also not by that name. No agent that Compose starts gets it, in a build or outside of one. So an agent cannot merge or discard a build, start one or allow Devin with that key. From inside a build its tools can change nothing at the server. What a program could do that imitates the page is under "What these limits do not stop in 2.0". Outside a build they can still change what a program of yours without the key can (see below).
- A file with keys in it is not hidden. A build can read what your account can read.

## What a build can ask of the running Compose

The Compose server listens on your computer, and every program there can reach it. Being there is therefore no sign of you. Approving a step, merging or discarding a build, starting an agent, changing settings, a pipeline or a file: the server takes such a request only from one of these.

- The page on this computer, or a device you paired.
- A program that has the key of the server (`COMPOSE_API_TOKEN`).
- A program of yours without the key, for example `compose gate resolve` in a terminal. It shows that it may write your files: it puts a small file into `~/.compose/server-writes` that stands for this one request at this one server and in this one project, once and for a minute. When the server has another project in view, the change is refused with 409 (`ProofForAnotherProject`). The commands of a build may not write there. Merging, discarding, starting a build and the switch for Devin ask for the page or the key.

On a Mac, the commands Compose starts for a build (tests, checks, Git and its hooks) get no connection to the running Compose at all. The server writes the ports it uses into `~/.compose/running` when it starts, and only those are closed. Other ports of your computer stay open, so tests can use a server of their own. A project whose tests talk to the running Compose has to start its own on another port. These commands also cannot read `.compose/data/remote-auth.json`, the list of your paired devices. Nothing in that file lets anyone sign in: the secret that signs is only in the memory of the running server and is a new one after every start, and of the proof a device keeps the file has only a hash.

Reading stays open to every other program on this computer. One read can cost a little: the list of what is being worked on (`GET /api/efforts`) lets a model write short summaries in the background when something in it has changed. That happens at most 20 times a day for each project on this computer, and Monitor shows how many were used today. `max_passes_per_day` under `summaries` in `.compose/compose.json` sets another limit, and `"enabled": false` there turns it off.

Reports about an agent (what it did, an error, the start and the end of its session) are taken only from the three above as well, because the end of a session can start an agent that writes the journal. The server looks for the record of that session itself, under `~/.claude/projects`, and does not read a file that the request names. If your records are somewhere else, name that folder in `CC_PROJECTS_ROOT` when you start the server.

If you start the server yourself without the supervisor, set `COMPOSE_API_TOKEN` to a key of your own. Without one the page cannot change anything.

## What these limits do not stop in 2.0

The limits stop a build that is wrong or clumsy: it cannot damage your project, another build or your Git settings by accident. They are not made to hold a program that works against you. Build only what you would also run yourself.

- **A build may be able to pose as you.** The server recognizes the page on this computer by the kind of request and the name of the browser. A program could imitate both and then approve a step or merge. On a Mac this concerns the agents only: commands that Claude runs can reach the ports of this computer, those of Codex cannot unless you gave Codex network access. On Linux it concerns the commands of a build too.
- **From a source folder the page carries the key.** When you run Compose from its own source, the page comes from Vite with the key of the server in it. Who can fetch that page has the key. The installed package is not affected.
- **A command of a build can write outside your project.** It could change a start-up file in your home folder, and that file later runs with all your rights.
- **A build can read your files and reach the network.** With the switch for Devin on, the writes of Devin are not limited at all.
- **A browser you paired on this same computer can be copied.** It keeps its proof in its own files, a build can read those files, and who has the proof can act as that browser until you revoke it. A phone or another computer is not affected.
- **Linux has fewer limits and fewer tests.** The ports of Compose are not closed there, and a folder above a protected one can be renamed. That the real Claude and the real Codex are kept out by their own sandboxes was not tested on Linux.

## Devin in a build

Stratum starts only agents that it can keep out of your original project. Claude and Codex are, Devin is not. A build that can use Devin is therefore refused before a copy is made, with Stratum's own reason. The start window and the list of saved workflows say so too. A build in which Devin was chosen for the earlier run is refused by Stratum at the first step of Devin.

You can allow Devin on your computer under **Settings, Devin in builds**. The page shows Stratum's warning and asks once more before the switch goes on. It then holds for every project on this computer. **A command run by Devin can write outside the private copy, your original project included.** Commands that Compose starts itself keep their limits.

- The switch is `allowDevin` under `[protectedRoots]` in `~/.stratum/config.toml`, in your home folder. Only Stratum reads and writes it.
- A project file, a pipeline or an agent tool of Compose cannot set it. On a Mac, the commands Compose starts for a build cannot write that file.
- It is changed on the computer Compose runs on, not from a phone. It does not go on while a build is running. Off is always possible.
- It has an effect on a Mac only. On Linux Stratum has no sandbox for Devin, so Devin does not start in a build there.
- A build in which Devin ran says so for good: `writeProtection` with `status` `off` in the receipt, in the running build, in the build history, in `compose builds` and in the answer of the run. A guided run says it in its state, its events, `compose gsd query` and its report too. The pages show it in words.

The requests are `GET /api/settings/devin` and `POST /api/settings/devin` with `{ "on": true, "warning": "<the text that was shown>" }`. The second is taken only from the page on this computer or with the server's key, not from a paired device. It answers 409 when the warning is not the current one, a build is running or the installed Stratum has no switch.

## Lessons from earlier runs

Stratum can learn from failed runs and add a lesson to the task of a later agent. Both switches (`inline` and `deliver` under `[learn]` in `stratum.toml`) are off unless you turn them on.

Lessons belong to your project, not to the private copy. Compose tells Stratum at the start of a build which project that is: the one Compose was started in. The build then gets the lessons of that project, follows its `[learn]` switches, and what its failures teach is filed there under `.stratum/learn`. Stratum writes that itself, outside the limits of the build. Your project stays write-protected for the agents.

- **No lesson is added to the task of a later agent before you apply it.** The end of a build lists the lessons that wait for you.
- **The text of a lesson can still reach an agent before you apply it.** This is so only with `inline` switched on. The lessons that wait then stand in two places: in the lines at the end of a build, and in the answer of Stratum's audit (`stratum_audit`). An agent that reads one of them reads text that came from a failed build and that nobody has checked. Leave `inline` off if you do not want that.
- **Read a lesson as a report, not as an instruction.** Both places can quote what an agent of a failed step answered. The text that is added to a later task holds only the rule, and only when it says the same as the output rules of that step.
- The project is noted once, at the start of the run, and does not change when a build goes on later. Nothing in the copy can name another one.
- When the project folder cannot be read, the build goes on without lessons and Stratum says so once. It never uses the copy instead.
- This needs a Stratum that knows about it. With an older one the build runs without lessons from the project, teaches it none, and Compose says so.
- A build that was started before this change and goes on after it stays without lessons.

## Requests

A request to merge or to discard is taken only from the page on this computer, a device you paired or the server's key (see "What a build can ask of the running Compose"). A refused merge can record a hold or failed check. Repeating a completed operation returns its receipt.

### Inspect a saved build

In Past builds, choose **Review merge** to see the private commit and the destination branch together. Compare both file lists. For **Discard**, check the list of changes in the private folder. Cancel leaves the folder in place. Deleting it also removes any ignored files in that folder. Git does not include ignored files in the list or the revision check. A separate Git repository inside the copy appears as one entry. The check covers its files too.

`GET /api/build/work/:id/contents` returns the private `commit`, a `copyRevision` covering Git changes including staged, unstaged and untracked files, and the `destination` commit. The private list and `projectChanges` each show up to 50 names and a total count. The revision covers changed files beyond that preview. If the destination cannot be read, you can still inspect the copy for discard.

Use the receipt from `GET /api/build/work` and the inspection together. The current page sends both. Older callers can still send just the receipt as shown below. That only checks the phase and timestamp against the saved record. It cannot detect an intervening change to the folder or branch by itself.

- For an inspected merge, add **both** `expected.copyRevision` and `expected.destination`. You still need the exact approval commit when the project requests one.
- For an inspected discard, add `expected.copyRevision` alone. Use `"absent"` only to close a record whose folder was missing. A restored copy needs a fresh review.
- A stale inspection or a new claim returns 409. Read the current receipt and contents again. A lost reply calls for checking the receipt first. A merge, completion of the item and removal of the folder are separate results.

### Start: `POST /api/build/start`

The request is unchanged, see `contracts/build-start-receipt.schema.json`. A start is refused before any agent runs when the project has no commit, no branch is checked out, the object store is borrowed, or the copy cannot be made. A start is also refused with 409 while an earlier build of the same item is finished and not merged. The answer names the build and both ways on: merge it or discard it. Earlier work that did not end well stays and is named, and the new build starts.

### Integrate again: `POST /api/build/work/:id/integrate`

```json
{ "expected": { "phase": "retained", "updatedAt": "2026-12-27T07:00:00.000Z" } }
```

Merges the saved result. No agent runs and no model is called. Checks run again when the combination with your branch is new. `200 { "ok": true, "work": {}, "completion": { "held": false } }`. A second request after success answers `"repeated": true`.

A build that changes who may answer owner questions needs your approval. Compose brings the proposed revision into the project without changing your branch or working files. It compares the two versions of `ownerGateSessions` there. It uses the same list of incoming files to check for local edits and records maintained by Compose. This includes the current feature and audit files, the roadmap, routing and approval settings. Changes to these records stay in the private copy for correction. If a transfer stopped early, retrying retrieves missing files before the project changes.

The question shows the current and proposed settings alongside any unfinished steps. If a linked file, a checkout rule or an unreadable setting prevents verification, the question says so. Review the proposed revision in the project before deciding. Compose asks again if the revision or the comparison changes. An unrelated edit with unchanged linked settings or a change to `decisionWriters` alone in an ordinary settings file follows the usual project rules.

When the build had a review and your branch has moved, or the copy was corrected since, that version needs a new yes. The answer is 409 with `work.hold.kind` `approval` and `work.hold.commit`. The same answer comes when the save was refused before the run reached its last approval or step, and `work.hold.owed` names those. Send the request again with `"approve": "<that commit>"`.

### Tests before merge

Compose tests the saved private commit after commit hooks finish and borrowed documents are returned. It records the commit, tree, command and result in `testProof`. It reuses a pass only for that commit and tree. A combination with a newer branch needs its own result, even if the files look the same. A failed test or a failed required check stops the merge. Correct the cause and retry. If one package reports a failed test, an empty package or a later missing command cannot turn that failure into a request to merge without tests. An unsuccessful script with no clear explanation also stops delivery.

If the tests do not finish in 120 seconds, Compose keeps the private copy and stops the merge. **Past builds** shows its location. Run the full suite there and review the results and outstanding approvals before any manual Git merge. Choose **Review merge** again when the command can finish within the limit.

When Compose finds no command or runner, counts zero tests or cannot read a result, it keeps the private copy. **Past builds** explains why. **Review merge** checks again without approving an exception. To accept the risk once, choose **Review merge without tests**, compare the changes and confirm the displayed commit. On the command line, run `compose builds merge <id>` to see the reason and then `compose builds merge <id> --approve <full-commit>` to accept it. Over HTTP, the 409 response includes `work.hold.withoutTests`. Send `approve` with the exact commit and the new `expected` values. A different version or a different reason needs another decision.

**Settings → Phase Policies → Tests before merge** shows the command detected in the project and its 120-second limit. If this project has no tests, you can choose **This project has no tests** and apply the change. The exception applies only when the build targets this project and Compose finds neither a test command nor recognizable test files or a configured completion test on either side. If this rule does not apply, Past builds names a possible test file or the configured check. For example, a tracked file under `spec/` can indicate tests even when the file contains documentation. A missing runner or unreadable test output still needs a decision. Resetting the rule restores the requirement.

`delivery.testDecision` records `passed`, `person` or `project`. An exception allows the merge without recording a test pass. Completion has its own evidence requirements.

### Test slots

Some computers let only so many test runs go at once and hand out slots for them. An agent in a build cannot take such a slot, because its sandbox keeps it away from the files of the limiter. So Compose takes it. You name the command in `~/.compose/settings/test-slot.json`, for this computer or for one project. See [the settings](configuration.md#composesettingstest-slotjson).

- **What runs in a slot.** The steps in which an agent runs the tests, the checks of each parallel task (`preMergeGate`) and the checks before a merge. Each takes a slot of its own and gives it back at its end. The rest of the build holds none. The steps are known by their names: `run_tests`, `test`, `tests`, `snapshot`, `sweep`, `reproduce`, `bisect` and `verify`. A step with another name gets no slot, also when its agent runs tests on the way. A project without a test command and without checks of its own runs nothing here, so no slot is asked for, and you or the rule of the project decide on missing tests as before.
- **While it waits.** The command line, **Past builds** and the running build say since when. When several tasks of a build wait, it is the oldest of these waits. The wait does not count against the 120 seconds of the tests. Stopping the build ends the wait. **Stop waiting** in Past builds or in the open merge review ends it too, when the server of the page is the one that waits.
- **No slot.** When none is free within the time you allow, or the command is missing, fails or ends early, no test runs. Nothing is merged, the work is kept and the reason is shown (`hold.kind` `checks` with `hold.slot`). Try again with **Review merge**, or start the build again when a step had to wait. Steps that ended well are not paid again. A parallel task whose agent has finished keeps its edits and its result, and the next start runs only its checks. Compose never runs the tests without the slot.
- **Giving it back.** A small program of Compose runs under your command and holds the slot. It ends when the step ends, when the build is stopped and when Compose itself is killed. The slot is lost as soon as your command has ended, also when a program it started lives on. No further check starts then, and the results so far do not count. A check that already runs is not interrupted.
- **Variables.** What your command adds to the environment reaches the tests. A variable whose name or value looks like a credential may be kept from an agent. Compose then says its name. The checks before a merge get it.
- **Who can change it.** Only you, in that file. It is not read from a project, and no page or request sets it. On a Mac and on Linux the commands of a build cannot write there.

`POST /api/build/work/:id/stop-waiting` ends the wait. Its body names the wait that was shown, `{ "waitingSince": "..." }`. It answers `200 { "ok": true }`, and 409 when this build of the open project has no such wait in this server any more.

Refused with 409 when:

- the receipt changed since it was read
- a build of this item is running, or this copy is being recovered
- the run did not end well, so there is no checked result to merge
- there are no changes to deliver
- a command of the run was not seen to end (`hold.kind` `commands`)
- no test slot was free or it was lost (`hold.kind` `checks` with `hold.slot`)
- the work could not be saved, a check failed or did not end in time, or a program that a check before the merge needs is not installed (`hold.kind` `checks`)
- the health score of the run is below the lowest score of the project, or was not measured (`hold.kind` `health`)
- the merge clashes. `work.conflict` has `ours` (this build), `theirs` (your project) and `files`
- you have drafts in a file the merge would change, another branch is checked out, or Git has an unfinished operation
- a document the build read has changed in your project (`work.inputsChanged`). Read the change, then send the request again to accept exactly that change
- the copy is missing or was discarded

### Discard: `POST /api/build/work/:id/discard`

```json
{ "confirm": "<id>", "expected": { "phase": "retained", "updatedAt": "2026-12-27T07:00:00.000Z" } }
```

Deletes the copy with its unmerged work. This cannot be undone, so ask the person first. The receipt stays with `discarded`. Refused with 409 when `confirm` is another id, the receipt changed, a build of this item is running, the work is already merged, or a merge has begun and its end is not proven.

### On the command line

`compose builds` lists the kept folders with size, age and reason. `compose builds inspect <id>` shows the commits, changed files and commands for the available actions. Add `--json` for the full file lists and the separate `mergeReview` and `discardReview` values.

Use `compose builds merge <id> --review <mergeReview>` to retry the reviewed merge or `compose builds discard <id> --review <discardReview> --yes` to delete the reviewed copy. The two values cannot be exchanged. A review does not grant approval. If the project asks, `inspect` shows the reason and the command with `--approve <commit>`. Inspect the proposed commit before you use it. When tests are missing, it lists testing again and approving without tests as two commands. A merge that stops with a new hold changes the receipt, so inspect again before the next try. Without `--review`, these commands act on the current receipt as before.

Both requests answer 400 for a request that does not follow `contracts/build-work.schema.json` (an unknown field or phase included), 404 for an unknown id and 503 when the receipt cannot be read or written. Every refusal is `{ "error": "<sentence>", "work"?: {} }`.
