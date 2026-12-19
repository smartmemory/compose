// server/mcp-tool-policy.js
//
// COMP-MCP-ENFORCE-1 — pure, declarative profile×phase policy for the compose
// MCP tool gate. No I/O: callers supply the resolved {profile, phase} and whether
// the tool's target matches the bound feature. See docs/features/COMP-MCP-ENFORCE-1/.

/** Agent-template name (server/agent-templates.js) → MCP profile. */
export const TEMPLATE_PROFILE_MAP = {
  'read-only-reviewer': 'reviewer',
  'read-only-researcher': 'reviewer',
  'security-auditor': 'reviewer',
  'implementer': 'implementer',
  'orchestrator': 'orchestrator',
};

/**
 * Tools that are NEVER gated — setup/query prerequisites. Denying these would
 * strand a restricted session (e.g. workspace selection precedes feature binding).
 * All read/`get_*`/`validate_*` tools are also implicitly safe but are listed in
 * the reviewer allowlist; this set is the cross-profile exemption.
 */
export const SETUP_TOOLS = new Set([
  'set_workspace', 'get_workspace', 'bind_session', 'get_current_session',
]);

// Independent of phaseScopedTools. Drafts can disclose input digests and submissions can assign work.
export const WORK_MANAGEMENT = new Set(['work_prepare', 'work_submit', 'roadmap_apply', 'capture_idea', 'review_idea']);

/**
 * Management/approval/completion tools an implementer context must not wield.
 *
 * COMP-COVERAGE-GATE (2026-08-24) added `roadmap_xref_push`, found by
 * `checkAuthorizationCoverage`'s C4 check — mutating tools this list had never
 * been asked about. It postdates COMP-MCP-ENFORCE-1's charter ("cannot
 * self-approve, self-complete, or mutate roadmap status"), and no design ever
 * ruled that an implementer may call it:
 *
 *  - `roadmap_xref_push` — writes EXTERNAL trackers (github issues, sibling
 *    repos). An implementer session should not be reaching outside the repo.
 *
 * The eight `judgment_*` writers were the other eight C4 findings and are
 * deliberately NOT here: COMP-JUDGMENT-WRITER/design.md:137 rules that they
 * "stay implementer/orchestrator-only", so an implementer writing judgment is a
 * recorded decision, not an omission. That ruling is now recorded machine-side
 * in `C4_EXCEPTIONS` (lib/coverage-gate.js) so the gate stops re-raising it.
 *
 * Verified before adding it: no pipeline spec, prompt template or server flow
 * invokes it from an implementer-profile session.
 */
const IMPLEMENTER_DENY = [
  ...WORK_MANAGEMENT,
  'approve_gate', 'complete_feature', 'kill_feature',
  'set_feature_status', 'add_roadmap_entry', 'record_completion', 'propose_followup',
  // COMP-LIFECYCLE-BACKFILL: a completion is a management act, backfilled or not.
  'backfill_completion',
  // ── added by COMP-COVERAGE-GATE C4 ──
  'roadmap_xref_push',
  // COMP-DOGFOOD-LIVE-STATE-1: owner orders are re-injected into every session
  // after a compaction; an implementer must not be able to write one.
  'live_order_add', 'live_order_supersede', 'live_state_configure',
  // COMP-DOGFOOD-RECORD-EVIDENCE-1: the profile that makes a claim must not mint its own receipt.
  'record_evidence',
];

/** Reviewer (read-only) may call only these. */
const REVIEWER_ALLOW = [
  'work_status', 'get_lesson_history',
  'get_vision_items', 'get_item_detail', 'get_phase_summary', 'get_blocked_items',
  'get_current_session', 'get_feature_lifecycle', 'get_feature_artifacts', 'get_feature_links',
  'get_pending_gates', 'get_changelog_entries', 'get_journal_entries', 'get_completions',
  'validate_feature', 'validate_project', 'roadmap_diff', 'get_roadmap', 'roadmap_graph_check', 'roadmap_map', 'roadmap_preview', 'assess_feature_artifacts',
  'set_workspace', 'get_workspace', 'bind_session',
  'get_judgment_state', // COMP-JUDGMENT-WRITER: read-only; the eight judgment write tools stay reviewer-denied
  'get_judgment_trace', // COMP-JUDGMENT-PRECEDENT: read-only ancestry walk
  'live_state_get', // COMP-DOGFOOD-LIVE-STATE-1: read-only; the three live-state writers stay reviewer-denied
];

export const PROFILE_POLICY = {
  orchestrator: { mode: 'unrestricted' },
  implementer: { mode: 'deny', tools: new Set(IMPLEMENTER_DENY) },
  reviewer: { mode: 'allowlist', tools: new Set(REVIEWER_ALLOW) },
};

/** phase → management tools re-permitted for DENY-mode profiles in that phase. */
export const PHASE_REFINEMENT = {
  ship: new Set(['complete_feature', 'record_completion', 'backfill_completion']),
};

// Strictness ordering — a bind hint may only NARROW (raise strictness), never widen.
const RANK = { orchestrator: 0, implementer: 1, reviewer: 2 };
function _norm(p) {
  return (p && Object.prototype.hasOwnProperty.call(RANK, p)) ? p : 'orchestrator';
}

/**
 * Resolve the effective profile. `envProfile` (spawn-injected COMPOSE_SESSION_PROFILE)
 * is the trusted floor; `bindHint` (bind_session arg) may only narrow. Unknown
 * strings normalize to orchestrator (fail-open).
 */
export function resolveProfile(envProfile, bindHint) {
  const env = _norm(envProfile);
  const hint = _norm(bindHint);
  const rank = Math.max(RANK[env], RANK[hint]);
  return Object.keys(RANK).find((k) => RANK[k] === rank);
}

