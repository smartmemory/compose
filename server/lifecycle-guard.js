// server/lifecycle-guard.js
//
// COMP-MCP-ENFORCE Slice 1 — compose-owned STRAT-GUARD policy.
//
// Compose owns the phase semantics (the graph + which evidence each edge
// requires); stratum's STRAT-GUARD primitive enforces them. This module:
//   - declares the canonical lifecycle phase graph as DATA (single source of
//     truth, imported by vision-routes.js for its own legality check),
//   - binds per-edge evidence predicates to server-read artifacts,
//   - lazily + idempotently registers each feature as a guarded resource,
//   - drives guarded transitions, fail-closed.
//
// See docs/features/COMP-MCP-ENFORCE/{design,blueprint,plan}.md.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { gitFile, gitSync } from '../lib/git-process.js';
import path from 'node:path';
import { readComposeJson } from '../lib/compose-json.js';
import { groupSync, inGroup, missingProgram } from '../lib/build-work/command-group.js';
import { buildEnvironment, protectedArgv, protectionProblem } from '../lib/build-work/commands.js';
import { promisify } from 'node:util';

import { descriptorIdFor, deriveBackfillPolicy, ensureSignedDescriptors } from '../lib/guard-descriptors.js';
import { acquireDirLock } from '../lib/dir-lock.js';
import { custodySign, DESCRIPTOR_LOCK_TIMEOUT_MS, HINT_APPROVE } from '../lib/guard-custody.js';

import {
  guardRegister as _guardRegister,
  guardTransition as _guardTransition,
  guardPolicy as _guardPolicy,
  guardApplyUpgrade as _guardApplyUpgrade,
  guardDescriptors as _guardDescriptors,
} from './stratum-client.js';
import { setFeatureStatus as _setFeatureStatus } from '../lib/feature-writer.js';
import {
  resolveMode,
  getMode,
  transitionsOf,
  completablePhaseOf,
  terminalOf,
  edgeEvidenceOf,
} from '../lib/lifecycle-modes.js';

const execFileAsync = promisify(execFile);

// ---------------------------------------------------------------------------
// Canonical phase graph (compose-owned data — single source of truth)
// ---------------------------------------------------------------------------

/** Forward transitions between non-terminal lifecycle phases. */
export const BASE_TRANSITIONS = {
  explore_design: ['prd', 'architecture', 'blueprint'],
  prd: ['architecture', 'blueprint'],
  architecture: ['blueprint'],
  blueprint: ['verification'],
  verification: ['plan', 'blueprint'],
  plan: ['execute'],
  execute: ['report', 'docs'],
  report: ['docs'],
  docs: ['ship'],
  ship: [],
};

/** Phases whose forward edge may be skipped (not killed). */
export const SKIPPABLE = new Set(['prd', 'architecture', 'report']);

/** Terminal phases — no outgoing edges. */
export const TERMINAL = new Set(['complete', 'killed', 'complete_backfilled']);

/** Normalise raw stratum and local adapter error envelopes at the boundary. */
export const isGuardError = (result) => !result || Boolean(result.error) || result.status === 'error';
export const guardErrorType = (result) => (result && (result.error?.code ?? result.error_type)) ?? null;
export const guardErrorMessage = (result) => (result && (result.error?.message ?? result.message)) ?? 'no guard response';

/**
 * Infrastructure failures: the guard was never reached, or never answered, so
 * the evidence was NOT evaluated. Distinct from a refusal (the guard ran and
 * said no) and from a policy error (the guard ran and could not apply). Routes
 * must not render these as "refused by guard" — for two months a timed-out
 * `guard transition` was reported to the user as a rejection of their evidence
 * (stratum-client.js, f7865d4), and nothing at the surface could tell the two
 * apart.
 */
