/**
 * compose-mcp-tools.js — Tool implementations for the Compose MCP server.
 *
 * Reads directly from disk (no HTTP, no daemon dependency) so the MCP server
 * works even when the Compose server is not running.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { readComposeJson } from '../lib/compose-json.js'; import { itemText } from '../lib/item-record.js';
import { ArtifactManager, artifactKeysForMode } from './artifact-manager.js';
import { readFeature, updateFeature } from '../lib/feature-json.js';
import { loadFeaturesDir } from '../lib/project-paths.js';
import { getStartupRoot, getTargetRoot, getDataDir, resolveProjectPath, requireProject, switchProject, setCurrentWorkspaceId, getCurrentWorkspaceId, loadProjectConfig, isLifecycleEnabled } from './project-root.js';
import { resolveProfile, isToolAllowed, ownerOrderWriterDenial, WORK_MANAGEMENT } from './mcp-tool-policy.js';
import { getRoadmap } from '../lib/get-roadmap.js';
import { originOf, readOpenSessions, readSessionHistory } from './session-store.js';

/**
 * COMP-MCP-ENFORCE Slice 3 — kill the `force` escape hatch at the MCP tool
 * boundary. When capabilities.guard is on, a caller-supplied force:true on a
 * status/roadmap mutation is the bypass STRAT-GUARD exists to close, so it is
 * rejected unless it carries a valid out-of-band override token (the agent
 * cannot mint it). Guard off → legacy behavior (no-op). Internal callers
 * (the completion gate → persistFeatureRaw) never pass through here.
 *
 * @param {object} args tool args (may carry force / override_token)
 * @param {string} toolName for the error message
 * @param {{guard?: boolean}} [capsOverride] test seam; otherwise read from config
 */
/**
 * COMP-MCP-ENFORCE Slice 3 — close the record_completion bypass. record_completion
 * is a public MCP tool that flips status to COMPLETE; under capabilities.guard it
 * must satisfy the SAME evidence as /lifecycle/complete (real commit + attested
 * tests), else a rogue client could complete a feature without a guard verdict or
 * evidence. Guard off → legacy behavior (no-op).
 *
 * @param {object} args record_completion args (commit_sha, tests_pass)
 * @param {{guard?: boolean}} [capsOverride] test seam
 * @param {string} [cwd]
 */
export async function assertCompletionEvidence(args, capsOverride, cwd = getTargetRoot()) {
  let guardOn;
  if (capsOverride && typeof capsOverride.guard === 'boolean') {
    guardOn = capsOverride.guard;
  } else {
    guardOn = _capabilityOn('guard');
  }
  if (!guardOn) return;
  const { verifyCompletionEvidence, guardTestCommand } = await import('./lifecycle-guard.js');
  const ev = await verifyCompletionEvidence({
    commitSha: args?.commit_sha,
    cwd,
    testCommand: guardTestCommand(cwd),
    testsPassClaim: args?.tests_pass,
  });
  if (!ev.ok) {
    const e = new Error(
      `record_completion: completion evidence not satisfied under capabilities.guard: ${ev.reasons.join('; ')}`,
    );
    e.code = 'COMPLETION_EVIDENCE_REQUIRED';
    throw e;
  }
}

// ---------------------------------------------------------------------------
// COMP-DOGFOOD-EVIDENCE-GATE-1 — no state claim without a receipt the server
// can check. record_completion, set_feature_status, complete_feature and an
// approving approve_gate each take `evidence` (contracts/evidence.schema.json,
// or an `ev:<id>`). lib/evidence.js re-checks it against the machine, the
// tool's own action runs, and only then is the receipt stored and its id
// returned as `evidence_id` — a claim the tool refuses leaves no receipt.
// The receipt's kind must back the claim (contracts/evidence-words.json:
// COMPLETE takes sha or command). An `ev:<id>` keeps its id: the cite must
// name the record's own subject, is logged to the cite side log, and mints
// nothing (fix r1 of the post-land review, F1).
// Independent of capabilities.guard: the flag is capabilities.evidence,
// default ON; off logs one WARNING per process (lib/evidence.js).
// ---------------------------------------------------------------------------

/**
 * @param {string} toolName
 * @param {object} args the tool args (carries `evidence`)
 * @param {object} subject what the receipt backs, stored with it (server-filled)
 * @param {() => Promise<any>} act the tool's own action
 * @param {object} [o] test seams forwarded to lib/evidence.js (now, ps, store)
 */
export async function withEvidence(toolName, args, subject, act, o = {}) {
  const { evidenceRequired, checkEvidence, recordEvidence, recordCite } = await import('../lib/evidence.js');
  let config = null;
  try { config = loadProjectConfig(); } catch { config = null; }
  if (!evidenceRequired(o.config ?? config, getTargetRoot())) return act();
  const full = { tool: toolName, ...subject };
  const accepted = checkEvidence(args?.evidence, toolName, { ...o, claim: subject?.claim, subject: full });
  const result = await act();
  const withId = (id, extra = {}) => (result && typeof result === 'object' && !Array.isArray(result)
    ? { ...result, evidence_id: id, ...extra }
    : result);
  if (accepted.cites) {
    try {
      recordCite(accepted.cites, { tool: toolName, subject: full, store: o.store });
    } catch (err) {
      console.warn(`[evidence] WARNING: ${toolName} cited ${accepted.cites} but the cite was NOT logged: ${err.message}`);
      return withId(accepted.cites, { evidence_warning: `cite not logged: ${err.message}` });
    }
    return withId(accepted.cites);
  }
  let record;
  try {
    record = recordEvidence(accepted.evidence, { checks: accepted.checks, subject: full, store: o.store });
  } catch (err) {
    console.warn(`[evidence] WARNING: ${toolName} succeeded but its receipt was NOT stored: ${err.message}`);
    return result && typeof result === 'object' && !Array.isArray(result)
      ? { ...result, evidence_id: null, evidence_warning: `receipt not stored: ${err.message}` }
      : result;
  }
  return result && typeof result === 'object' && !Array.isArray(result)
    ? { ...result, evidence_id: record.id }
    : result;
}

/** The tool args without `evidence`: the writers below never see the receipt. */
function _withoutEvidence(args) {
  if (!args || typeof args !== 'object') return args;
  const { evidence: _ev, ...rest } = args;
  return rest;
}

/** Gate outcomes that claim the gated work is done (and so need a receipt). */
export const EVIDENCE_GATE_OUTCOMES = new Set(['approved']);

/** Terminal statuses owned by the lifecycle (projected from phase, Slice 2). */
const LIFECYCLE_OWNED_STATUS = new Set(['COMPLETE', 'KILLED']);

function _guardOn(capsOverride) {
  if (capsOverride && typeof capsOverride.guard === 'boolean') return capsOverride.guard;
  return _capabilityOn('guard');
}

/** A capability of the project. A configuration that is there and cannot be read throws: it does not switch a guard off. */
function _capabilityOn(name) {
  return readComposeJson(getTargetRoot())?.capabilities?.[name] === true;
}

