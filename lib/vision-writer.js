/**
 * VisionWriter — Dual-dispatch read-modify-write for vision-state.json
 *
 * Routes mutations through REST when the Compose server is running,
 * falls back to direct atomic file writes when it's down.
 *
 * Provides step-to-item mapping, feature item lookup (using lifecycle.featureCode),
 * gate management with outcome normalization, and migration of legacy formats.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT_HEADER, rootBinding } from './workspace-binding.js';
import { resolvePort } from './resolve-port.js';
import { maskSecrets } from './mask-secrets.js';
import { replaceFile } from './replace-file.js';
import { withVisionStateLock } from './vision-state-lock.js';
import { askWorkspace, probeServer } from './server-probe.js';
import { fetchOwnServer, signInRefusal } from './own-server.js';
import { migrateVisionItemFeatureCode, normalizeGateOutcome } from './state-migrations.js';
import { assertUniqueIds, visionStateUnreadable } from './vision-state-guard.js';
import { resolveMode } from './lifecycle-modes.js';
import { deriveId } from './discover-workspaces.js';
import { deriveGroup } from './item-group.js';
import { gateFile } from '../server/gate-review.js';
import { noteAnswered, openedDocument, openedVersions } from '../server/gate-change.js';

import { REPLACED_REVIEW, supersession } from './gate-supersession.js';

const EMPTY_STATE = () => ({ items: [], connections: [], gates: [] });

/**
 * The item a featureCode refers to, UI-created items without a lifecycle included (#31): lifecycle.featureCode anywhere
 * in the list, then the item id, then item.featureCode.
 */
export function matchFeatureItem(items, featureCode) {
  return items.find(item => item.lifecycle?.featureCode === featureCode)
    || items.find(item => item.id === featureCode)
    || items.find(item => item.featureCode === featureCode)
    || null;
}

/** For a question that must not be tied by a guess: the one item recording this code. Never a title; null if two fit. */
export function soleFeatureItem(items, featureCode) {
  const recorded = item => [item.lifecycle?.featureCode, item.featureCode].filter(Boolean);
  const fits = items.filter(item => item.id === featureCode || recorded(item).includes(featureCode));
  return fits.length === 1 && recorded(fits[0]).every(code => code === featureCode) ? fits[0] : null;
}

/** Canonical outcome normalization — maps legacy past-tense to imperative.
 *  Shared single implementation lives in state-migrations.js (COMP-MIGRATE-UNIFY-VISION). */
const normalizeOutcome = normalizeGateOutcome;

/**
 * Whether the advance route answered that the item may not move to this phase: the phase graph has no such step (400), or the
 * guard checked the step and said no (422). A guard that did not answer (503) or failed on the step (422 with `guardError`)
 * refused nothing.
 */
function isTransitionRefusal({ status, body }) {
  if (status !== 400 && status !== 422) return false;
  let answer;
  try { answer = JSON.parse(body); } catch { return false; }
  return !answer.guardError && /^(Invalid transition: |Cannot advance from terminal state: |transition refused by guard$)/.test(answer.error);
}

export class ServerUnreachableError extends Error {
  constructor(message = 'Server is unreachable') {
    super(message);
    this.name = 'ServerUnreachableError';
  }
}

/** The no-server answer for an unknown item, worded as the server route's 404 is. */
function itemNotFound(itemId) {
  return Object.assign(new Error(`Item not found: ${itemId}`), { code: 'ITEM_NOT_FOUND' });
}

export class VisionWriter {
  static forProject(root, opts = {}) {
    const project = fs.realpathSync(root);
    const writer = new VisionWriter(path.join(project, '.compose', 'data'), {
      ...opts, workspaceId: deriveId({ root: project }).id,
    });
    writer._binding = rootBinding(project);
    return writer;
  }

