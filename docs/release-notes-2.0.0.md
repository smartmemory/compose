# Compose 2.0.0

28 December 2026. This page is for people who use Compose. Every single change is in the [change log](../CHANGELOG.md).

## What is new

- **Each build works in its own copy.** A build that changes code starts from the last commit of your branch and works in a private copy of the project. Your open files stay as they are. Several builds can run side by side.
- **Merge or discard.** When a build has ended well and its checks passed, Compose merges the result into your branch. When something stands in the way, the copy stays and says why. You merge it later without running an agent again, or you discard it. Both are on the page, on the phone and in the terminal (`compose builds`).
- **Approvals show what they are about.** You see the version before, the version after and the changed lines. A yes counts for exactly the version you saw.
- **The server asks who is there.** Earlier versions let any program on the same computer start an agent. 2.0 closes that. A change now needs the page on this computer, a paired device, the key of the server, or a proof that the program may write your files.
- **Phones.** A paired phone shows running and past builds and answers approvals. It stays on its own project when you open another one on the computer.
- **Lessons from failed runs, off by default.** Stratum, the engine under Compose, can collect lessons from failed builds and keep them in your project. A lesson is added to a later task only after you apply it.

## Before you upgrade from 0.7.3

Make a backup first. [Back up before you upgrade](install.md#back-up-before-you-upgrade) has the commands. Then run `compose update`.

Your features, their statuses, the roadmap and your ideas are taken over as they are. We checked this with a small project made with 0.7.3: after 2.0.0 was installed over it with `npm`, `ROADMAP.md`, `ideabox.md` and `.compose/compose.json` were the same to the byte.

- **Node.js 24 or newer is recommended.** `node --version` shows yours. On version 22 `npm` prints a warning, because the engine asks for 24. 2.0.0 did run on 22.22.3 when we tried it.
- **A Mac, or Linux with bubblewrap.** Builds that change code do not start without the write protection of the system. On Linux install `bubblewrap`, and `socat` too if you use Claude. In a Docker container the build needs two extra options, see [Commands of a build](private-builds.md#commands-of-a-build).
- **Git.** A build that changes code needs a project with at least one commit. Files that are not committed are not part of the build, except the documents of the item itself.
- **A build that 0.7.3 left open can go on.** `compose build <item>` continues it and merges it. It may print "Resuming from step: undefined", which does no harm. To give it up, run `compose build <item> --abort`, and later `compose build <item> --fresh` to build it from the start. Stop a build that is still at work before you upgrade.
- **Your workflow files stay as they are.** Compose does not replace files that are already in `pipelines/`, so your project keeps those of 0.7.3. To get the new ones, move yours to another folder and run `compose init`. A workflow of your own that lets the engine run a `fanout` in worktrees of its own does not start a build any more. The message names the line to change.
- **Devin is off in builds** until you allow it in the settings. On Linux it does not run in a build at all.
- **Code in Git submodules** is not in the copy, so such a project is refused. [Private builds](private-builds.md#what-the-copy-has-and-when-a-build-does-not-start) says how to build without that code.
- **Your own scripts** that send changes to the server need its key in the header `x-compose-token`.
- **Old shell hooks.** If you added `agent-activity-hook.sh`, `agent-error-hook.sh`, `session-start-hook.sh` or `session-end-hook.sh` to your Claude settings, remove them. Compose does not need them any more.

Paired phones stay paired and connect again by themselves.

## What the limits do not stop

The limits stop a build that is wrong or clumsy. They do not hold a program that works against you. Build only what you would also run yourself.

- **A build may be able to pose as you.** A program could imitate the page on this computer and then approve a step or merge. On a Mac this concerns commands that Claude runs, and those of Codex only if you gave Codex network access. On Linux it concerns the commands of a build too.
- **A paired browser on this same computer can be copied.** A build can read the files of that browser and act as it until you revoke it. A phone or another computer is not affected.
- **From a source folder the page carries the key of the server.** Who can fetch that page has the key. The installed package is not affected.
- **A build can write outside your project,** for example in a start-up file in your home folder. That file later runs with all your rights.
- **A build can read your files and reach the network.** With Devin switched on, the writes of Devin are not limited at all.
- **Linux has fewer limits.** The ports of Compose are not closed to a build there, and a folder above your project can be renamed.
- **Reading is open to every program on this computer.** Reading the list of what is being worked on can also let a model write short summaries, at most 200 times a day. `"summaries": { "enabled": false }` in `.compose/compose.json` turns that off.
- **A lesson that waits for you can be read by an agent** when you switched `inline` on. It stands at the end of a build and in the engine's report of the run, and it can quote what a failed step said.
- **The health score is not looked at again** when a saved build is merged once more after you approved it.

## What was not tested

- No full job with real agents was run on this version. The builds of the upgrade check ran with stand-ins for the agents too.
- The write protection of Compose was tested on a Mac, and on Linux in a container (arm64). That the real Claude and the real Codex are kept out by their own sandboxes on Linux was not tested.
- The phone pages were tried in a phone-sized browser window, not on a real phone.

## How to go back to 0.7.3

1. Merge or discard the builds that `compose builds` lists. 0.7.3 does not know their copies.
2. Stop Compose and make a new backup.
3. Run `npm install -g @smartmemory/compose@0.7.3`, then `compose setup`, and `compose init` in your project.

Paired phones stay paired. 0.7.3 writes the secret for their sign-in into `.compose/data/remote-auth.json` again, where a build can read it. 2.0 takes it out at its next start.

We went back this way in the project of the upgrade check: 0.7.3 opened it with its features, statuses and ideas. It can list features twice in `ROADMAP.md` after a status change. `compose roadmap generate` puts that right once you have upgraded again.

0.7.3 reads your features, statuses, ideas and open reviews, but does not keep everything the way 2.0 wrote it. [Go back to an earlier version](install.md#go-back-to-an-earlier-version) says what changes, and how to check that the right version answers.
