import { gateChange, gateVersion, itemChanges, openedDocument, openedVersions, withoutTexts } from './gate-change.js';
import { isCurrentDesign, sameDesignText } from './design-doc.js';
import { normalizeGateOutcome } from '../lib/gate-state.js';
import { gateFile, gateForPhone, gateReview, isGateDocument } from './gate-review.js';
import { REPLACED_REVIEW } from '../lib/gate-supersession.js';
import { rightToAnswer, supersession, withStanding } from './gate-standing.js';
import { deletedFeatureCode } from '../lib/design-gate.js';
import { canCloseQuestion, settledElsewhere } from './gate-by-run.js';
import { gateInEngine } from '../lib/flow-state.js';
/**
 * vision-routes.js — Vision CRUD + lifecycle routes.
 *
 * Routes:
 *   GET    /api/vision/items
 *   GET    /api/vision/enrolled-items
 *   POST   /api/vision/items
 *   PATCH  /api/vision/items/:id
 *   DELETE /api/vision/items/:id
 *   GET    /api/vision/items/:id
 *   POST   /api/vision/connections
 *   DELETE /api/vision/connections/:id
 *   GET    /api/vision/summary
 *   GET    /api/vision/items/:id/lifecycle
 *   POST   /api/vision/items/:id/lifecycle/start
 *   POST   /api/vision/items/:id/lifecycle/advance
 *   POST   /api/vision/items/:id/lifecycle/skip
 *   POST   /api/vision/items/:id/lifecycle/kill
 *   POST   /api/vision/items/:id/lifecycle/complete
 *   GET    /api/vision/gates
 *   GET    /api/vision/gates/:id
 *   GET    /api/vision/gates/:id/change
 *   GET    /api/vision/gates/:id/versions/:version
 *   POST   /api/vision/gates/:id/resolve
 *   GET    /api/vision/items/:id/artifacts
 *   POST   /api/vision/items/:id/artifacts/scaffold
 */

import fs from 'node:fs';
import path from 'node:path';
import { soleFeatureItem } from '../lib/vision-writer.js';
import { folderOfItem, followRoadmap, writeFeatureGroupToDisk } from './feature-scan.js';
import { ArtifactManager } from './artifact-manager.js';
import { fromPhone } from './auth-middleware.js';
import { madeBefore, requestKey } from './request-key.js';
import { sendWriteError, titleFault } from './vision-store.js';
import { recordIteration, checkCumulativeBudget } from '../lib/budget-ledger.js';
import { SchemaValidator, loadSchema } from './schema-validator.js';
import { appendPhaseHistory } from './lifecycle-phase-history.js';
import { workVersion } from './work-version.js';
import { personName } from './person-name.js';
import { itemClash } from './item-clash.js';
import { undoItemRecord } from './item-rollback.js';
import { COMPLETE_WITH_PROOF, writeItemRecord, writeKill } from './item-record-write.js';
import { refuseKillBesideBuild } from '../lib/kill-beside-build.js';
import { itemNow, storedRecord } from './item-now.js';
import { itemPlaces, withPlace } from '../lib/item-place.js';
import { checkedChanges, itemCode, itemTitle, notHereWords, NOT_HERE_KEPT } from '../lib/item-record.js';
import { enrolledItems, isEnrolled } from './enrolled-items.js';
import { DISCUSSION_REFUSED, discussionLink } from '../lib/discussion-link.js';
import { emitDecisionEvent, buildPhaseTransitionEvent, buildIterationEvent, buildGateEvent } from './decision-event-emit.js';
import { emitStatusSnapshot } from './status-emit.js';
import { computeStatusSnapshot } from './status-snapshot.js';
import { emitDriftAxes } from './drift-emit.js';
import { resolveGateTimeoutMs } from '../lib/gate-timeout.js';
import { isComposeGateExpired } from '../lib/owner-gates.js';
import { attachEvidenceRoutes } from './evidence-routes.js';
import { attachBudgetRoutes } from './budget-routes.js';
import { gitRepositoryRoot } from '../lib/land-sha.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { checkBuildStart } from '../lib/build-all-plan.js';

let _schemaValidator = null;
function getSchemaValidator() {
  if (!_schemaValidator) _schemaValidator = new SchemaValidator();
  return _schemaValidator;
}

import { randomUUID } from 'node:crypto';
import { getTargetRoot, resolveProjectPath } from './project-root.js';
import { resolveFeaturesPathFromConfig } from '../lib/project-paths.js';
import { isManagedBuildItem, applyVerifiedProjection } from './completion-projection.js';
import { currentGuardState } from '../lib/completion-gate.js';
import { getCompletions } from '../lib/completion-writer.js';
import { isFeatureCode } from '../lib/feature-code.js';
import { anchorBoundary } from '../lib/checkpoint/checkpoint-writer.js';
import { appendGateLogEntry, readGateLog, mapResolveOutcomeToSchema } from './gate-log-store.js';
import { addOpenLoop, resolveOpenLoop, listOpenLoops } from './open-loops-store.js';
import {
  TERMINAL,
  guardedTransition, ensureGuard, projectFeatureStatus,
  verifyCompletionEvidence, guardTestCommand, isGuardInfraError, guardErrorType, resourceId,
} from './lifecycle-guard.js';
import {
  transitionsOf, skippableOf, completablePhaseOf, getMode, resolveMode,
} from '../lib/lifecycle-modes.js';
import { mayWriteHere, requireSensitiveOrPaired as requireSensitiveToken } from './security.js';


/**
 * Read the compose.json config for an ARBITRARY workspace root (not the bound
 * target). The alternate-root lifecycle branch must resolve `paths.features`
 * against that root's own config, not the process-global cache
 * (COMP-PATHS-EXTERNAL, Decision 1 / Codex finding 3).
 */
function loadComposeConfig(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, '.compose', 'compose.json'), 'utf-8'));
  } catch {
    return {};
  }
}

/**
 * Attach vision CRUD and lifecycle REST routes to an Express app.
 *
 * @param {object} app — Express app
 * @param {{ store: object, scheduleBroadcast: function, broadcastMessage: function, projectRoot: string, settingsStore?: object, capabilities?: object }} deps
 */