  /**
   * @param {string} dataDir  Path to the data directory (e.g. `.compose/data/`)
   * @param {object} [opts]
   * @param {number} [opts.port]  Server port (default: resolvePort())
   * @param {string} [opts.workspaceId]  Workspace id; when set, sent as `X-Compose-Workspace-Id` on REST calls
   */
  constructor(dataDir, opts = {}) {
    this.filePath = path.join(dataDir, 'vision-state.json');
    this._dataDir = dataDir;
    this._port = opts.port ?? resolvePort();
    this.workspaceId = opts.workspaceId;
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  /** The saved state, for reading. A change goes through `_change`, which reads again under the lock. */
  _load() {
    const { state, migrated } = this._read();
    if (!migrated) return state;
    try { return this._change((saved) => saved, { save: true }); }
    catch (err) {
      console.warn(`[vision-writer] migrated state not saved to ${this.filePath} (${err.message}); using it in memory`);
      return state;
    }
  }

  /**
   * Change the saved state: read it, let `fn` change it, save it when it changed. All under the lock, so what another
   * writer saves meanwhile is read here or waits for this one. Returns what `fn` returns; when `fn` throws nothing is saved.
   */
  _change(fn, { save = false } = {}) {
    return withVisionStateLock(this.filePath, () => {
      const { state } = this._read();
      const before = JSON.stringify(state);
      const result = fn(state);
      if (save || JSON.stringify(state) !== before) this._atomicWrite(state);
      return result;
    });
  }

  /**
   * Read and parse vision-state.json, applying migration if needed.
   * Returns empty state only if the file doesn't exist. A file that is there but cannot be used throws
   * `VisionStateUnreadable`: the caller writes back what this returns, so an empty state would erase it.
   */
  _read() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      assertUniqueIds(parsed);
      parsed.items = parsed.items || [];
      parsed.connections = parsed.connections || [];
      parsed.gates = parsed.gates || [];

      // Migration: legacy featureCode → lifecycle.featureCode (shared impl)
      let migrated = false;
      for (const item of parsed.items) {
        if (migrateVisionItemFeatureCode(item).changed) migrated = true;
      }

      // Dedup gates by ID (keep latest)
      const gateMap = new Map();
      for (const gate of parsed.gates) gateMap.set(gate.id, gate);
      if (gateMap.size < parsed.gates.length) { migrated = true; }
      parsed.gates = Array.from(gateMap.values());

      // Migration: normalize legacy gate outcomes
      for (const gate of parsed.gates) {
        if (gate.outcome) {
          const normalized = normalizeOutcome(gate.outcome);
          if (normalized !== gate.outcome) {
            gate.outcome = normalized;
            migrated = true;
          }
        }
      }

      return { state: parsed, migrated };
    } catch (err) {
      if (err.code === 'ENOENT') return { state: EMPTY_STATE(), migrated: false };
      throw visionStateUnreadable(this.filePath, err);
    }
  }

  /**
   * Atomically write state by writing to a temp file then renaming. Only `_change` calls it: it holds the lock.
   * @param {object} state
   */
  _atomicWrite(state) {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    replaceFile(this.filePath, JSON.stringify(state, null, 2) + '\n');
  }

  /** Check if the Compose server can address this writer's workspace. */
  async _serverAvailable() {
    if (this._binding) {
      // The bootstrap /api/workspace names the default project only. Check the
      // actual resolved workspace and repeat the precondition on every request.
      let response;
      try {
        response = await fetchOwnServer(this._port, '/api/status', {
          headers: { 'X-Compose-Workspace-Id': this.workspaceId, [ROOT_HEADER]: this._binding },
          redirect: 'error',
          signal: AbortSignal.timeout(1500),
        });
      } catch (err) {
        if (err.cause?.code === 'ECONNREFUSED' && !this._served) return false;
        throw err;
      }
      if (response.status === 401) throw Object.assign(new Error(signInRefusal()), { status: 401 });
      const body = await response.json();
      if (!response.ok || response.headers.get(ROOT_HEADER) !== this._binding) {
        throw Object.assign(new Error('Cannot confirm the Compose workspace binding: ' +
          (body?.code || response.status)), { status: response.status, code: body?.code });
      }
      // A live store already supplied the read. Never switch to a stale disk
      // image between that read and a later write if the server goes away.
      this._served = true;
      return true;
    }
    if (!this.workspaceId) return probeServer(this._port);
    const { ok, refused } = await askWorkspace(this._port, this.workspaceId);
    if (refused && !this.signInRefused) {
      console.warn(`WARNING ${signInRefusal()} Until then the pages and the phone show neither its questions nor how far it is.`);
    }
    this.signInRefused = refused;
    return ok;
  }

  /** Fetch helper with timeout */
  async _fetch(urlPath, opts = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetchOwnServer(this._port, urlPath, {
        ...opts, project: this._workspaceRoot(),
        ...(this._binding ? { redirect: 'error' } : {}),
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(this.workspaceId ? { 'X-Compose-Workspace-Id': this.workspaceId } : {}),
          ...opts.headers,
          ...(this._binding ? { [ROOT_HEADER]: this._binding } : {}),
        },
      });
      if (res.status === 401) throw Object.assign(new Error(signInRefusal()), { status: 401 });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw Object.assign(new Error(`REST ${opts.method || 'GET'} ${urlPath} failed: ${res.status} ${body}`), { status: res.status, body });
      }
      return res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------------------------------------------------------------------
  // REST variants
  // ---------------------------------------------------------------------------

  async _restFindFeatureItem(featureCode) {
    const state = await this._fetch('/api/vision/items');
    return matchFeatureItem(state.items || [], featureCode);
  }

  async _restEnsureFeatureItem(featureCode, title, mode = 'feature') {
    const existing = await this._restFindFeatureItem(featureCode);
    if (existing) {
      // Partial repair: item exists (e.g. UI-created, matched by id or
      // featureCode) but no lifecycle — start lifecycle so the next CLI run
      // finds it by lifecycle.featureCode (#31).
      if (!existing.lifecycle?.featureCode) {
        // COMP-ROADMAP-PLAN: forward `mode` so a repaired (e.g. UI-created) plan
        // item starts as plan, not build. store.createItem drops unknown fields,
        // so mode must travel on the start body (not item-create).
        await this._fetch(`/api/vision/items/${existing.id}/lifecycle/start`, {
          method: 'POST',
          body: JSON.stringify({ featureCode, mode }),
        });
      }
      return existing.id;
    }
    const item = await this._fetch('/api/vision/items', {
      method: 'POST',
      body: JSON.stringify({
        type: mode === 'bug' ? 'bug' : 'feature',
        title: title || featureCode,
        description: '',
        status: 'planned',
        phase: 'planning',
      }),
    });
    // COMP-ROADMAP-PLAN: forward `mode` on the post-create start so the lifecycle
    // is stamped with the right mode (the item-create body can't carry it —
    // store.createItem has no `mode` field).
    await this._fetch(`/api/vision/items/${item.id}/lifecycle/start`, {
      method: 'POST',
      body: JSON.stringify({ featureCode, mode }),
    });
    return item.id;
  }

  async _restUpdateItemStatus(itemId, status) {
    await this._fetch(`/api/vision/items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, recordKept: true }), // whoever calls this writes the feature's record itself
    });
  }

  /**
   * A step the item may not move to is skipped: build steps are not all lifecycle phases, and a finished item stays
   * finished. Every other failure rejects, or the caller would carry on with the previous phase on disk.
   */
  async _restUpdateItemPhase(itemId, stepId) {
    try {
      await this._fetch(`/api/vision/items/${itemId}/lifecycle/advance`, {
        method: 'POST',
        body: JSON.stringify({ targetPhase: stepId }),
      });
    } catch (err) {
      if (!isTransitionRefusal(err)) throw err;
      if (err.status === 422) console.warn(`[vision-writer] ${itemId} stays in its phase, the guard refused ${stepId}: ${err.body}`);
    }
  }

  async _restCreateGate(flowId, stepId, itemId, opts = {}) {
    const round = opts.round ?? 1;
    const gate = await this._fetch('/api/vision/gates', {
      method: 'POST',
      body: JSON.stringify({
        flowId, stepId, round, itemId,
        fromPhase: opts.fromPhase || null,
        toPhase: opts.toPhase || null,
        artifact: opts.artifact || null,
        options: opts.options || null,
        summary: opts.summary || null,
        comment: opts.comment || null,
        policyMode: opts.policyMode || undefined,
      }),
    });
    return gate.id;
  }

  async _restGetGate(gateId) {
    try {
      return await this._fetch(`/api/vision/gates/${encodeURIComponent(gateId)}`);
    } catch {
      return null;
    }
  }

  /**
   * The workspace this writer's gate decisions name: its own `workspaceId`, else the id the server derives for the project
   * whose `.compose/data` this writer writes (the same `deriveId` the resolve route checks). Null when neither is known.
   */
  _decisionWorkspace() {
    if (this.workspaceId) return this.workspaceId;
    const root = this.projectRoot();
    try { return root && deriveId({ root }).id; } catch { return null; }
  }

  /** The project whose `.compose/data` this writer writes, or null when the folder does not say. */
  projectRoot() {
    const dataDir = path.resolve(this._dataDir ?? '');
    if (path.basename(dataDir) !== 'data' || path.basename(path.dirname(dataDir)) !== '.compose') return null;
    return path.dirname(path.dirname(dataDir));
  }

  /**
   * `reviewVersion` is the version the person was shown. Without one this is the record of a decision the engine already
   * holds (a terminal answer, or an answer read back from the gate itself): it names the gate as it is now.
   */
  async _restResolveGate(gateId, outcome, comment, resolvedBy, reviewVersion, closeReason) {
    const version = reviewVersion ?? (await this._restGetGate(gateId))?.reviewVersion;
    // COMP-NOTIFY-GATES-1: the body says `alreadyResolved` when the gate was not pending.
    return this._fetch(`/api/vision/gates/${encodeURIComponent(gateId)}/resolve`, {
      method: 'POST',
      // COMP-UI-GATES-IN-DRAWER-1 fix r2: a gate decision names its project (the server refuses one that does not).
      body: JSON.stringify({ outcome: normalizeOutcome(outcome), comment: comment || null, resolvedBy: resolvedBy || undefined,
        workspaceId: this._decisionWorkspace() ?? undefined, reviewVersion: version, closeReason }),
    });
  }

  // ---------------------------------------------------------------------------
  // Direct (file-based) variants
  // ---------------------------------------------------------------------------

  _directFindFeatureItem(featureCode) {
    const state = this._load();
    return matchFeatureItem(state.items, featureCode);
  }

  _directEnsureFeatureItem(featureCode, title, mode = 'feature') {
    return this._change((state) => this._ensureItemIn(state, featureCode, title, mode));
  }

  _ensureItemIn(state, featureCode, title, mode) {
    const existing = matchFeatureItem(state.items, featureCode);
    if (existing) {
      // Partial repair: a UI-created item matched by id/featureCode but has no
      // lifecycle yet — seed lifecycle.featureCode so the next CLI run binds by
      // the canonical key (#31).
      if (!existing.lifecycle?.featureCode) {
        existing.lifecycle = {
          ...(existing.lifecycle || {}),
          featureCode,
          // currentPhase stays 'explore_design' (byte-identical to pre-MODES for
          // build AND bug; it is transient — the runner overwrites it with the
          // first stepId). Per-mode genesis-at-creation is deferred with the
          // fix/plan UI phase wiring.
          currentPhase: existing.lifecycle?.currentPhase || 'explore_design',
          mode: existing.lifecycle?.mode || resolveMode(mode),
        };
      }
      return existing.id;
    }

    const item = {
      id: crypto.randomUUID(),
      type: mode === 'bug' ? 'bug' : 'feature',
      title: title || featureCode,
      description: '',
      status: 'planned',
      phase: 'planning',
      group: deriveGroup(title, featureCode),
      // currentPhase stays 'explore_design' (byte-identical for build AND bug;
      // transient — overwritten by the runner's first stepId). mode is the new
      // additive field; per-mode genesis-at-creation is a deferred follow-up.
      lifecycle: { featureCode, currentPhase: 'explore_design', mode: resolveMode(mode) },
      slug: featureCode.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      confidence: null,
      createdAt: new Date().toISOString(),
    };
    state.items.push(item);
    return item.id;
  }

  _directUpdateItemStatus(itemId, status) {
    this._change((state) => {
      const item = state.items.find(i => i.id === itemId);
      if (!item) throw itemNotFound(itemId);
      item.status = status;
    });
  }

  _directUpdateItemPhase(itemId, stepId) {
    this._change((state) => {
      const item = state.items.find(i => i.id === itemId);
      if (!item) throw itemNotFound(itemId);
      item.lifecycle = item.lifecycle || {};
      item.lifecycle.currentPhase = stepId;
    });
  }

  _directCreateGate(flowId, stepId, itemId, opts = {}) {
    return this._change((state) => this._createGateIn(state, flowId, stepId, itemId, opts));
  }

  _createGateIn(state, flowId, stepId, itemId, opts) {
    const round = opts.round ?? 1;
    const gate = {
      id: `${flowId}:${stepId}:${round}`,
      flowId,
      stepId,
      round,
      itemId,
      fromPhase: opts.fromPhase || null,
      toPhase: opts.toPhase || null,
      artifact: opts.artifact || null,
      options: opts.options || null,
      summary: opts.summary || null,
      comment: opts.comment || null,
      policyMode: opts.policyMode ?? 'gate',
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    // Dedupe by full gate ID, or by a pending gate for the same item+step
    // WITHIN THE SAME FLOW. The flowId guard is essential: without it, a fresh
    // build (new flowId) would reuse a stale pending gate left behind by a prior
    // crashed/aborted run for the same feature — that gate is never resolved, so
    // the new build polls it until the 30-min server TTL expires it and then
    // errors. Scoping to flowId mints a fresh per-run gate instead.
    const existingIdx = state.gates.findIndex(g =>
      g.id === gate.id ||
      (g.flowId === gate.flowId && g.itemId === gate.itemId && g.stepId === gate.stepId && g.status === 'pending')
    );
    if (existingIdx !== -1) {
      return state.gates[existingIdx].id;
    }
    const root = this.projectRoot();
    Object.assign(gate, openedDocument(root, gate.artifact, false));
    Object.assign(gate, openedVersions(root, gate, state.gates));
    state.gates.push(gate);
    return gate.id;
  }

  _directGetGate(gateId) {
    const state = this._load();
    const gate = state.gates.find(g => g.id === gateId);
    if (!gate) return null;
    const replacement = gate.status === 'pending' && supersession(state.gates)(gate);
    return replacement ? { ...gate, status: 'superseded', supersededBy: replacement } : gate;
  }

  /**
   * Resolve a pending gate in the file store. Returns `{ alreadyResolved, gate }`,
   * or null when the gate is unknown. A gate that is not pending is left as it is
   * (first answer wins), matching VisionStore.resolveGate and the REST route's
   * idempotent branch. COMP-NOTIFY-GATES-1: before this, the build's own
   * post-decision write rewrote `resolvedBy: notify:<channel>` as `human`.
   */
  _directResolveGate(gateId, outcome, comment, resolvedBy, closeReason) {
    return this._change((state) => this._resolveGateIn(state, gateId, outcome, comment, resolvedBy, closeReason));
  }

  _resolveGateIn(state, gateId, outcome, comment, resolvedBy, closeReason) {
    const gate = state.gates.find(g => g.id === gateId);
    if (!gate) return null;
    if (gate.status !== 'pending') return { alreadyResolved: true, gate };
    if (supersession(state.gates)(gate)) throw new Error(REPLACED_REVIEW);
    const root = this.projectRoot();
    noteAnswered(root, gate, gateFile(root, gate.artifact));
    gate.status = 'resolved';
    gate.outcome = normalizeOutcome(outcome);
    gate.comment = comment || null;
    gate.resolvedBy = resolvedBy ?? 'human';
    if (closeReason) gate.closeReason = closeReason;
    gate.resolvedAt = new Date().toISOString();
    return { alreadyResolved: false, gate };
  }

  // ---------------------------------------------------------------------------
  // Public async methods — dual dispatch
  // ---------------------------------------------------------------------------

  async findFeatureItem(featureCode) {
    if (await this._serverAvailable()) {
      return this._restFindFeatureItem(featureCode);
    }
    return this._directFindFeatureItem(featureCode);
  }

  async ensureFeatureItem(featureCode, title, mode = 'feature') {
    if (await this._serverAvailable()) {
      return this._restEnsureFeatureItem(featureCode, title, mode);
    }
    return this._directEnsureFeatureItem(featureCode, title, mode);
  }

  /**
   * `endOf`: the feature whose build ends. The build set "in progress" and takes only that back: what a person set while it
   * ran (killed, superseded, parked, blocked, planned) stays. A build that failed before it began still blocks a planned item.
   */
  async updateItemStatus(itemId, status, { endOf } = {}) {
    if (endOf) {
      const item = await this.findFeatureItem(endOf);
      const own = item?.id !== itemId || item.status === 'in_progress' || (status === 'blocked' && item.status === 'planned');
      if (!own) return null;
    }
    const up = await this._serverAvailable();
    // COMP-COMPLETION-GATE slice 3 (AC-16, path 14): `complete` is not a status
    // this general writer sets on a managed build-mode feature item, in EITHER
    // transport. The legitimate write is `completeItem` — the self-verifying
    // seam of §2.3b, which re-reads canonical state before writing. Fix/plan
    // items, UI items with no lifecycle, and the `compose new` kickoff item
    // (build mode, no feature.json) are not feature completions and keep this
    // path (§2.3d). In REST mode the server's PATCH refuses too (AC-10); the
    // pre-check here makes the refusal the writer's own, with the writer's message.
    if (status === 'complete') {
      const item = up ? await this._restGetItem(itemId) : this._load().items.find(i => i.id === itemId);
      const { isManagedBuildItem } = await import('../server/completion-projection.js');
      if (item && isManagedBuildItem(item, this._workspaceRoot())) {
        const e = new Error(
          `VisionWriter.updateItemStatus: refusing to mark ${itemId} (${item.lifecycle.featureCode}) ` +
          `complete — a managed build-mode feature completes through the completion gate, which ` +
          `projects it via completeItem() after verifying the commit, tests and guard ledger.`,
        );
        e.code = 'COMPLETE_VIA_GATE_ONLY';
        throw e;
      }
    }
    if (up) {
      return this._restUpdateItemStatus(itemId, status);
    }
    return this._directUpdateItemStatus(itemId, status);
  }

  /**
   * COMP-COMPLETION-GATE slice 3 (§2.3b, AC-4b): the ONLY path that writes
   * `status: 'complete'` on a managed build-mode feature item. It carries no
   * authority: in REST mode the server re-reads feature.json + the guard ledger
   * before writing (`POST …/completion-projection`); in direct mode the same
   * predicate runs here. Either way a completion that canonical state does not
   * already record is refused.
   *
   * @param {string} itemId
   * @param {object} evidence
   * @param {string} evidence.featureCode
   * @param {string} [evidence.cwd]        workspace root; derived from dataDir when omitted
   * @param {string} [evidence.commitSha]
   * @param {string} [evidence.ledgerRef]
   * @returns {Promise<{ok:true, itemId:string, verified_by:string}>}
   */
  async completeItem(itemId, evidence = {}) {
    if (!evidence.featureCode) throw new Error('VisionWriter.completeItem: evidence.featureCode is required');
    if (await this._serverAvailable()) {
      const r = await this._fetch(`/api/vision/items/${itemId}/completion-projection`, {
        method: 'POST',
        body: JSON.stringify({
          featureCode: evidence.featureCode,
          commitSha: evidence.commitSha ?? null,
          ledgerRef: evidence.ledgerRef ?? null,
        }),
      });
      return { ok: true, itemId, verified_by: r.verified_by, transport: 'rest' };
    }
    return this._directCompleteItem(itemId, { ...evidence, cwd: evidence.cwd || this._workspaceRoot() });
  }

  /** The workspace root this writer's dataDir belongs to (`<root>/.compose/data`). */
  _workspaceRoot() {
    return path.resolve(this._dataDir, '..', '..');
  }

  async _restGetItem(itemId) {
    try {
      return await this._fetch(`/api/vision/items/${itemId}`);
    } catch {
      return null;
    }
  }

  async _directCompleteItem(itemId, evidence) {
    const find = (state) => {
      const found = state.items.find(i => i.id === itemId);
      if (!found) throw new Error(`VisionWriter.completeItem: item not found: ${itemId}`);
      return found;
    };
    const read = find(this._load());
    const { verifiedCompleteProjection, projectionStamp } = await import('../server/completion-projection.js');
    const v = await verifiedCompleteProjection({
      item: read, featureCode: evidence.featureCode, cwd: evidence.cwd, consultGuard: true,
    });
    if (!v.ok) {
      const e = new Error(`VisionWriter.completeItem: projection refused — ${v.reasons.join('; ')}`);
      e.code = 'PROJECTION_REFUSED';
      e.reasons = v.reasons;
      throw e;
    }
    // The check above takes a while: what is saved now is what gets the mark, not what was read before it.
    this._change((state) => {
      const item = find(state);
      item.status = 'complete';
      item.completion_projection = projectionStamp(v, { ...evidence, source: 'direct' });
    });
    return { ok: true, itemId, verified_by: v.verified_by, transport: 'direct' };
  }

  async updateItemPhase(itemId, stepId) {
    if (await this._serverAvailable()) {
      return this._restUpdateItemPhase(itemId, stepId);
    }
    return this._directUpdateItemPhase(itemId, stepId);
  }

  async createGate(flowId, stepId, itemId, opts = {}) {
    // The summary can be the failure text of a step, and an approval is shown on every screen.
    if (typeof opts.summary === 'string') opts = { ...opts, summary: maskSecrets(opts.summary) };
    // Remembered for the notify pointer: a gate made through a live server must be answered
    // through it too, because a file write behind that server is overwritten on its next save.
    this.lastGateViaServer = await this._serverAvailable();
    if (this.lastGateViaServer) {
      return this._restCreateGate(flowId, stepId, itemId, opts);
    }
    return this._directCreateGate(flowId, stepId, itemId, opts);
  }

  async getGate(gateId, opts = {}) {
    if (opts.requireServer) {
      const up = await this._serverAvailable();
      if (!up) throw new ServerUnreachableError();
      return this._restGetGate(gateId);
    }
    if (await this._serverAvailable()) {
      return this._restGetGate(gateId);
    }
    return this._directGetGate(gateId);
  }

  /** The run is over by a stop and nobody waits for an answer: its open approvals close, so none takes one that does nothing. */
  async closeGatesOf(flowId, comment, closeReason = 'ended') {
    const gates = this._load().gates ?? [];
    const replaced = supersession(gates);
    const failures = [];
    for (const gate of gates) {
      if (gate.flowId !== flowId || gate.status !== 'pending' || replaced(gate)) continue;
      try { await this.resolveGate(gate.id, 'kill', comment, 'system', closeReason); }
      catch (error) { failures.push(gate.id + ': ' + error.message); }
    }
    if (failures.length) throw Error(failures.join(', '));
  }

  async resolveGate(gateId, outcome, comment, resolvedBy, closeReason) {
    if (await this._serverAvailable()) {
      return this._restResolveGate(gateId, outcome, comment, resolvedBy, undefined, closeReason);
    }
    return this._directResolveGate(gateId, outcome, comment, resolvedBy, closeReason);
  }
}
