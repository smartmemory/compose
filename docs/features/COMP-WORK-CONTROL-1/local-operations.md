# Edit links and hand off a review

[API plan](api-mcp.md) · [Link contract](../COMP-WORK-LINKS-1/relationship-contract.json) · [Review contract](assignment-contract.json) · [Recovery](../COMP-WORK-RECOVERY-1/plan.md)

This opt-in pilot uses a local project journal. Keep signing material and mailboxes out of source control. Use a disposable project for rehearsals. The examples use the same service for MCP, guarded local HTTP and the CLI. The worker profile and notification settings stay outside the agent API.

## Use the graphical editor

Start Compose in the configured workspace. Open **Work → Work relationships**. Search by work ID or description, including work without a reviewer. The filing shows original intent. The diagram shows approved links. Add a link, replace or remove an existing one, or open **Change history** to reverse an event. Target choices come from the registered catalog and operator-approved targets. Standalone records need a reason.

Review both diagrams and the preview digest. Ask the operator to check the proposal and issue the exact grant described in step 4 below. Enter its ID and apply. Check the new version and history. If the workspace or version changes, reload before trying again. A failed response can follow a committed edit, so check history before issuing another grant.

The editor uses the local, token-guarded `POST /api/work-control/editor` for choices and the ordinary status and submission routes for decisions. It cannot create grants or change the catalog. Keep access local. For an enrolled portfolio, the authorized project reads feature IDs and revision directly from the [current plan](../COMP-ROOM-ROADMAP/model.md). Reopen the editor if it changes. Legacy projects keep their private catalog and local inventory.

## Correct a relationship

1. Call `work_status` with `{"work":"DOCS-25"}`. Read the current version, `relationships.links` and `relationships.history`. The initial `intake` preserves the original citations. Approved contribution edits change the active feature search results, including when the last contribution is removed.
2. As a participant with the `link` role, send this preview to `work_submit` or the equivalent local submit operation. The version must match the last reading. Use a filed work ID. For a legacy record, use the typed preview contract with a digest-pinned project-relative JSON source proving its identity.

```json
{
  "relationship": {
    "work": "DOCS-25",
    "baseVersion": 1,
    "reason": "Release notes belong to the navigation feature",
    "edits": [{
      "op": "add",
      "value": {
        "kind": "contributes",
        "target": {"project": "web", "feature": "APP-1", "catalogRevision": "r1"}
      }
    }]
  }
}
```

3. Review `detail.before`, `after`, `catalogs`, `source`, `unresolved` and `previewDigest`. The private preview is saved separately. A conflict returns no actionable command. For a replacement supply `previous` and `previousEvent` from the current link alongside the new value. For removal omit the new value. Include every related change in the same preview.
4. The host administrator supplies the authoritative catalog and the exact grant in the private policy. For this example the catalog entry is `"catalogs":{"web":{"revision":"r1","features":["APP-1"],"localRevision":"local-1","localFeatures":["APP-1"]}}`. Each grant in `grants` needs a unique `id`, the authenticated `actor`, `operation` of `apply` or `reverse`, the exact `previewDigest` and a future UTC `expires` time. Cross-project and non-feature targets also require the exact edge in `targets`. Agents cannot issue these grants through the service.
5. Add the approved grant ID as `change.authorization` on the returned command. Submit `{"command": …}` with the same context. Confirm `readBack.canonical` and recover the receipt by idempotency key after a lost reply. The service checks the journal separately from external mirrors. Replaying a superseded edit can return its original receipt and a current conflict.
6. To reverse a correction, submit a new preview with `reverseEvent` in place of `edits`. Review and authorize the inverse. Intervening changes to affected edges prevent a blind reversal. Each work item has its own receipt. Keep successful items when resuming a batch.

## Hand off to a local reviewer

