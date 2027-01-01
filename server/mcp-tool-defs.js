/**
 * mcp-tool-defs.js — the compose MCP tool definitions.
 *
 * Extracted from server/compose-mcp.js (COMP-COVERAGE-GATE slice 1) so the
 * declarations can be imported WITHOUT booting the stdio server: compose-mcp.js
 * connects a StdioServerTransport at module load, so importing it for `TOOLS`
 * hangs any consumer (lib/tool-inventory.js, its contract test, validate).
 *
 * Tool metadata only. Each entry declares `effect` and, when
 * mutating, `writes` (canon-registry entry ids). See lib/tool-inventory.js.
 */
import { reviewSchema } from '../lib/fluid/idea-review-schema.js';
import { ARTIFACT_TYPES } from '../lib/artifact-types.js';

/**
 * COMP-DOGFOOD-EVIDENCE-GATE-1: the `evidence` argument of the state tools. The
 * definition is contracts/evidence.schema.json (lib/evidence.js validates
 * against it); this is only its wire summary, so a client sees the kinds.
 */
const EVIDENCE_PROP = {
  description: 'Receipt for the claim, re-checked by the server (contracts/evidence.schema.json): an object {kind, at (ISO time), by (session), ...kind fields} with kind sha {repo, sha, branch? (a land_branches name, e.g. "2.0")} | process {pid, launched_at, label, exit_file?, log?} (checked at launch + 120 s or later) | file {path, line?} | log {path, line} | screenshot {path, region?} | command {command, output_line, log} | pixel {path, point {x, y}, expected "#rrggbb"}; or an "ev:<id>" from `node lib/evidence-cli.js record`. Refused without one (EVIDENCE_REQUIRED) unless the workspace sets capabilities.evidence false. The accepted id comes back as evidence_id.',
  anyOf: [
    { type: 'object', required: ['kind', 'at', 'by'], properties: { kind: { type: 'string', enum: ['sha', 'process', 'file', 'log', 'screenshot', 'command', 'pixel'] } } },
    { type: 'string', pattern: '^ev:[0-9a-f]{16}$' },
  ],
};

const roadmapChange = (apply) => ({
  effect: apply ? 'mutating' : 'read',
  ...(apply ? { writes: ['feature-json'] } : {}),
  description: (apply ? 'Commit the exact reviewed roadmap_preview command and digest. ' : 'Preview one project-scoped change and return before, after and digest. ') +
    'Requires host policy. For approve-revision use the target work code, values.targetProject and optionally values.proposal and values.proposalRevision. Use a UUID v4 for request. Pass both scope and digest from the exact preview on apply. A plan approval never starts work. Read an approval with plan-history on preview and optional values.version. Use a unique request per edit. For import include sourceId. To file one project of a saved proposal, use file-proposal with its exact revision, target work code and values.proposal (saved discussion ID). Check pending projects in the receipt. This only files backlog work. For historical complete of an open feature or task send values.evidence [{repository,commit}] with full lowercase SHAs. Applying requires explicit host completion approval authority. To undo, reference the last request for the record.',
  inputSchema: {
    type: 'object', additionalProperties: false,
    required: ['workspace', 'project', 'code', 'operation', ...(apply ? ['reason', 'request', 'digest'] : [])],
    ...(!apply && { if: { properties: { operation: { const:'plan-history' } } }, else: { required: ['reason','request'] } }),
    properties: {
      workspace: { type: 'string' }, project: { type: 'string' }, code: { type: 'string' },
      operation: { enum: ['create', 'edit', 'import', 'undo', 'complete', 'file-proposal', 'approve-revision', ...(apply ? [] : ['plan-history'])] }, reason: { type: 'string' }, request: { type: 'string' },
      revision: { type: 'string' }, undo: { type: 'string' }, sourceId: { type: 'string' },
      values: { type: 'object', description: 'description, priority, planningFactors (full version 1 object: estimateMinutes, remainingMinutes, people and files arrays, risk low/medium/high, release hold/clear, start/end YYYY-MM-DD. Omit unknown fields. Use null to clear on edit), commitment (active or backlog), level, parent, status, dependencies [{to_code,to_project?,strength?,note?}], dependencyEdit {action: add or remove, project, code}, build_requirements, aliases (import only).' },
      ...(apply ? { digest: { type:'string' }, scope: { type:'object', description:'The unchanged approval scope returned by the plan preview.' } } : {}),
    },
  },
});