export function attachVisionRoutes(app, { store, scheduleBroadcast, broadcastMessage, projectRoot = getTargetRoot(), settingsStore, capabilities }) {
  // COMP-DOGFOOD-EVIDENCE-GATE-1: the read side of the receipts behind these
  // items' states (the cockpit's evidence chip). Read-only.
  attachEvidenceRoutes(app);

  // COMP-MCP-ENFORCE: when enabled, lifecycle transitions are verdict-gated by
  // stratum's STRAT-GUARD (fail-closed). Default OFF — legacy behavior intact.
  const guardEnabled = () => capabilities?.guard === true;
  // A guard that never answered is 503 "guard unavailable"; a guard that
  // answered no is 422 "transition refused by guard". Collapsing them told the
  // user their evidence was rejected when the subprocess had merely timed out.
  const guardFailure = (res, g, from, to) => isGuardInfraError(g)
    ? res.status(503).json({ error: 'guard unavailable', from, to, guardError: g.error })
    : res.status(422).json({ error: 'transition refused by guard', from, to, verdict: g.verdict, guardError: g.error });

  // COMP-VISION-PERSIST-1: the guard's ledger moves before the item is saved. When that save fails the item goes back, so a
  // retry asks the guard for a step it has already taken. If the ledger stands on the requested phase, the step was allowed
  // and only the item is behind: carry on and save it. A ledger standing anywhere else stays a refusal.
  const guardStep = async (item, from, to, extra = {}) => {
    const mode = modeOf(item), { featureCode } = item.lifecycle;
    const g = await guardedTransition({ featureCode, from, to, workspaceRoot: projectRoot, resolvedBy: 'agent', mode, ...extra });
    if (g.applied || guardErrorType(g.error) !== 'stale_from_state') return g;
    const ledger = await currentGuardState(resourceId(featureCode, projectRoot, mode));
    if (ledger.state !== to) return g;
    console.warn(`[vision-routes] the guard already moved ${featureCode} from ${from} to ${to}; saving the item that was left behind`);
    return { applied: true, currentState: to };
  };

  // COMP-BUDGET: charge a finished loop to its feature, once the finish is saved (a refused report must not be charged).
  const chargeIteration = (item, iter) => {
    const { featureCode } = item.lifecycle;
    if (!featureCode) return;
    const timeMs = Date.now() - new Date(iter.startedAt).getTime();
    try {
      recordIteration(path.join(projectRoot, '.compose'), featureCode, { iterations: iter.count, actions: iter.totalActions ?? 0, timeMs, loopType: iter.loopType });
    } catch (err) {
      console.error(`[vision-routes] loop ${iter.loopId} of ${featureCode} is missing from the budget ledger: ${err.message}`);
    }
  };

  // COMP-MCP-ENFORCE Slice 4: opt-in loopback REST auth on vision MUTATION
  // endpoints (lifecycle transitions, iterations, gate resolve, item CRUD,
  // branch-lineage). Default OFF (the cockpit does not yet send the token, so
  // forcing it would break the UI) — defense-in-depth for headless/CI surfaces.
  // Reads stay open. Fail-closed: when guardAuth is on, mutations require
  // x-compose-token; if COMPOSE_API_TOKEN is NOT configured, requireSensitiveToken
  // returns 503 (mutations disabled) rather than silently allowing them — enabling
  // auth without a token is a misconfiguration, not an open door. Pass-through
  // when off, so route wiring is unconditional.
  const guardAuth = (req, res, next) =>
    capabilities?.guardAuth === true ? requireSensitiveToken(req, res, next) : next();

  // PARITY-5: GET /api/completions — read-only recorded-completion log for a
  // feature. Reads are open (not guardAuth-wrapped); wraps the same
  // getCompletions() the CLI uses so the cockpit and CLI agree byte-for-byte.
  app.get('/api/completions', (req, res) => {
    try {
      const opts = {};
      const fc = req.query.featureCode;
      if (typeof fc === 'string' && fc) {
        // This route is open (no auth) and feature_code is join()'d into a
        // filesystem path downstream (feature-json.js#readFeature). Reject
        // anything that isn't a canonical feature code so `../`-style traversal
        // can't read feature.json outside the features dir. A code may carry a
        // small letter here (`EXAMPLE-FEATURE-1b`): this only reads what is there.
        if (!isFeatureCode(fc) && !/^[A-Z][A-Za-z0-9-]*[A-Za-z0-9]$/.test(fc)) {
          return res.status(400).json({ error: 'invalid featureCode' });
        }
        opts.feature_code = fc;
      }
      const rawLimit = parseInt(req.query.limit, 10);
      if (Number.isFinite(rawLimit)) opts.limit = rawLimit;
      const result = getCompletions(getTargetRoot(), opts);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message || String(err) });
    }
  });

  /** Gates as this request may see them: every route that answers with a gate goes through here. */
  const gatesOut = (req, gates) => {
    const supersededBy = supersession(store.getAllGates());
    const mayWrite = capabilities?.guardAuth === true ? mayWriteHere(req) : true;
    return gates.map((stored) => {
      const g = withStanding(gateReview(store, stored, projectRoot), supersededBy);
      return { ...withoutTexts(fromPhone(req) ? gateForPhone(projectRoot, g) : g), answer: rightToAnswer(g, mayWrite) };
    });
  };

  /** The items of an enrolled project say what its shared roadmap says, also for somebody who reads them right now. */
  const followed = () => {
    try { if (followRoadmap(store, { root: projectRoot })) scheduleBroadcast(); }
    catch (err) { console.error('[vision] The items were not compared with the shared roadmap:', err.message); }
  };

  // GET /api/vision/items — full state (optional ?group= filter). It names its project and its revision; `part` says it is a
  // part of the items, `stale` why it is not the saved state (both null otherwise).
  app.get('/api/vision/items', (req, res) => {
    followed();
    let state = store.getState(), part = null;
    state = { ...state, items: withPlace(projectRoot, state.items) };
    if (req.query.group) {
      part = { group: req.query.group, of: state.items.length };
      state = { ...state, items: state.items.filter(i => i.group === req.query.group) };
    }
    const about = { workspaceId: deriveId({ root: projectRoot }).id, revision: store.revision, part, stale: store.staleReason() };
    res.json({ ...state, ...about, ...(isEnrolled(projectRoot) && { enrolled: true }), gates: gatesOut(req, state.gates) });
  });

  // GET /api/vision/enrolled-items — the records of an enrolled project that are not items of this workspace
  app.get('/api/vision/enrolled-items', (_req, res) => {
    const { items, why, absent } = enrolledItems(projectRoot);
    const own = new Set([...store.items.values()].map((item) => item.lifecycle?.featureCode ?? item.featureCode).filter(Boolean));
    res.json({ items: items.filter((item) => !own.has(item.featureCode)), ...(why && { why }), ...(absent && { absent }) });
  });

  // POST /api/vision/items — create item
  app.post('/api/vision/items', guardAuth, (req, res) => {
    try {
      const request = requestKey(req);
      const made = madeBefore(store.items.values(), request);
      if (made) return res.json(made);
      const item = store.createItem({ ...req.body, ownDescription: Boolean(req.body?.description) }, request);
      followed();
      scheduleBroadcast();
      res.status(201).json(item);
    } catch (err) {
      sendWriteError(res, err, err.status || 400);
    }
  });

  // One edit of an item after the other: its record is a file, and the clash check must see what the edit before it wrote.
  const turns = new Map();
  function inTurn(id, run) {
    const turn = (turns.get(id) ?? Promise.resolve()).then(run);
    const settled = turn.catch(() => {}).then(() => { if (turns.get(id) === settled) turns.delete(id); });
    turns.set(id, settled);
    return turn;
  }

  /** A recordKept writer saves its own record. Otherwise save both sides before logging the transition. */
  async function saveItem(id, asked) {
    const before = store.items.get(id); let updates = checkedChanges(before, asked);
    // A build that still runs says "in progress" or "blocked" of its feature. What a person killed stays killed.
    if (updates?.recordKept && updates.status !== undefined && before?.lifecycle?.currentPhase === 'killed') updates = { ...updates, status: before.status };
    if (updates?.status === 'killed' && before && before.status !== 'killed' && !updates.recordKept) refuseKillBesideBuild(projectRoot, itemCode(before));
    const written = before && !updates?.recordKept ? await writeItemRecord(projectRoot, before, updates) : null;
    try {
      // A description a person typed is theirs: the scan does not put the words of a document over it.
      const description = written?.words ?? updates?.description;
      const mine = description !== undefined && !updates.recordKept
        ? { description, ownDescription: Boolean(description) && !written?.mirroredDescription } : {};
      const save = () => store.updateItem(id, { ...updates, ...mine });
      if (!written) return save();
      const saved = store.batch(() => {
        const item = save();
        const stored = storedRecord(projectRoot, itemCode(item));
        return store.setItemRecord(id, stored.record ?? null, undefined, stored.fields);
      });
      await written.confirm?.();
      return saved;
    } catch (err) {
      await undoItemRecord(written);
      throw err;
    }
  }

  // PATCH /api/vision/items/:id — update item
  app.patch('/api/vision/items/:id', guardAuth, (req, res) => inTurn(req.params.id, async () => {
    try {
      // COMP-COMPLETION-GATE slice 3 (AC-10, path 7): `status: 'complete'` on a
      // MANAGED BUILD-MODE feature item is refused here. The general PATCH has
      // no evidence to offer; the legitimate write is the self-verifying
      // projection endpoint below, which the gate reaches after the guard has
      // applied. Fix/plan items and unmanaged items are untouched (§2.3d) —
      // round 5 caught that an unconditional refusal bricks those modes
      // whenever a server is running, since every mode shares the terminal call.
      // The verification stamp is SERVER-OWNED: only the §2.3b predicate writes
      // it. A PATCH carrying it could relabel a legacy item as `guarded` with a
      // fake ledger ref (Codex r2 #1).
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'completion_projection')) {
        return res.status(422).json({
          error: 'completion_projection is written by the completion projection only and cannot be set through PATCH',
          code: 'PROJECTION_STAMP_READONLY',
        });
      }
      if (req.body?.status === 'complete') {
        const existing = store.items.get(req.params.id);
        if (existing && isManagedBuildItem(existing, projectRoot)) {
          return res.status(422).json({
            error: COMPLETE_WITH_PROOF,
            detail: `refusing status: complete for ${existing.lifecycle.featureCode} — a managed build-mode ` +
              'feature completes through the completion gate (record_completion / the build runner / ' +
              'POST …/lifecycle/complete), which verifies evidence and projects the item via ' +
              'POST /api/vision/items/:id/completion-projection.',
            code: 'COMPLETE_VIA_GATE_ONLY',
          });
        }
      }
      const clash = itemClash(store.items.get(req.params.id), req.body);
      if (clash) {
        scheduleBroadcast(); // the page that sent it is behind
        return res.status(409).json(clash);
      }
      const fault = titleFault(req.body?.title);
      if (fault) return res.status(400).json({ error: fault });
      const item = await saveItem(req.params.id, req.body);
      // Record-backed items already wrote their group under the status lock. Only
      // title-based folders need the older lookup, scoped to this project.
      if (!itemCode(item) && projectRoot && Object.hasOwn(req.body ?? {}, 'group')) {
        try {
          writeFeatureGroupToDisk(item, req.body.group, featuresPath());
        } catch (err) {
          console.warn(`[vision-routes] feature.json group write-back failed: ${err.message}`);
        }
      }
      scheduleBroadcast();
      res.json(item);
    } catch (err) {
      if (err.code === 'ItemChanged') {
        scheduleBroadcast();
        return res.status(409).json(err.clash);
      }
      if (['RecordNotWritten', 'ItemRollbackIncomplete', 'KILL_BESIDE_BUILD'].includes(err.code)) return res.status(409).json({ code: err.code, error: err.message });
      sendWriteError(res, err, err.message.includes('not found') ? 404 : 400);
    }
  }));

  // POST /api/vision/items/:id/completion-projection — COMP-COMPLETION-GATE
  // slice 3 (§2.3b, AC-4b/4d). Self-verifying, NOT privileged: before writing
  // it re-reads feature.json (must already be COMPLETE — §2.3a step 2, the
  // durable truth) and, if a guard resource exists, the guard ledger (must be
  // complete). It cannot be used to complete anything; it only mirrors a
  // completion canonical state already records — which is why it needs no
  // token and does not reopen the bypass the PATCH refusal closes. Never calls
  // the gate (no recursion: gate → here is one-directional).
  app.post('/api/vision/items/:id/completion-projection', guardAuth, async (req, res) => {
    try {
      const { featureCode, commitSha, ledgerRef } = req.body || {};
      if (!featureCode) return res.status(400).json({ error: 'featureCode required' });
      if (!store.items.get(req.params.id)) return res.status(404).json({ error: `Item not found: ${req.params.id}` });
      const r = await applyVerifiedProjection(store, {
        itemId: req.params.id, featureCode, cwd: projectRoot, consultGuard: true,
        evidence: { commitSha: commitSha || undefined, ledgerRef: ledgerRef || undefined, source: 'rest' },
      });
      if (!r.ok) return res.status(422).json({ error: 'completion projection refused', reasons: r.reasons, code: r.code });
      scheduleBroadcast();
      res.json({ ok: true, itemId: req.params.id, verified_by: r.verified_by });
    } catch (err) {
      sendWriteError(res, err, 500);
    }
  });

  // DELETE /api/vision/items/:id — delete item + connections. An item that has files in the project stays: the next start would
  // bring it back without its links (C9-G12-2).
  app.delete('/api/vision/items/:id', guardAuth, (req, res) => {
    try {
      const item = store.items.get(req.params.id), folder = item && folderOfItem(item, store);
      if (item && itemPlaces(projectRoot)(item)?.at === 'gone') {
        return res.status(409).json({ code: 'ITEM_NOT_HERE', error: `${notHereWords(itemCode(item))} ${NOT_HERE_KEPT}` });
      }
      if (folder) {
        return res.status(409).json({ code: 'ITEM_HAS_FILES', error: `"${itemTitle(item)}" was not deleted: its files are in the project (${folder}) and keep it. Use Kill to set it aside. A finished feature can be moved to the archive with "compose roadmap archive".` });
      }
      store.deleteItem(req.params.id);
      scheduleBroadcast();
      res.json({ ok: true });
    } catch (err) {
      sendWriteError(res, err, 404);
    }
  });

  // POST /api/vision/connections — create connection
  app.post('/api/vision/connections', guardAuth, (req, res) => {
    try {
      const conn = store.createConnection({ ...req.body, source: 'drawn' });
      scheduleBroadcast();
      res.status(201).json(conn);
    } catch (err) {
      sendWriteError(res, err, 400);
    }
  });

  // DELETE /api/vision/connections/:id — delete connection
  app.delete('/api/vision/connections/:id', guardAuth, (req, res) => {
    try {
      store.deleteConnection(req.params.id);
      scheduleBroadcast();
      res.json({ ok: true });
    } catch (err) {
      sendWriteError(res, err, 404);
    }
  });

  // GET /api/vision/items/:id — one item of this project, with its real title, priority and version
  app.get('/api/vision/items/:id', (req, res) => {
    followed();
    const items = store.getState().items;
    const item = items.find(i => i.id === req.params.id);
    if (!item) {
      return res.status(404).json({ error: `Item not found: ${req.params.id}` });
    }
    const connections = store.getState().connections.filter(
      c => c.fromId === req.params.id || c.toId === req.params.id
    );
    res.json({ ...item, ...itemNow(projectRoot, item), keptByFiles: Boolean(folderOfItem(item, store)), connections });
  });

  // ── Lifecycle endpoints (simplified — no state machine) ──────────────
  const featuresPath = () => resolveFeaturesPathFromConfig(projectRoot, loadComposeConfig(projectRoot));

  // Phase graph + skippable + terminal are owned by the mode registry (single
  // source of truth shared with the STRAT-GUARD graph) — see COMP-MCP-ENFORCE /
  // COMP-ROADMAP-MODES. Legality is resolved PER-ITEM from its lifecycle mode
  // (build|fix|plan); legacy items with no mode default to build, so build
  // transitions are byte-identical. typeToMode stamps the mode at creation.
  const modeOf = (item) => item?.lifecycle?.mode ?? 'build';
  const typeToMode = (type) => (type === 'bug' ? 'fix' : 'build');
  const ITERATION_TYPES = new Set(['review', 'coverage']);

  app.get('/api/vision/items/:id/lifecycle', (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item) return res.status(404).json({ error: `Item not found: ${req.params.id}` });
      if (!item.lifecycle) return res.status(404).json({ error: 'No lifecycle on this item' });
      // Each step carries its own `version`. `currentVersion` is where the work stands now, read for this answer and never stored.
      res.json({ ...item.lifecycle, currentVersion: workVersion(projectRoot, item.lifecycle.featureCode) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // COMP-OBS-STATUS: GET /api/lifecycle/status?featureCode=<FC>
  // Returns the latest StatusSnapshot for the given featureCode.
  // Missing or unknown featureCode returns the no-feature snapshot (not 400/404).
  app.get('/api/lifecycle/status', (req, res) => {
    try {
      const fc = req.query.featureCode || null;
      const snapshot = computeStatusSnapshot(store, fc, new Date().toISOString());
      res.json({ snapshot });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/vision/items/:id/lifecycle/start', guardAuth, async (req, res) => {
    try {
      const { featureCode } = req.body;
      if (!featureCode) return res.status(400).json({ error: 'featureCode is required' });
      const item = store.items.get(req.params.id);
      if (!item) return res.status(404).json({ error: `Item not found: ${req.params.id}` });
      if (item.lifecycle) return res.status(400).json({ error: `Item ${req.params.id} already has a lifecycle` });

      // COMP-ROADMAP-MODES / COMP-ROADMAP-PLAN: stamp the lifecycle mode. Prefer
      // an explicit mode on the start payload (the CLI/VisionWriter forwards
      // `mode` so a plan session is stamped mode='plan'), normalized through
      // resolveMode (feature→build, bug→fix). Fall back to typeToMode(item.type)
      // when the caller does not specify one — byte-identical to pre-PLAN for
      // build AND bug. The genesis phase stays 'explore_design'.
      const mode = req.body.mode != null ? resolveMode(req.body.mode) : typeToMode(item.type);
      if (typeof featureCode === 'string') {
        const kind = { fix: 'bug', plan: 'plan' }[mode] ?? 'feature';
        const may = checkBuildStart({ cwd: projectRoot, code: featureCode, mode: kind, item, resolveWorkspace: app.locals?.resolveWorkspace });
        if (!may.ok) return res.status(may.status).json({ error: may.error });
      }
      const other = [...store.items.values()].find((one) => one.id !== item.id && one.lifecycle?.featureCode === featureCode);
      if (other) return res.status(409).json({ error: `${featureCode} already belongs to the item "${other.title}". Start it or go on with it there. Nothing was started.` });
      const genesis = 'explore_design';
      const now = new Date().toISOString();
      const lifecycle = {
        currentPhase: genesis,
        mode,
        featureCode,
        startedAt: now,
        completedAt: null,
        killedAt: null,
        killReason: null,
      };
      // COMP-OBS-TIMELINE: populate phaseHistory before storing
      appendPhaseHistory({ lifecycle }, { from: null, to: genesis, outcome: null, timestamp: now, version: workVersion(projectRoot, featureCode) });
      store.updateLifecycle(req.params.id, lifecycle);
      // COMP-MCP-ENFORCE: eager guard registration seeded at the genesis phase
      // (the clean bootstrap path; backfill for pre-rollout items happens lazily
      // on first transition). Best-effort — a registration hiccup must not block
      // starting a lifecycle; the next guarded transition re-attempts ensureGuard.
      if (guardEnabled()) {
        try { await ensureGuard(featureCode, genesis, projectRoot, mode); }
        catch (e) { console.warn(`[lifecycle/start] guard register for ${featureCode} failed: ${e.message}`); }
        // Slice 2: starting a lifecycle projects the genesis phase → IN_PROGRESS so
        // the first active phase is not left stuck at PLANNED in feature.json.
        // COMP-ROADMAP-PLAN: skipped for tracksFeatureJson:false modes (e.g. a
        // plan session has no feature.json to project onto).
        if (getMode(mode).runner.tracksFeatureJson) {
          await projectFeatureStatus({ featureCode, phase: genesis, cwd: projectRoot });
        }
      }
      scheduleBroadcast();
      broadcastMessage({ type: 'lifecycleStarted', itemId: req.params.id, phase: genesis, featureCode, timestamp: now });
      emitDecisionEvent(broadcastMessage, buildPhaseTransitionEvent({ featureCode, from: null, to: genesis, outcome: null, timestamp: now }));
      // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
      const startedItem = store.items.get(req.params.id);
      if (startedItem) emitDriftAxes(broadcastMessage, store, startedItem, projectRoot, now);
      // COMP-OBS-STATUS: emit status snapshot after lifecycle started
      emitStatusSnapshot(broadcastMessage, store, featureCode, now);
      res.json(lifecycle);
    } catch (err) {
      sendWriteError(res, err, err.message.includes('not found') ? 404 : 400);
    }
  });

  // COMP-OBS-BRANCH: accept BranchLineage payloads from the CC-session watcher.
  app.post('/api/vision/items/:id/lifecycle/branch-lineage', guardAuth, (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item) return res.status(404).json({ error: `Item not found: ${req.params.id}` });

      const body = req.body || {};
      const { valid, errors } = getSchemaValidator().validate('BranchLineage', body);
      if (!valid) {
        return res.status(400).json({ error: 'Invalid BranchLineage payload', details: errors });
      }

      const itemFC = item.lifecycle?.featureCode;
      if (!itemFC) {
        return res.status(400).json({ error: 'Item has no lifecycle.featureCode; cannot attach branch lineage.' });
      }
      if (body.feature_code !== itemFC) {
        return res.status(400).json({
          error: `Lineage feature_code (${body.feature_code}) does not match item featureCode (${itemFC}).`,
        });
      }

      const other = (body.branches ?? []).find((b) => b.feature_code !== itemFC);
      if (other) {
        return res.status(400).json({
          error: `A branch in this lineage belongs to ${other.feature_code}, not to ${itemFC}. Nothing was stored.`,
        });
      }

      store.updateLifecycleExt(req.params.id, 'branch_lineage', body);
      scheduleBroadcast();
      broadcastMessage({ type: 'branchLineageUpdate', itemId: req.params.id, ...body });
      res.json({ ok: true, branch_lineage: body });
    } catch (err) {
      sendWriteError(res, err, err.message.includes('not found') ? 404 : 400);
    }
  });

  app.post('/api/vision/items/:id/lifecycle/advance', guardAuth, async (req, res) => {
    try {
      const { targetPhase, outcome } = req.body;
      const item = store.items.get(req.params.id);
      if (!item?.lifecycle) return res.status(404).json({ error: 'No lifecycle on this item' });
      const from = item.lifecycle.currentPhase;
      if (TERMINAL.has(from)) return res.status(400).json({ error: `Cannot advance from terminal state: ${from}` });
      const valid = transitionsOf(modeOf(item))[from];
      if (!valid?.includes(targetPhase)) return res.status(400).json({ error: `Invalid transition: ${from} → ${targetPhase}` });

      // COMP-MCP-ENFORCE: verdict-gate the transition (fail-closed) before mutating.
      if (guardEnabled()) {
        const g = await guardStep(item, from, targetPhase);
        if (!g.applied) return guardFailure(res, g, from, targetPhase);
      }

      item.lifecycle.currentPhase = targetPhase;
      // COMP-OBS-TIMELINE: populate phaseHistory + emit phase_transition DecisionEvent
      const now = new Date().toISOString();
      appendPhaseHistory(item, { from, to: targetPhase, outcome: outcome ?? null, timestamp: now, version: workVersion(projectRoot, item.lifecycle.featureCode) });
      store.updateLifecycle(req.params.id, item.lifecycle);
      // COMP-MCP-ENFORCE Slice 2 (lifecycle-as-truth): project the new phase onto
      // feature.json STATUS (best-effort; idempotent — only writes on a real change).
      // COMP-ROADMAP-PLAN: skipped for tracksFeatureJson:false modes (no feature.json).
      if (guardEnabled() && getMode(modeOf(item)).runner.tracksFeatureJson) await projectFeatureStatus({ featureCode: item.lifecycle.featureCode, phase: targetPhase, cwd: projectRoot });
      scheduleBroadcast();
      broadcastMessage({ type: 'lifecycleTransition', itemId: req.params.id, from, to: targetPhase, outcome, timestamp: now });
      emitDecisionEvent(broadcastMessage, buildPhaseTransitionEvent({ featureCode: item.lifecycle.featureCode, from, to: targetPhase, outcome, timestamp: now }));
      // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
      emitDriftAxes(broadcastMessage, store, item, projectRoot, now);
      // COMP-OBS-STATUS: emit status snapshot after lifecycle transition (advance)
      emitStatusSnapshot(broadcastMessage, store, item.lifecycle.featureCode, now);
      // COMP-RESUME: best-effort anchor checkpoint at the phase boundary
      anchorBoundary(projectRoot, { item, trigger: 'phase-transition' });
      res.json({ from, to: targetPhase, outcome });
    } catch (err) {
      sendWriteError(res, err, err.message.includes('not found') ? 404 : 400);
    }
  });

  app.post('/api/vision/items/:id/lifecycle/skip', guardAuth, async (req, res) => {
    try {
      const { targetPhase, reason } = req.body;
      const item = store.items.get(req.params.id);
      if (!item?.lifecycle) return res.status(404).json({ error: 'No lifecycle on this item' });
      const from = item.lifecycle.currentPhase;
      if (TERMINAL.has(from)) return res.status(400).json({ error: `Cannot skip from terminal state: ${from}` });
      if (!skippableOf(modeOf(item)).includes(from)) return res.status(400).json({ error: `Phase ${from} is not skippable` });
      const valid = transitionsOf(modeOf(item))[from];
      if (!valid?.includes(targetPhase)) return res.status(400).json({ error: `Invalid transition: ${from} → ${targetPhase}` });

      // COMP-MCP-ENFORCE: verdict-gate the skip (fail-closed) before mutating.
      if (guardEnabled()) {
        const g = await guardStep(item, from, targetPhase);
        if (!g.applied) return guardFailure(res, g, from, targetPhase);
      }

      item.lifecycle.currentPhase = targetPhase;
      // COMP-OBS-TIMELINE: populate phaseHistory + emit phase_transition DecisionEvent
      const now = new Date().toISOString();
      appendPhaseHistory(item, { from, to: targetPhase, outcome: 'skipped', timestamp: now, version: workVersion(projectRoot, item.lifecycle.featureCode) });
      store.updateLifecycle(req.params.id, item.lifecycle);
      // COMP-MCP-ENFORCE Slice 2 (lifecycle-as-truth): project phase → STATUS.
      // COMP-ROADMAP-PLAN: skipped for tracksFeatureJson:false modes (no feature.json).
      if (guardEnabled() && getMode(modeOf(item)).runner.tracksFeatureJson) await projectFeatureStatus({ featureCode: item.lifecycle.featureCode, phase: targetPhase, cwd: projectRoot });
      scheduleBroadcast();
      broadcastMessage({ type: 'lifecycleTransition', itemId: req.params.id, from, to: targetPhase, outcome: 'skipped', timestamp: now });
      emitDecisionEvent(broadcastMessage, buildPhaseTransitionEvent({ featureCode: item.lifecycle.featureCode, from, to: targetPhase, outcome: 'skipped', timestamp: now }));
      // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
      emitDriftAxes(broadcastMessage, store, item, projectRoot, now);
      // COMP-OBS-STATUS: emit status snapshot after lifecycle transition (skip)
      emitStatusSnapshot(broadcastMessage, store, item.lifecycle.featureCode, now);
      // COMP-RESUME: best-effort anchor checkpoint at the phase boundary
      anchorBoundary(projectRoot, { item, trigger: 'phase-transition' });
      res.json({ from, to: targetPhase, outcome: 'skipped', reason });
    } catch (err) {
      sendWriteError(res, err, err.message.includes('not found') ? 404 : 400);
    }
  });

  app.post('/api/vision/items/:id/lifecycle/kill', guardAuth, (req, res) => inTurn(req.params.id, async () => {
    let written = null;
    const putBack = async () => {
      const pending = written;
      written = null;
      await undoItemRecord(pending);
    };
    try {
      const { reason } = req.body;
      const item = store.items.get(req.params.id);
      if (!item?.lifecycle) return res.status(404).json({ error: 'No lifecycle on this item' });
      if (TERMINAL.has(item.lifecycle.currentPhase)) return res.status(400).json({ error: `Cannot kill from terminal state: ${item.lifecycle.currentPhase}` });
      refuseKillBesideBuild(projectRoot, item.lifecycle.featureCode);
      // The feature's record first, with the guard on or off: a scan or a restart puts the item back to what the record says.
      written = await writeKill(projectRoot, item, reason);
      const from = item.lifecycle.currentPhase;

      // COMP-MCP-ENFORCE: Kill has no predicate, but the guard must record it
      // before the tracker takes it. Its explicit override is stratum_guard_override.
      if (guardEnabled()) {
        const g = await guardStep(item, from, 'killed');
        if (!g.applied) {
          const refusal = { from, to: 'killed', verdict: g.verdict, guardError: g.error };
          try { await putBack(); }
          catch (error) {
            if (!['RecordNotWritten', 'ItemRollbackIncomplete'].includes(error.code)) throw error;
            const why = g.error ? 'The guard could not confirm Kill.' : 'The guard refused Kill.';
            return res.status(409).json({ ...refusal, code: error.code, error: `${why} ${error.message}` });
          }
          return res.status(422).json({ ...refusal, error: 'kill refused by guard' });
        }
      }

      const now = new Date().toISOString();
      const waiting = store.getPendingGates(req.params.id);
      const driftEvents = [];
      store.batch(() => {
        item.lifecycle.currentPhase = 'killed';
        item.lifecycle.killedAt = now;
        item.lifecycle.killReason = reason;
        appendPhaseHistory(item, { from, to: 'killed', outcome: 'killed', timestamp: now, version: workVersion(projectRoot, item.lifecycle.featureCode) });
        store.updateLifecycle(req.params.id, item.lifecycle);
        store.updateItem(req.params.id, { status: 'killed' });
        for (const gate of waiting) {
          store.resolveGate(gate.id, {
            outcome: 'kill', comment: 'The feature was killed before an answer.', resolvedBy: 'system', closeReason: 'item_killed',
            root: projectRoot, file: gateFile(projectRoot, gate.artifact),
          });
        }
        // Stage derived fields in the same save. Notify clients only after the whole revision is durable.
        emitDriftAxes(message => driftEvents.push(message), store, item, projectRoot, now);
      });
      await written?.confirm?.();
      written = null; // saved on both sides: nothing after this takes the kill back
      scheduleBroadcast();
      broadcastMessage({ type: 'lifecycleTransition', itemId: req.params.id, from, to: 'killed', outcome: 'killed', timestamp: now });
      for (const gate of waiting) broadcastMessage({ type: 'gateResolved', gateId: gate.id, itemId: gate.itemId, outcome: 'kill',
        resolvedBy: 'system', closeReason: gate.closeReason, timestamp: gate.resolvedAt });
      emitDecisionEvent(broadcastMessage, buildPhaseTransitionEvent({ featureCode: item.lifecycle.featureCode, from, to: 'killed', outcome: 'killed', timestamp: now }));
      // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
      for (const message of driftEvents) broadcastMessage(message);
      // COMP-OBS-STATUS: emit status snapshot after lifecycle transition (kill)
      emitStatusSnapshot(broadcastMessage, store, item.lifecycle.featureCode, now);
      // COMP-RESUME: best-effort anchor checkpoint at the (terminal) phase boundary
      anchorBoundary(projectRoot, { item, trigger: 'phase-transition' });
      res.json({ phase: from, reason });
    } catch (err) {
      try { await putBack(); } catch (fault) { err = fault; }
      if (['RecordNotWritten', 'ItemRollbackIncomplete', 'KILL_BESIDE_BUILD'].includes(err.code)) return res.status(409).json({ code: err.code, error: err.message });
      sendWriteError(res, err, err.message.includes('not found') ? 404 : 400);
    }
  }));

  app.post('/api/vision/items/:id/lifecycle/complete', guardAuth, async (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item?.lifecycle) return res.status(404).json({ error: 'No lifecycle on this item' });
      // COMP-ROADMAP-MODES: the phase that completes is the mode's completable
      // phase (build → 'ship', byte-identical), not a hard-coded literal.
      const completable = completablePhaseOf(modeOf(item));
      if (item.lifecycle.currentPhase !== completable) {
        return res.status(400).json({ error: `Can only complete from ${completable} phase, currently in: ${item.lifecycle.currentPhase}` });
      }

      const featureCode = item.lifecycle.featureCode;
      const completionResult = { partial: false };
      let transitionSaved = true;
      const { commit_sha, tests_pass, files_changed, notes, repo } = req.body || {};
      let evidenceRoot = projectRoot;
      if (repo !== undefined) {
        evidenceRoot = typeof repo === 'string' && path.isAbsolute(repo) ? gitRepositoryRoot(repo) : null;
        if (!evidenceRoot) return res.status(400).json({ error: 'repo must be an absolute path to a Git repository' });
      }
      let now;

      // MANAGED build item = bound to a code, build mode, feature.json exists
      // (the same key AC-10/AC-16 use). An unmanaged build item — a lifecycle
      // started for a code that has no feature.json — has nothing canonical to
      // complete and keeps the pre-slice-3 path, as fix/plan do.
      if (isManagedBuildItem(item, projectRoot)) {
        // COMP-COMPLETION-GATE slice 3 (§2.1, AC-10): for a mode that tracks
        // feature.json (build), the cockpit completion IS a completion and goes
        // through the gate — evidence, ONE guarded transition, then the gate
        // performs record → status → ROADMAP → vision → events (§2.3a). The
        // vision step is an in-process projector against this server's live
        // store (a REST call back into ourselves would race it; a direct file
        // write would leave it stale). Under the guard a request with no
        // commit_sha is refused by the evidence check: an evidence-free cockpit
        // completion was path 7's quieter twin and is closed on purpose.
        const { completionGate } = await import('../lib/completion-gate.js');
        const gated = await completionGate({
          featureCode,
          ...(commit_sha ? { commitSha: commit_sha } : {}),
          // Guard on: no default — the evidence check attests (test command) or
          // the caller states it. Guard off: the completion goes through without a claim
          // (the opt-out the gate itself honours in AC-5), and the record says so.
          ...(tests_pass === undefined || tests_pass === null ? { testsNotAttested: 'unconfirmed' } : { testsPass: tests_pass }),
          filesChanged: files_changed ?? [],
          notes: notes ?? `cockpit lifecycle: ${featureCode} complete`,
          workspaceRoot: projectRoot,
          evidenceRoot,
          mode: modeOf(item),
          visionItemId: req.params.id,
          visionProjector: ({ visionItemId, commitSha, ledgerRef, guarded }) => applyVerifiedProjection(store, {
            itemId: visionItemId, featureCode, cwd: projectRoot, consultGuard: guarded ?? true,
            guardEnabledOverride: guarded,
            evidence: { commitSha, ledgerRef, source: 'lifecycle/complete' },
          }).then((r) => { if (!r.ok) throw new Error(r.reasons.join('; ')); return r; }),
        });
        if (!gated.ok) {
          return res.status(422).json({
            error: gated.refusedAt === 'evidence' ? 'completion evidence not satisfied' : 'completion refused',
            refusedAt: gated.refusedAt, reasons: gated.reasons,
            ...(gated.verdict ? { verdict: gated.verdict } : {}),
            ...(gated.error ? { guardError: gated.error } : {}),
          });
        }
        now = new Date().toISOString();
        item.lifecycle.currentPhase = 'complete';
        item.lifecycle.completedAt = now;
        appendPhaseHistory(item, { from: completable, to: 'complete', outcome: 'approved', timestamp: now, version: workVersion(projectRoot, featureCode, { named: commit_sha, namedRoot: evidenceRoot }) });
        const failures = [...(gated.failures || [])];
        try {
          store.updateLifecycle(req.params.id, item.lifecycle);
        } catch (err) {
          if (err.code !== 'VisionStateNotSaved') throw err;
          // The projection reached disk; this lifecycle write did not, and the
          // store put the lifecycle back. Report it as a partial like any other
          // projection failure (Codex r2 #3), and announce no transition below.
          transitionSaved = false;
          failures.push({ step: 'lifecycle-persist', message: 'vision-state could not be persisted after the lifecycle transition', recover: 'restart the server or re-run compose validate --fix' });
        }
        if (failures.length > 0) {
          completionResult.partial = true;
          completionResult.failures = failures;
        }
        completionResult.ledgerRef = gated.ledgerRef ?? null;
        completionResult.verified_by = gated.visionProjection?.verified_by ?? null;
      } else {
        // Fix/plan (no feature.json — COMP-COMPLETION-GATE-MODES) and items
        // with no feature code use the direct guard transition.
        if (guardEnabled()) {
          const ev = await verifyCompletionEvidence({
            commitSha: commit_sha,
            cwd: evidenceRoot,
            testCommand: guardTestCommand(projectRoot),
            testsPassClaim: tests_pass,
          });
          if (!ev.ok) {
            return res.status(422).json({ error: 'completion evidence not satisfied', reasons: ev.reasons });
          }
          const g = await guardStep(item, completable, 'complete', { commitSha: commit_sha });
          if (!g.applied) return res.status(422).json({ error: 'completion refused by guard', from: completable, to: 'complete', verdict: g.verdict, guardError: g.error });
        }
        now = new Date().toISOString();
        item.lifecycle.currentPhase = 'complete';
        item.lifecycle.completedAt = now;
        appendPhaseHistory(item, { from: completable, to: 'complete', outcome: 'approved', timestamp: now, version: workVersion(projectRoot, featureCode, { named: commit_sha, namedRoot: evidenceRoot }) });
        store.batch(() => {
          store.updateLifecycle(req.params.id, item.lifecycle);
          store.updateItem(req.params.id, { status: 'complete' });
        });
      }

      scheduleBroadcast();
      if (!transitionSaved) return res.json({ completedAt: now, ...completionResult });
      broadcastMessage({ type: 'lifecycleTransition', itemId: req.params.id, from: completable, to: 'complete', outcome: 'approved', timestamp: now });
      emitDecisionEvent(broadcastMessage, buildPhaseTransitionEvent({ featureCode: item.lifecycle.featureCode, from: completable, to: 'complete', outcome: 'approved', timestamp: now }));
      // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
      emitDriftAxes(broadcastMessage, store, item, projectRoot, now);
      // COMP-OBS-STATUS: emit status snapshot after lifecycle transition (complete)
      emitStatusSnapshot(broadcastMessage, store, item.lifecycle.featureCode, now);
      // COMP-RESUME: best-effort anchor checkpoint at the (terminal) phase boundary
      anchorBoundary(projectRoot, { item, trigger: 'phase-transition' });

      res.json({ completedAt: now, ...completionResult });
    } catch (err) {
      sendWriteError(res, err, err.message.includes('not found') ? 404 : 400);
    }
  });

  // A reconstructed completion has the same completion evidence and durable
  // writes as the normal gate, but may be reached from any active lifecycle
  // phase. The gate owns the terminal history/item mutation as one recoverable
  // transaction; this route only supplies the live store and emits its effects.
  app.post('/api/vision/items/:id/lifecycle/backfill', guardAuth, async (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item?.lifecycle) return res.status(404).json({ error: 'No lifecycle on this item' });
      const { commit_sha, tests_pass, files_changed, notes, reason, occurrences } = req.body || {};
      if (typeof reason !== 'string' || reason.trim().length === 0) {
        return res.status(400).json({ error: 'reason is required' });
      }
      const { completionGate } = await import('../lib/completion-gate.js');
      const featureCode = item.lifecycle.featureCode;
      const gated = await completionGate({
        intent: 'backfill', featureCode,
        ...(commit_sha !== undefined ? { commitSha: commit_sha } : {}),
        testsPass: tests_pass,
        filesChanged: files_changed ?? [], notes, reason, occurrences: occurrences ?? [],
        workspaceRoot: projectRoot, mode: modeOf(item), item, store,
        visionItemId: req.params.id,
        visionProjector: ({ visionItemId, commitSha, ledgerRef, guarded }) => applyVerifiedProjection(store, {
          itemId: visionItemId, featureCode, cwd: projectRoot,
          consultGuard: guarded ?? true, guardEnabledOverride: guarded,
          evidence: { commitSha, ledgerRef, source: 'lifecycle/backfill' },
        }).then((r) => { if (!r.ok) throw new Error(r.reasons.join('; ')); return r; }),
      });
      if (!gated.ok) {
        return res.status(422).json({
          error: 'backfill refused', refusedAt: gated.refusedAt, reasons: gated.reasons,
          ...(gated.verdict ? { verdict: gated.verdict } : {}),
          ...(gated.error ? { guardError: gated.error } : {}),
          ...(gated.error?.hint ? { hint: gated.error.hint } : {}),
        });
      }

      const timestamp = item.lifecycle.completedAt;
      if (!gated.replayed) {
        const terminal = item.lifecycle.phaseHistory?.findLast((entry) => entry.phase === 'complete_backfilled');
        scheduleBroadcast();
        broadcastMessage({
          type: 'lifecycleTransition', itemId: req.params.id, from: terminal?.from ?? null,
          to: 'complete_backfilled', outcome: terminal?.outcome ?? 'backfilled', timestamp,
        });
        emitDecisionEvent(broadcastMessage, buildPhaseTransitionEvent({
          featureCode, from: terminal?.from ?? null, to: 'complete_backfilled',
          outcome: terminal?.outcome ?? 'backfilled', timestamp,
          origin: terminal?.origin, recordedAt: terminal?.recordedAt, confidence: terminal?.confidence,
        }));
        emitDriftAxes(broadcastMessage, store, item, projectRoot, timestamp);
        emitStatusSnapshot(broadcastMessage, store, featureCode, timestamp);
        anchorBoundary(projectRoot, { item, trigger: 'phase-transition' });
      }
      res.json({ completedAt: timestamp, backfill: gated.backfill ?? null, ...gated });
    } catch (err) {
      sendWriteError(res, err, err.message.includes('not found') ? 404 : 400);
    }
  });

  // ── Iteration loop endpoints ──────────────────────────────────────────

  // COMP-DOGFOOD-REVIEW-LOOP-1: contracts/iteration-loop.schema.json, owner rules
  // review-loop.md:6 (round cap) and :8 (same class means redesign).
  const ITER_SCHEMA_PATH = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../contracts/iteration-loop.schema.json');
  const iterDef = (name) => {
    const { ajv, schema } = loadSchema(ITER_SCHEMA_PATH);
    return ajv.getSchema(`${schema.$id}#/definitions/${name}`);
  };
  const ROUND_CAPS = { bounded: 1, standard: 2, security: 2 };
  const iterRefuse = (res, status, code, error) => res.status(status).json({ error, code });
  const classKey = (c) => String(c).trim().toLowerCase();

  app.post('/api/vision/items/:id/lifecycle/iteration/start', guardAuth, (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item?.lifecycle) return res.status(404).json({ error: 'No lifecycle on this item' });
      const { loopType, maxIterations, wallClockTimeout, maxActions } = req.body;
      if (!ITERATION_TYPES.has(loopType)) {
        return res.status(400).json({ error: `Invalid loopType: ${loopType}. Must be one of: ${[...ITERATION_TYPES].join(', ')}` });
      }
      const startCheck = iterDef('startBody');
      if (!startCheck(req.body)) {
        return iterRefuse(res, 400, 'INVALID_REQUEST', `Invalid start body: ${startCheck.errors.map(e => `${e.instancePath || '/'} ${e.message}`).join('; ')}`);
      }
      // COMP-DOGFOOD-REVIEW-LOOP-1: a review loop has a tier and a round cap (review-loop.md:6)
      const isReview = loopType === 'review';
      const tier = req.body.tier ?? 'standard';
      const cap = isReview ? ROUND_CAPS[tier] : null;
      if (isReview && maxIterations !== undefined && maxIterations > cap) {
        return iterRefuse(res, 400, 'ROUND_CAP_EXCEEDED', `maxIterations ${maxIterations} is above the ${tier} review cap of ${cap} (review-loop.md:6: max 2 review rounds, 1 for BOUNDED, a 3rd only for a security HIGH)`);
      }
      if (item.lifecycle.iterationState?.status === 'running') {
        return res.status(409).json({ error: 'An iteration loop is already running' });
      }

      // COMP-BUDGET: check cumulative budget before starting a new loop
      const composeDir = path.join(projectRoot, '.compose');
      const featureCode = item.lifecycle.featureCode;
      const settings = settingsStore?.get();
      // The saved limits are unknown: no loop starts on the defaults instead.
      if (settings?.unreadable) return res.status(409).json({ error: settings.unreadable, code: 'SETTINGS_UNREADABLE' });
      if (featureCode) {
        const maxTotal = settings?.iterations?.[loopType]?.maxTotal;
        if (maxTotal != null) {
          const check = checkCumulativeBudget(composeDir, featureCode, { maxTotalIterations: maxTotal });
          if (check.exceeded) {
            return res.status(429).json({ error: `Cumulative iteration budget exceeded for ${featureCode}: ${check.reason}`, usage: check.usage });
          }
        }
      }

      const settingsMax = settingsStore?.get()?.iterations?.[loopType]?.maxIterations;
      const settingsTimeout = settingsStore?.get()?.iterations?.[loopType]?.timeout;
      const requested = maxIterations ?? settingsMax ?? 10;
      const max = isReview ? Math.min(requested, cap) : requested;
      // a settings (or default) value above the cap is lowered, and remembered
      const cappedFrom = isReview && requested > cap ? requested : null;
      // wallClockTimeout from body takes precedence; fall back to settings timeout (minutes), then no timeout
      const timeoutMinutes = wallClockTimeout !== undefined ? wallClockTimeout : (settingsTimeout ?? null);
      const now = new Date().toISOString();
      item.lifecycle.iterationState = {
        loopType, loopId: `iter-${Date.now()}`, status: 'running',
        count: 0, maxIterations: max, startedAt: now,
        completedAt: null, outcome: null, iterations: [],
        wallClockTimeout: timeoutMinutes,
        maxActions: maxActions ?? null,
        totalActions: 0,
      };
      if (isReview) {
        Object.assign(item.lifecycle.iterationState, {
          tier, cap, capped_from: cappedFrom, rounds: [], needs_redesign: false,
          security_extension: false, abort_reason: null, redesign_note: null,
        });
      }
      store.updateLifecycle(req.params.id, item.lifecycle);
      scheduleBroadcast();
      broadcastMessage({ type: 'iterationStarted', itemId: req.params.id, loopId: item.lifecycle.iterationState.loopId, loopType, maxIterations: max, timestamp: now, startedAt: now, wallClockTimeout: timeoutMinutes, maxActions: maxActions ?? null });
      // COMP-OBS-TIMELINE: emit iteration DecisionEvent at loop start
      if (item.lifecycle.featureCode) {
        emitDecisionEvent(broadcastMessage, buildIterationEvent({
          featureCode: item.lifecycle.featureCode,
          loopId: item.lifecycle.iterationState.loopId,
          loopType,
          stage: 'start',
          attempt: null,
          outcome: 'retry',
          timestamp: now,
        }));
        // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
        emitDriftAxes(broadcastMessage, store, item, projectRoot, now);
        // COMP-OBS-STATUS: emit status snapshot after iteration started
        emitStatusSnapshot(broadcastMessage, store, item.lifecycle.featureCode, now);
      }
      res.json(item.lifecycle.iterationState);
    } catch (err) {
      sendWriteError(res, err, 400);
    }
  });

  app.post('/api/vision/items/:id/lifecycle/iteration/report', guardAuth, (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item?.lifecycle?.iterationState) return res.status(404).json({ error: 'No iteration loop active' });
      const iter = item.lifecycle.iterationState;
      if (iter.status !== 'running') return res.status(409).json({ error: `Loop is ${iter.status}, not running` });
      const { result } = req.body;
      if (!result || typeof result !== 'object') return res.status(400).json({ error: 'result object required' });
      const isReview = iter.loopType === 'review' && Array.isArray(iter.rounds);
      // Legacy reviews have no tier or class history. Retain their report format
      // while applying the standard cap to any further rounds.
      const isLegacyReview = iter.loopType === 'review' && !isReview;
      const maxIterations = isLegacyReview
        ? Math.min(iter.maxIterations, ROUND_CAPS.standard)
        : iter.maxIterations;
      if (isLegacyReview && iter.count >= maxIterations) {
        return iterRefuse(res, 409, 'ROUND_CAP_EXCEEDED', `This legacy review has reached its limit of ${maxIterations} rounds. Abort it before starting a new review.`);
      }
      // COMP-DOGFOOD-REVIEW-LOOP-1: validate before anything is written
      if (isReview && iter.needs_redesign) {
        return iterRefuse(res, 409, 'NEEDS_REDESIGN', `This loop stopped on a repeated finding class (${iter.rounds.at(-1)?.classes?.join(', ')}); no further round. Write the alternatives note and abort with redesign_note (review-loop.md:8)`);
      }
      let roundClasses = [];
      let roundHighClasses = [];
      if (isReview) {
        const reportCheck = iterDef('reportBody');
        if (!reportCheck(req.body)) {
          return iterRefuse(res, 400, 'INVALID_REQUEST', `Invalid result: ${reportCheck.errors.map(e => `${e.instancePath || '/'} ${e.message}`).join('; ')}`);
        }
        const findingCheck = iterDef('finding');
        const findings = result.findings ?? [];
        for (const [i, f] of findings.entries()) {
          if (findingCheck(f)) continue;
          if (f && ['HIGH', 'MEDIUM'].includes(f.severity) && (f.class === undefined || f.class === '')) {
            return iterRefuse(res, 400, 'FINDING_CLASS_REQUIRED', `findings[${i}] is ${f.severity} with no class: name the kind of defect so a repeat can be detected (review-loop.md:8)`);
          }
          return iterRefuse(res, 400, 'FINDING_INVALID', `findings[${i}] must be {severity: HIGH|MEDIUM|LOW, class, title}: ${(findingCheck.errors ?? []).map(e => `${e.instancePath || '/'} ${e.message}`).join('; ')}`);
        }
        const hm = findings.filter(f => f.severity === 'HIGH' || f.severity === 'MEDIUM');
        roundClasses = [...new Set(hm.map(f => classKey(f.class)))];
        roundHighClasses = [...new Set(hm.filter(f => f.severity === 'HIGH').map(f => classKey(f.class)))];
      }
      const now = new Date().toISOString();
      iter.maxIterations = maxIterations;
      iter.count++;
      iter.iterations.push({ n: iter.count, startedAt: now, result });
      let repeated = [];
      let extensionReason = null;
      if (isReview) {
        const prev = iter.rounds.at(-1);
        repeated = prev ? roundClasses.filter(c => prev.classes.includes(c)) : [];
        iter.rounds.push({ n: iter.count, classes: roundClasses, high_classes: roundHighClasses });
      }

      // COMP-BUDGET: accumulate action count
      iter.totalActions = (iter.totalActions ?? 0) + (result.actionCount ?? 0);

      const exitMet = iter.loopType === 'review' ? result.clean === true
                    : iter.loopType === 'coverage' ? result.passing === true
                    : false;
      let shouldContinue = true;
      if (repeated.length) {
        // review-loop.md:8: same class again means redesign, never one more round (beats the 3rd-round allowance).
        // The loop stays `running` so it can only close through abort with a redesign_note.
        iter.needs_redesign = true; iter.outcome = 'same_class'; shouldContinue = false;
      } else if (exitMet) {
        iter.status = 'complete'; iter.outcome = 'clean'; iter.completedAt = now; shouldContinue = false;
      } else if (isReview && iter.tier === 'security' && !iter.security_extension && iter.count === iter.cap && iter.count >= iter.maxIterations && roundHighClasses.length) {
        // review-loop.md:6: a 3rd round only for a security HIGH, here of a class round 1 did not carry
        iter.security_extension = true; iter.maxIterations = iter.cap + 1;
        extensionReason = `3rd round allowed: security tier and round ${iter.count} has a HIGH of a new class (${roundHighClasses.join(', ')}) (review-loop.md:6)`;
      } else if (iter.count >= iter.maxIterations) {
        iter.status = 'complete'; iter.outcome = 'max_reached'; iter.completedAt = now; shouldContinue = false;
      } else if (iter.maxActions != null && iter.totalActions >= iter.maxActions) {
        // COMP-BUDGET: action count ceiling
        iter.status = 'complete'; iter.outcome = 'action_limit'; iter.completedAt = now; shouldContinue = false;
      } else if (iter.wallClockTimeout != null) {
        // COMP-BUDGET: wall-clock timeout
        const elapsed = Date.now() - new Date(iter.startedAt).getTime();
        const timeoutMs = iter.wallClockTimeout * 60 * 1000;
        if (elapsed > timeoutMs) {
          const elapsedMinutes = Math.round(elapsed / 60000 * 10) / 10;
          iter.status = 'complete'; iter.outcome = 'timeout'; iter.completedAt = now; iter.elapsedMinutes = elapsedMinutes; shouldContinue = false;
        }
      }

      store.updateLifecycle(req.params.id, item.lifecycle);
      if (iter.status === 'complete') chargeIteration(item, iter);
      scheduleBroadcast();
      if (iter.status === 'complete') {
        const completeMsg = { type: 'iterationComplete', itemId: req.params.id, loopId: iter.loopId, loopType: iter.loopType, outcome: iter.outcome, finalCount: iter.count, timestamp: now };
        if (iter.elapsedMinutes != null) completeMsg.elapsedMinutes = iter.elapsedMinutes;
        broadcastMessage(completeMsg);
        // COMP-OBS-TIMELINE: emit iteration DecisionEvent at loop complete (not per-attempt)
        if (item.lifecycle.featureCode) {
          emitDecisionEvent(broadcastMessage, buildIterationEvent({
            featureCode: item.lifecycle.featureCode,
            loopId: iter.loopId,
            loopType: iter.loopType,
            stage: 'complete',
            attempt: iter.count,
            outcome: iter.outcome,
            timestamp: now,
          }));
          // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
          emitDriftAxes(broadcastMessage, store, item, projectRoot, now);
          // COMP-OBS-STATUS: emit status snapshot after iteration complete
          emitStatusSnapshot(broadcastMessage, store, item.lifecycle.featureCode, now);
          // COMP-RESUME: best-effort anchor checkpoint at iteration-complete boundary
          anchorBoundary(projectRoot, { item, trigger: 'iteration-complete' });
        }
      } else {
        // per-attempt update: NO DecisionEvent (Decision 2 — would flood strip)
        broadcastMessage({ type: 'iterationUpdate', itemId: req.params.id, loopId: iter.loopId, loopType: iter.loopType, count: iter.count, maxIterations: iter.maxIterations, exitCriteriaMet: false, findingsCount: result.findings?.length ?? 0, timestamp: now });
        // COMP-OBS-STATUS: STATUS broadcasts on iterationUpdate per Decision 4 (TIMELINE does not)
        if (item.lifecycle.featureCode) {
          // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
          emitDriftAxes(broadcastMessage, store, item, projectRoot, now);
          emitStatusSnapshot(broadcastMessage, store, item.lifecycle.featureCode, now);
        }
      }
      const response = { continue: shouldContinue, count: iter.count, maxIterations: iter.maxIterations, outcome: iter.outcome };
      if (iter.needs_redesign) {
        response.needs_redesign = true;
        response.class = repeated;
        response.reason = `same finding class again (${repeated.join(', ')}): no one more round. Write a half-page alternatives note, offer REDESIGN as option (a), then abort with redesign_note (review-loop.md:8)`;
      }
      if (extensionReason) response.reason = extensionReason;
      res.json(response);
    } catch (err) {
      sendWriteError(res, err, 400);
    }
  });

  app.post('/api/vision/items/:id/lifecycle/iteration/abort', guardAuth, (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item?.lifecycle?.iterationState) return res.status(404).json({ error: 'No iteration loop active' });
      const iter = item.lifecycle.iterationState;
      if (iter.status !== 'running') return res.status(409).json({ error: `Loop already ${iter.status}` });
      const abortCheck = iterDef('abortBody');
      const abortBody = req.body ?? {};
      if (!abortCheck(abortBody)) {
        return iterRefuse(res, 400, 'INVALID_REQUEST', `Invalid abort body: ${abortCheck.errors.map(e => `${e.instancePath || '/'} ${e.message}`).join('; ')}`);
      }
      const { reason, redesign_note: redesignNote } = abortBody;
      if (iter.needs_redesign) {
        const abs = redesignNote ? path.resolve(projectRoot, redesignNote) : null;
        const inside = abs && !path.isAbsolute(redesignNote) && abs.startsWith(path.resolve(projectRoot) + path.sep);
        if (!inside || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          return iterRefuse(res, 400, 'REDESIGN_NOTE_REQUIRED', 'This loop needs a redesign: abort with redesign_note, a repo-relative path to the alternatives note, which must exist (review-loop.md:8)');
        }
      }
      const now = new Date().toISOString();
      iter.status = 'complete'; iter.outcome = 'aborted'; iter.completedAt = now;
      if (reason !== undefined) iter.abort_reason = reason;
      if (redesignNote !== undefined) iter.redesign_note = redesignNote;

      store.updateLifecycle(req.params.id, item.lifecycle);
      chargeIteration(item, iter);
      scheduleBroadcast();
      broadcastMessage({ type: 'iterationComplete', itemId: req.params.id, loopId: iter.loopId, loopType: iter.loopType, outcome: 'aborted', finalCount: iter.count, timestamp: now });
      // COMP-OBS-TIMELINE: emit iteration DecisionEvent on abort (outcome maps to 'fail')
      if (item.lifecycle.featureCode) {
        emitDecisionEvent(broadcastMessage, buildIterationEvent({
          featureCode: item.lifecycle.featureCode,
          loopId: iter.loopId,
          loopType: iter.loopType,
          stage: 'complete',
          attempt: iter.count,
          outcome: 'aborted',
          timestamp: now,
        }));
        // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
        emitDriftAxes(broadcastMessage, store, item, projectRoot, now);
        // COMP-OBS-STATUS: emit status snapshot after iteration abort
        emitStatusSnapshot(broadcastMessage, store, item.lifecycle.featureCode, now);
        // COMP-RESUME: best-effort anchor checkpoint at iteration-complete (abort) boundary
        anchorBoundary(projectRoot, { item, trigger: 'iteration-complete' });
      }
      res.json({ aborted: true });
    } catch (err) {
      sendWriteError(res, err, 400);
    }
  });

  // ── Artifact endpoints ───────────────────────────────────────────────
  // ArtifactManager is constructed per-request from the item's lifecycle mode —
  // the artifact metadata it assesses/scaffolds is mode-scoped (the root stays
  // features-rooted; mode-owned root resolution is a deferred follow-up).

  app.get('/api/vision/items/:id/artifacts', (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item) return res.status(404).json({ error: `Item not found: ${req.params.id}` });
      if (!item.lifecycle?.featureCode) {
        return res.status(400).json({ error: 'Item has no lifecycle featureCode' });
      }
      const assessment = new ArtifactManager(featuresPath(), item.lifecycle?.mode).assess(item.lifecycle.featureCode);
      res.json({ ...assessment, changes: itemChanges(store, item.id, projectRoot, fromPhone(req)) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/vision/items/:id/artifacts/scaffold', (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item) return res.status(404).json({ error: `Item not found: ${req.params.id}` });
      if (!item.lifecycle?.featureCode) {
        return res.status(400).json({ error: 'Item has no lifecycle featureCode' });
      }
      const result = new ArtifactManager(featuresPath(), item.lifecycle?.mode).scaffold(item.lifecycle.featureCode, req.body);
      res.json(result);
    } catch (err) {
      sendWriteError(res, err, 400);
    }
  });

  // ── Gate endpoints ─────────────────────────────────────────────────

  app.get('/api/vision/gates', (req, res) => {
    try {
      const statusFilter = req.query.status;
      if (statusFilter === 'all') {
        res.json({ gates: gatesOut(req, store.getAllGates()) });
      } else if (statusFilter === 'resolved') {
        res.json({ gates: gatesOut(req, store.getAllGates().filter(g => g.status === 'resolved')) });
      } else {
        const itemId = req.query.itemId || undefined;
        // COMP-DOGFOOD-OWNER-QUEUE-1: the same lazy expiry as GET /:id and resolve, so this list, the MCP
        // get_pending_gates list and a resolve attempt agree on an expired gate (lib/owner-gates.js isComposeGateExpired).
        const now = Date.now();
        const gateTimeout = resolveGateTimeoutMs();
        const pending = store.getPendingGates(itemId);
        const expired = new Set(pending.filter((g) => isComposeGateExpired(g, now, gateTimeout)));
        store.expireGates([...expired]);
        res.json({ gates: gatesOut(req, pending.filter((g) => !expired.has(g))) });
      }
    } catch (err) {
      sendWriteError(res, err, 500);
    }
  });

  // One opening path records the document revision for both design sessions and CLI requests.
  function openGate(input, phone = false, design = null) {
    const designId = design?.id;
    const { flowId, stepId, itemId, artifact, options, fromPhase, toPhase, summary, comment, policyMode, round = 1 } = input;
    const id = `${flowId}:${stepId}:${round}`;
    const existing = store.getGateById(id);
    if (existing) {
      return { gate: existing, created: false }; // idempotent
    }
    // Dedup: if a pending gate already exists for the same item+step in THIS
    // flow, reuse it. Scoped to flowId so a fresh run never inherits a stale
    // pending gate from a prior crashed/aborted run for the same feature.
    if (itemId && !designId) {
      const dupGate = store.findPendingGate(itemId, stepId, flowId);
      if (dupGate) {
        return { gate: dupGate, created: false };
      }
    }
    const gate = {
      id,
      flowId,
      stepId,
      round,
      ...(designId && { designId }),
      itemId: itemId || null,
      artifact: artifact || null,
      options: options || null,
      fromPhase: fromPhase || null,
      policyMode: policyMode ?? 'gate',
      toPhase: toPhase || null,
      summary: summary || null,
      comment: comment || null,
      ...openedDocument(projectRoot, artifact, phone),
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    if (designId && !sameDesignText(gate.artifactSnapshot, design.document)) {
      throw new Error('The saved design is no longer available for review.');
    }
    Object.assign(gate, openedVersions(projectRoot, gate, store.getAllGates()));
    store.createGate(gate);
    scheduleBroadcast();
    broadcastMessage({ type: 'gateCreated', gateId: id, itemId: itemId || null, timestamp: gate.createdAt });
    // COMP-OBS-STATUS: emit status snapshot after gate created
    if (itemId) {
      const gateItem = store.items.get(itemId);
      if (gateItem?.lifecycle?.featureCode) {
        // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
        emitDriftAxes(broadcastMessage, store, gateItem, projectRoot, gate.createdAt);
        emitStatusSnapshot(broadcastMessage, store, gateItem.lifecycle.featureCode, gate.createdAt);
      }
    }
    return { gate, created: true };
  }

  /** Only an explicit request can renew an unanswered, expired review of the current design. */
  function requestDesignReview({ id, featureCode, documentFile, document }, { renewExpired = false, inferredPath = false } = {}) {
    if (!id || !featureCode || !documentFile) throw new Error('Missing design identity or document.');
    const flowId = `design-${featureCode}`;
    const stepId = 'design_gate';
    const earlier = store.getAllGates().filter(gate => gate.flowId === flowId && gate.stepId === stepId);
    // When a saved design lacks its path, a review from the same period may
    // also lack its ID. Never transfer a decision based on the feature alone.
    const matches = gate => gate.designId === id || (inferredPath && !gate.designId &&
      gate.artifact === documentFile && sameDesignText(gate.artifactSnapshot, document));
    // Unplaced, not guessed, when no single item records the code. The approval still waits in the alerts and history.
    const items = [...store.items.values()];
    const item = soleFeatureItem(items, featureCode);
    // The code was filed again after the reviewed item was deleted: only the recorded design itself, with the text that was
    // reviewed still in the project's file, is the same design.
    const filedAgain = items.some(row => row.id === featureCode || row.lifecycle?.featureCode === featureCode || row.featureCode === featureCode);
    const ofDeleted = gate => filedAgain && (!!gate.deletedItem || (!!gate.itemId && !store.items.has(gate.itemId)));
    const verified = gate => gate.designId === id && sameDesignText(gate.artifactSnapshot, document)
      && isCurrentDesign(projectRoot, documentFile, document);
    const existing = earlier.filter(gate => matches(gate) && (!ofDeleted(gate) || verified(gate)))
      .sort((a, b) => (b.round ?? 1) - (a.round ?? 1))[0];
    if (existing) {
      const replaced = supersession(store.getAllGates())(existing);
      const reuse = () => {
        if (item && ofDeleted(existing) && !replaced && !existing.reusedFor?.includes(item.id)) {
          store.reuseGate(existing.id, item.id);
          scheduleBroadcast();
        }
        return existing;
      };
      if (!renewExpired || existing.resolvedAt || existing.outcome || replaced) return reuse();
      if (isComposeGateExpired(existing, Date.now(), resolveGateTimeoutMs())) store.expireGates([existing]);
      if (existing.status !== 'expired') return reuse();
    }
    const round = earlier.reduce((last, gate) => Math.max(last, Number(gate.round) || 1), 0) + 1;
    return openGate({
      flowId, stepId, round, itemId: item?.id, artifact: documentFile,
      fromPhase: 'explore_design', toPhase: 'prd',
      summary: `Design doc generated for ${featureCode}. Approve to advance.`,
    }, false, { id, document }).gate;
  }

  // POST /api/vision/gates — create a gate (used by CLI dual-dispatch)
  app.post('/api/vision/gates', (req, res) => {
    try {
      if (!req.body?.flowId || !req.body.stepId) {
        return res.status(400).json({ error: 'flowId and stepId are required' });
      }
      const { gate, created } = openGate({ ...req.body, round: req.body.round ?? 1 }, fromPhone(req));
      res.status(created ? 201 : 200).json(gatesOut(req, [gate])[0]);
    } catch (err) {
      sendWriteError(res, err, 400);
    }
  });

  app.get('/api/vision/gates/:id', (req, res) => {
    try {
      const gate = store.gates.get(req.params.id);
      if (!gate) return res.status(404).json({ error: `Gate not found: ${req.params.id}` });
      // Lazy gate expiry
      const gateTimeout = resolveGateTimeoutMs();
      if (gate.status === 'pending' && (Date.now() - new Date(gate.createdAt).getTime()) > gateTimeout) {
        store.expireGates([gate]);
      }
      res.json(gatesOut(req, [gate])[0]);
    } catch (err) {
      sendWriteError(res, err, 500);
    }
  });

  // COMP-ROOM-REVIEW 093: the version before, the version after and the difference. `to` fixes the version after.
  app.get('/api/vision/gates/:id/change', (req, res) => {
    try {
      const gate = store.gates.get(req.params.id);
      if (!gate) return res.status(404).json({ error: 'This gate does not exist.' });
      const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : undefined;
      const change = gateChange(store, gate, projectRoot, { to, forPhone: fromPhone(req) });
      if (!change) return res.status(404).json({ error: 'This version is not kept with the gate.' });
      res.json({ ...change, reviewVersion: gateReview(store, gate, projectRoot).reviewVersion ?? gate.reviewedVersion ?? null });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/vision/gates/:id/versions/:version', (req, res) => {
    try {
      const gate = store.gates.get(req.params.id);
      const version = gate && gateVersion(store, gate, projectRoot, req.params.version, fromPhone(req));
      if (!version) return res.status(404).json({ error: 'This version is not kept with the gate.' });
      res.json(version);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /** Record the answer to a pending gate and tell every page: the one place, whoever answered it. */
  function closeGate(gate, { outcome, comment, resolvedBy, reviewedVersion, closeReason, file = gateFile(projectRoot, gate.artifact) }) {
    // AD-4: Server only updates gate state. CLI owns lifecycle transitions.
    store.resolveGate(gate.id, { outcome, comment, resolvedBy, reviewedVersion, root: projectRoot, file, closeReason });

    scheduleBroadcast();
    const resolvedAt = gate.resolvedAt;
    broadcastMessage({ type: 'gateResolved', gateId: gate.id, itemId: gate.itemId, outcome, timestamp: resolvedAt,
      ...(closeReason && { closeReason, resolvedBy }) });
    if (closeReason) return; // Closing a question is not a decision about the work.

    // COMP-OBS-GATELOG: persist audit entry + emit gate DecisionEvent (Decision 3 — emit-first-then-append).
    // Skip when gate has no resolvable feature_code (Decision 1b). A deleted item is logged under the code it recorded.
    const gateLogItem = gate.itemId ? store.items.get(gate.itemId) : null;
    const gateFeatureCode = gateLogItem ? gateLogItem.lifecycle?.featureCode ?? null : deletedFeatureCode(gate);
    if (gateFeatureCode) {
      const entryId = randomUUID();
      const schemaDecision = mapResolveOutcomeToSchema(outcome);
      const createdAtMs = gate.createdAt ? Date.parse(gate.createdAt) : Date.parse(resolvedAt);
      const durationMs = Date.parse(resolvedAt) - createdAtMs;

      const gateEvent = buildGateEvent({
        featureCode: gateFeatureCode,
        gateLogEntryId: entryId,
        gateId: gate.id,
        decision: outcome,
        timestamp: resolvedAt,
      });

      // Emit first — if it throws, we still write but with decision_event_id: null
      let emittedEventId = null;
      try {
        emitDecisionEvent(broadcastMessage, gateEvent);
        emittedEventId = gateEvent.id;
      } catch (emitErr) {
        console.warn('[vision-routes] gate DecisionEvent emit failed:', emitErr.message);
      }

      /** @type {import('./gate-log-store.js').GateLogEntry} */
      const entry = {
        id: entryId,
        gate_id: gate.id,
        decision: schemaDecision,
        operator: gate.resolvedBy ?? null,
        duration_to_decide_ms: durationMs >= 0 ? durationMs : null,
        timestamp: resolvedAt,
        feature_code: gateFeatureCode,
        decision_event_id: emittedEventId,
      };
      appendGateLogEntry(entry, { root: projectRoot });
    }
    // else: featureless gate — skip both writes (Decision 1b)

    // COMP-OBS-STATUS: emit status snapshot after gate resolved
    if (gate.itemId) {
      const resolvedItem = store.items.get(gate.itemId);
      if (resolvedItem?.lifecycle?.featureCode) {
        // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
        emitDriftAxes(broadcastMessage, store, resolvedItem, projectRoot, resolvedAt);
        emitStatusSnapshot(broadcastMessage, store, resolvedItem.lifecycle.featureCode, resolvedAt);
        // COMP-RESUME: best-effort anchor checkpoint at gate-resolution boundary
        anchorBoundary(projectRoot, { item: resolvedItem, trigger: 'gate-resolution' });
      }
    }
  }

  const unsettled = new Set(); // gates whose settling failed: said once each
  /** Approvals answered in the engine itself, or that nobody waits for any more: their records follow (gate-by-run.js). */
  function settleGates() {
    if (store.readOnly) return;
    for (const gate of store.getPendingGates()) {
      try {
        const settled = settledElsewhere(gate, store._dataDir);
        if (settled) closeGate(gate, settled);
      } catch (error) {
        if (!unsettled.has(gate.id)) console.warn(`[vision] WARNING gate ${gate.id} stays open, its record could not be closed: ${error.message}`);
        unsettled.add(gate.id);
      }
    }
  }

  app.post('/api/vision/gates/:id/resolve', guardAuth, (req, res) => {
    try {
      const { outcome: rawOutcome, comment, resolvedBy, closeReason } = req.body;
      if (!rawOutcome) return res.status(400).json({ error: 'outcome is required' });
      const outcome = normalizeGateOutcome(rawOutcome);
      if (closeReason !== undefined && (resolvedBy !== 'system' || outcome !== 'kill' || !['stopped', 'ended', 'unanswered'].includes(closeReason))) {
        return res.status(400).json({ error: 'Only a stopped or ended build can close a question without a decision.' });
      }
      // Whitelist — anything outside the route vocabulary is rejected so we
      // can't persist contract-invalid GateLogEntry.decision values.
      const VALID_RESOLVE_OUTCOMES = new Set(['approve', 'revise', 'kill']);
      if (!VALID_RESOLVE_OUTCOMES.has(outcome)) {
        return res.status(400).json({ error: `outcome must be one of: approve, revise, kill (got '${rawOutcome}')` });
      }
      // COMP-UI-GATES-IN-DRAWER-1 fix r1 (H1): a decision names the workspace it was made in. Gate ids are `<flow>:<step>:
      // <round>`, so the same id can exist in two projects; a decision made on project A's row never resolves project B's
      // gate after a switch.
      // Fix r2 (H1): a decision with no workspace is refused too. Every caller names one: the web store and the CLI in the
      // body (the workspace its gate record came from), the build writer and the MCP layer in the body or their bound
      // `X-Compose-Workspace-Id` header. Each one named must be this server's own workspace.
      const named = [req.body?.workspaceId, req.headers?.['x-compose-workspace-id']].filter((v) => typeof v === 'string' && v !== '');
      if (named.length === 0) {
        return res.status(409).json({ error: 'A gate decision must name its project (workspaceId)', code: 'WorkspaceRequired' });
      }
      const ownWs = deriveId({ root: projectRoot }).id;
      if (named.some((v) => v !== ownWs)) {
        return res.status(409).json({ error: 'This gate belongs to another project; switch to it to decide', code: 'WorkspaceMismatch' });
      }
      const gate = store.gates.get(req.params.id);
      if (!gate) return res.status(404).json({ error: `Gate not found: ${req.params.id}` });
      if (gate.status === 'pending' && supersession(store.getAllGates())(gate)) {
        return res.status(409).json({ code: 'ReviewReplaced', error: REPLACED_REVIEW });
      }
      // Lazy expiry parity with GET — expired gates can't be resolved or audited.
      const gateTimeout = resolveGateTimeoutMs();
      if (gate.status === 'pending' && (Date.now() - new Date(gate.createdAt).getTime()) > gateTimeout) {
        store.expireGates([gate]);
        return res.status(409).json({ error: `Gate ${req.params.id} has expired and cannot be resolved` });
      }
      // Idempotent: already-resolved gates return 200. `alreadyResolved` and
      // `resolvedBy` let a caller tell a second answer from the first
      // (COMP-NOTIFY-GATES-1); the "resolved now" body below carries neither.
      if (gate.status !== 'pending') {
        return res.status(200).json({
          gateId: req.params.id, gateOutcome: gate.outcome, alreadyResolved: true, resolvedBy: gate.resolvedBy ?? null,
          ...(gate.closeReason && { closeReason: gate.closeReason }),
          status: gate.status ?? null, // fix r1 (M1): `expired` is not a decision; the caller says which it was
        });
      }

      // An answer or cancellation can reach the engine between the page's read and its reply.
      const engine = gateInEngine(gate);
      const settled = settledElsewhere(gate, store._dataDir, engine);
      if (settled) {
        closeGate(gate, settled);
        return res.status(200).json({ gateId: gate.id, gateOutcome: settled.outcome, alreadyResolved: true,
          resolvedBy: gate.resolvedBy, status: gate.status, ...(settled.closeReason && { closeReason: settled.closeReason }) });
      }
      if (closeReason && !canCloseQuestion(gate, store._dataDir, engine, closeReason)) {
        return res.status(409).json({ error: 'The run has not been confirmed stopped or ended. The question is still open.' });
      }

      const file = gateFile(projectRoot, gate.artifact);
      const version = gateReview(store, gate, projectRoot, file).reviewVersion;
      if (typeof req.body.reviewVersion !== 'string' || !req.body.reviewVersion) {
        return res.status(409).json({ code: 'ReviewRequired', error: 'This answer does not say which version of the gate was read. Open the gate again, then decide.' });
      }
      if (req.body.reviewVersion !== version) {
        // Nothing tells the pages when a file on disk changes: send them the gate as it is now, so it can be reviewed.
        scheduleBroadcast();
        return res.status(409).json({ code: 'ReviewChanged', error: 'The file, phase or policy changed since this gate was shown. Review the latest version before deciding.' });
      }

      closeGate(gate, { outcome, comment, resolvedBy, closeReason, reviewedVersion: req.body.reviewVersion, file });
      res.json({ gateId: req.params.id, gateOutcome: outcome,
        ...(closeReason && { closeReason }),
        ...(gate.reviewedVersion && { reviewedVersion: gate.reviewedVersion, resolvedAt: gate.resolvedAt }) });
    } catch (err) {
      sendWriteError(res, err, err.message.includes('not found') ? 404 : 400);
    }
  });

  // ── COMP-OBS-LOOPS routes ─────────────────────────────────────────────────

  // GET /api/vision/items/:id/loops — list open loops for an item
  app.get('/api/vision/items/:id/loops', (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item) return res.status(404).json({ error: `Item not found: ${req.params.id}` });
      const includeResolved = req.query.includeResolved === 'true';
      const loops = listOpenLoops(item, { includeResolved });
      res.json({ loops });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  /** The optional link of a question to its discussion: undefined when none was sent, a refusal (400) when it is no address. */
  const discussionOf = (body) => {
    if (body?.discussion === undefined || body.discussion === null || body.discussion === '') return undefined;
    const link = discussionLink(body.discussion);
    if (!link) throw Object.assign(new Error(DISCUSSION_REFUSED), { status: 400 });
    return link;
  };

  // POST /api/vision/items/:id/loops — add a new open loop. The version it is about is read here, never taken from the request.
  app.post('/api/vision/items/:id/loops', (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item) return res.status(404).json({ error: `Item not found: ${req.params.id}` });
      if (!item.lifecycle?.featureCode) {
        return res.status(400).json({ error: 'item has no lifecycle.featureCode — cannot create feature-scoped open loop' });
      }
      const { kind, summary, parent_branch, ttl_days } = req.body;
      // Schema-aligned validation (CONTRACT v0.2.3 OpenLoop)
      const VALID_KINDS = new Set(['deferred', 'blocked', 'open_question']);
      if (!kind) return res.status(400).json({ error: 'kind is required' });
      if (!VALID_KINDS.has(kind)) {
        return res.status(400).json({ error: `kind must be one of: deferred, blocked, open_question (got '${kind}')` });
      }
      if (typeof summary !== 'string' || summary.length === 0) {
        return res.status(400).json({ error: 'summary is required (non-empty string)' });
      }
      if (summary.length > 280) {
        return res.status(400).json({ error: 'summary exceeds 280-char schema limit' });
      }
      if (ttl_days !== undefined && (!Number.isInteger(ttl_days) || ttl_days < 0)) {
        return res.status(400).json({ error: 'ttl_days must be a non-negative integer' });
      }

      const request = requestKey(req);
      const asked = madeBefore(item.lifecycle.lifecycle_ext?.open_loops ?? [], request);
      if (asked) return res.json({ loop: asked });
      const { loop, nextLoops } = addOpenLoop(item, {
        request, kind, summary, parent_branch, ttl_days,
        discussion: discussionOf(req.body),
        version: workVersion(projectRoot, item.lifecycle.featureCode),
      });
      store.updateLifecycleExt(item.id, 'open_loops', nextLoops);

      const updatedItem = store.items.get(item.id);
      broadcastMessage({ type: 'openLoopsUpdate', itemId: item.id, loops: nextLoops });
      const featureCode = updatedItem.lifecycle.featureCode;
      const now = new Date().toISOString();
      // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
      emitDriftAxes(broadcastMessage, store, updatedItem, projectRoot, now);
      emitStatusSnapshot(broadcastMessage, store, featureCode, now);

      res.status(201).json({ loop });
    } catch (err) {
      sendWriteError(res, err, err.status || (err.message.includes('not found') ? 404 : 400));
    }
  });

  // POST /api/vision/items/:id/loops/:loopId/resolve — resolve a loop
  app.post('/api/vision/items/:id/loops/:loopId/resolve', (req, res) => {
    try {
      const item = store.items.get(req.params.id);
      if (!item) return res.status(404).json({ error: `Item not found: ${req.params.id}` });
      const { note, resolved_by } = req.body ?? {};
      const closer = personName(resolved_by, req);

      const { loop, nextLoops } = resolveOpenLoop(item, req.params.loopId, {
        note,
        resolved_by: closer,
        discussion: discussionOf(req.body),
        version: workVersion(projectRoot, item.lifecycle?.featureCode),
      });
      store.updateLifecycleExt(item.id, 'open_loops', nextLoops);

      broadcastMessage({ type: 'openLoopsUpdate', itemId: item.id, loops: nextLoops });
      const featureCode = item.lifecycle?.featureCode;
      if (featureCode) {
        const now = new Date().toISOString();
        // COMP-OBS-DRIFT: emit drift axes before status so STATUS reads fresh drift_axes
        const resolvedLoopItem = store.items.get(item.id);
        if (resolvedLoopItem) emitDriftAxes(broadcastMessage, store, resolvedLoopItem, projectRoot, now);
        emitStatusSnapshot(broadcastMessage, store, featureCode, now);
      }

      res.json({ loop });
    } catch (err) {
      sendWriteError(res, err, err.status || (err.message.includes('not found') ? 404 : 400));
    }
  });

  // GET /api/vision/summary — structured board summary
  app.get('/api/vision/summary', (_req, res) => {
    const { items, connections } = store.getState();
    const byPhase = {};
    const byStatus = {};
    const byType = {};
    let totalConfidence = 0;
    let confidenceCount = 0;
    let openQuestions = 0;
    let blockedItems = 0;

    for (const item of items) {
      const phase = item.phase || 'unassigned';
      byPhase[phase] = (byPhase[phase] || 0) + 1;

      const status = item.status || 'planned';
      byStatus[status] = (byStatus[status] || 0) + 1;

      const type = item.type || 'artifact';
      byType[type] = (byType[type] || 0) + 1;

      if (typeof item.confidence === 'number') {
        totalConfidence += item.confidence;
        confidenceCount++;
      }

      if (item.type === 'question' && item.status !== 'complete' && item.status !== 'killed') {
        openQuestions++;
      }

      if (item.status === 'blocked') {
        blockedItems++;
      }
    }

    res.json({
      totalItems: items.length,
      totalConnections: connections.length,
      byPhase,
      byStatus,
      byType,
      openQuestions,
      blockedItems,
      avgConfidence: confidenceCount > 0 ? Math.round((totalConfidence / confidenceCount) * 100) / 100 : 0,
    });
  });

  attachBudgetRoutes(app, { store, projectRoot, settingsStore, broadcastMessage });

  function closeGatesOf(flowId, comment, closeReason) {
    const replaced = supersession(store.getAllGates());
    const failures = [];
    for (const gate of store.getPendingGates()) {
      if (gate.flowId !== flowId || replaced(gate)) continue;
      try {
        const engine = gateInEngine(gate);
        const settled = settledElsewhere(gate, store._dataDir, engine);
        if (settled) closeGate(gate, settled);
        else if (canCloseQuestion(gate, store._dataDir, engine, closeReason))
          closeGate(gate, { outcome: 'kill', resolvedBy: 'system', comment, closeReason });
        else failures.push(gate.id + ': the stop is not confirmed');
      } catch (error) { failures.push(gate.id + ': ' + error.message); }
    }
    if (failures.length) throw Error(failures.join(', '));
  }

  return { settleGates, closeGatesOf, requestDesignReview };
}