/**
 * COMP-DOGFOOD-LIVE-STATE-FU-2: the owner-order writer rule, shared by the three
 * MCP writers (live_order_add, live_order_supersede, live_state_configure) and
 * the CLI's add/supersede/configure. It does NOT depend on phaseScopedTools: an
 * order is re-injected into every session after a compaction, so the spawned
 * implementer and reviewer profiles may never write one, in any workspace.
 * Returns the refusal message, or null when `profile` may write.
 */
const OWNER_ORDER_DENIED_PROFILES = new Set(['implementer', 'reviewer']);
export function ownerOrderWriterDenial(tool, profile) {
  const prof = _norm(profile);
  if (!OWNER_ORDER_DENIED_PROFILES.has(prof)) return null;
  return `${tool} is not available to profile '${prof}': owner orders are written only by an orchestrator ` +
    `session (COMPOSE_SESSION_PROFILE unset); the read stays open`;
}

/**
 * Resolve the value to inject as COMPOSE_SESSION_PROFILE when spawning a
 * subagent. Accepts an explicit MCP `profile` or an agent-template `template`
 * (mapped via TEMPLATE_PROFILE_MAP). Returns the restrictive profile string to
 * inject, or null when the result is unrestricted/unknown (inject nothing →
 * the subagent runs as orchestrator, preserving current behavior).
 */
export function resolveSpawnProfile({ profile, template } = {}) {
  let p = null;
  if (profile && Object.prototype.hasOwnProperty.call(RANK, profile)) p = profile;
  else if (template && TEMPLATE_PROFILE_MAP[template]) p = TEMPLATE_PROFILE_MAP[template];
  return (p === 'implementer' || p === 'reviewer') ? p : null;
}

/**
 * Decide whether a tool may be called in a context.
 * @param {{tool:string, profile:string, phase?:string, targetMatchesBoundFeature?:boolean}} ctx
 * @returns {{allowed:boolean, reason:string}}
 */
export function isToolAllowed({ tool, profile, phase, targetMatchesBoundFeature = false }) {
  const prof = _norm(profile);
  const policy = PROFILE_POLICY[prof];

  if (policy.mode === 'unrestricted') return { allowed: true, reason: 'unrestricted profile' };
  if (SETUP_TOOLS.has(tool)) return { allowed: true, reason: 'setup/query tool (never gated)' };

  if (policy.mode === 'allowlist') {
    // Phase NEVER widens an allowlist (reviewer stays read-only in every phase).
    return policy.tools.has(tool)
      ? { allowed: true, reason: `allowlisted for ${prof}` }
      : { allowed: false, reason: `${tool} not in ${prof} allowlist` };
  }

  // deny-mode (implementer)
  if (!policy.tools.has(tool)) return { allowed: true, reason: `not denied for ${prof}` };
  const refinement = phase ? PHASE_REFINEMENT[phase] : null;
  if (refinement && refinement.has(tool)) {
    return targetMatchesBoundFeature
      ? { allowed: true, reason: `phase '${phase}' re-permits ${tool} on the bound feature` }
      : { allowed: false, reason: `phase '${phase}' re-permits ${tool} only for the bound feature (target differs)` };
  }
  return { allowed: false, reason: `${tool} denied for ${prof} in phase '${phase ?? 'unknown'}'` };
}

// ---------------------------------------------------------------------------
// COMPOSE-UX-SIMPLIFY-2 — tool SURFACE (menu size), orthogonal to the security
// profile above. A surface only decides what tools/list shows; it never widens
// or narrows what PROFILE_POLICY permits, and a call to a hidden tool by name
// still goes through the profile×phase gate unchanged (nothing is deleted).
//
// Surfaces:
//   core (default) — everything except PARKED_TOOLS (44 of 60)
//   lean           — LEAN_TOOLS only: 12 builder tools + 3 setup tools (opt-in for now)
//   full           — all 60 tools
//
// Selected by env COMPOSE_TOOL_SURFACE, else .compose/compose.json
// capabilities.toolSurface, else 'core'. Unknown values fall back to 'core'.
// ---------------------------------------------------------------------------

/** Tools with no production caller (COMPOSE-UX-SIMPLIFY-1 report §1). Hidden unless surface=full. */
export const PARKED_TOOLS = new Set([
  'judgment_position_create', 'judgment_position_amend', 'judgment_joint_add',
  'judgment_transition', 'judgment_ledger_append', 'judgment_person_write',
  'judgment_situation_write', 'judgment_goal_write', 'get_judgment_state', 'get_judgment_trace',
  'backfill_completion', 'roadmap_graph_check', 'roadmap_xref_push',
  'get_workspace', 'write_checkpoint', 'compose_resume',
]);

/** The ~12 tools a single-feature builder agent uses (plus the setup tools). */
export const LEAN_TOOLS = new Set([
  'get_vision_items', 'get_item_detail', 'get_feature_lifecycle', 'scaffold_feature',
  'link_artifact', 'write_journal_entry', 'get_pending_gates', 'validate_feature',
  'roadmap_graph', 'set_feature_status', 'record_completion', 'add_roadmap_entry',
  // setup tools, always listed
  'set_workspace', 'bind_session', 'get_current_session',
]);

export const TOOL_SURFACES = ['core', 'lean', 'full'];

export function resolveToolSurface(envValue, configValue) {
  const v = envValue || configValue;
  return TOOL_SURFACES.includes(v) ? v : 'core';
}

/** True when `tool` appears in tools/list on `surface`. */
export function isToolListed(tool, surface) {
  if (surface === 'full') return true;
  if (surface === 'lean') return LEAN_TOOLS.has(tool);
  return !PARKED_TOOLS.has(tool);
}