const GUARD_INFRA_CODES = new Set(['TIMEOUT', 'SPAWN', 'GUARD_UNREACHABLE', 'PARSE_ERROR', 'UNKNOWN']);
export const isGuardInfraError = (result) =>
  !!result && result.applied !== true && result.refused !== true && GUARD_INFRA_CODES.has(guardErrorType(result));

/**
 * Assemble the FULL guarded graph the design requires: the forward
 * `BASE_TRANSITIONS` PLUS the `ship → complete` edge and a `<any non-terminal>
 * → killed` edge from every reachable non-terminal phase. The guard graph must
 * be a superset of every edge vision-routes will legally request, or the guard
 * would reject a transition the app considers valid.
 */
export function buildPhaseGraph(mode = 'build') {
  const transitions = transitionsOf(mode);
  const completable = completablePhaseOf(mode);
  const terminal = new Set(terminalOf(mode));
  const graph = {};
  const nodes = new Set();
  for (const [from, tos] of Object.entries(transitions)) {
    graph[from] = [...tos];
    nodes.add(from);
    for (const t of tos) nodes.add(t);
  }
  // <completable phase> → complete (the highest-consequence edge; implemented
  // separately in vision-routes at /lifecycle/complete, so absent from the mode's
  // forward transitions). For build this is `ship → complete`.
  graph[completable] = [...(graph[completable] || []), 'complete'];
  // Every non-terminal phase → complete_backfilled. This must precede the
  // killed loop: stratum fingerprints adjacency arrays in their stored order.
  for (const s of nodes) {
    if (terminal.has(s)) continue;
    graph[s] = graph[s] || [];
    if (!graph[s].includes('complete_backfilled')) graph[s].push('complete_backfilled');
  }
  // Every non-terminal phase → killed (vision-routes /lifecycle/kill allows
  // kill from any non-terminal phase, including the completable phase).
  for (const s of nodes) {
    if (terminal.has(s)) continue;
    graph[s] = graph[s] || [];
    if (!graph[s].includes('killed')) graph[s].push('killed');
  }
  for (const t of terminal) graph[t] = [];
  return graph;
}

/**
 * Per-edge `deterministic` (trusted, server-read) evidence predicates. Paths are
 * RELATIVE to the guard's workspace_root and derived from the configured feature
 * directory (never hardcoded `docs/features`). Edges not listed here carry no
 * predicate — they still get graph-legality + per-resource serialization +
 * tamper-evident ledgering. Evidence-bound `ship → complete` is Slice 3.
 *
 * @param {string} featureRelDir e.g. "docs/features/FEAT-1"
 */
export function edgePredicates(featureRelDir, mode = 'build') {
  const det = (id, file) => ({
    id,
    type: 'deterministic',
    statement: `server_file_exists('${featureRelDir}/${file}')`,
  });
  const out = {};
  // edgeEvidence is `{ 'from->to': 'file.md' }` per mode (build's is the legacy
  // 3 edges verbatim). The predicate id matches the legacy naming: design.md → design_md.
  for (const [edge, file] of Object.entries(edgeEvidenceOf(mode))) {
    out[edge] = [det(file.replace(/\.md$/, '_md'), file)];
  }
  return out;
}

/**
 * Project-scoped, opaque resource id. STRAT-GUARD state is stored globally keyed
 * only by resource_id and workspace_root is NOT part of the checksum, so a bare
 * `compose:<FC>` would let two compose projects sharing a feature code collide on
 * one ledger/current-state. The project-path hash prevents that.
 */
export function resourceId(featureCode, workspaceRoot, mode = 'build') {
  const hash = createHash('sha256').update(path.resolve(workspaceRoot)).digest('hex').slice(0, 12);
  const m = resolveMode(mode);
  // build keeps the LEGACY id (no mode segment) so in-flight build guards are
  // never orphaned; non-build modes get a namespaced id so two modes on one
  // feature can't collide on a single guard ledger/current-state.
  return m === 'build'
    ? `compose:${hash}:${featureCode}`
    : `compose:${hash}:${m}:${featureCode}`;
}