/**
 * COMP-MCP-ENFORCE Slice 3, amended 2026-09-07: the override token is GONE.
 *
 * These gates used to admit a caller who supplied `override_token` matching this
 * server process's `STRATUM_GUARD_OVERRIDE_TOKEN`. The audit in
 * docs/decisions/2026-09-07-override-token-audit.md removed it, on evidence
 * rather than on threat-modelling taste:
 *
 *   - the hatch had no user and could not have one — the variable was unset in
 *     every environment we ship, and `override_token` appeared in no MCP tool
 *     schema, so no agent could discover it and no operator workflow used it;
 *   - both capabilities it nominally unlocked already have first-class doors:
 *     KILLED through the guarded lifecycle route (`kill_feature`), COMPLETE
 *     through the completion gate (which `lib/feature-writer.js` enforces
 *     unconditionally anyway);
 *   - what remained was `force`, i.e. skipping the roadmap transition table and
 *     the prose-loss and duplicate-match refusals — the thing these gates exist
 *     to stop, kept reachable by a secret harder to use than editing the file;
 *   - and it was never the real protection. Anything that can call these tools
 *     can write the files directly. The tamper-EVIDENT ledger and the pre-push
 *     canon guard are what hold; this gate only ever stopped a well-meaning
 *     agent from casually passing force:true, and a plain refusal does that
 *     better than a secret nobody can hold.
 *
 * If a break-glass path is ever genuinely needed, the answer is stratum's signed
 * one-shot authorization (`stratum/ts/src/guard/authorization.ts`), not a shared
 * secret — and the trigger for building it is a real incident where someone hit
 * one of these refusals with nowhere to go.
 */

export function assertForceAuthorized(args, toolName, capsOverride) {
  if (!args?.force) return;
  if (!_guardOn(capsOverride)) return;
  const e = new Error(
    `${toolName}: force is disabled under capabilities.guard. There is no override token — ` +
    `drive the change through the lifecycle (/lifecycle routes, kill_feature) or the completion ` +
    `gate (record_completion). If neither can express it, that is a gap to fix, not to bypass.`,
  );
  e.code = 'FORCE_REQUIRES_OVERRIDE';
  throw e;
}

/**
 * COMP-MCP-ENFORCE Slice 3 — terminal statuses (COMPLETE/KILLED) are owned by the
 * lifecycle (Slice 2: status is a projection of phase). Under capabilities.guard,
 * a public MCP caller cannot set/mint them directly — that would bypass the
 * evidence-gated /lifecycle/complete and the guarded /lifecycle/kill. The single
 * authorized escape is an out-of-band override token. Guard off → legacy.
 *
 * @param {object} args carries `status` (set_feature_status / add_roadmap_entry)
 * @param {string} toolName
 * @param {{guard?: boolean}} [capsOverride] test seam
 */
export function assertTerminalStatusAuthorized(args, toolName, capsOverride) {
  const status = args?.status;
  if (!status || !LIFECYCLE_OWNED_STATUS.has(status)) return;
  if (!_guardOn(capsOverride)) return;
  const e = new Error(
    `${toolName}: status ${status} is lifecycle-owned under capabilities.guard — drive it through ` +
    `/lifecycle (evidence-gated for complete, guarded for kill) instead of setting it directly. ` +
    `There is no override token.`,
  );
  e.code = 'STATUS_OWNED_BY_LIFECYCLE';
  throw e;
}
import { resolveWorkspace } from '../lib/resolve-workspace.js';
import { discoverWorkspaces, deriveId } from '../lib/discover-workspaces.js';
import { addOrder, supersedeOrder, configureLiveState, buildLiveState, formatLiveStateSection } from '../lib/live-state.js';
import { resolvePort } from '../lib/resolve-port.js';
import { ownHeaders, signInRefusal } from '../lib/own-server.js';
import { resolveGateTimeoutMs } from '../lib/gate-timeout.js';
import { supersession } from '../lib/gate-supersession.js';
import { versionForAnswer } from './gate-review.js';
import { OWNER_GATE_PREFIX, assertOwnerGateSession, closeOwnerGate, isComposeGateExpired, readOwnerGates } from '../lib/owner-gates.js';

export function getVisionFile() { return path.join(getDataDir(), 'vision-state.json'); }
export function getSessionsFile() { return path.join(getDataDir(), 'sessions.json'); }

// ---------------------------------------------------------------------------
// Data access
// ---------------------------------------------------------------------------

export function loadVisionState({ strict = false } = {}) {
  // FORGE-ROADMAP-RETIRE-STORE: when the bound workspace disables the lifecycle
  // capability (capabilities.lifecycle:false — e.g. a narrative-owned forge-top),
  // the vision store is RETIRED. Every MCP vision read funnels through here, so
  // returning the empty shape guarantees get_vision_items (and every dependent:
  // phase summary, item detail, pending gates, lifecycle status) can't surface a
  // second, drift-prone answer beside the prose ROADMAP. Reads stay inert even if
  // a stray write later recreates the file. get_roadmap (narrative) is unaffected.
  if (!isLifecycleEnabled()) return { items: [], connections: [], gates: [] };
  const file = getVisionFile();
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf-8'));
    // Matches VisionStore.load: connections and gates may be absent (read as empty), never a non-array.
    if (strict && (!Array.isArray(state?.items) ||
      (state.connections !== undefined && !Array.isArray(state.connections)) ||
      (state.gates !== undefined && !Array.isArray(state.gates)))) {
      throw new Error('expected an items array and optional connections and gates arrays');
    }
    if (state && typeof state === 'object' && state.connections === undefined) state.connections = [];
    if (Array.isArray(state.gates)) {
      const seen = new Map();
      for (const g of state.gates) seen.set(g.id, g);
      state.gates = Array.from(seen.values());
    }
    return state;
  } catch (err) {
    if (strict && err.code !== 'ENOENT') throw new Error(`Cannot read vision store at ${file}: ${err.message}`);
    return { items: [], connections: [], gates: [] };
  }
}

export function loadSessions() {
  return readSessionHistory(getSessionsFile());
}

// ---------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------

// COMP-MCP-ROADMAP-READ — read-only roadmap reader. Thin wrapper over
// lib/get-roadmap.js; never mutates the filesystem.
export function toolGetRoadmap(args = {}) {
  return getRoadmap(getTargetRoot(), args ?? {});
}

export function toolGetVisionItems({ phase, status, type, keyword, limit = 30 }) {
  const { items } = loadVisionState({ strict: true });

  let results = items;
  if (phase) results = results.filter(i => i.phase === phase);
  if (status) {
    const statuses = status.split(',').map(s => s.trim());
    results = results.filter(i => statuses.includes(i.status));
  }
  if (type) results = results.filter(i => i.type === type);
  if (keyword) {
    const kw = keyword.toLowerCase();
    results = results.filter(i =>
      i.title?.toLowerCase().includes(kw) ||
      itemText(i.description).toLowerCase().includes(kw)
    );
  }

  const sliced = results.slice(0, limit);
  return {
    count: results.length,
    returned: sliced.length,
    items: sliced.map(i => ({
      id: i.id,
      title: i.title,
      type: i.type,
      phase: i.phase,
      status: i.status,
      confidence: i.confidence ?? null,
      description: i.description ?? null,
    })),
  };
}

export function toolGetItemDetail({ id }) {
  const { items, connections } = loadVisionState();

  const item = items.find(i => i.id === id || i.semanticId === id || i.slug === id);
  if (!item) return { error: `Item not found: ${id}` };

  const resolvedId = item.id;
  const related = connections.filter(c => c.fromId === resolvedId || c.toId === resolvedId);
  const connectionDetails = related.map(c => {
    const other = items.find(i => i.id === (c.fromId === resolvedId ? c.toId : c.fromId));
    return {
      direction: c.fromId === resolvedId ? 'outgoing' : 'incoming',
      type: c.type,
      otherId: other?.id,
      otherTitle: other?.title ?? '(unknown)',
      otherStatus: other?.status,
    };
  });

  return { ...item, connections: connectionDetails };
}

export function toolGetPhasesSummary({ phase }) {
  const { items } = loadVisionState({ strict: true });

  const scoped = phase ? items.filter(i => i.phase === phase) : items;
  const byStatus = {};
  const byType = {};
  for (const item of scoped) {
    const s = item.status || 'unknown';
    byStatus[s] = (byStatus[s] || 0) + 1;
    const t = item.type || 'unknown';
    byType[t] = (byType[t] || 0) + 1;
  }

  const confidences = scoped.map(i => i.confidence).filter(c => typeof c === 'number');
  const avgConfidence = confidences.length
    ? Math.round((confidences.reduce((a, b) => a + b, 0) / confidences.length) * 100) / 100
    : null;

  return { phase: phase || 'all', total: scoped.length, byStatus, byType, avgConfidence };
}

