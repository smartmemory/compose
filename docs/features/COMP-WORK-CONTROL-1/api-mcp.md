# Compose work API and MCP plan

**Related documents** · [Execution interface](execution.md) · [Edit links and hand off a review](local-operations.md) · [Work control](plan.md) · [Design](../COMP-ROOM-ACCEPTANCE/control.md) · [Intake](intake-contract.json) · [Assignments](assignment-contract.json) · [Relationships](../COMP-WORK-LINKS-1/relationship-contract.json) · [Recovery](../COMP-WORK-RECOVERY-1/recovery-contract.json) · [Roadmap](../../../ROADMAP.md)

**Status** · Proposed public boundary. Structured intake and review are available in the opt-in local pilot. Treat wider adoption, automated starts, migration and deployment as separate decisions.

**V2.1 · [Session views](session-views.md)** adds a [read-only projection](session-view-contract.json) for contextual Ask, Agent workspace and autonomous run inspection. It reuses the work service and leaves Phase 1 commands and activation unchanged.

## Decision

Use a single Compose work service. The MCP server is the usual entry point for agents. People can type a sentence in Compose. The browser and CLI present the same draft and receipt. A caller can propose an action. Only Compose may resolve identity, authorize a change, record the result and schedule the next check.

A separate implementation per client would let each client evolve independently, but each would have to recover a lost response and interpret project membership correctly. A network-only service centralizes administration but would make local use depend on connectivity. Start with one service module called directly by local transports. When a workspace is hosted, its clients must call its authoritative server and must not fall back to local writes on disconnection. Offline clients may keep drafts.

## One request, end to end

A user asks for a review of a change in a module. Compose resolves the registered root and module, checks for existing work, and presents a draft with the reviewer, expected evidence and deadline. If two projects match the work, show both candidates and the reason. A confirmed submission records a request and returns a receipt. A message announcing the assignment is a delivery event. The worker must accept the exact attempt, provide progress and return the artifact. A different authorized participant verifies that revision. Monitor shows the next actor and due time throughout.

```text
Person → Compose UI → HTTP ┐
Agent  → MCP tools ────────┼→ work service → scope and policy → durable journal
Tool   → CLI ──────────────┘                                     ↓
Monitor ← status, receipts and timeline ← reconciler ← execution evidence
```

## What belongs where, and who acts

- **Project and module** answer “where does this work belong?” A working folder can suggest these values. Keep the observed folder, match rule and confidence with the suggestion.
- **Feature links** answer “what does this contribute to?” Require evidence for each link. One task can span several features. Preserve standalone work and unresolved associations separately.
- **Assignee** answers “who accepted this attempt?” An offer to Claude only becomes an assignment in progress upon acceptance. Compose tracks who must act next.
- **Owner decisions** stay with the person authorized to make them. A project match or assignment confers no approval rights.

## Folder and identity rules

| Level | Authority | Constraint |
| --- | --- | --- |
| Workspace | Bound Compose host and workspace ID | A client cannot change the host by supplying a path. |
| Project | Configured root and project.name in .compose/compose.json | A registered name is stable when a checkout moves. Single-project fallback to the workspace ID must be pinned before a move. |
| Module or repository | project.modules and canonical directory | Resolve aliases, select the most specific registered folder and reject duplicate declarations. A repo outside the registry cannot match by name prefix. |
| Feature | Project or module catalog at paths.features | Validate an exact code at the recorded revision. Distinguish the primary project from a contributing module. Cross-project links need an explicit grant. |
| Work | Stable work ID within the workspace and project | Work can contribute to several features or stand alone with a reason. A lane identifies a queue. |
| Assignment | Request, assignment revision, attempt and executor mark | Do not infer a new attempt from a filename, label or process ID. Preserve previous attempts after a transfer. |

Use [the project model](../../../server/project-model.js) (existing). Feature folders keep their current locations. Shared operations folders, external catalogs, generic project-root job directories and private captures cannot establish a historical project association on their own. Keep historical folder proposals separate from accepted links. Pin the original file, launch and reviewed mapping. Recheck their digests and folder registration before use. No bulk moves or silent default project.

## First service boundary