// ---------------------------------------------------------------------------
// Lifecycle-as-truth: roadmap STATUS is a projection of lifecycle phase (Slice 2)
// ---------------------------------------------------------------------------

/**
 * Project a lifecycle phase onto the roadmap STATUS enum. The lifecycle is the
 * source of truth; STATUS is derived. `complete`/`killed` are terminal; every
 * active phase (explore_design…ship) is IN_PROGRESS. PLANNED is the PRE-lifecycle
 * state (no projection needed); BLOCKED/PARKED/PARTIAL/SUPERSEDED have no phase
 * and stay set_feature_status's domain.
 */
export function phaseToStatus(phase) {
  if (phase === 'complete_backfilled') return 'COMPLETE';
  if (phase === 'complete') return 'COMPLETE';
  if (phase === 'killed') return 'KILLED';
  return 'IN_PROGRESS';
}

let _statusWriter = _setFeatureStatus;
/** @internal test seam */
export function _testOnly_setStatusWriter(fn) { _statusWriter = fn; }
/** @internal test seam */
export function _testOnly_resetStatusWriter() { _statusWriter = _setFeatureStatus; }

/**
 * Write the phase-projected STATUS through to feature.json (closes the
 * COMP-PARITY-7 one-way-sync gap for the lifecycle-driven path). Best-effort:
 * a missing feature or a writer error is captured and returned, never thrown —
 * status projection must not roll back a lifecycle transition that already
 * applied. setFeatureStatus is itself idempotent (from===to → noop), so calling
 * it on every transition only writes on a real status change.
 */
export async function projectFeatureStatus({ featureCode, phase, cwd, commitSha }) {
  if (!featureCode) return { skipped: true };
  const status = phaseToStatus(phase);
  try {
    // derived:true — the lifecycle is authoritative, so the roadmap transition
    // table does not gate this projection (e.g. PARKED→IN_PROGRESS on resume).
    const args = { code: featureCode, status, reason: `lifecycle:${phase}`, derived: true };
    if (commitSha) args.commit_sha = commitSha;
    const result = await _statusWriter(cwd, args);
    return { status, result };
  } catch (e) {
    return { status, error: e.message };
  }
}

// ---------------------------------------------------------------------------
// Evidence-bound completion (Slice 3)
// ---------------------------------------------------------------------------

/**
 * True if `sha` resolves to a real commit object in the repo at `cwd`. Exported for
 * the `sha` receipt (lib/evidence.js, COMP-DOGFOOD-EVIDENCE-GATE-1): one commit check.
 */
