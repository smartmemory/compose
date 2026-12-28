# Pausing triage and restoring ideas

[Ideas plan](../COMP-ROOM-IDEAS/plan.md#triage-and-restoration) · [Design](../COMP-ROOM-IDEAS/design.md#triage-and-restoration) · [Readiness](readiness.md) · [Backend audit](wave-audit.md)

December 20, 2026 · `codex/idea-triage` from `07238dec`. Chrome used a temporary enrolled workspace, the local record provider, actual API routes and a Vite app at 1380 and 390 px. All modifications were confined to disposable workspaces.

## Decisions through interruption

Flow 036 · Start with five untriaged records sharing tags. Set P1 by keyboard, skip the second and close the dialog. Insert a sixth related record and reload. **Resume triage** returned to three of five with the same comparison handles, P1 and skip. In a separate check, following a related idea and using Back preserved the queue.

An independent P1 update before the third decision caused the attempted P0 change to conflict. The dialog showed P1 and waited for review. Reviewing the new version and choosing P2 changed the intended record. Canceling promotion on the fourth left its links and position intact. Disconnecting after a successful Kill response left the decision unconfirmed. Reload showed the stored reason. No second write occurred. **Leave for review** kept the uncertainty in the summary.

Preview and approve a feature for the fifth idea. Reload at the receipt. The summary listed P1, skipped, P2, needs review and promoted against the original handles. The new idea and the skipped one were available to the next review. A separate one-item queue retained its summary after the final Kill and opened the killed record even with zero untriaged items. **Done** cleared the checkpoint.

| [Rehearsal copy](readiness.md#idea-restoration) | On board | In queue | With related ideas |
| --- | ---: | ---: | ---: |
| Compose | 36 | 29 | 20 |
| SmartMemory | 952 | 304 | 301 |

For every entry, an independent calculation using the API matched the ordered handles and up to three related ideas. Each copy received one P1 edit. Reload, continue and end early on the narrow layout. The server retained exactly one changed record. [Decision tests](../../../test/idea-triage.test.js) cover overlap, order and delayed replies. Recovery requires the original tab and usable session storage. Closing that tab can lose the local summary.

## Lifecycle and history

Flow 034 · Open a card, enter a reason, then change its priority from another client. The old confirmation returned 409 without moving the idea. Reopen Kill and confirm the new decision. Open the graveyard and restore the idea. Its desktop and mobile history showed the original reason and both dates. Killing it again from the phone layout retained the first decision. Earlier [approval and return checks](readiness.md#idea-promotion-and-return) cover the reverse feature link.

[Service tests](../../../test/idea-lifecycle.test.js) cover a wrong workspace, concurrent removal, stale restoration, two cycles through CLI and MCP, and a promoted record retaining its destination, source and discussion after restoration. The workspace's canonical records carry history. Markdown alone cannot recover it. Remote provider persistence, live historical cleanup and a paired physical phone remain separate release checks.

## Previous deployment

Before this change, the local app restarted at `07238dec` from the verified remote main revision. Read-only Chrome checks on both layouts found 1,014 source headings, 962 distinct IDs and 51 references in the held SmartMemory source. Portfolio returned 2,144 SmartMemory rows and 488 planning-only Compose rows. The qualified link opened COMP-ROOM-IDEAS. No browser errors or writes occurred. The original source file compared byte for byte with the preserved copy.