| Intent | Agent tool | Local HTTP | Behavior |
| --- | --- | --- | --- |
| Prepare a filing or review | work_prepare | POST /api/work-control/prepare | Resolve scope and current version, validate input, list missing fields, return a draft for inspection. No writes. |
| Submit one operation | work_submit | POST /api/work-control/submit | Revalidate actor, scope, evidence, version and action. A new offer must match its prepared digest. Return a receipt or explicit refusal. |
| Search work or read back an operation | work_status | POST /api/work-control/status | Search the bound project or return one record and its receipt by key. Never repeat delivery. |
| Monitor work | work_status for one work item | GET /api/work-control | List scoped summaries with next action, responsible participant, verification history and last observation time. |
| Compare handoffs of a period | None | GET /api/work-control/comparison | On time, late and recovered attempts between two dates. [Contract](../COMP-ROOM-LEARNING/handoff-comparison-contract.json). Read only. |

[Service](../../../lib/work-service.js) (new) owns draft and submission semantics. [HTTP](../../../server/work-control-routes.js) (new), [MCP](../../../server/compose-mcp.js) (existing) and [CLI](../../../lib/work-control-cli.js) (new) are adapters. Keep one command schema and test the same cases through each adapter. Existing feature filing through add_roadmap_entry and feature relationships through link_features retain their current contracts. A work request cannot implicitly add a roadmap feature, grant an approval or mark a release complete.

Free text is preserved as a description. A filing requires a deliverable and criteria. A review also needs evidence and a registered reviewer. A successful draft is neither an authorization nor a reservation. For an accepted write, persist the command, digest, receipt, assignment, next check and delivery obligation under one lock. An identical retry returns the original result, even if the version has advanced. Reject reuse of a key with changed content. On a lost reply, query status by key before retrying.

## API and MCP rollout

Design and version each operation in the service first. Test its JSON input, output, refusals, persistence and replay before exposing it to agents. Publish matching examples for HTTP, MCP and CLI. Preserve the existing v1 contracts until every consumer can read the next version. Each new client must detect unsupported operations before requesting a change.

| Stage | Service capability | Entry point and authority | Evidence needed to advance |
| --- | --- | --- | --- |
| 1. Review pilot | Draft, offer, accept, progress, block, submit, verify or retire | Local orchestrator uses the three tools above. Reviewer signs returns. Verifier checks the result. Monitor is read-only. | One receipt per operation across restarts, wrong-actor refusal and a fresh attempt after a changed brief |
| 2. Structured intake | Resolve project, module and feature candidates, search for duplicates and validate intent, deliverable, criteria, dependencies and source | An authorized filer confirms a work record through `work_submit`. Creating a new feature separately uses the existing `add_roadmap_entry` path. | Repeated requests reuse the same record. Ambiguity returns candidates. No partial filing if catalog validation fails. |
| 3. Relationships | Preview, authorize, apply, inspect and reverse a typed change | Add scoped relationship operations for the link editor. Keep `link_features` for feature-to-feature edges. Importers only propose changes. | Compare source and projected counts, retain conflicts and replay an inverse against an unchanged version |
| 4. Execution | Reserve, acknowledge, report, reconcile and recover a specific attempt | Controller checks current gates and capacity. Only a registered executor starts the attempt. The owner decision path remains separate. | Restart after a lost acknowledgment without a duplicate launch. Demonstrate safe cancellation and transfer. |
| 5. Adoption | Route each project through one authoritative writer | Switch UI, MCP and CLI together per project after comparing their read-backs. Keep exports and history readable. | Disable competing writers in that scope, then rehearse rollback to observation mode without erasing committed work |

The local pilot supports granted relationship edits and signed review delivery. External projections, job launches and project migration remain separate rollout steps. See [local operations](local-operations.md).

## Filing work before assignment

Use the [intake contract](intake-contract.json) (new) with the same three tools. The service binds the OS account to a participant. Add the `file` role only to participants who can file work. An intake-only participant needs no reviewer key. Omit `mode` for the existing review path.

1. Search with `work_status` and `{"query":"release guide"}`. The result includes a total and up to 50 matches for IDs, description, deliverable, module or feature code. It searches work in this project, including prior review offers.
2. Start `work_prepare` with `{"mode":"intake","description":"Check the release guide"}`. It preserves the original request and lists missing fields. Complete it with the expected output and criteria.

```json
{
  "mode": "intake",
  "description": "Check the release guide",
  "work": "DOCS-25",
  "folder": "web",
  "deliverable": "A list of broken links",
  "criteria": ["Cite the source page and destination for each link"],
  "features": [{"code":"APP-1","module":null}],
  "dependencies": []
}
```