export function toolGetBlockedItems() {
  const { items, connections } = loadVisionState({ strict: true });
  const itemMap = new Map(items.map(i => [i.id, i]));

  const blocked = [];
  for (const conn of connections) {
    if (conn.type === 'blocks') {
      const blocker = itemMap.get(conn.fromId);
      const target = itemMap.get(conn.toId);
      if (
        blocker && target &&
        blocker.status !== 'complete' &&
        blocker.status !== 'killed'
      ) {
        blocked.push({
          item: { id: target.id, title: target.title, status: target.status, phase: target.phase },
          blockedBy: { id: blocker.id, title: blocker.title, status: blocker.status },
        });
      }
    }
  }

  return { count: blocked.length, blocked };
}

// COMP-DOGFOOD-LIVE-STATE-1: every get_current_session answer carries the
// workspace's live owner orders and hard rules under `live_state`
// (contracts/live-state.schema.json View), bound or not, so a runner that just
// lost its context to a compaction re-reads them from one call.
export async function toolGetCurrentSession({ featureCode } = {}) {
  return { ...(await _sessionPart(featureCode)), live_state: _liveStateView() };
}

async function _sessionPart(featureCode) {
  if (featureCode) {
    // Delegate to REST API for live session + lifecycle context
    let response;
    try {
      response = await _httpRequest('GET', `/api/session/current?featureCode=${encodeURIComponent(featureCode)}`);
    } catch (err) {
      throw new Error(`Cannot reach Compose session API for ${featureCode}: ${err.message}`);
    }
    const { status, body } = response;
    if (status < 200 || status >= 300) {
      const detail = typeof body?.error === 'string' ? `: ${body.error}` : '';
      throw new Error(`Compose session API for ${featureCode} failed (HTTP ${status})${detail}`);
    }
    if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'session')) {
      throw new Error(`Invalid response from Compose session API for ${featureCode}: missing session field`);
    }
    return body;
  }
  // The server keeps the sessions that run in a file of their own; their end there is only what a crash would leave.
  const open = readOpenSessions(getSessionsFile());
  const running = open.filter((s) => s.source !== 'report')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt)).at(-1);
  const ended = loadSessions().findLast((s) => !open.some((o) => o.id === s.id));
  return { session: running ? _sessionSummary({ ...running, endedAt: null }) : null, lastSession: ended ? _sessionSummary(ended) : null };
}

function _sessionSummary(last) {
  const allSummaries = [];
  for (const [, acc] of Object.entries(last.items || {})) {
    for (const s of acc.summaries || []) {
      if (s) allSummaries.push(typeof s === 'string' ? { summary: s } : s);
    }
  }

  return {
    id: last.id,
    ...originOf(last),
    startedAt: last.startedAt,
    endedAt: last.endedAt ?? null,
    source: last.source,
    toolCount: last.toolCount,
    blockCount: (last.blocks || []).length,
    errorCount: (last.errors || []).length,
    itemCount: Object.keys(last.items || {}).length,
    recentSummaries: allSummaries.slice(-5),
  };
}

// ---------------------------------------------------------------------------
// Roadmap writers — COMP-MCP-ROADMAP-WRITER
// Pure file-based mutations via lib/feature-writer.js. No HTTP delegation.
// ---------------------------------------------------------------------------

export async function toolAddRoadmapEntry(args) {
  assertForceAuthorized(args, 'add_roadmap_entry');
  assertTerminalStatusAuthorized(args, 'add_roadmap_entry');
  const { addRoadmapEntry } = await import('../lib/feature-writer.js');
  return addRoadmapEntry(getTargetRoot(), args);
}

export async function toolSetFeatureStatus(args) {
  assertForceAuthorized(args, 'set_feature_status');
  assertTerminalStatusAuthorized(args, 'set_feature_status');
  const { setFeatureStatus } = await import('../lib/feature-writer.js');
  const root = getTargetRoot();
  // QUESTION 1 (a) of the post-land review: only a status that claims work done
  // (a row in contracts/evidence-words.json: COMPLETE) needs a receipt. PLANNED,
  // IN_PROGRESS, BLOCKED, PARKED, ... are free; their `evidence` is not read.
  const { claimRule } = await import('../lib/evidence.js');
  if (!claimRule(args?.status)) return setFeatureStatus(root, _withoutEvidence(args));
  return withEvidence('set_feature_status', args, { feature: args?.code, claim: args?.status },
    () => setFeatureStatus(root, _withoutEvidence(args)));
}

export async function toolRoadmapDiff(args) {
  const { roadmapDiff } = await import('../lib/feature-writer.js');
  return roadmapDiff(getTargetRoot(), args);
}

export async function toolLinkArtifact(args) {
  const { linkArtifact } = await import('../lib/feature-writer.js');
  return linkArtifact(getTargetRoot(), args);
}

export async function toolLinkFeatures(args) {
  const { linkFeatures } = await import('../lib/feature-writer.js');
  return linkFeatures(getTargetRoot(), args);
}

export async function toolGetFeatureArtifacts(args) {
  const { getFeatureArtifacts } = await import('../lib/feature-writer.js');
  return getFeatureArtifacts(getTargetRoot(), args);
}

export async function toolGetFeatureLinks(args) {
  const { getFeatureLinks } = await import('../lib/feature-writer.js');
  return getFeatureLinks(getTargetRoot(), args);
}

// ---------------------------------------------------------------------------
// Follow-up filing — COMP-MCP-FOLLOWUP
// ---------------------------------------------------------------------------

export async function toolProposeFollowup(args) {
  // propose_followup also accepts a caller-supplied `status` and routes to
  // addRoadmapEntry — gate lifecycle-owned terminal statuses the same way.
  assertTerminalStatusAuthorized(args, 'propose_followup');
  let proposeFollowup;
  try {
    ({ proposeFollowup } = await import('../lib/followup-writer.js'));
  } catch (err) {
    // COMP-MCP-FOLLOWUP-1: a long-running stdio MCP server caches ESM module
    // records. If lib/ changed under it (e.g. a later commit added an export
    // this lazily-imported module now depends on), linking fails with a cryptic
    // "does not provide an export named ..." even though the on-disk code is
    // correct — the running server just needs to reload. Rethrow with an
    // actionable hint instead of the raw ESM error.
    if (/does not provide an export named|Cannot find module/i.test(err?.message || '')) {
      const hint = new Error(
        `propose_followup could not load lib/followup-writer.js: ${err.message}. ` +
        `This usually means the compose MCP server is running stale code (module-cache skew after a ` +
        `code change) — reconnect the MCP server (/mcp) to reload it. If it persists after reconnecting, ` +
        `an export is genuinely missing on disk.`,
      );
      hint.cause = err;
      throw hint;
    }
    throw err;
  }
  return proposeFollowup(getTargetRoot(), args);
}

// ---------------------------------------------------------------------------
// Eager boot-time module preload — COMP-MCP-FOLLOWUP-1-1
// ---------------------------------------------------------------------------

/**
 * Modules reachable only via a lazy `import()` on a hot tool path, which
 * therefore escape boot-time ESM linking. Eager-importing them at server start
 * makes a genuine on-disk break (missing module OR missing export) fail fast at
 * boot instead of surfacing on first tool invocation — complementing the
 * COMP-MCP-FOLLOWUP-1 CI import-graph test.
 *
 * The default set is exactly one module: `lib/followup-writer.js`, lazily
 * imported by `toolProposeFollowup`. Its own dynamic import
 * (`server/artifact-manager.js`) is already statically imported at the top of
 * this file, so it links at boot regardless — no need to list it here.
 */