export function gitCommitExists(sha, cwd) {
  const r = gitSync(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`],
    { cwd, encoding: 'utf8' });
  return r.status === 0;
}

/**
 * Verify the evidence required to complete a feature under the guard — the
 * substrate confirms it, not a caller boolean (the design's "trusted evidence"
 * principle, evaluated compose-side because compose owns the repo + test runner):
 *   - `commit_sha` must exist as a real git commit (server-read, not syntax).
 *   - tests must be ATTESTED: a configured `testCommand` exits 0 (real exit code),
 *     OR `testsPassClaim` is explicitly true. There is NO silent default-to-true.
 *
 * @returns {Promise<{ok:boolean, reasons:string[], testsAttested:boolean}>}
 */
export async function verifyCompletionEvidence({ commitSha, cwd, testCommand, testsPassClaim }) {
  const reasons = [];

  if (!commitSha || typeof commitSha !== 'string' || !commitSha.trim()) {
    reasons.push('commit_sha is required for evidence-bound completion');
  } else if (!gitCommitExists(commitSha.trim(), cwd)) {
    reasons.push(`commit ${commitSha.trim()} not found in repository (server-read git verification)`);
  }

  let testsAttested = false;
  if (Array.isArray(testCommand) && testCommand.length > 0) {
    const r = groupSync(protectedArgv(testCommand), { cwd, env: buildEnvironment(), encoding: 'utf8' });
    if (r.error) {
      reasons.push(`test command failed to run: ${r.error.message}`);
    } else if (r.status !== 0) {
      reasons.push(notPassed(r.status, r.stderr));
    } else {
      testsAttested = true;
    }
  } else if (testsPassClaim !== true) {
    reasons.push('tests_pass must be explicitly true (no configured test command to attest test results)');
  }

  return { ok: reasons.length === 0, reasons, testsAttested };
}

// A sandbox that could not start says nothing about the tests.
function notPassed(status, stderr) {
  const problem = protectionProblem(stderr);
  return problem ? `test command was not started, the original project could not be protected: ${problem}` : `test command exited ${status} (not 0)`;
}

/**
 * Async equivalent for backfill completion while a directory lock heartbeat is
 * active. The synchronous live-completion verifier above remains unchanged.
 */
export async function verifyCompletionEvidenceAsync({ commitSha, cwd, testCommand, testsPassClaim }) {
  const reasons = [];

  if (!commitSha || typeof commitSha !== 'string' || !commitSha.trim()) {
    reasons.push('commit_sha is required for evidence-bound completion');
  } else {
    try {
      await promisify(gitFile)(['rev-parse', '--verify', '--quiet', `${commitSha.trim()}^{commit}`], { cwd, encoding: 'utf8' });
    } catch {
      reasons.push(`commit ${commitSha.trim()} not found in repository (server-read git verification)`);
    }
  }

  let testsAttested = false;
  if (Array.isArray(testCommand) && testCommand.length > 0) {
    const { file, args, options } = inGroup(protectedArgv(testCommand), { cwd, env: buildEnvironment(), encoding: 'utf8' });
    try {
      await execFileAsync(file, args, options);
      testsAttested = true;
    } catch (error) {
      const missing = missingProgram(error?.stderr);
      if (missing || error?.code === 'ENOENT') reasons.push(`test command failed to run: ${missing ? `spawn ${missing} ENOENT` : error.message}`);
      else reasons.push(notPassed(error?.code ?? 'null', error?.stderr));
    }
  } else if (testsPassClaim !== true) {
    reasons.push('tests_pass must be explicitly true (no configured test command to attest test results)');
  }

  return { ok: reasons.length === 0, reasons, testsAttested };
}

// ---------------------------------------------------------------------------
// Guard client (injectable for tests)
// ---------------------------------------------------------------------------

let _client = {
  register: _guardRegister,
  transition: _guardTransition,
  policy: _guardPolicy,
  applyUpgrade: _guardApplyUpgrade,
  descriptors: _guardDescriptors,
};
/** @internal test seam */
export function _testOnly_setGuardClient(c) {
  const prior = _client;
  _client = c;
  return prior;
}

const _custody = { sign: custodySign };
let _ensureDescriptors = ensureSignedDescriptors;
/** @internal test seam: real enumeration bypasses the injectable guard client. */
export function _testOnly_setEnsureDescriptors(ensure) {
  _ensureDescriptors = ensure ?? ensureSignedDescriptors;
}

// Per-process registration cache — register is idempotent server-side, but the
// cache avoids a subprocess per request once a resource is known-registered.
const _registered = new Map();
/** @internal test seam */
export function _testOnly_resetGuardCache() { _registered.clear(); }

/** The four and only four fields covered by stratum's policy checksum. */
export function policyChecksumFields(policy) {
  return {
    graph: policy.graph,
    edge_predicates: policy.edge_predicates,
    terminal: policy.terminal,
    stakes: policy.stakes,
  };
}

/** Reverse buildPhaseGraph's complete_backfilled additions for legacy comparison. */
export function legacyPolicyProjection(policy) {
  const fields = policyChecksumFields(policy);
  const graph = {};
  for (const [phase, targets] of Object.entries(fields.graph || {})) {
    if (phase === 'complete_backfilled') continue;
    graph[phase] = (targets || []).filter((target) => target !== 'complete_backfilled');
  }
  return {
    graph,
    edge_predicates: fields.edge_predicates,
    terminal: (fields.terminal || []).filter((phase) => phase !== 'complete_backfilled'),
    stakes: fields.stakes,
  };
}

function _sortPolicyObject(value) {
  if (Array.isArray(value)) return value.map(_sortPolicyObject);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, _sortPolicyObject(value[key])]));
  }
  return value;
}

/** Object key order is irrelevant; terminal order is not; adjacency order is. */
export function policiesEqual(a, b) {
  const normalise = (policy) => {
    const fields = policyChecksumFields(policy);
    return _sortPolicyObject({ ...fields, terminal: [...(fields.terminal || [])].sort() });
  };
  return JSON.stringify(normalise(a)) === JSON.stringify(normalise(b));
}

/**
 * Resolve the feature directory RELATIVE to the served `workspaceRoot` — read
 * from `<workspaceRoot>/.compose/compose.json` (NOT the process-global config,
 * which is pinned to getTargetRoot() and would drift for a non-current project
 * root). The relative dir is baked into the immutable guard registration, so it
 * must reflect the tree the routes actually serve.
 *
 * COMP-ROADMAP-PLAN S7: mode-aware, mirroring `resolveItemDir` (build.js:670-674).
 * The mode's `artifactRoot` is a token: `'features'` resolves the (override-aware)
 * config-backed `paths.features` dir — build stays byte-identical; any other token
 * (`docs/bugs`, `docs/plans`) is a literal repo-relative root used as `<root>/<code>`.
 * Without this, plan/bug evidence would be looked up under `docs/features` and the
 * guard would block `advance` (C11).
 */
function _featureRelDir(featureCode, workspaceRoot, mode = 'build') {
  const artifactRoot = getMode(mode).runner.artifactRoot;
  if (artifactRoot !== 'features') {
    // Literal repo-relative root (docs/bugs, docs/plans) — no config override.
    return `${artifactRoot}/${featureCode}`;
  }
  // Build: keep the config-backed paths.features resolution.
  let featuresRel = 'docs/features';
  try {
    const cfg = JSON.parse(readFileSync(path.join(workspaceRoot, '.compose', 'compose.json'), 'utf-8'));
    featuresRel = cfg?.paths?.features || 'docs/features';
  } catch { /* missing/invalid config → default */ }
  return `${featuresRel}/${featureCode}`;
}

/** Test-only seam for the mode-aware feature-dir resolver. */
export function _testOnly_featureRelDir(featureCode, workspaceRoot, mode = 'build') {
  return _featureRelDir(featureCode, workspaceRoot, mode);
}

/**
 * The configured evidence-bound-completion test command (array form, e.g.
 * ["npm","test"]) from `<workspaceRoot>/.compose/compose.json` `guard.testCommand`,
 * or null when unconfigured. When null, evidence-bound completion falls back to
 * requiring an explicit tests_pass=true (still no silent default).
 */
export function guardTestCommand(workspaceRoot) {
  // A file that cannot be read throws: a claimed pass never stands in for the configured test run.
  const cmd = readComposeJson(workspaceRoot)?.guard?.testCommand;
  return Array.isArray(cmd) && cmd.length > 0 ? cmd : null;
}

/**
 * Idempotently register the feature as a guarded resource, seeding `initial`
 * from the item's CURRENT phase (so items already mid-lifecycle at rollout don't
 * trip stale_from_state). Only the first registration ever seeds current_state;
 * later calls (different `initial`) are no-ops because `initial` is not part of
 * the policy checksum.
 *
 * @returns the register result, or {error} on guard failure.
 */
export async function ensureGuard(featureCode, currentPhase, workspaceRoot, mode = 'build') {
  const rid = resourceId(featureCode, workspaceRoot, mode);
  if (_registered.has(rid)) {
    return { guard_id: rid, status: _registered.get(rid) === 'legacy' ? 'legacy' : 'cached' };
  }

  let res;
  try {
    const newPolicy = {
      resourceId: rid,
      graph: buildPhaseGraph(mode),
      edgePredicates: edgePredicates(_featureRelDir(featureCode, workspaceRoot, mode), mode),
      initial: currentPhase,
      terminal: terminalOf(mode),
      stakes: {},
      workspaceRoot,
    };
    res = await _client.register(newPolicy);
    if (guardErrorType(res) === 'guard_already_registered') {
      const stored = await _client.policy(rid);
      if (isGuardError(stored)) {
        return { error: { code: guardErrorType(stored), message: guardErrorMessage(stored) } };
      }
      const projected = legacyPolicyProjection({
        graph: newPolicy.graph,
        edge_predicates: newPolicy.edgePredicates,
        terminal: newPolicy.terminal,
        stakes: newPolicy.stakes,
      });
      if (policiesEqual(projected, policyChecksumFields(stored))) {
        _registered.set(rid, 'legacy');
        return { guard_id: rid, status: 'legacy', storedChecksum: stored.checksum };
      }
      return {
        error: {
          code: 'GUARD_POLICY_DIVERGED',
          message: `stored guard policy for ${rid} differs from the expected legacy policy`,
        },
      };
    }
  } catch (e) {
    // A thrown Stratum CLI failure must NOT escape as
    // a generic 500/400 — normalise to a fail-closed error result.
    return { error: { code: 'GUARD_UNREACHABLE', message: e.message } };
  }
  if (res && (res.status === 'registered' || res.status === 'exists')) {
    _registered.set(rid, 'cached');
  }
  return res;
}

/** Lazily apply the signed legacy-policy upgrade required for backfilled completion. */
export async function applyBackfillUpgrade({ featureCode, workspaceRoot, mode = 'build' }) {
  const rid = resourceId(featureCode, workspaceRoot, mode);
  let stored;
  try {
    stored = await _client.policy(rid);
  } catch (error) {
    const message = error?.message || String(error);
    return { ok: false, reasons: ['could not read stored guard policy'], error: { code: 'GUARD_UNREACHABLE', message, hint: HINT_APPROVE } };
  }
  if (isGuardError(stored)) {
    const message = guardErrorMessage(stored);
    return { ok: false, reasons: ['could not read stored guard policy'], error: { code: guardErrorType(stored) ?? 'upgrade_descriptor_unavailable', message, hint: HINT_APPROVE } };
  }
  const expected = deriveBackfillPolicy(policyChecksumFields(stored), mode);
  if (policiesEqual(expected, policyChecksumFields(stored))) {
    _registered.set(rid, 'cached');
    return { ok: true, status: 'unchanged', checksum: stored.checksum };
  }

  let release;
  try {
    release = await acquireDirLock(
      path.join(workspaceRoot, '.compose', 'data', 'locks', 'guard-descriptors'),
      { timeoutMs: DESCRIPTOR_LOCK_TIMEOUT_MS },
    );
  } catch (error) {
    const message = error?.message || String(error);
    return { ok: false, reasons: [message], error: { code: 'upgrade_descriptor_unavailable', message, hint: HINT_APPROVE } };
  }
  try {
    const ensured = await _ensureDescriptors({
      workspaceRoot,
      needChecksums: [stored.checksum],
      custody: _custody,
      verifier: _client.descriptors,
    });
    if (ensured.status === 'refused') {
      return {
        ok: false,
        reasons: [ensured.message],
        error: { code: ensured.code ?? 'upgrade_descriptor_unavailable', message: ensured.message, hint: ensured.hint ?? HINT_APPROVE },
      };
    }

    let applied;
    try {
      applied = await _client.applyUpgrade({
        resourceId: rid,
        descriptorId: descriptorIdFor(stored.checksum, mode),
        descriptorsPath: ensured.path,
      });
    } catch (error) {
      const message = error?.message || String(error);
      return { ok: false, reasons: ['guard upgrade failed'], error: { code: 'GUARD_UNREACHABLE', message, hint: HINT_APPROVE } };
    }
    if (isGuardError(applied)) {
      const message = guardErrorMessage(applied);
      return {
        ok: false,
        reasons: ['guard upgrade failed'],
        error: { code: guardErrorType(applied) ?? 'upgrade_descriptor_unavailable', message, hint: HINT_APPROVE },
      };
    }
    if (applied.status !== 'applied' && applied.status !== 'unchanged') {
      const message = 'guard upgrade returned an unexpected result';
      return { ok: false, reasons: [message], error: { code: 'upgrade_descriptor_unavailable', message, hint: HINT_APPROVE } };
    }
    _registered.set(rid, 'cached');
    return {
      ok: true,
      status: applied.status,
      ledgerRef: applied.ledger_ref,
      checksum: applied.checksum,
      descriptorId: descriptorIdFor(stored.checksum, mode),
      generation: ensured.sha,
    };
  } finally {
    await release();
  }
}

/**
 * Attempt a guarded lifecycle transition. Registers (idempotently) then
 * transitions. FAIL-CLOSED: any guard error (unreachable, illegal edge, error
 * dict) yields `{applied:false, error}` — the caller must NOT mutate state.
 *
 * @returns {Promise<{applied:boolean, refused?:boolean, verdict?:object,
 *   ledgerRef?:string, currentState?:string, error?:object}>}
 */
export async function guardedTransition({ featureCode, from, to, workspaceRoot, commitSha, resolvedBy = 'agent', mode = 'build', artifacts: extraArtifacts, idempotencyKey, expectedPolicyChecksum }) {
  const reg = await ensureGuard(featureCode, from, workspaceRoot, mode);
  if (reg && (reg.error || reg.status === 'error')) {
    return { applied: false, error: reg.error || reg };
  }

  const rid = resourceId(featureCode, workspaceRoot, mode);
  // COMP-COMPLETION-GATE: callers may add artifacts (e.g. the completion gate's
  // `operation_id`). Artifacts feed the ledger's payload_digest, which is the
  // only way two commit-less transitions on one resource are distinguishable —
  // without it, every null-SHA completion hashes identically and a crash-recovery
  // check cannot tell one operation from another.
  const artifacts = {
    ...(commitSha ? { commit_sha: commitSha } : {}),
    ...(extraArtifacts || {}),
  };
  // No idempotency_key: a refuse→fix→retry is a NEW logical attempt that must
  // re-evaluate evidence, but it carries an identical (from,to,artifacts)
  // payload — an idempotency_key would make the guard replay the prior refusal.
  // Double-apply is already prevented server-side: once applied, current_state
  // advances and a duplicate call fails the from_state == current_state check.
  let res;
  try {
    res = await _client.transition({
      resourceId: rid,
      fromState: from,
      toState: to,
      artifacts,
      idempotencyKey,
      expectedPolicyChecksum,
      resolvedBy,
    });
  } catch (e) {
    // Fail-closed on a thrown spawn failure (see ensureGuard).
    return { applied: false, error: { code: 'GUARD_UNREACHABLE', message: e.message } };
  }

  if (!res || res.error || res.status === 'error') {
    return { applied: false, error: (res && (res.error || res)) || { code: 'UNKNOWN', message: 'no guard response' } };
  }
  if (res.status === 'applied') {
    return { applied: true, verdict: res.verdict, ledgerRef: res.ledger_ref, currentState: res.current_state };
  }
  // refused | replayed
  return {
    applied: res.status === 'replayed' ? true : false,
    refused: res.status === 'refused',
    verdict: res.verdict,
    ledgerRef: res.ledger_ref,
    currentState: res.current_state,
  };
}