3. Resolve any `issues` before filing. This example assumes a registered web module and a project-level APP-1. Omit the feature module to check all registered catalogs in the project. When the same code appears twice, select a candidate explicitly. For independent work, replace `features` with `standaloneReason`. Dependencies must reference existing work in the same project. These references describe the request. Editing the relationship graph and authorizing execution are separate operations.
4. If `existing` is returned, inspect that work ID. Compose checks work and request IDs, then compares module, original request, deliverable, criteria, source, dependencies and feature references or standalone reason. It ignores text case, repeated spaces and list order. Conflicting IDs or pre-existing relationship history require reconciliation. A second concurrent submission cannot silently create a duplicate.
5. Confirm the prepared `command` and `previewDigest` with `work_submit`. Read back the receipt using `work_status` with `work` and the original `idempotencyKey`. An optional project-relative `input` pins the brief. The writer checks the source and feature hashes again. Changes require fresh preparation. Existing numeric versions in feature codes resolve by exact name. New features keep the normal roadmap naming rules.
6. A filed item appears in search immediately. Its assignment view stays empty until an authorized requester offers a review for that work ID. The review inherits the request ID and must use the filed module. Monitor shows handoffs once offered.

The [intake tests](../../../test/work-intake.test.js) (new) cover separate CLI processes, HTTP, catalog drift, conflicting work and follow-up reviews. The [stdio test](../../../test/work-control-mcp.test.js) (existing) checks MCP restart and CLI receipt parity. Install readers supporting the new command schema before enabling filing. Older journal readers will refuse a journal containing a filing. Retain the journal when disabling writes.

## Execution requests (isolated proof)

Slice [1.5](phase-1/05-service.md) puts the [execution contract](execution-contract.json) behind the same three operations. It is off by default. There is no production mode: a claim can only push to a local remote registered in the private host policy. The three clients share one service, so a command prepared in one can be submitted in another.

Without `execution.enabled` in the private policy every execution call is refused with 403 and a wake writes nothing. The host settings below switch on the isolated test mode. The repositories, authorities, sessions and policy pins of slices 1.2 to 1.4 are still needed next to them.

```json
{
  "enabled": true,
  "mode": "authoritative_test",
  "workflow": "release",
  "clientSessions": {"worker": "s-worker"},
  "dispatch": {
    "enabled": true,
    "workflow": "release",
    "lanes": ["example"],
    "repositories": ["client", "corelib"],
    "executor": "worker"
  }
}
```

`clientSessions` names the host session of each participant. A client never sends a session, an actor, a mode or a path. Exactly one participant may hold the `dispatch` authority, and it must be the `executor`. Use `"mode": "shadow"` to record decisions while every claim is refused.

1. **Prepare.** Send the action only. The host adds the actor, version, key, assignment and attempt. Nothing is written.

```json
{"mode":"execution","work":"W1","change":{"op":"execution","step":"merge","attempt":"ATTEMPT_ID","action":{"op":"claim_dispatch","repository":"client"}}}
```

The reply is `{"mode":"execution","command":{…},"missing":[],"previewDigest":"…"}`. With something missing, `command` is null and `missing` lists it. A claim without a current allow lists `allow`, and `holds` says what still blocks it. For a stop send `{"mode":"execution","change":{"op":"stop","scope":{"workspace":"example"},"reason":"…"}}`. Add `work` to stop one work item.

2. **Submit.** Send `{"command":…,"previewDigest":"…"}` unchanged. The order is identity, exact replay of the key, digest, then the current facts. A claim replies when the push has ended and carries `dispatch.status`. That reply is a receipt. It cannot be used to push again.
3. **Status.** Send `{"work":"W1","idempotencyKey":"…"}` for the stored receipt. Leave out the key for attempts, stops, claims and results per repository under `controls`.

| HTTP | Meaning | Next |
| --- | --- | --- |
| 400 | Invalid request | Correct it |
| 403 | Not enabled, or no authority | Ask the host operator |
| 409 | Stale draft, changed payload, used permission or an open claim | Read the status and prepare again |
| 503 with `uncertain` | The write may have happened | Look the original key up before any retry |
| 503 without `uncertain` | The store or execution writes are unavailable | Retry later |

The CLI and MCP return the same message without an HTTP code. `work-control apply` sends no digest, so for execution it can only replay a stored command.

A wake reconciles open claims with the registered remote and asks the policy again. It never claims. A claim is `succeeded` only when the remote holds the approved commit, and stays `unconfirmed` when nothing proves either outcome.