export const EAGER_PRELOAD_MODULES = [
  { specifier: '../lib/followup-writer.js', expect: 'proposeFollowup' },
];

/**
 * Eagerly import each spec and assert its expected export is a function.
 * Throws (naming the offending module) on a missing module or missing export.
 *
 * `await import()` does NOT throw when a module loads but no longer provides the
 * expected named export — it resolves with that binding `undefined`. So the
 * binding check, not the import alone, is what turns a missing export into a
 * boot failure (the exact COMP-MCP-FOLLOWUP-1 failure class).
 *
 * `specs` is injectable for testing and for the `COMPOSE_PRELOAD_PROBE` boot
 * seam; entries without an `expect` are import-only checks.
 */
export async function preloadEagerModules(specs = EAGER_PRELOAD_MODULES) {
  const loaded = {};
  for (const { specifier, expect } of specs) {
    let mod;
    try {
      mod = await import(specifier);
    } catch (err) {
      throw new Error(`eager preload failed for ${specifier}: ${err.message}`, { cause: err });
    }
    if (expect && typeof mod[expect] !== 'function') {
      throw new Error(
        `eager preload failed for ${specifier}: expected export '${expect}' to be a function, got ${typeof mod[expect]}`,
      );
    }
    loaded[specifier] = mod;
  }
  return loaded;
}

// ---------------------------------------------------------------------------
// Checkpoints / resume — COMP-RESUME
// ---------------------------------------------------------------------------

// write_checkpoint reads/writes directly from disk so it works even when the
// Compose server is down (same stance as the rest of this file).
export async function toolWriteCheckpoint(args) {
  const { writeCheckpoint } = await import('../lib/checkpoint/checkpoint-writer.js');
  return writeCheckpoint(getTargetRoot(), args);
}

// compose_resume HTTP-delegates: reconcile must run server-side where the live
// vision item / lifecycle state and broadcasts exist (mirrors toolBindSession).
export async function toolComposeResume({ featureCode }) {
  let result;
  try {
    result = await _httpRequest('POST', '/api/session/bind/reconcile', { featureCode });
  } catch (err) {
    throw new Error(`Compose server unreachable: ${err.message}`);
  }
  const { status, body } = result;
  if (status >= 400) {
    const errMsg = (body && typeof body === 'object' && body.error)
      ? body.error
      : `HTTP ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`;
    throw new Error(errMsg);
  }
  return body;
}

// ---------------------------------------------------------------------------
// Changelog writer — COMP-MCP-CHANGELOG-WRITER
// ---------------------------------------------------------------------------

export async function toolAddChangelogEntry(args) {
  const { addChangelogEntry } = await import('../lib/changelog-writer.js');
  const { writeFolder } = await import('../lib/build-work/place.js');
  return addChangelogEntry(getTargetRoot(), { ...args, folder: writeFolder(getTargetRoot(), 'CHANGELOG.md') });
}

export async function toolGetChangelogEntries(args) {
  const { getChangelogEntries } = await import('../lib/changelog-writer.js');
  const { workFolder } = await import('../lib/build-work/place.js');
  return getChangelogEntries(workFolder(getTargetRoot(), 'CHANGELOG.md'), args);
}

// ---------------------------------------------------------------------------
// Journal writer — COMP-MCP-JOURNAL-WRITER
// ---------------------------------------------------------------------------

// The journal and the judgment records tell the story of the whole project. Two builds that both number an entry would clash.
async function rootOutsideBuild(what) {
  const { outsideBuild } = await import('../lib/build-work/place.js');
  return outsideBuild(getTargetRoot(), what);
}

export async function toolWriteJournalEntry(args) {
  const { writeJournalEntry } = await import('../lib/journal-writer.js');
  return writeJournalEntry(await rootOutsideBuild('the journal'), args);
}

export async function toolGetJournalEntries(args) {
  const { getJournalEntries } = await import('../lib/journal-writer.js');
  return getJournalEntries(getTargetRoot(), args);
}

// ---------------------------------------------------------------------------
// Completion writer — COMP-MCP-COMPLETION
// ---------------------------------------------------------------------------

export async function toolRecordCompletion(args) {
  return withEvidence('record_completion', args,
    { feature: args?.feature_code, claim: args?.set_status === false ? 'evidence-only' : 'COMPLETE' },
    () => _recordCompletion(_withoutEvidence(args)));
}

async function _recordCompletion(args) {
  // COMP-COMPLETION-GATE slice 1: route the deliberate completion path through
  // the gate, which verifies the same evidence AND takes a guarded transition —
  // the step that has never happened for any real feature (design.md §1).
  //
  // `set_status:false` is not a completion: it records evidence without moving
  // the feature, so it must not drive the guard to a terminal state. It keeps
  // the evidence check and the original write.
  const cwd = getTargetRoot();
  const { recordCompletion } = await import('../lib/completion-writer.js');
  const { completionGate } = await import('../lib/completion-gate.js');

  if (args?.set_status === false) {
    await assertCompletionEvidence(args);
    return recordCompletion(cwd, args);
  }

  const gated = await completionGate({
    featureCode: args?.feature_code,
    commitSha: args?.commit_sha,
    testsPass: args?.tests_pass,
    filesChanged: args?.files_changed || [],
    notes: args?.notes,
    force: args?.force,
    builtVia: args?.built_via,
    idempotencyKey: args?.idempotency_key,
    workspaceRoot: cwd,
  });
  if (!gated.ok) {
    const e = new Error(
      `record_completion: refused at ${gated.refusedAt} — ${gated.reasons.join('; ')}`,
    );
    // Preserve the established code for the evidence case so existing callers
    // and tests keep matching on it; the guard cases get their own.
    e.code = gated.refusedAt === 'evidence'
      ? 'COMPLETION_EVIDENCE_REQUIRED'
      : 'COMPLETION_GATE_REFUSED';
    throw e;
  }
  return gated.result;
}

export async function toolGetCompletions(args) {
  const { getCompletions } = await import('../lib/completion-writer.js');
  return getCompletions(getTargetRoot(), args);
}

export async function toolValidateFeature(args = {}) {
  const { validateFeature } = await import('../lib/feature-validator.js');
  const { feature_code, external_prefixes, feature_json_mode } = args;
  return validateFeature(getTargetRoot(), feature_code, {
    externalPrefixes: external_prefixes,
    featureJsonMode: feature_json_mode,
  });
}

export async function toolValidateProject(args = {}) {
  const { validateProject } = await import('../lib/feature-validator.js');
  const { external_prefixes, feature_json_mode, external, fix, apply, fix_classes } = args;
  const opts = {
    externalPrefixes: external_prefixes,
    featureJsonMode: feature_json_mode,
    external: external === true,
  };
  const result = await validateProject(getTargetRoot(), opts);
  if (!fix) return result;
  // COMP-MCP-VALIDATE-2: reconcile mechanical drift. Forwards the same validate
  // options so the fixer operates on the same context that was validated.
  const { reconcileProject } = await import('../lib/feature-reconciler.js');
  const reconcile = await reconcileProject(getTargetRoot(), {
    apply: apply === true,
    classes: fix_classes,
    featureJsonMode: feature_json_mode,
    externalPrefixes: external_prefixes,
    external: external === true,
  });
  // When fixes were applied, re-validate so the returned findings reflect the
  // post-fix state (closed loop).
  const finalResult = (apply === true && !reconcile.refused)
    ? await validateProject(getTargetRoot(), opts)
    : result;
  return { ...finalResult, reconcile };
}

// COMP-ROADMAP-GRAPH-1: generate / verify the roadmap dependency graph HTML.
// Returns small summaries only (counts + warning/dangling lists) — never the
// HTML body, which would blow the MCP response token cap.
// COMP-ROADMAP-MAP-READ-1 — read the roadmap records as a map; never writes.
export async function toolRoadmapMap({ records, block, feature, flag, limit = 50, offset, revision } = {}) {
  const root = getTargetRoot();
  const { readToolMap } = await import('./roadmap-map-tools.js');
  return readToolMap(root, { records: records && path.resolve(root, records), block, feature, flag, limit, offset, revision });
}