export const TOOLS = [
  {
    name: 'roadmap_preview',
    ...roadmapChange(false),
  },
  {
    name: 'roadmap_apply',
    ...roadmapChange(true),
  },
  {
    name: 'get_vision_items',
    effect: 'read',
    description: 'Query Compose tracker items. Filter by phase, status, type, or keyword. Returns id, title, type, phase, status, confidence, description.',
    inputSchema: {
      type: 'object',
      properties: {
        phase: {
          type: 'string',
          description: 'Filter by phase: vision, requirements, design, planning, implementation, verification, release',
        },
        status: {
          type: 'string',
          description: 'Filter by status (comma-separated for multiple): planned, in_progress, complete, blocked, parked, killed',
        },
        type: {
          type: 'string',
          description: 'Filter by type: task, decision, evaluation, idea, spec, thread, artifact, question, feature, track',
        },
        keyword: {
          type: 'string',
          description: 'Search keyword matched against title and description',
        },
        limit: {
          type: 'number',
          description: 'Max results to return (default 30)',
        },
      },
    },
  },
  {
    name: 'get_item_detail',
    effect: 'read',
    description: 'Get full detail for a single tracker item including all its connections.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Item ID (UUID) or semanticId/slug',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'get_phase_summary',
    effect: 'read',
    description: 'Get status and type distribution for a phase (or all phases). Useful for understanding overall project health.',
    inputSchema: {
      type: 'object',
      properties: {
        phase: {
          type: 'string',
          description: 'Phase to summarize: vision, requirements, design, planning, implementation, verification, release. Omit for all phases.',
        },
      },
    },
  },
  {
    name: 'get_blocked_items',
    effect: 'read',
    description: 'List all tracker items that are blocked by non-complete items.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_current_session',
    effect: 'setup',
    description: 'Get the session that runs (`session`, null when none runs) and the last one that ended (`lastSession`): tool count, items touched, error count, and recent Haiku summaries of what was accomplished.',
    inputSchema: {
      type: 'object',
      properties: {
        featureCode: { type: 'string', description: 'Optional: get context for a specific feature' },
      },
    },
  },
  {
    name: 'live_state_get',
    effect: 'read',
    description: "The workspace's live owner orders (active only, newest first) and its hard-rules block read fresh from disk. format 'text' adds the markdown section a runner injects after a compaction. get_current_session carries the same view under live_state.",
    inputSchema: {
      type: 'object',
      properties: { format: { type: 'string', enum: ['json', 'text'], description: "'text' adds `section`, the injected markdown" } },
    },
  },
  {
    name: 'live_order_add',
    effect: 'mutating',
    writes: [],
    description: 'Record an owner order verbatim in the workspace live-state store (.compose/data/live-state.json). Every session re-reads active orders after a compaction. The same text from the same source is added once. supersedes retires older orders in the same write.',
    inputSchema: {
      type: 'object',
      required: ['text', 'source'],
      properties: {
        text: { type: 'string', description: 'The order verbatim (max 4000 chars)' },
        source: { type: 'string', description: 'Where it was given: a ledger line id (ledger.md:208) or the OWNER (via owner-chat ...) line' },
        by: { type: 'string', description: 'Session that recorded it' },
        at: { type: 'string', description: 'ISO time the order was given (default now)' },
        expires: { type: 'string', description: 'ISO time after which it is no longer active' },
        supersedes: { type: 'array', items: { type: 'string' }, description: 'Order ids (LO-n) this one replaces' },
      },
    },
  },
  {
    name: 'live_order_supersede',
    effect: 'mutating',
    writes: [],
    description: 'Retire a live owner order: it stays in the store with superseded_by and drops out of every read.',
    inputSchema: {
      type: 'object',
      required: ['id', 'superseded_by'],
      properties: {
        id: { type: 'string', description: 'Order id, LO-n' },
        superseded_by: { type: 'string', description: 'The replacing order id (LO-m) or a source (ledger line id)' },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'live_state_configure',
    effect: 'mutating',
    writes: [],
    description: "Set where the workspace's hard-rules files live (rules_dir, inside the workspace root). Only files whose H1 says 'core' are read.",
    inputSchema: {
      type: 'object',
      required: ['rules_dir'],
      properties: { rules_dir: { type: 'string', description: 'Directory relative to the workspace root, e.g. ops/claude/rules' } },
    },
  },
  {
    name: 'record_evidence',
    effect: 'mutating',
    writes: [],
    description: 'Mint a checked receipt id (ev:<id>) to quote in a status line. The server re-checks the evidence against the machine (contracts/evidence.schema.json) and stores it with the subject in the evidence store; a refused receipt writes nothing. A state word takes only the kinds that can back it: DEPLOYED takes a command receipt whose output_line is the answer of the running service and names the commit given in sha and repo; a commit alone is refused. An ev:<id> string is refused (nothing to mint).',
    inputSchema: {
      type: 'object',
      required: ['evidence', 'subject'],
      properties: {
        evidence: { type: 'object', description: 'The receipt: sha, process, file, log, screenshot, command or pixel (contracts/evidence.schema.json)' },
        subject: {
          type: 'object',
          description: 'What the receipt backs',
          properties: {
            unit: { type: 'string', description: 'Unit code (or give feature)' },
            feature: { type: 'string', description: 'Feature code (or give unit)' },
            claim: { type: 'string', description: 'The state word (LANDED, RUNNING, ...) or a short phrase' },
          },
        },
      },
    },
  },
  {
    name: 'bind_session',
    effect: 'setup',
    description: 'Bind the current agent session to a lifecycle feature. Call once per session after creating/identifying the feature. Binding is one-shot — calling again on a bound session returns already_bound.',
    inputSchema: {
      type: 'object',
      properties: {
        featureCode: { type: 'string', description: 'The feature code (e.g., "gate-ui")' },
      },
      required: ['featureCode'],
    },
  },
  {
    name: 'set_workspace',
    effect: 'setup',
    description: 'Bind this MCP session to a workspace. Required when cwd contains multiple workspaces. Lives in process memory; lost on MCP restart.',
    inputSchema: {
      type: 'object',
      required: ['workspaceId'],
      properties: { workspaceId: { type: 'string', description: 'Workspace ID (kebab-case)' } },
    },
  },
  {
    name: 'get_workspace',
    effect: 'setup',
    description: 'Get the current MCP workspace binding plus all candidates discovered from cwd.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_feature_lifecycle',
    effect: 'read',
    description: 'Get the lifecycle state of a feature: current phase, phase history, artifacts, warnings.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Item ID (UUID) or slug' },
      },
      required: ['id'],
    },
  },
  {
    name: 'kill_feature',
    effect: 'mutating',
    writes: ["feature-json"],
    description: 'Kill a feature from any phase. Records reason and sets status to killed.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Item ID' },
        reason: { type: 'string', description: 'Why the feature is being killed' },
      },
      required: ['id', 'reason'],
    },
  },
  {
    name: 'complete_feature',
    effect: 'mutating',
    writes: ["feature-json"],
    description: 'Mark a feature as complete. Only callable from the ship phase. For a managed build-mode feature (one with a feature.json) this goes through the completion gate (COMP-COMPLETION-GATE): the commit is verified and tests attested when capabilities.guard is on, ONE guarded transition is ledgered, and the gate writes the completion record, feature.status COMPLETE, ROADMAP.md and the cockpit item. A refusal (bad evidence, KILLED feature, guard refused) returns 422 and writes nothing. A commit is required in every git workspace, guard or not (COMP-DOGFOOD-LAND-1): name commit_sha, or branch (its tip is taken), or neither when exactly one local or origin/ branch ends with the feature code; no match is refused SHA_REQUIRED, several SHA_AMBIGUOUS, a commit_sha off the named branch SHA_NOT_ON_BRANCH, a sha receipt for another commit EVIDENCE_SHA_MISMATCH. The result carries sha_source (given, branch-tip, feature-branch). A workspace that is not a git repo keeps the commit-less path with a WARNING. Fix/plan items and items with no feature.json transition as before.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Item ID' },
        commit_sha: { type: 'string', description: 'Commit SHA (7-40 hex). Must exist; with branch it must be that branch\'s tip or an ancestor. Omit to take it from branch, or from the one branch named after the feature code.' },
        branch: { type: 'string', description: 'Git branch the work landed from; its tip is the commit when commit_sha is omitted.' },
        repo: { type: 'string', description: 'Absolute path of the git repo holding the commit. Default: the git top level of the workspace root.' },
        tests_pass: { type: 'boolean', description: 'Defaults to true when commit_sha is provided.' },
        files_changed: { type: 'array', items: { type: 'string' }, description: 'Repo-relative paths committed in the SHA.' },
        notes: { type: 'string', description: 'One-line note for the completion record.' },
        evidence: EVIDENCE_PROP,
      },
      required: ['id', 'evidence'],
    },
  },
  {
    name: 'start_iteration_loop',
    effect: 'mutating',
    writes: [],
    description: 'Start a review or coverage iteration loop on a feature. Returns loop state.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Item ID or semanticId' },
        loopType: { type: 'string', enum: ['review', 'coverage'], description: 'Type of iteration loop' },
        maxIterations: { type: 'number', description: 'Override max iterations (optional, defaults from settings). A review loop above its tier cap is refused ROUND_CAP_EXCEEDED.' },
        tier: { type: 'string', enum: ['bounded', 'standard', 'security'], description: 'Review loops only (default standard). Sets the round cap: bounded 1, standard 2, security 2 (a 3rd round only when round 2 has a HIGH of a new class). review-loop.md:6' },
      },
      required: ['id', 'loopType'],
    },
  },
  {
    name: 'report_iteration_result',
    effect: 'mutating',
    writes: [],
    description: 'Report one iteration result. Compose evaluates exit criteria and returns whether to continue.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Item ID or semanticId' },
        result: { type: 'object', description: 'Iteration result. Review: {clean: bool, findings: [{severity: HIGH|MEDIUM|LOW, class, title}]} (a HIGH or MEDIUM needs a class: FINDING_CLASS_REQUIRED; the same class in two consecutive rounds stops the loop with needs_redesign, review-loop.md:8), Coverage: {passing: bool, failures: []}' },
      },
      required: ['id', 'result'],
    },
  },
  {
    name: 'abort_iteration_loop',
    effect: 'mutating',
    writes: [],
    description: 'Abort the current iteration loop early.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Item ID or semanticId' },
        reason: { type: 'string', description: 'Why the loop was aborted (stored as abort_reason)' },
        redesign_note: { type: 'string', description: 'Repo-relative path of the alternatives note. Required, and must exist, when the loop has needs_redesign (REDESIGN_NOTE_REQUIRED).' },
      },
      required: ['id'],
    },
  },
  {
    name: 'assess_feature_artifacts',
    effect: 'read',
    description: 'Assess quality signals for all artifacts of a feature: section completeness, word count, last modified.',
    inputSchema: {
      type: 'object',
      properties: {
        featureCode: { type: 'string', description: 'Feature folder name (e.g. "artifact-awareness")' },
      },
      required: ['featureCode'],
    },
  },
  {
    name: 'scaffold_feature',
    effect: 'mutating',
    writes: ["feature-json"],
    description: 'Create feature folder with template stubs for all phase artifacts. Existing files are never overwritten. With kind "control" (a new guard, daemon, gate, watcher or kill switch) it also sets kind in the existing feature.json, and refuses FEATURE_JSON_REQUIRED when there is none; validate_feature then requires a linked incident (CONTROL_NO_INCIDENT).',
    inputSchema: {
      type: 'object',
      properties: {
        featureCode: { type: 'string', description: 'Feature folder name' },
        only: {
          type: 'array',
          items: { type: 'string' },
          description: 'Limit to specific artifacts (e.g. ["design.md", "blueprint.md"]). Omit for all.',
        },
        kind: { type: 'string', enum: ['control'], description: 'Set kind in the existing feature.json. Omit for an ordinary feature.' },
      },
      required: ['featureCode'],
    },
  },
  {
    name: 'approve_gate',
    effect: 'mutating',
    writes: [],
    description: 'Resolve a pending gate. A policy gate takes an outcome: approved (proceed), revised (stay in phase), killed (abandon feature). An owner gate (id owner:<qid>, from get_pending_gates) is the owner\'s open question: it takes `option` (one of its options[].key) and is closed in the owner queue with owner_queue.py close --channel mcp --if-version (first answer wins: OWNER_GATE_STALE when it was answered or re-asked since, OWNER_GATE_OPTION for a key it does not have); the tool then mints a log receipt on the closed line and returns its evidence_id. Only a session on the allow list (default owner-chat; `ownerGateSessions` in .compose/compose.json; named by COMPOSE_SESSION_NAME) may answer an owner gate: any other session is refused with OWNER_GATE_SESSION and nothing is written.',
    inputSchema: {
      type: 'object',
      properties: {
        gateId: { type: 'string', description: 'Gate ID (a policy gate id, or owner:<qid> for an owner question)' },
        outcome: { type: 'string', enum: ['approved', 'revised', 'killed'], description: 'Resolution outcome of a policy gate (required for one; not read for an owner gate)' },
        option: { type: 'string', description: 'Owner gate only: the chosen options[].key' },
        version: { type: 'string', description: 'Optional. Owner gate: the gate version get_pending_gates returned; a re-asked question is refused OWNER_GATE_STALE. Policy gate: the version named in the refusal when the file of the gate changed; read the file first' },
        comment: { type: 'string', description: 'Optional human feedback (policy gate)' },
        evidence: { ...EVIDENCE_PROP, description: 'Required when a policy gate outcome is approved (an approval claims the gated work is done); not read for revised, killed or an owner gate (that receipt is minted by the tool after the close). ' + EVIDENCE_PROP.description },
      },
      required: ['gateId'],
    },
  },
  {
    name: 'get_pending_gates',
    effect: 'read',
    description: 'List pending policy gates within the server\'s expiry timeout and all open owner gates (id owner:<qid>, options with plain-English labels, recommended, version). Owner gates never expire. If the owner queue cannot be read, owner_gates reports {unreadable: true, error}. If the vision store cannot be read, vision_store reports {unreadable: true, error}. count is the number of gates returned.',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string', description: 'Filter policy gates to a specific item. Owner gates are global.' },
      },
    },
  },
  // `agent_run` tool removed 2026-04-18 (STRAT-DEDUP-AGENTRUN v1); LLM-facing
  // dispatch goes through `mcp__stratum__stratum_agent_run`.

  // -------------------------------------------------------------------------
  // Local work service. The host resolves the caller and the bound workspace.
  // -------------------------------------------------------------------------
  {
    name: 'review_idea',
    effect: 'mutating',
    writes: [],
    description: 'Review an idea in the bound workspace. Read with workspace, id and action=read. For edit add fields and the revision you reviewed. For discuss add author, text and a unique requestKey. Reuse that key only when retrying the same comment. Kill requires revision and reason. Resurrect requires revision. Use set-aside with revision and reason to pause an idea, and reopen with revision to bring it back. Use duplicate with revision and of (the original idea) to record a duplicate, and not-duplicate with revision to undo it.',
    inputSchema: reviewSchema,
  },
  {
    name: 'capture_idea',
    effect: 'mutating',
    writes: [],
    description: 'Save an idea without promoting or starting work. Supply the bound workspace ID and a unique request key. Retry an uncertain submission with identical fields and the same key.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['workspace', 'requestKey', 'title'],
      properties: {
        workspace: { type: 'string' }, requestKey: { type: 'string', pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]{7,127}$' },
        title: { type: 'string' }, description: { type: 'string' }, source: { type: 'string' },
        author: { type: 'string' }, uncertainty: { type: 'string' }, cluster: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'work_prepare',
    effect: 'read',
    description: 'Prepare a review or set mode to intake to file unassigned work. Start with a description. Resolve missing fields, conflicts or existing work before work_submit. For a new roadmap feature use add_roadmap_entry.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      anyOf: [{ required: ['description'] }, { required: ['mode', 'change'], properties: { mode: { const: 'execution' } } }],
      properties: {
        description: { type: 'string', description: 'Original request in the requester’s words. Required for a review or intake.' },
        mode: { enum: ['intake', 'execution'], description: 'Omit for a review. Intake requires a work ID, deliverable, criteria and either features or a standalone reason. Execution takes work and change only, on a host that opted in.' },
        change: { type: 'object', description: 'Execution draft: {op:"stop"|"clear_stop",scope,reason} or {op:"execution",step,attempt,action}. Compose fills in the actor, version, key and assignment, and lists what is missing.' },
        project: { type: 'string', description: 'Optional intake assertion against the bound project.' },
        module: { type: ['string', 'null'], description: 'Optional intake assertion against the working folder.' },
        deliverable: { type: 'string', description: 'Expected output for a filed work item.' },
        dependencies: { type: 'array', uniqueItems: true, items: { type: 'string' }, description: 'Existing work IDs in this project.' },
        standaloneReason: { type: 'string', description: 'Why this work is independent of any roadmap feature.' },
        features: {
          type: 'array', uniqueItems: true, description: 'Existing feature references. Set module to null for the project catalog or specify a module when ambiguous.',
          items: { type: 'object', required: ['code'], additionalProperties: false, properties: { code: { type: 'string' }, module: { type: ['string', 'null'] } } },
        },
        work: { type: 'string', description: 'Stable work ID in the current project.' },
        folder: { type: 'string', description: 'Project-relative folder for scope checks. Defaults to the project root.' },
        participant: { type: 'string', description: 'Registered reviewer ID.' },
        criteria: { type: 'array', items: { type: 'string' }, description: 'Acceptance criteria for the work or review.' },
        input: {
          description: 'Relative file path or evidence with an expected SHA-256 digest.',
          anyOf: [
            { type: 'string' },
            {
              type: 'object', additionalProperties: false, required: ['locator', 'sha256'],
              properties: { locator: { type: 'string' }, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' } },
            },
          ],
        },
        request: { type: 'string', description: 'Optional request ID for correlation.' },
        acceptBy: { type: 'string', format: 'date-time', description: 'Acceptance deadline with time zone, within workspace policy.' },
      },
    },
  },
  {
    name: 'work_submit',
    effect: 'mutating',
    writes: [],
    description: 'Use relationship with edits or reverseEvent to preview links on filed work. Inspect detail and submit the returned command with an approved change.authorization. For intake or a new review, submit the unchanged command and previewDigest from work_prepare after confirmation. Keep the receipt. If a reply is lost, call work_status with the original key before retrying.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      oneOf: [{ required: ['command'] }, { required: ['relationship'] }],
      properties: {
        relationship: {
          type: 'object', additionalProperties: false, required: ['work','baseVersion','reason'],
          oneOf: [{required:['edits']},{required:['reverseEvent']}],
          properties: {
            work:{type:'string'}, baseVersion:{type:'integer',minimum:1}, reason:{type:'string'},
            edits:{type:'array',minItems:1,items:{type:'object'},description:'Add with value. Replace or remove with previous and previousEvent from work_status.'},
            reverseEvent:{type:'string',description:'Event to undo with a new preview and grant.'},
          },
        },
        command: { type: 'object', description: 'Structured work command with context, change and any required attempt. Actor must match the host account or an authenticated reviewer.' },
        signature: { type: 'string', description: 'Detached Ed25519 signature for reviewer accept, progress, block and submit commands.' },
        previewDigest: { type: 'string', pattern: '^[a-f0-9]{64}$', description: 'Required for a filing or new review offer.' },
      },
    },
  },
  {
    name: 'get_lesson_history',
    effect: 'read',
    description: 'Read local Stratum guidance, active receipts, outcomes, proposals, review dates, reported use and comparison groups for the selected workspace. Offers do not establish adoption.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'work_status',
    effect: 'read',
    description: 'Read work, current relationships and edit history by work ID and optional receipt key, or supply query alone to search the project by ID, text, module or feature. Search returns up to 50 matches and a total. Supply launchRequest alone to check a filed launch without retrying it.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      oneOf: [
        { required: ['work'] },
        { required: ['query'], not: { required: ['idempotencyKey'] } },
        { required: ['launchRequest'], not: { required: ['idempotencyKey'] } },
      ],
      properties: {
        launchRequest: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$', description: 'Request ID from a filed launch preview.' },
        query: { type: 'string', description: 'Case-insensitive substring to search for.' },
        work: { type: 'string', description: 'Stable work ID in the current project.' },
        idempotencyKey: { type: 'string', description: 'The original command.context.idempotencyKey.' },
      },
    },
  },

  // -------------------------------------------------------------------------
  // Roadmap writers — COMP-MCP-ROADMAP-WRITER
  // -------------------------------------------------------------------------
  {
    name: 'add_roadmap_entry',
    effect: 'mutating',
    writes: ["feature-json", "roadmap"],
    description: 'Register a new feature in the project. For a review assignment use work_prepare. Writes feature.json and regenerates ROADMAP.md (audit-log append is best-effort). Use this instead of editing ROADMAP.md by hand.',
    inputSchema: {
      type: 'object',
      required: ['code', 'description', 'phase'],
      properties: {
        code: { type: 'string', description: 'Unique feature code (e.g. "COMP-FOO-1"). Must be uppercase A-Z, digits, dashes; cannot start or end with a dash.' },
        description: { type: 'string', description: 'One-line description for the ROADMAP cell' },
        phase: { type: 'string', description: 'Phase heading (e.g. "Phase 6: MCP Writers"). Required.' },
        complexity: { type: 'string', enum: ['S', 'M', 'L', 'XL'] },
        status: { type: 'string', enum: ['PLANNED', 'IN_PROGRESS', 'PARTIAL', 'COMPLETE', 'BLOCKED', 'KILLED', 'PARKED', 'SUPERSEDED'], description: 'Initial status (default PLANNED)' },
        position: { type: 'number', description: 'Sort order within phase' },
        parent: { type: 'string', description: 'Parent feature code, for cross-references' },
        tags: { type: 'array', items: { type: 'string' } },
        profile: { type: 'object', description: 'Triage build profile (needs_prd/needs_architecture/etc.). Set by the plan lifecycle so build can skip fresh triage.' },
        triageTimestamp: { type: 'string', description: 'Triage cache stamp (ISO 8601). Set AFTER design.md is written so build treats triage as a cached no-op.' },
        plannedBy: { type: 'string', description: 'Originating plan session code (e.g. "PLAN-WIDGET"). Marks a plan-authored, build-ready feature.' },
        impact: { type: 'string', enum: ['low', 'medium', 'high'], description: 'Estimated impact, carried from the plan/ideabox estimation step.' },
        class: { type: 'string', enum: ['code', 'plan/doc', 'fix', 'review', 'merge'], description: 'Work class estimate.py groups completions by. Omit it and estimate.py derives one from the code and title.' },
        force: { type: 'boolean', description: 'Bypass the pre-commit roundtrip guard (commit even if ROADMAP.md would not be a generation fixed point).' },
        idempotency_key: { type: 'string', description: 'Optional caller-provided key. Same key replays return the cached result without re-mutating.' },
      },
    },
  },
  {
    name: 'set_feature_status',
    effect: 'mutating',
    writes: ["feature-json", "roadmap"],
    description: 'Flip a feature status. Updates feature.json and regenerates ROADMAP.md. Enforces a transition policy (use force: true to bypass). When the evidence capability is on, COMPLETE needs a `sha` or `command` receipt (`evidence`, refused EVIDENCE_REQUIRED without one); PLANNED, IN_PROGRESS, BLOCKED and PARKED need none. Appends an audit event (best-effort).',
    inputSchema: {
      type: 'object',
      required: ['code', 'status'],
      properties: {
        code: { type: 'string' },
        evidence: EVIDENCE_PROP,
        status: { type: 'string', enum: ['PLANNED', 'IN_PROGRESS', 'PARTIAL', 'COMPLETE', 'BLOCKED', 'KILLED', 'PARKED', 'SUPERSEDED'] },
        reason: { type: 'string', description: 'Free-form reason persisted in the audit event' },
        commit_sha: { type: 'string', description: 'Optional commit binding' },
        force: { type: 'boolean', description: 'Bypass the transition policy AND the roundtrip fixed-point guard (commits even if ROADMAP.md would not be a generation fixed point). Recorded in audit.' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'roadmap_diff',
    effect: 'read',
    description: 'Read the feature-management audit log for a window. Returns events plus derived added[] and status_changed[] arrays.',
    inputSchema: {
      type: 'object',
      properties: {
        since: { type: 'string', description: 'Window: shorthand like "24h"/"7d"/"30m", or an ISO date. Default 24h.' },
        feature_code: { type: 'string' },
        tool: { type: 'string', description: 'Filter to one tool name, e.g. "set_feature_status"' },
      },
    },
  },
  {
    name: 'get_roadmap',
    effect: 'read',
    description: 'Read the current roadmap rendered from canon (feature.json) WITHOUT writing. Returns a status summary, the active/blocked convenience lists, and a staleness flag vs on-disk ROADMAP.md. Pass a status/phase filter or a limit to also get a general `rows` list (e.g. {status:"PLANNED", limit:10} for "what to work on next") — structured rows so callers never re-parse the markdown. Enrolled workspaces read canonical records. Use commitment for delivery selection. PLANNED alone means unstarted. Other narrative-owned workspaces return the hand-authored file verbatim. Read-only — prefer this over reading ROADMAP.md directly.',
    inputSchema: {
      type: 'object',
      properties: {
        commitment: { type: 'string', enum: ['backlog','active'], description: 'Open records by delivery selection on enrolled roadmaps' },
        status: { type: 'string', description: 'Filter active/blocked + rows by status (comma-separated): PLANNED, IN_PROGRESS, PARTIAL, BLOCKED, COMPLETE, …' },
        phase: { type: 'string', description: 'Filter active/blocked + rows to a single phase (matched against phaseId)' },
        format: { type: 'string', description: '"summary" (default — counts + lists, token-safe) or "markdown" (full rendered text)' },
        check_drift: { type: 'boolean', description: 'Compare the render against on-disk ROADMAP.md and set stale/drift (default true)' },
        limit: { type: 'integer', minimum: 0, description: 'Cap on the general `rows` list (default 50). Supplying status/phase/limit emits rows[]/rowsTotal/rowsTruncated; without any of them rows is omitted (token-safe summary). A finite value is floored and clamped to ≥ 0.' },
      },
    },
  },
  {
    name: 'validate_feature',
    effect: 'read',
    description: 'Cross-check a single feature against ROADMAP, vision-state, feature.json, folder contents, linked artifacts, and cross-references. Returns structured findings with severity (error/warning/info). FEATURE_NOT_FOUND emitted as a finding (not thrown) when the code matches strict regex but exists in no source. A feature with kind "control" and no linked incident artifact fails CONTROL_NO_INCIDENT (the FILING BAR rule).',
    inputSchema: {
      type: 'object',
      required: ['feature_code'],
      properties: {
        feature_code: { type: 'string', description: 'Strict feature code, e.g. "COMP-MCP-VALIDATE"' },
        external_prefixes: { type: 'array', items: { type: 'string' }, description: 'Code prefixes (e.g. ["STRAT-"]) treated as external; downgrades ORPHAN_FOLDER to info' },
        feature_json_mode: { type: 'boolean', description: 'Default true. Set false to skip feature.json comparisons in legacy projects.' },
      },
    },
  },
  {
    name: 'validate_project',
    effect: 'read',
    description: 'Run validate_feature for every code in vision-state, ROADMAP, and folders, plus cross-cutting checks (orphan folders, dangling cross-refs, CHANGELOG references, journal index drift) and read-only external-reference staleness (kind:"external" links + xref: roadmap citations). external:true enables network resolution of github refs (off by default — github refs then emit XREF_RESOLUTION_SKIPPED). Returns the union of all findings.',
    inputSchema: {
      type: 'object',
      properties: {
        external_prefixes: { type: 'array', items: { type: 'string' } },
        feature_json_mode: { type: 'boolean' },
        external: { type: 'boolean', description: 'Resolve github external refs over the network (read-only). Default false: github refs degrade to XREF_RESOLUTION_SKIPPED.' },
        fix: { type: 'boolean', description: 'COMP-MCP-VALIDATE-2: reconcile mechanical drift. Returns a fix plan under `reconcile` (dry-run unless apply:true). Local-provider only.' },
        apply: { type: 'boolean', description: 'With fix:true, write the fixes and re-validate. Default false (dry-run plan only).' },
        fix_classes: { type: 'array', items: { type: 'string' }, description: 'Override the enabled fix classes: dangling_link, invalid_link_kind, status_fj_vision, partial_age, roadmap_status_rewrite, invalid_link_kind_repair. Default: the non-destructive set.' },
      },
    },
  },
  {
    name: 'roadmap_graph',
    effect: 'read',
    description: 'COMP-ROADMAP-GRAPH-1: generate a self-contained roadmap dependency-graph HTML from feature.json status/phase + per-feature deps.yaml edges + display frontmatter. Drops COMPLETE/SUPERSEDED/KILLED nodes; refuses (DANGLING_EDGE) when any edge points at an unknown feature. Deterministic/idempotent. Returns a small summary (path + counts + warnings), never the HTML body.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Project root path. Default: current workspace.' },
        out: { type: 'string', description: 'Output HTML path (relative to project root unless absolute). Default: compose.json#roadmap_graph.out or roadmap-graph.html.' },
      },
    },
  },
  {
    name: 'roadmap_map',
    effect: 'read',
    description: 'COMP-ROADMAP-MAP-READ-1: read the roadmap records (blocks -> features -> tasks) as a map. No block/feature: the block level, with `print` (plain text under 2,000 bytes): per block its state, features by status, open task count, oldest untouched open feature, drift count. block: that block and its features. feature: that feature and its tasks. Every node has the same shape at every level. Drift flags (all-tasks-landed-but-open, landed-stamp-but-verdict-not-landed, open-with-no-task, task-with-no-verdict) are computed on read and never written. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        records: { type: 'string', description: 'Records file (contracts/roadmap-record.schema.json). Default: the current workspace roadmap. An explicit file selects offline records.' },
        block: { type: 'string', description: 'Block id: return that block and its features.' },
        feature: { type: 'string', description: 'Feature code: return that feature and its tasks.' },
        flag: { type: 'string', description: 'Keep only children carrying this drift flag.' },
        offset: { type: 'integer', minimum: 0, description: 'Start at next_offset from the preceding page.' },
        revision: { type: 'string', description: 'Pass scope.revision from the first workspace page to reject changes.' },
        limit: { type: 'integer', minimum: 0, description: 'Cap on children (default 50). total/truncated say what was cut.' },
      },
    },
  },
  {
    name: 'roadmap_graph_check',
    effect: 'read',
    description: 'COMP-ROADMAP-GRAPH-1: render the roadmap graph in-memory and diff against the on-disk HTML without writing. Returns { matches, exists, diffSummary, counts, warnings }. matches:false means the file is stale/missing — run roadmap_graph. Raises DANGLING_EDGE on a bad edge.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Project root path. Default: current workspace.' },
        out: { type: 'string', description: 'Output HTML path to compare against. Default: compose.json#roadmap_graph.out or roadmap-graph.html.' },
      },
    },
  },
  {
    name: 'roadmap_xref_push',
    effect: 'mutating',
    writes: [],
    description: 'COMP-ROADMAP-XREF-PUSH: write external trackers to match feature.json declared `expect=`/`expect_labels` intent or lifecycle-derived intent (`derive_expect: true`; GitHub/Forgejo). DRY-RUN by default — returns {pushed, skipped, unchanged, scanned} describing what WOULD change. Only links with `push: true` are eligible. apply:true performs the writes: GitHub issue open/closed + additive labels (never removes; PR-backed refs skipped); Forgejo issue state + additive labels through independent operations, with partial-success rows reporting {statePushed, labelsPushed, errors[]}; and local refs via the sibling repo\'s own setFeatureStatus. Resolution failures are skipped; GitHub write failures and local disallowed transitions also skip, while successful Forgejo operations remain reported if another operation fails. Returns a small summary, never a large body.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Project root path. Default: current workspace.' },
        apply: { type: 'boolean', description: 'Perform the writes. Default false (dry-run — report only).' },
      },
    },
  },
  {
    name: 'propose_followup',
    effect: 'mutating',
    writes: ["feature-json", "roadmap"],
    description: 'File a follow-up feature against a parent. Auto-numbers the next code in the parent\'s namespace (parent_code-N), adds the ROADMAP row, links surfaced_by from new → parent, and scaffolds design.md with a "## Why" rationale block. Idempotent on (parent_code, idempotency_key); resumes across partial failures via an inflight ledger.',
    inputSchema: {
      type: 'object',
      required: ['parent_code', 'description', 'rationale'],
      properties: {
        parent_code: { type: 'string', description: 'Parent feature code (e.g. "COMP-MCP-MIGRATION"). Must exist; must not be KILLED/SUPERSEDED.' },
        description: { type: 'string', description: 'One-line description for the ROADMAP cell.' },
        rationale: { type: 'string', description: 'Why this follow-up exists. Persisted as a "## Why" block in the new design.md and in the audit event.' },
        complexity: { type: 'string', enum: ['S', 'M', 'L', 'XL'] },
        phase: { type: 'string', description: 'Phase heading. Defaults to the parent\'s phase if omitted.' },
        status: { type: 'string', enum: ['PLANNED', 'IN_PROGRESS', 'PARTIAL', 'COMPLETE', 'BLOCKED', 'KILLED', 'PARKED', 'SUPERSEDED'] },
        idempotency_key: { type: 'string', description: 'Optional retry-safety key. Without it, repeated calls allocate new codes.' },
      },
    },
  },

  // -------------------------------------------------------------------------
  // Linker — COMP-MCP-ARTIFACT-LINKER
  // -------------------------------------------------------------------------
  {
    name: 'link_artifact',
    effect: 'mutating',
    writes: ["feature-json"],
    description: 'Register a non-canonical artifact (snapshot, journal entry, finding, etc.) on a feature. Canonical artifacts (design.md, plan.md, …) inside the feature folder are auto-discovered and rejected here. Stores in feature.json artifacts[]; dedups on (type, path); appends an audit event (best-effort).',
    inputSchema: {
      type: 'object',
      required: ['feature_code', 'artifact_type', 'path'],
      properties: {
        feature_code: { type: 'string' },
        artifact_type: { type: 'string', description: `Allowed artifact types: ${ARTIFACT_TYPES.map(type => JSON.stringify(type)).join(', ')}.` },
        path: { type: 'string', description: 'Repo-relative path. Must exist; cannot contain ".." after normalization.' },
        line: { type: 'integer', minimum: 1, description: 'Required for artifact_type "incident": the 1-based ledger line, which must start with "- " (else INCIDENT_LINE_INVALID). The path, line and first 200 characters are stored.' },
        status: { type: 'string', enum: ['current', 'superseded', 'historical'] },
        force: { type: 'boolean', description: 'Overwrite an existing entry with the same (type, path)' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'link_features',
    effect: 'mutating',
    writes: ["feature-json"],
    description: 'Register a typed cross-feature relationship. Two shapes: (1) SAME-PROJECT — kind ∈ surfaced_by|blocks|depends_on|follow_up|supersedes|related, requires to_code; self-links rejected; dedups on (kind,to_code). (2) EXTERNAL (kind:"external") — a cross-project pointer, NOT a same-project link: requires provider; four resolvable sub-shapes — github or forgejo (repo "owner/name" + integer issue), local (repo token + to_code), url (url); plus reserved url-class providers jira|linear|notion|obsidian (parse-valid, require url, NOT resolved in v1). External dedups on (kind=external, provider, repo, issue|to_code|url). Stores on the source feature; query inverse via get_feature_links(direction:"incoming").',
    inputSchema: {
      type: 'object',
      required: ['from_code', 'kind'],
      properties: {
        from_code: { type: 'string' },
        to_code: { type: 'string', description: 'Same-project: target feature code (required unless kind:"external"). External local: the cited feature code. Need not exist yet.' },
        kind: { type: 'string', enum: ['surfaced_by', 'blocks', 'depends_on', 'follow_up', 'supersedes', 'related', 'external'] },
        provider: { type: 'string', enum: ['github', 'forgejo', 'local', 'url', 'jira', 'linear', 'notion', 'obsidian'], description: 'Required when kind:"external". Resolvable: github|forgejo|local|url. Reserved url-class (require url, not resolved in v1): jira|linear|notion|obsidian.' },
        repo: { type: 'string', description: 'External github/forgejo: "owner/name". External local: workspace-relative repo token.' },
        issue: { type: 'integer', minimum: 1, description: 'External github/forgejo: issue/PR number.' },
        url: { type: 'string', description: 'External url-class (url|jira|linear|notion|obsidian): the pointer URL.' },
        expect: { type: 'string', description: 'Optional expected state. github/forgejo: open|closed. local: a status token. url-class: recorded, never resolved.' },
        push: { type: 'boolean', description: 'Opt this external link into roadmap_xref_push. Default false.' },
        expect_labels: { type: 'array', items: { type: 'string', minLength: 1 }, description: 'Optional labels to add without removing existing labels. Supported by github and forgejo links.' },
        derive_expect: { type: 'boolean', description: 'For github/forgejo, derive open|closed from the owning feature status at validation and push time instead of storing expect.' },
        note: { type: 'string' },
        force: { type: 'boolean' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'get_feature_artifacts',
    effect: 'read',
    description: 'Read both canonical (auto-discovered: design.md, plan.md, …) and linked (snapshots, journals, findings) artifacts for a feature in one call. Each linked entry includes a current existence check.',
    inputSchema: {
      type: 'object',
      required: ['feature_code'],
      properties: {
        feature_code: { type: 'string' },
      },
    },
  },
  {
    name: 'get_feature_links',
    effect: 'read',
    description: 'Read outgoing and/or incoming feature links. Default returns both directions; filter by kind if needed.',
    inputSchema: {
      type: 'object',
      required: ['feature_code'],
      properties: {
        feature_code: { type: 'string' },
        direction: { type: 'string', enum: ['outgoing', 'incoming', 'both'] },
        kind: { type: 'string' },
      },
    },
  },

  // -------------------------------------------------------------------------
  // Changelog writer — COMP-MCP-CHANGELOG-WRITER
  // -------------------------------------------------------------------------
  {
    name: 'add_changelog_entry',
    effect: 'mutating',
    writes: ["changelog"],
    description: 'Insert (or replace, with force: true) a typed entry in compose/CHANGELOG.md. Idempotent on (date_or_version, code) at storage level; optional caller-supplied idempotency_key for retry safety. Audit-log append is best-effort. Use this instead of editing CHANGELOG.md by hand.',
    inputSchema: {
      type: 'object',
      required: ['date_or_version', 'code', 'summary'],
      properties: {
        date_or_version: { type: 'string', description: 'ISO date "YYYY-MM-DD" or semver "vX.Y.Z"' },
        code: { type: 'string', description: 'Feature code (e.g. "COMP-FOO-1"). Uppercase A-Z, digits, dashes; cannot start or end with a dash.' },
        summary: { type: 'string', description: 'One-line summary; renders as the "— summary" tail of the entry header.' },
        body: { type: 'string', description: 'Free paragraphs between header and labeled subsections.' },
        sections: {
          type: 'object',
          description: 'Optional labeled subsections; emitted in fixed order Added → Changed → Fixed → Snapshot.',
          properties: {
            added:    { type: 'array', items: { type: 'string' } },
            changed:  { type: 'array', items: { type: 'string' } },
            fixed:    { type: 'array', items: { type: 'string' } },
            snapshot: { type: 'array', items: { type: 'string' } },
          },
          additionalProperties: false,
        },
        force: { type: 'boolean', description: 'If true and an entry with the same (date_or_version, code) exists, replace it in place.' },
        idempotency_key: { type: 'string', description: 'Optional caller-supplied key. Same key replays return the cached result without re-mutating.' },
      },
    },
  },
  {
    name: 'get_changelog_entries',
    effect: 'read',
    description: 'Read parsed entries from compose/CHANGELOG.md. Filter by code (exact) or since (shorthand "24h"/"7d"/"30m" or ISO date — date-only; version surfaces always pass through).',
    inputSchema: {
      type: 'object',
      properties: {
        since: { type: 'string', description: 'Window: shorthand like "24h"/"7d"/"30m" or ISO date. Date-only filter; version surfaces are always returned.' },
        code: { type: 'string' },
        limit: { type: 'number', description: 'Default 50; capped at 500.' },
      },
    },
  },

  // -------------------------------------------------------------------------
  // Journal writer — COMP-MCP-JOURNAL-WRITER
  // -------------------------------------------------------------------------
  {
    name: 'write_journal_entry',
    effect: 'mutating',
    writes: [],
    description: 'Write a typed entry to compose/docs/journal/ with auto-numbered global session and inserted index row. Idempotent on (date, slug) at storage level; optional caller idempotency_key for retry safety. Audit-log append is best-effort.',
    inputSchema: {
      type: 'object',
      required: ['date', 'slug', 'sections', 'summary_for_index'],
      properties: {
        date: { type: 'string', description: 'ISO date "YYYY-MM-DD".' },
        slug: { type: 'string', description: 'Kebab-case slug for the filename, e.g. "mcp-journal-writer".' },
        sections: {
          type: 'object',
          required: ['what_happened', 'what_we_built', 'what_we_learned', 'open_threads'],
          properties: {
            what_happened:   { type: 'string' },
            what_we_built:   { type: 'string' },
            what_we_learned: { type: 'string' },
            open_threads:    { type: 'string' },
          },
          additionalProperties: false,
        },
        summary_for_index: { type: 'string', description: 'Single-line summary for the README index row. No newlines, no "|".' },
        feature_code:      { type: 'string', description: 'Optional feature code stamped in entry frontmatter.' },
        closing_line:      { type: 'string', description: 'Optional final italicized one-liner.' },
        force:             { type: 'boolean', description: 'If true and an entry with the same (date, slug) exists, overwrite in place.' },
        idempotency_key:   { type: 'string', description: 'Optional caller-supplied key. Same key replays return the cached result without re-mutating.' },
      },
    },
  },
  {
    name: 'get_journal_entries',
    effect: 'read',
    description: 'Read parsed entries from compose/docs/journal/. Filter by feature_code (exact), session (exact), or since (shorthand "24h"/"7d"/"30m" or ISO date).',
    inputSchema: {
      type: 'object',
      properties: {
        since:        { type: 'string' },
        feature_code: { type: 'string' },
        session:      { type: 'number' },
        limit:        { type: 'number', description: 'Default 50; capped at 500.' },
      },
    },
  },
  // -------------------------------------------------------------------------
  // Completion writer — COMP-MCP-COMPLETION
  // -------------------------------------------------------------------------
  {
    name: 'backfill_completion',
    effect: 'mutating',
    writes: ["feature-json"],
    description: 'Reconstruct a completion through the running Compose server from historical evidence. With no configured guard.testCommand, tests_pass must be explicitly true. Each occurrence must cite either a verified commit SHA or a repo-relative file already inside the repository. This is HTTP delegation like complete_feature, so the Compose server must be running.',
    inputSchema: {
      type: 'object',
      required: ['id', 'commit_sha', 'tests_pass', 'files_changed', 'reason'],
      properties: {
        id: { type: 'string' },
        commit_sha: { type: 'string' },
        tests_pass: { type: 'boolean' },
        files_changed: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
        reason: { type: 'string' },
        occurrences: { type: 'array', items: { type: 'object' } },
      },
    },
  },
  {
    name: 'record_completion',
    effect: 'mutating',
    writes: ["feature-json"],
    description: 'Record a completion bound to a commit SHA — THROUGH the completion gate (COMP-COMPLETION-GATE): under capabilities.guard the commit is server-verified and tests attested (no silent default), ONE guarded transition is ledgered, then the gate writes completions[], status COMPLETE, ROADMAP.md, the cockpit item and the audit event. A refusal (bad evidence, KILLED/SUPERSEDED feature, guard refused/unreachable) errors with COMPLETION_REFUSED and writes NOTHING. Projection failures (ROADMAP/vision) return success with partial:true + failures[]. set_status:false records evidence only (no status change, no guard transition). Idempotent on (feature_code, commit_sha).',
    inputSchema: {
      type: 'object',
      required: ['feature_code', 'commit_sha', 'tests_pass', 'files_changed', 'evidence'],
      properties: {
        feature_code:    { type: 'string' },
        evidence:        EVIDENCE_PROP,
        commit_sha:      { type: 'string', description: 'Full 40-char hex SHA (Decision 9). Short prefixes are rejected before any guard write. Stored lowercase; commit_sha_short is derived for display only.' },
        tests_pass:      { type: 'boolean' },
        files_changed:   { type: 'array', items: { type: 'string' } },
        notes:           { type: 'string' },
        set_status:      { type: 'boolean', description: 'Default true. When true, flips status to COMPLETE via set_feature_status.' },
        force:           { type: 'boolean', description: 'If true and a record with the same (feature_code, commit_sha) exists, replace it in place.' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'get_completions',
    effect: 'read',
    description: 'Read completion records from feature.json files. Filter by feature_code (exact), commit_sha (short or full prefix), or since (shorthand or ISO date).',
    inputSchema: {
      type: 'object',
      properties: {
        feature_code: { type: 'string' },
        commit_sha:   { type: 'string' },
        since:        { type: 'string' },
        limit:        { type: 'number', description: 'Default 50; capped at 500.' },
      },
    },
  },
  {
    name: 'write_checkpoint',
    effect: 'mutating',
    writes: [],
    description: 'COMP-RESUME: write a durable build checkpoint anchored to a deterministic environment fingerprint. Omit `soft` for a cheap anchor checkpoint — the response then includes a `scribePrompt` you can answer (returning {goal,nextStep,risks} anchored to the fingerprint) and re-submit as `soft` for a narrative checkpoint. Pass `soft` directly to skip that. Returns {checkpoint, scribePrompt}. Direct-to-disk (works when the server is down).',
    inputSchema: {
      type: 'object',
      required: ['featureCode', 'trigger'],
      properties: {
        featureCode: { type: 'string' },
        trigger: { type: 'string', enum: ['phase-transition', 'pre-risky-action', 'iteration-complete', 'gate-resolution', 'manual', 'resume-sync'] },
        phase: { type: 'string', description: 'Lifecycle phase label; falls back to feature.json then "unknown".' },
        soft: {
          type: 'object',
          description: 'Narrative intent; omit for an anchor checkpoint. Every factual claim should reference a fingerprint anchor.',
          required: ['goal', 'nextStep'],
          properties: {
            goal: { type: 'string' },
            nextStep: { type: 'string' },
            risks: { type: 'array', items: { type: 'string' } },
          },
        },
        flowId: { type: 'string', description: 'Stratum flow id, if any.' },
        confidence: { type: 'number', description: 'Only on resume-sync checkpoints (0..1).' },
      },
    },
  },
  {
    name: 'compose_resume',
    effect: 'read',
    description: 'COMP-RESUME: reconcile a build against ground-truth environment state and return the resume decision. Rebuilds derived state, classifies drift (clean/advanced/diverged), and returns action resume|needs-sync|gate. On needs-sync the caller runs the reconciliation agent with the returned prompt. Requires the Compose server (reconciles live lifecycle state).',
    inputSchema: {
      type: 'object',
      required: ['featureCode'],
      properties: {
        featureCode: { type: 'string' },
      },
    },
  },

  // -------------------------------------------------------------------------
  // Judgment writer — COMP-JUDGMENT-WRITER (the only legitimate write path to
  // docs/judgment canon; records canonical, markdown generated). Terse
  // schemas by design (token budget); the writer self-validates against
  // contracts/judgment-record.schema.json — inputSchema is advisory.
  // -------------------------------------------------------------------------
  {
    name: 'judgment_position_create',
    effect: 'mutating',
    writes: ["judgment"],
    description: 'Create a judgment position revision (new chain, update, supersession via supersedes, or tombstone via retracted). ASSERT grounding requires an elicitation block. Provenance is writer-stamped.',
    inputSchema: {
      type: 'object',
      required: ['slug', 'claims', 'conviction'],
      properties: {
        slug: { type: 'string' },
        claims: { type: 'array', description: 'Claims: {id, text, grounding EXT|INT|ASSERT|DERIVED|AGENT, supports[], elicitation?}.' },
        conviction: { type: 'object', description: '{level high|medium|low, source stated|inferred}' },
        rejected_alternatives: { type: 'array', description: '{what, why}[]' },
        supersedes: { type: 'string', description: '<slug>#r<N> being superseded.' },
        retracted: { type: 'boolean', description: 'true → tombstone revision.' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'judgment_position_amend',
    effect: 'mutating',
    writes: ["judgment"],
    description: 'Scoped amendment (P6): new revision changing ONE claim\'s grounding and/or the conviction block. Anything else is supersession via judgment_position_create.',
    inputSchema: {
      type: 'object',
      required: ['slug'],
      properties: {
        slug: { type: 'string' },
        claim_id: { type: 'string' },
        grounding: { type: 'string', description: 'New grounding for claim_id.' },
        elicitation: { type: 'object', description: 'Required if new grounding is ASSERT.' },
        conviction: { type: 'object' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'judgment_joint_add',
    effect: 'mutating',
    writes: ["judgment"],
    description: 'Add a judgment joint (born open). Both branches and a coarse cost bucket are required; EXT/STRADDLE method packages may be attached now or at dispose time.',
    inputSchema: {
      type: 'object',
      required: ['slug', 'question', 'branch_true', 'branch_false', 'resolve_by', 'cost', 'rank'],
      properties: {
        slug: { type: 'string' },
        question: { type: 'string' },
        branch_true: { type: 'string' },
        branch_false: { type: 'string' },
        resolve_by: { type: 'string', description: 'EXT|INT|CONSTRUCT|ASSERT|STRADDLE' },
        cost: { type: 'string', description: 'hours|days|weeks|months' },
        rank: { type: 'string', description: 'high|medium' },
        ext: { type: 'object', description: 'EXT package: {sharpened_question, bar, falsifier} or {judgment_dispatch: true, reason}.' },
        straddle: { type: 'object', description: '{discriminating_signal, kill_criteria}' },
        flags: { type: 'array' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'judgment_transition',
    effect: 'mutating',
    writes: ["judgment"],
    description: 'Joint state machine (edge→artifact table enforced; Stratum-guarded where capabilities.guard). Provide the target state plus its required artifact (resolution/dissolution/reopen/redispose), and/or a rank change (atomic rank ledger event).',
    inputSchema: {
      type: 'object',
      required: ['slug'],
      properties: {
        slug: { type: 'string' },
        to: { type: 'string', description: 'open|under_test|resolved|inconclusive|superseded|dissolved' },
        resolution: { type: 'object', description: '{outcome resolved|inconclusive|failed_to_run|superseded, …outcome-specific fields, ext_result?, elicitation?}' },
        dissolution: { type: 'object', description: '{decomposed_into[]}' },
        reopen: { type: 'object', description: '{shaken_evidence_ref} (P6)' },
        redispose: { type: 'object', description: '{new_resolve_by, ext?, straddle?} (retry inconclusive with a different method)' },
        ext: { type: 'object', description: 'EXT package attached at dispose time.' },
        straddle: { type: 'object' },
        rank: { type: 'object', description: '{to: high|medium}' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'judgment_ledger_append',
    effect: 'mutating',
    writes: ["judgment"],
    description: 'Append a judgment ledger event (kind-specific required fields enforced: commit-decide needs trigger+open_joints+prediction; postmortem needs recall_verdict+attribution and grades prediction_ref; override needs reason). Commit/CONSTRUCT events spawn prediction records.',
    inputSchema: {
      type: 'object',
      required: ['kind', 'title'],
      properties: {
        kind: { type: 'string', description: 'decide|kill|override|escalate|calibrate|postmortem|rank|note|correct|open' },
        title: { type: 'string' },
        body: { type: 'string' },
        refs: { type: 'array' },
        rejected: { type: 'array' },
        conviction: { type: 'object' },
        trigger: { type: 'string', description: 'On decide: earned|forced|exhausted (marks a commit-moment decide).' },
        open_joints: { type: 'array' },
        prediction: { type: 'object', description: '{text, outcome_criteria}' },
        disposition: { type: 'string', description: 'Method disposed with; CONSTRUCT requires prediction.' },
        recall_verdict: { type: 'string' },
        attribution: { type: 'string' },
        prediction_ref: { type: 'string' },
        prediction_grade: { type: 'string', description: 'right|right-wrong-reason|wrong' },
        reason: { type: 'string' },
        rests_on: { type: 'array', description: 'On commit-moment decide: goal clause refs (goal:v<N>#c<N>) the commit rests on; resolved through the effective goal chain.' },
        anchor: { type: 'string', description: 'On note: projection anchor (register-header, joint:<slug>, …).' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'judgment_person_write',
    effect: 'mutating',
    writes: ["judgment"],
    description: 'Write person canon by op. create adds a person; open_field supports create, fill, and reopen; edge/load_link support create and remove; correct supports divergence pair/clear. Provenance is writer-stamped.',
    inputSchema: {
      type: 'object',
      required: ['op'],
      properties: {
        op: { type: 'string', enum: ['create', 'add_fact', 'correct', 'open_field', 'edge', 'load_link'] },
        slug: { type: 'string' },
        display_name: { type: 'string' },
        section: { type: 'string', description: 'role|life|stated|revealed' },
        text: { type: 'string' },
        channel: { type: 'string', description: 'said|observed|secondhand|inferred' },
        via: { type: 'string', description: 'Source attribution for a secondhand fact; not provenance.' },
        at: { type: 'string', description: 'ISO date (YYYY-MM-DD).' },
        fact_id: { type: 'string' },
        pair_with: { type: 'string', description: 'Pair stated↔revealed divergence on correct.' },
        clear: { type: 'array', description: 'On correct: exactly ["diverges_with"].', items: { type: 'string' } },
        name: { type: 'string', description: 'open_field create branch.' },
        open_field_id: { type: 'string' },
        filled_by: { type: 'string' },
        reopen: { type: 'boolean' },
        reason: { type: 'string' },
        to: { type: 'string', description: 'edge create branch target person slug.' },
        kind: { type: 'string', description: 'edge create branch kind.' },
        edge_id: { type: 'string' },
        remove: { type: 'boolean' },
        fact: { type: 'string', description: 'load_link create branch fact ID.' },
        carries: { type: 'string' },
        load_link_id: { type: 'string' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'judgment_situation_write',
    effect: 'mutating',
    writes: ["judgment"],
    description: 'Write situation-entity canon by op. create adds an entity; owed supports create, give, and reopen; load_link supports create and remove. Provenance is writer-stamped.',
    inputSchema: {
      type: 'object',
      required: ['op'],
      properties: {
        op: { type: 'string', enum: ['create', 'add_fact', 'correct', 'owed', 'load_link'] },
        slug: { type: 'string' },
        display_name: { type: 'string' },
        text: { type: 'string' },
        channel: { type: 'string', description: 'said|observed|secondhand|inferred' },
        via: { type: 'string', description: 'Source attribution for a secondhand fact; not provenance.' },
        at: { type: 'string', description: 'ISO date (YYYY-MM-DD).' },
        fact_id: { type: 'string' },
        name: { type: 'string', description: 'owed create branch.' },
        why_load_bearing: { type: 'string' },
        owed_id: { type: 'string' },
        filled_by: { type: 'string' },
        reopen: { type: 'boolean' },
        reason: { type: 'string' },
        remove: { type: 'boolean' },
        fact: { type: 'string', description: 'load_link create branch fact ID.' },
        carries: { type: 'string' },
        load_link_id: { type: 'string' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'judgment_goal_write',
    effect: 'mutating',
    writes: ["judgment"],
    description: 'Write goal canon by op. Ordinary cuts require elicited clauses, provocation, and owner ratification. Every non-migrate op is migration-locked while a live legacy objective requires migration; migrate is the one-shot, fail-closed cutover that lifts the lock and takes no payload. joint_link/load_link support create and remove. Provenance and intents are writer-owned.',
    inputSchema: {
      type: 'object',
      required: ['op'],
      properties: {
        op: { type: 'string', enum: ['cut', 'correct', 'joint_link', 'load_link', 'migrate'] },
        clauses: { type: 'array', description: 'cut: {text, channel, elicitation, secondhand source attribution?}[]' },
        provocation: { type: 'object', description: 'cut: {quote, at}' },
        ratification: { type: 'object', description: 'cut: {asked, answered_at, answer_ref, quote}' },
        diff_note: { type: 'string' },
        clause_id: { type: 'string', description: 'correct branch clause ID.' },
        text: { type: 'string', description: 'correct branch replacement wording.' },
        joint: { type: 'string', description: 'joint_link create branch joint slug.' },
        joint_link_id: { type: 'string' },
        remove: { type: 'boolean' },
        reason: { type: 'string' },
        clause: { type: 'string', description: 'load_link create branch v<N>#c<N> reference.' },
        carries: { type: 'string' },
        load_link_id: { type: 'string' },
        idempotency_key: { type: 'string' },
      },
    },
  },
  {
    name: 'get_judgment_state',
    effect: 'read',
    description: 'Judgment canon snapshot: positions (derived status), joints, under-test, open predictions, recent ledger. Replays pending judgment intents first.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_judgment_trace',
    effect: 'read',
    description: 'Causal ancestry of one judgment position: every revision in order, what it superseded (walked recursively), and what superseded it. Read-only; answers "what did we believe when we made that call", which get_judgment_state cannot (it returns latest-only).',
    inputSchema: {
      type: 'object',
      properties: { slug: { type: 'string', description: 'Position slug' } },
      required: ['slug'],
    },
  },
];