**Restore.** Disable dispatch first. Restore into a separate folder with the same name, run `tick` and read the status there. Enable dispatch only when no claim is open. Never resume from a journal that is older than the last stop or claim: Compose cannot see what such a backup leaves out. The expected base still protects a repository that has already moved.

## Local pilot

The [host](../../../lib/work-control-host.js) (new) reads a private `.compose/data/work-control/policy.json` from the bound workspace. Leave it absent outside a disposable pilot. Match the workspace ID and registered project exactly. Bind the host OS account to a lead with request and verify roles. A reviewer needs a separate Ed25519 public key in SPKI PEM form. Keep private signing material outside the service, project and agent prompts. Change the route revision when the key changes. The following placeholders must be replaced before use.

```json
{
  "workspace": "example", "project": "web", "controller": "compose",
  "policyRevision": "1", "maxMinutes": 30,
  "accounts": { "local-account": "lead" },
  "participants": {
    "lead": { "roles": ["file", "request", "verify"], "routeRevision": "1" },
    "reader": { "roles": ["review"], "routeRevision": "1", "reviewPublicKey": "<public PEM>" }
  }
}
```

1. Call `work_prepare` with `{"work":"W1","folder":".","description":"Review release notes","participant":"reader","criteria":["Cite changed lines"],"input":"notes.md"}`. The input must exist relative to the project. Inspect the scope and complete any missing fields.
2. Send only the returned `command` and `previewDigest` to `work_submit`. Persist the request ID, attempt and receipt. Look up `work_status` with the work ID and original idempotency key after an interrupted response.
3. For reviewer operations, relay `{command, signature}` through the host. Sign the UTF-8 string `compose-review-v1:` followed by the [command fingerprint](../../../lib/work-contracts.js) (new) and encode the signature as base64. Preserve the issued request and attempt. Use a new key per operation and retry the exact payload. Only the reviewer who set a `worker:evidence` hold can resume it with new evidence.
4. The designated verifier accepts or requests correction against exact evidence. To close an invalidated or blocked review, submit `retire` with a reason and independent proof. Continue with a new attempt. Retirement never grants approval.

The CLI accepts JSON on stdin via `node bin/compose.js work-control prepare --root DIR` and the equivalent `submit` and `status` operations. Use `pending` to inspect outstanding offers. The local server checks due work in its startup workspace every 30 seconds. The [local reviewer CLI](local-operations.md#hand-off-to-a-local-reviewer) signs replies using a separate profile. Mailbox delivery and peer notifications require explicit configuration. See [host tests](../../../test/work-control-host.test.js) (new) for a fixed-policy example.

## Permissions and failures

- Resolve identity from the authenticated host context. A client-supplied actor is an assertion. Keep human, worker, controller and verifier permissions distinct. Local accounts shared by multiple agents are insufficient for independent sign-off. Do not enable unattended writes for those identities.
- Drafting can return missing information. Refuse malformed requests, unknown fields, workspace or project conflicts, inaccessible input, changed policy and stale revisions. Return an actionable error and preserve the previous state. Distinguish an absent capability from a store that cannot be read.
- Preserve the host's restricted MCP profiles, local HTTP write guard, workspace routing and disabled remote mode. Send structured fields only. Never accept commands to execute, arbitrary configuration, authority roots or approval overrides from the model.
- Changes to an assignment require its current attempt. Eligibility for a launch is a separate decision. A missing result leaves the attempt uncertain. Require durable reservation and executor read-back before any second start.

## Delivery and acceptance gates

1. **Local read-only review**
   - [ ] Prepare through MCP, confirm via the service and read the same receipt through the CLI. Miss a reply, restart and recover one request with no duplicate event.
   - [ ] Demonstrate a second participant accepting and submitting evidence. Verify the wrong actor, changed input, expired offer and stale route fail without writes. Check an independent verdict and a correction.
2. **Scoped adoption**
   - [ ] Export legacy observations without altering sources. Review project, module, origin, dependency and contribution independently. Preserve every conflict. Compare counts and verify an isolated reversal.
   - [ ] Roll out one project at a time. Disable legacy writes for that scope only after projection parity, read-back and rollback have been demonstrated.
3. **Managed execution**
   - [ ] Connect the authenticated worker adapter, trusted owner gates and capacity checks. Verify a durable executor reservation before process creation and recover a crash before the receipt arrives.
   - [ ] Transfer existing timers and dispatchers one scope at a time. Demonstrate a single active authority, no duplicate starts, rollback to observation mode and retained receipts.

Keep explicit outcomes for each gate. Passing a schema test or a local branch review does not establish a live rollout.