export async function toolRoadmapGraph({ project, out } = {}) {
  const { generateRoadmapGraph } = await import('./roadmap-graph-vision.js');
  const cwd = project || getTargetRoot();
  try {
    const r = generateRoadmapGraph(cwd, { out });
    return {
      path: r.path,
      nodeCount: r.nodeCount,
      edgeCount: r.edgeCount,
      droppedCount: r.droppedCount,
      warnings: r.warnings,
    };
  } catch (err) {
    if (err && err.code === 'DANGLING_EDGE') {
      const e = new Error(err.message);
      e.code = 'DANGLING_EDGE';
      e.dangling = err.dangling;
      throw e;
    }
    throw err;
  }
}

// COMP-ROADMAP-XREF-PUSH-2: programmatic push surface. Dry-run by default;
// only links with push:true are eligible. Returns the small summary, never a
// large body. apply:true performs the writes (github issue state/labels, local
// sibling status via the sibling's own setFeatureStatus).
export async function toolRoadmapXrefPush({ project, apply } = {}) {
  const { pushExternalRefs } = await import('../lib/xref-push.js');
  const cwd = project || getTargetRoot();
  return pushExternalRefs(cwd, { apply: apply === true });
}

export async function toolRoadmapGraphCheck({ project, out } = {}) {
  const { checkRoadmapGraph } = await import('./roadmap-graph-vision.js');
  const cwd = project || getTargetRoot();
  try {
    const r = checkRoadmapGraph(cwd, { out });
    return {
      matches: r.matches,
      exists: r.exists,
      path: r.path,
      diffSummary: r.diffSummary,
      nodeCount: r.nodeCount,
      edgeCount: r.edgeCount,
      warnings: r.warnings,
    };
  } catch (err) {
    if (err && err.code === 'DANGLING_EDGE') {
      const e = new Error(err.message);
      e.code = 'DANGLING_EDGE';
      e.dangling = err.dangling;
      throw e;
    }
    throw err;
  }
}

export async function toolBindSession({ featureCode, profile } = {}) {
  let result;
  try {
    result = await _httpRequest('POST', '/api/session/bind', { featureCode });
  } catch (err) {
    throw new Error(`Compose server unreachable: ${err.message}`);
  }
  const { status, body } = result;
  if (status >= 400) {
    const errMsg = (body && typeof body === 'object' && body.error)
      ? body.error
      : `HTTP ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`;
    throw new Error(errMsg);
  }
  // COMP-MCP-ENFORCE-1: record the bound feature (anchor for phase resolution)
  // on any non-error reply — including `already_bound` — so reconnects/repeat
  // binds keep the anchor. Use the server's AUTHORITATIVE featureCode from the
  // reply (an `already_bound` reply returns the real bound feature, which may
  // differ from the request arg) so the anchor never drifts. The trusted env
  // profile is the floor; the bind `profile` arg may only NARROW it.
  const boundCode = (body && typeof body === 'object' && body.featureCode) || featureCode;
  if (boundCode) sessionContext().featureCode = boundCode;
  sessionContext().profile = resolveProfile(process.env.COMPOSE_SESSION_PROFILE, profile);
  return body;
}

// ---------------------------------------------------------------------------
// Lifecycle tools — read from disk, mutations delegate to Compose REST API
// ---------------------------------------------------------------------------

function _getComposeApi() {
  return `http://127.0.0.1:${resolvePort()}`;
}

async function _postLifecycle(itemId, action, body) {
  let result;
  try {
    result = await _httpRequest('POST', `/api/vision/items/${itemId}/lifecycle/${action}`, body);
  } catch (err) {
    throw new Error(`Compose server unreachable: ${err.message}`);
  }
  const { status, body: respBody } = result;
  if (status >= 400) {
    const body = respBody && typeof respBody === 'object' ? respBody : null;
    if (body) {
      const parts = [body.error ?? `HTTP ${status}`];
      if (Array.isArray(body.reasons) && body.reasons.length) parts.push(body.reasons.join('; '));
      if (body.hint) parts.push(`hint: ${body.hint}`);
      throw new Error(parts.join(' — '));
    }
    throw new Error(`HTTP ${status}: ${typeof respBody === 'string' ? respBody : JSON.stringify(respBody)}`);
  }
  return respBody;
}

/**
 * COMP-UI-GATES-IN-DRAWER-1 fix r2: the project a gate decision names (the resolve route refuses one that names none):
 * the bound workspace, else the one this MCP process resolves, by its id or the id the server derives for its root.
 */
function _decisionWorkspace() {
  const bound = getCurrentWorkspaceId() || _binding?.id;
  if (bound) return bound;
  try {
    const ws = resolveWorkspace({});
    return ws.id || (ws.root ? deriveId({ root: ws.root }).id : null);
  } catch { return null; }
}

/** The version of a policy gate this answer is about; a file that changed since the gate was opened must be named. */
async function _gateVersion(gateId, named) {
  let shown;
  try {
    shown = await _httpRequest('GET', `/api/vision/gates/${gateId}`);
  } catch (err) {
    throw new Error(`Compose server unreachable: ${err.message}`);
  }
  return versionForAnswer(shown.status === 200 ? shown.body : null, named);
}

async function _postGate(gateId, action, body) {
  let result;
  if (action === 'resolve' && body && !body.workspaceId) {
    const ws = _decisionWorkspace();
    if (ws) body = { ...body, workspaceId: ws };
  }
  try {
    result = await _httpRequest('POST', `/api/vision/gates/${gateId}/${action}`, body);
  } catch (err) {
    throw new Error(`Compose server unreachable: ${err.message}`);
  }
  const { status, body: respBody } = result;
  if (status >= 400) {
    const errMsg = (respBody && typeof respBody === 'object' && respBody.error)
      ? respBody.error
      : `HTTP ${status}: ${typeof respBody === 'string' ? respBody : JSON.stringify(respBody)}`;
    throw new Error(errMsg);
  }
  return respBody;
}

/**
 * Centralized http.request wrapper for Compose REST calls from the MCP layer.
 * Injects X-Compose-Workspace-Id from the current session binding when set.
 * COMP-WORKSPACE-HTTP T5.
 */