- Use the [host policy](api-mcp.md#local-pilot) with a valid Ed25519 public key. Give the reviewer a dedicated absolute, canonical directory in `participants.reader.reviewMailbox`. Create the directory in advance. Keep it private to the local transport. Each route needs a separate mailbox. Increase `routeRevision` on key or destination changes. Keep old evidence for reconciliation.
- In a **separate private profile directory**, provision `reviewer.pem` as an owner-only Ed25519 private key and `reviewer.json` as the binding below. The reviewer CLI reads the private key locally. Neither the request nor the server accepts key material. The local file transport assumes a trusted workstation with access to the exchange directory. Separate profiles on a shared OS account provide a rehearsal environment. They do not prove independent human identity.
- Set `COMPOSE_WORK_MONITOR=enabled` explicitly for a host authorized to deliver reviews. With this option the 30-second startup workspace check publishes offers, reconciles signed replies and checks overdue attempts. For a one-off pass run `node bin/compose.js work-control tick --root HOST` as the configured requester or controller. The CLI never launches an execution job. An offer can expire without acceptance. Once accepted, overdue work requires reconciliation before reassignment.

```json
{"workspace":"example","project":"web","participant":"reader","routeRevision":"1","mailbox":"/absolute/private/exchange"}
```

Read `node bin/compose.js work-control inbox --root PROFILE`. Check the project, attempt, brief digest and criteria. To accept, send the following JSON on stdin to `node bin/compose.js work-control respond --root PROFILE --work DOCS-25 --wait 45`. Replace the version and timestamp with the current item version and a future deadline inside the configured window.

```json
{"baseVersion":2,"change":{"op":"accept","firstStep":"Check citations","firstEvidenceBy":"2030-01-01T10:00:00Z"}}
```

Use `receipt.version` from each applied response for the next change. See `node bin/compose.js work-control respond --help` for examples of all four actions. On a busy session, the requester can set an explicit `acceptBy` within the host deadline policy at preparation. The default is the shorter of 15 minutes and the policy limit. Send `progress` with `evidence`, then `submit` with `result`. Each uses a project-relative locator, SHA-256 digest and `checkAt`. A worker adapter can supply its full typed command as `{"delivery": …, "command": …}`. Compose checks its actor, request, attempt and version before signing. Only the designated verifier can accept the return or request correction.

`--wait` accepts 0–300 seconds. An applied reply includes the exact receipt and refreshed item when available. A queued reply carries a short reference and expected version. Match that reference in the inbox before resending. A rejected reply requires a fresh reading. Preserve the original operation key for authoritative lookup in `work_status`. A lost receipt can be rebuilt from the journal. Reviewers cannot infer approval from delivery or a deadline.

## Optional Claude session notification

Leave `COMPOSE_REVIEW_WAKE_FILE` unset for mailbox-only operation. To notify one registered session, the operator can set it to an absolute private JSON configuration path in the host process. Bind `root` to the canonical host root, `projectRoot` to the registered project directory if different, and `mailbox`, `workspace`, `project`, `participant` and `routeRevision` to the corresponding reviewer settings. Set `profile` to the absolute reviewer profile path, `session` to the recipient name and `from` to the sending mailbox.

The optional bridge uses the local operator's `~/.claude/scripts/peer_send.py`. It respects throttling unless explicitly configured with `immediate: true`. The notification directs the session to read the inbox. It includes no brief contents, private key or approval. Only a confirmed non-send releases the reservation for retry. A held message remains queued with the peer service. If the sender crashes or reports uncertainty, reconcile the recipient's session and the host's private notice record before any further contact. Restarting the server preserves the reservation.

## Checks and limits

- [Relationship service](../../../lib/work-link-service.js) and [tests](../../../test/work-intake.test.js) exercise corrections, removal, reversal, history and search.
- [Handoff checks](../../../test/work-handoff.test.js) use disposable keys and real CLI processes. They cover stale responses, missing acknowledgments, route isolation, notification reservations and a registered project in a separate directory.
- The operational queue, historical backfill, executor launch and existing timers remain separate. Preserve the old project journal before enabling any pilot writer. Disable new offers and reconcile outstanding replies before switching off a mailbox.
