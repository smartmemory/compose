# Roadmap history and recovery

[Controlled changes](model.md#controlled-changes) use one writer per enrolled workspace. The canonical records answer what is true now. A numbered receipt records when a change happened, the actor, reason, request and exact before and after values. Compose uses its checksum chain for History, undo and safe retries.

## Set up another workspace

1. Use a private Git repository at the enrolled workspace root. Commit the active portfolio, catalog, aliases, enrollment receipt, manifest and canonical records. Verify that a clone with the same workspace name opens the roadmap.
2. Review any existing numbered receipts and their full before and after images before publishing. Keep confidential information out of roadmap records and change reasons. Resolve any pending change before enabling Git.
3. Allow the directory `.compose/roadmap-changes/` in the root ignore rules. Commit the following exact contents as `.compose/roadmap-changes/.gitignore` with a final newline, together with the complete existing numbered chain. This file opts the workspace into automatic local commits. A workspace with the original single wildcard retains local-only behavior.

```gitignore
# Compose roadmap Git v1
*
!.gitignore
![0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9].json
```

4. Run `compose roadmap durability status` from the root and check that `managed` is true. Configure the host writer separately. The host must have a Git identity and a checked-out branch. Use the updated writer on every client.
5. For each approved write Compose commits only the changed records and one receipt. A [bulk edit](../COMP-ROOM-ACCEPTANCE/enrollment.md#bulk-editing) has one sequence number across all its records. Review and push these commits through the usual repository workflow. The service never pushes. Keep one writer checkout. If branches diverge, reapply the intended changes through Compose on the current branch. Renumbering events breaks the chain.

## What to keep

| Data | Treatment |
| --- | --- |
| Canonical roadmap, hierarchy, dependencies, delivery selection and numbered receipts | Git. One commit per approved change after setup. |
| Legacy lifecycle changes, work handoff receipts, portable workflow settings | Run `compose roadmap durability export`, inspect the files under `.compose/history/`, then commit and push the reviewed files. Allow only `lifecycle.json`, `work.json` and `workflow.json` there. Re-export at handoff or before a migration. Shorter or divergent histories require reconciliation. |
| Ideas, document journals and workflow definitions | Keep their existing source files versioned in the owning repository. |
| Import evidence and replay, raw feature events, work journal with the pinned evidence it cites, decisions, vision and relationships, graph positions and daily ledger | Private backup. The raw streams can contain local paths, notes and operational details. The portable export omits free-form reasons from legacy events. |
| Permissions, accounts, host configuration and credentials | Configure separately on each host. The workflow summary grants no access. |
| Pending writes, delivery queues, locks, caches, live state and cursors | Keep local. Reconcile outstanding deliveries with the controller before resuming operations. |

## Recovery drill

Run the commands at the workspace root. Use a new directory under an existing private parent outside the repository.

```sh
compose roadmap durability status
compose roadmap durability export
compose roadmap durability backup "$HOME/compose-backups/project-YYYYMMDD-HHMMSS"
```

Record the reported checksum with the Git revision. Protect the private directory and copy it to an approved separate backup location. The files have restricted permissions and are unencrypted. This command takes a point-in-time copy of the listed files. Pause other record producers for a consistent cut. The roadmap and work journal are locked during the copy.

On a new machine, clone the matching revision using the same workspace identity. Check the feature and history counts before restoring private data. With writers stopped, run the following from the new root.

```sh
compose roadmap durability restore "$HOME/compose-backups/project-YYYYMMDD-HHMMSS"
compose roadmap durability status
git status --short
```

Restore checks the enrollment, journal tip and file checksums. It skips identical files and refuses to overwrite changed files. A backup or restore stops when an evidence file the work journal cites is missing or changed. If an older backup lacks one, put the exact file in `.compose/data/work-control/evidence/` and restore again. Verify counts and linked tasks and confirm that Git is clean before establishing host permissions. A portable checkout alone can display the roadmap and exported changes. It cannot reconstruct private tasks or run a controller.

## Interrupted changes

If an approved change reached disk but its Git commit failed, correct the Git issue and retry the exact request or run `compose roadmap durability recover`. Recovery checkpoints the exact changed records and their receipt. A partially installed batch is rolled back to the original records before retry. A fully installed batch is recorded once. An interrupted intent whose record still equals its original value is discarded. Review an unexpected third value manually. Avoid manually staging these files, deleting a receipt or resetting the working tree.

The [recovery tests](../../../test/roadmap-durability.test.js) exercise clean clones, retries, undo, Git hook failures, checksums, partial writes and unrelated staged edits.