async function _httpRequest(method, urlPath, body = null) {
  const port = resolvePort();
  const headers = { 'Content-Type': 'application/json' };
  const workspaceId = getCurrentWorkspaceId() || _binding?.id;
  if (workspaceId) headers['X-Compose-Workspace-Id'] = workspaceId;
  let payload = null;
  if (body !== null && body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Length'] = Buffer.byteLength(payload);
  }
  Object.assign(headers, ownHeaders(`http://127.0.0.1:${port}${urlPath}`, { method, body: payload, project: getTargetRoot() }));
  const opts = { hostname: '127.0.0.1', port, path: urlPath, method, headers };
  return new Promise((resolve, reject) => {
    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode === 401) return resolve({ status: 401, body: { error: signInRefusal() } });
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch { resolve({ status: res.statusCode, body: data }); }
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

export function toolGetFeatureLifecycle({ id }) {
  const { items } = loadVisionState();
  const item = items.find(i => i.id === id || i.semanticId === id || i.slug === id);
  if (!item) return { error: `Item not found: ${id}` };
  if (!item.lifecycle) return { error: 'No lifecycle on this item' };
  return item.lifecycle;
}

export async function toolKillFeature({ id, reason }) {
  return _postLifecycle(id, 'kill', { reason });
}

export async function toolCompleteFeature(args = {}) {
  const { id, commit_sha, tests_pass, files_changed, notes } = args;
  const body = {};
  // COMP-DOGFOOD-LAND-1: a completion lands on a real commit, in every git workspace (guard or not).
  const { resolveLandSha } = await import('../lib/land-sha.js');
  const landed = resolveLandSha({ code: _featureCodeOf(id), commit_sha, branch: args.branch, repo: args.repo, evidence: args.evidence }, { root: getTargetRoot() });
  if (landed.commit_sha !== undefined) body.commit_sha = landed.commit_sha;
  if (landed.repo !== undefined) body.repo = landed.repo;
  if (tests_pass !== undefined) body.tests_pass = tests_pass;
  if (files_changed !== undefined) body.files_changed = files_changed;
  if (notes !== undefined) body.notes = notes;
  const result = await withEvidence('complete_feature', args, { feature: _featureCodeOf(id), claim: 'COMPLETE' },
    () => _postLifecycle(id, 'complete', body));
  return result && typeof result === 'object' && !Array.isArray(result) ? { ...result, sha_source: landed.sha_source } : result;
}

/** The feature code behind a vision item id (falls back to the id itself). */
function _featureCodeOf(id) {
  try {
    const item = loadVisionState().items.find((i) => i.id === id || i.semanticId === id || i.slug === id);
    return item?.lifecycle?.featureCode || id;
  } catch { return id; }
}

export async function toolBackfillCompletion({ id, commit_sha, tests_pass, files_changed, notes, reason, occurrences }) {
  const body = {};
  if (commit_sha !== undefined) body.commit_sha = commit_sha;
  if (tests_pass !== undefined) body.tests_pass = tests_pass;
  if (files_changed !== undefined) body.files_changed = files_changed;
  if (notes !== undefined) body.notes = notes;
  body.reason = reason;
  body.occurrences = occurrences ?? [];
  return _postLifecycle(id, 'backfill', body);
}

export async function toolIterationStart({ id, loopType, maxIterations, tier }) {
  return _postLifecycle(id, 'iteration/start', { loopType, maxIterations, tier });
}

export async function toolIterationReport({ id, result }) {
  return _postLifecycle(id, 'iteration/report', { result });
}

export async function toolIterationAbort({ id, reason, redesign_note }) {
  return _postLifecycle(id, 'iteration/abort', { reason, redesign_note });
}

// ---------------------------------------------------------------------------
// Artifact tools — read/write directly (no REST delegation needed)
// ---------------------------------------------------------------------------

export function toolAssessFeatureArtifacts({ featureCode, mode = 'build' }) {
  const featureRoot = resolveProjectPath('features');
  if (!fs.existsSync(featureRoot)) {
    // Return empty assessments — feature root hasn't been created yet. Iterate
    // the SAME mode-scoped key set the populated path would, so the two paths
    // never return a different artifact key set for the same mode.
    const empty = {};
    for (const filename of artifactKeysForMode(mode)) {
      empty[filename] = { exists: false, wordCount: 0, meetsMinWordCount: false, sections: { found: [], missing: [], optional: [] }, completeness: 0, lastModified: null };
    }
    return { artifacts: empty };
  }
  const manager = new ArtifactManager(featureRoot, mode);
  return manager.assess(featureCode);
}

export function toolScaffoldFeature({ featureCode, only, mode = 'build', kind }) {
  const featureRoot = resolveProjectPath('features');
  if (kind === undefined) {
    const manager = new ArtifactManager(featureRoot, mode);
    return manager.scaffold(featureCode, only ? { only } : undefined);
  }
  // COMP-DOGFOOD-CONTROL-INCIDENT-1: `kind` goes into the existing feature.json.
  // The tool never makes a feature.json, so with none it refuses and makes nothing.
  if (kind !== 'control') {
    throw new Error(`INVALID_KIND: scaffold_feature kind must be "control", got ${JSON.stringify(kind)}`);
  }
  const cwd = getTargetRoot();
  if (!readFeature(cwd, featureCode, loadFeaturesDir(cwd))) {
    throw new Error(`FEATURE_JSON_REQUIRED: ${featureCode} has no feature.json; add a roadmap entry first (add_roadmap_entry), then scaffold with kind "control". Nothing was made.`);
  }
  const manager = new ArtifactManager(featureRoot, mode);
  const result = manager.scaffold(featureCode, only ? { only } : undefined);
  updateFeature(cwd, featureCode, { kind }, loadFeaturesDir(cwd));
  return { ...result, kind };
}

// ---------------------------------------------------------------------------
// Gate tools — mutations delegate to Compose REST API
// ---------------------------------------------------------------------------

export async function toolApproveGate(args = {}) {
  const { gateId, outcome, comment } = args;
  // COMP-DOGFOOD-OWNER-QUEUE-1: an owner gate is answered with one of its options through the owner queue's own writer.
  if (typeof gateId === 'string' && gateId.startsWith(OWNER_GATE_PREFIX)) return _answerOwnerGate(args);
  // Only an approval claims the gated work is done; `revised` keeps the feature
  // in its phase and `killed` abandons it, so neither needs a receipt.
  const answer = async () => {
    const reviewVersion = await _gateVersion(gateId, args.version);
    return _postGate(gateId, 'resolve', { outcome, comment, ...(reviewVersion && { reviewVersion }) });
  };
  if (!EVIDENCE_GATE_OUTCOMES.has(outcome)) return answer();
  let feature;
  try {
    const gate = (loadVisionState().gates || []).find((g) => g.id === gateId);
    if (gate?.itemId) feature = _featureCodeOf(gate.itemId);
  } catch { feature = undefined; }
  return withEvidence('approve_gate', args, { gate: gateId, outcome, ...(feature ? { feature } : {}) }, answer);
}

const _ignoredPolicyWarned = new Set();
/**
 * The config that decides who may answer an owner question: the `.compose/compose.json` of the root the server process
 * started in, never the per-call project context or a `set_workspace` selection (a session could list itself in a
 * workspace it can write and select). A selected workspace that sets `ownerGateSessions` is ignored with one WARNING per
 * path; an unreadable or malformed policy file gives the default list (narrower, never wider) with a WARNING.
 */
function _ownerGatePolicyConfig() {
  const startup = getStartupRoot();
  const file = path.join(startup, '.compose', 'compose.json');
  let policy = null;
  try {
    policy = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) throw new Error('not a JSON object');
  } catch (e) {
    policy = null;
    if (e?.code !== 'ENOENT') console.warn(`[owner-gates] WARNING cannot read the owner-gate policy ${file} (${e.message}); using the default allow list`);
  }
  const current = getTargetRoot();
  if (path.resolve(current) !== path.resolve(startup)) {
    const other = path.join(current, '.compose', 'compose.json');
    let sets = false;
    try { sets = loadProjectConfig()?.ownerGateSessions !== undefined; } catch { sets = false; }
    if (sets && !_ignoredPolicyWarned.has(other)) {
      _ignoredPolicyWarned.add(other);
      console.warn(`[owner-gates] WARNING ownerGateSessions in ${other} is ignored: only ${file} (the root this server started in) decides who may answer an owner question`);
    }
  }
  return policy;
}

/**
 * approve_gate on `owner:<qid>`: close the queue row (`owner_queue.py close --channel mcp --if-version`, lib/owner-gates.js
 * closeOwnerGate), then mint the receipt the evidence rule asks for: a `log` receipt on the closed record's line, minted
 * after the close (the caller holds no receipt for an answer it has not given yet, so `evidence` is not read here). A
 * receipt that cannot be minted is a WARNING beside a close that stands (`evidence_id: null`, `evidence_warning`).
 */
async function _answerOwnerGate(args) {
  // COMP-DOGFOOD-OWNER-GATE-SESSION-1: who may speak for the owner is checked before anything is read or written.
  const relayedBy = assertOwnerGateSession(process.env.COMPOSE_SESSION_NAME, _ownerGatePolicyConfig());
  // the evidence rule is the selected workspace's own setting; only the allow list is pinned to the startup root
  let sessionConfig = null;
  try { sessionConfig = loadProjectConfig(); } catch { sessionConfig = null; }
  const closed = closeOwnerGate({ gateId: args.gateId, option: args.option, version: args.version, root: getStartupRoot() });
  const result = { gateId: closed.gateId, qid: closed.qid, option: closed.option, answer: closed.answer, closed: true, relayed_by: relayedBy };
  const { evidenceRequired, checkEvidence, recordEvidence } = await import('../lib/evidence.js');
  if (!evidenceRequired(sessionConfig, getTargetRoot())) return result;
  const subject = { tool: 'approve_gate', gate: closed.gateId, outcome: closed.option };
  try {
    if (!closed.line) throw new Error(`the closed record for ${closed.qid} was not found in ${closed.file} after the close`);
    const at = closed.line.lastIndexOf('"answer": ');
    const ev = {
      kind: 'log', path: closed.file, line: closed.line.slice(at >= 0 ? at : 0).slice(0, 2000),
      at: new Date().toISOString(), by: relayedBy.slice(0, 128),
    };
    const accepted = checkEvidence(ev, 'approve_gate', { subject });
    const record = recordEvidence(accepted.evidence, { checks: accepted.checks, subject });
    return { ...result, evidence_id: record.id };
  } catch (err) {
    console.warn(`[evidence] WARNING: approve_gate closed ${closed.gateId} but its receipt was NOT minted: ${err.message}`);
    return { ...result, evidence_id: null, evidence_warning: `receipt not minted: ${err.message}` };
  }
}

/**
 * COMP-DOGFOOD-OWNER-QUEUE-1: the Compose policy gates still pending (the HTTP routes' lazy expiry applied, read only here:
 * the server marks them), plus, unfiltered by item, every open owner question (lib/owner-gates.js, never expires).
 * `owner_gates` says how the owner list was read: `{count}`, or `{unreadable: true, error}` (unknown, never zero).
 * `vision_store` reports an unreadable policy-gate source without discarding the owner list.
 */
export function toolGetPendingGates({ itemId } = {}) {
  const now = Date.now();
  const timeoutMs = resolveGateTimeoutMs();
  let gates;
  let visionStatus = {};
  try {
    ({ gates } = loadVisionState({ strict: true }));
  } catch (err) {
    visionStatus = { vision_store: { unreadable: true, error: err.message } };
  }
  const replaced = supersession(gates ?? []);
  const pending = (gates ?? []).filter(g => g.status === 'pending' && !replaced(g) &&
    !isComposeGateExpired(g, now, timeoutMs) && (!itemId || g.itemId === itemId));
  const owner = readOwnerGates({ now, root: getStartupRoot() });
  if (owner.unreadable) {
    return { count: pending.length, gates: pending, owner_gates: { unreadable: true, error: owner.error, file: owner.file }, ...visionStatus };
  }
  return {
    count: pending.length + owner.count,
    gates: [...pending, ...owner.gates],
    owner_gates: { count: owner.count, file: owner.file, ...(owner.warnings ? { warnings: owner.warnings } : {}) },
    ...visionStatus,
  };
}

// ---------------------------------------------------------------------------
// Workspace binding (MCP session-scoped)
// ---------------------------------------------------------------------------
//
// `_binding` is process-global by intent. Claude Code spawns ONE stdio MCP
// child per Claude session; the child's lifetime IS the session's lifetime.
// "Session-scoped" therefore equals "process-scoped" in this architecture.
// COMP-WORKSPACE-ID Decision 5 documents this. The HTTP server (port 4001)
// is the shared-across-sessions process, NOT this module — it gets the
// workspace per request via the X-Compose-Workspace-Id header instead.

let _binding = null;

export function toolSetWorkspace({ workspaceId }) {
  const resolved = resolveWorkspace({ workspaceId });
  requireProject(resolved.root);
  switchProject(resolved.root);
  setCurrentWorkspaceId(resolved.id);
  _binding = resolved;
  return { id: resolved.id, root: resolved.root, source: 'mcp-binding' };
}

export function toolGetWorkspace() {
  const { candidates } = discoverWorkspaces(process.cwd());
  return { current: _binding, candidates };
}

export function _getBinding() { return _binding?.id ?? null; }

// ---------------------------------------------------------------------------
// Judgment writer — COMP-JUDGMENT-WRITER (S06)
// ---------------------------------------------------------------------------

export async function toolJudgmentPositionCreate(args) {
  const { judgmentPositionCreate } = await import('../lib/judgment-writer.js');
  return judgmentPositionCreate(await rootOutsideBuild('the judgment records'), args);
}

export async function toolJudgmentPositionAmend(args) {
  const { judgmentPositionAmend } = await import('../lib/judgment-writer.js');
  return judgmentPositionAmend(await rootOutsideBuild('the judgment records'), args);
}

export async function toolJudgmentJointAdd(args) {
  const { judgmentJointAdd } = await import('../lib/judgment-writer.js');
  return judgmentJointAdd(await rootOutsideBuild('the judgment records'), args);
}

export async function toolJudgmentTransition(args) {
  const { judgmentTransition } = await import('../lib/judgment-writer.js');
  return judgmentTransition(await rootOutsideBuild('the judgment records'), args);
}

export async function toolJudgmentLedgerAppend(args) {
  const { judgmentLedgerAppend } = await import('../lib/judgment-writer.js');
  return judgmentLedgerAppend(await rootOutsideBuild('the judgment records'), args);
}

export async function toolJudgmentPersonWrite(args) {
  const { judgmentPersonWrite } = await import('../lib/judgment-writer.js');
  return judgmentPersonWrite(await rootOutsideBuild('the judgment records'), args);
}

export async function toolJudgmentSituationWrite(args) {
  const { judgmentSituationWrite } = await import('../lib/judgment-writer.js');
  return judgmentSituationWrite(await rootOutsideBuild('the judgment records'), args);
}

export async function toolJudgmentGoalWrite(args) {
  const { judgmentGoalWrite } = await import('../lib/judgment-writer.js');
  return judgmentGoalWrite(await rootOutsideBuild('the judgment records'), args);
}

export async function toolGetJudgmentState() {
  const { getJudgmentState } = await import('../lib/judgment-writer.js');
  return getJudgmentState(getTargetRoot());
}

export async function toolGetJudgmentTrace(args = {}) {
  const { getJudgmentTrace } = await import('../lib/judgment-writer.js');
  return getJudgmentTrace(getTargetRoot(), args.slug);
}

// ---------------------------------------------------------------------------
// COMP-MCP-ENFORCE-1 — phase-scoped MCP tool gate (profile × phase)
//
// Trusted profile = spawn-injected COMPOSE_SESSION_PROFILE (the agent cannot
// rewrite its own launch env); bind_session may only NARROW it. The bound
// feature anchor (_boundFeatureCode) lets the gate resolve the current phase
// on-disk and check that re-permitted mutations target the bound feature.
// One MCP child may rebind while older calls await; keep policy state per root.
// ---------------------------------------------------------------------------

const sessionContexts = new Map();
function sessionContext() {
  const root = getTargetRoot();
  if (!sessionContexts.has(root)) {
    sessionContexts.set(root, { profile: resolveProfile(process.env.COMPOSE_SESSION_PROFILE, null), featureCode: null });
  }
  return sessionContexts.get(root);
}

export function _getSessionProfile() { return sessionContext().profile; }

// ---------------------------------------------------------------------------
// Live state — COMP-DOGFOOD-LIVE-STATE-1 (lib/live-state.js). An order is
// injected into every session after a compaction, so a forged one would steer
// the fleet. The three writers call assertOwnerOrderWriter first: it refuses
// the implementer and reviewer profiles in EVERY workspace (FU-2). The phase
// gate's IMPLEMENTER_DENY / REVIEWER_ALLOW entries apply only where
// phaseScopedTools is on, which the fleet workspace does not set.
// ---------------------------------------------------------------------------

/** Throws OWNER_ORDER_WRITER_DENIED for a profile that may not write an owner order. */
export function assertOwnerOrderWriter(tool, _testCtx) {
  const profile = _testCtx?.profile ?? sessionContext().profile;
  const why = ownerOrderWriterDenial(tool, profile);
  if (!why) return;
  const e = new Error(why);
  e.code = 'OWNER_ORDER_WRITER_DENIED';
  e.profile = profile;
  e.tool = tool;
  throw e;
}

function _liveStateRoot() {
  const root = getTargetRoot();
  // .compose/compose.json, not .compose/: prepareProject() makes .compose/data for any root
  return root && fs.existsSync(path.join(root, '.compose', 'compose.json')) ? root : null;
}

function _liveStateView() {
  const root = _liveStateRoot();
  const boundFeature = sessionContext().featureCode || null;
  try {
    return buildLiveState({
      root, dataDir: root ? getDataDir() : null,
      workspaceId: root ? (getCurrentWorkspaceId() || _binding?.id || deriveId({ root }).id) : null,
      boundFeature,
    });
  } catch (err) {
    // never let the live block cost the session answer; say what was lost
    return {
      workspace: root ? { id: null, root } : null, bound: Boolean(boundFeature), bound_feature: boundFeature,
      orders: [], hard_rules: { dir: null, files: [], error: 'not read' }, read_at: new Date().toISOString(),
      warnings: [`WARNING live state unreadable: ${err.message}`],
    };
  }
}

function _liveStateDataDir() {
  if (!_liveStateRoot()) throw new Error(`not a Compose workspace: ${getTargetRoot()}`);
  return getDataDir();
}

export function toolLiveStateGet({ format } = {}) {
  const view = _liveStateView();
  return format === 'text' ? { live_state: view, section: formatLiveStateSection(view) } : { live_state: view };
}

export function toolLiveOrderAdd({ text, source, by, at, expires, supersedes } = {}) {
  assertOwnerOrderWriter('live_order_add');
  return addOrder(_liveStateDataDir(), { text, source, by, at, expires, supersedes });
}

export function toolLiveOrderSupersede({ id, superseded_by, reason } = {}) {
  assertOwnerOrderWriter('live_order_supersede');
  return supersedeOrder(_liveStateDataDir(), { id, superseded_by, reason });
}

export function toolLiveStateConfigure({ rules_dir } = {}) {
  assertOwnerOrderWriter('live_state_configure');
  return configureLiveState(_liveStateDataDir(), { root: _liveStateRoot(), rules_dir });
}
/**
 * COMP-DOGFOOD-RECORD-EVIDENCE-1: mint a checked receipt id from MCP. The same
 * checkEvidence + recordEvidence pair the CLI uses; a refused receipt writes
 * nothing. An `ev:<id>` string is refused (there is nothing to mint).
 */
export async function toolRecordEvidence({ evidence, subject } = {}, o = {}) {
  const { checkEvidence, recordEvidence, evidenceError } = await import('../lib/evidence.js');
  if (typeof evidence === 'string') {
    throw evidenceError('EVIDENCE_REF_NOT_MINTABLE', 'record_evidence', ['pass the evidence object; an ev:<id> is already recorded']);
  }
  const named = subject && typeof subject === 'object' && !Array.isArray(subject)
    && [subject.unit, subject.feature].some((v) => typeof v === 'string' && v.trim())
    && typeof subject.claim === 'string' && subject.claim.trim();
  if (!named) {
    throw evidenceError('EVIDENCE_SUBJECT_REQUIRED', 'record_evidence', ['subject needs a `unit` or `feature` code and a `claim` (the state word or a short phrase)']);
  }
  const accepted = checkEvidence(evidence, 'record_evidence', { ...o, claim: subject.claim });
  const rec = recordEvidence(accepted.evidence, { checks: accepted.checks, subject, ...o });
  return { evidence_id: rec.id, checks: rec.checks, subject: rec.subject };
}
export function _getBoundFeatureCode() { return sessionContext().featureCode; }
/** @internal test seam */
export function _testOnly_setSessionContext({ profile, boundFeatureCode } = {}) {
  if (profile !== undefined) sessionContext().profile = profile;
  if (boundFeatureCode !== undefined) sessionContext().featureCode = boundFeatureCode;
}

/** The bound feature's current lifecycle phase from vision-state.json, or null. */
export function resolveBoundPhase() {
  if (!sessionContext().featureCode) return null;
  try {
    const { items } = loadVisionState();
    const item = items.find((i) => i.lifecycle?.featureCode === sessionContext().featureCode);
    return item?.lifecycle?.currentPhase ?? null;
  } catch {
    return null;
  }
}

/** Resolve a gated tool's target to a feature code (for the feature-scoped re-permit check). */
function _resolveTargetFeatureCode(tool, args = {}) {
  try {
    if (tool === 'record_completion') return args.feature_code ?? null;
    if (tool === 'set_feature_status' || tool === 'add_roadmap_entry' || tool === 'propose_followup') {
      return args.code ?? null;
    }
    if (tool === 'complete_feature' || tool === 'kill_feature') {
      const { items } = loadVisionState();
      return items.find((i) => i.id === args.id)?.lifecycle?.featureCode ?? null;
    }
    if (tool === 'approve_gate') {
      const { items, gates } = loadVisionState();
      const gate = gates?.find((g) => g.id === args.gateId);
      return items.find((i) => i.id === gate?.itemId)?.lifecycle?.featureCode ?? null;
    }
  } catch { /* fall through */ }
  return null;
}

function _targetMatchesBoundFeature(tool, args) {
  if (!sessionContext().featureCode) return false;
  const code = _resolveTargetFeatureCode(tool, args);
  return code !== null && code === sessionContext().featureCode;
}

/**
 * Throw PHASE_TOOL_DENIED if the tool is not allowed for the current
 * profile×phase. Work management always checks the profile. The override-token
 * escape was REMOVED 2026-09-07 with the other two (see the note above
 * `assertForceAuthorized`): same secret, same absence of any caller who could
 * hold it. On unresolved CONTEXT the behavior is graduated, NOT blanket
 * fail-open: an unresolved PROFILE (no/unknown env) normalizes to orchestrator →
 * unrestricted; an unresolved PHASE only fails open the phase *refinement* — the
 * profile BASE policy (implementer deny / reviewer allowlist) still applies
 * (a restricted context with unknown phase stays restricted, which is the safe
 * reading). `_testCtx` lets tests drive flag/profile/phase/target without disk/env.
 */
export function assertToolPhaseAllowed(tool, args = {}, _testCtx) {
  const guardOn = _testCtx?.phaseScopedTools ?? _capabilityOn('phaseScopedTools');
  if (!guardOn && !WORK_MANAGEMENT.has(tool)) return;

  const profile = _testCtx?.profile ?? sessionContext().profile;
  const phase = _testCtx?.phase ?? resolveBoundPhase();
  const targetMatchesBoundFeature = _testCtx?.targetMatches ?? _targetMatchesBoundFeature(tool, args);

  const verdict = isToolAllowed({ tool, profile, phase, targetMatchesBoundFeature });
  if (!verdict.allowed) {
    const e = new Error(
      `${tool} is not available to profile '${profile}'` +
      (phase ? ` in phase '${phase}'` : '') + `: ${verdict.reason}. ` +
      `There is no override token; use a session bound to a profile that owns this tool.`,
    );
    e.code = 'PHASE_TOOL_DENIED';
    e.profile = profile;
    e.phase = phase;
    throw e;
  }
}
