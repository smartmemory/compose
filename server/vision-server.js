import { gateForPhone, gateReview } from './gate-review.js';
import { supersession, withStanding } from './gate-standing.js';
import { withoutTexts } from './gate-change.js';
import express from 'express';
/**
 * Vision Server — REST endpoints + WebSocket broadcast for the vision surface.
 * Follows the same attach() pattern as FileWatcherServer.
 */

import { WebSocketServer } from 'ws';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireSensitiveOrPaired as requireSensitiveToken } from './security.js';
import { fromPhone } from './auth-middleware.js';
import { spawnJournalAgent, extractSlugFromPath } from './vision-utils.js';
import { attachFeatureScanRoutes } from './feature-scan.js';
import { attachGraphExportRoutes } from './graph-export.js';
import { StratumSync, attachStratumRoutes } from './stratum-sync.js';
import { createStratumRouter } from './stratum-api.js';
import { attachAgentSpawnRoutes } from './agent-spawn.js';
import { AgentRegistry } from './agent-registry.js';
import { HealthMonitor } from './agent-health.js';
import { WorktreeGC } from './worktree-gc.js';
import { attachVisionRoutes } from './vision-routes.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { deriveDecisionEvents } from './decision-events-snapshot.js';
import { CCSessionWatcher } from './cc-session-watcher.js';
import { emitStatusSnapshot } from './status-emit.js';
import { emitDriftAxes } from './drift-emit.js';
import { transcriptsRoot } from './agent-transcript.js';
import { SchemaValidator } from './schema-validator.js';
import { attachSessionRoutes } from './session-routes.js';
import { attachActivityRoutes } from './activity-routes.js';
import { SettingsStore } from './settings-store.js';
import { attachSettingsRoutes } from './settings-routes.js';
import { attachDevinSwitchRoutes } from './devin-switch-routes.js';
import { attachHealthRoutes } from './health-routes.js';
import { attachValidateRoutes } from './validate-routes.js';
import { resolveComposeHost } from './remote-utils.js';
import { attachQaScopeRoutes } from './qa-scope-routes.js';
import { attachSmartmemoryRoutes } from './smartmemory-routes.js';
import { attachMayaRoutes } from './maya-routes.js';
import { attachDesignRoutes } from './design-routes.js';
import { DesignSessionManager } from './design-session.js';
import { attachPipelineRoutes } from './pipeline-routes.js';
import { createEngineCheck } from './pipeline-check.js';
import { attachPipelineChatRoutes } from './pipeline-chat-routes.js';
import { attachIdeaboxRoutes } from './ideabox-routes.js';
import { attachDiscussions } from './discussions.js';
import { attachDesignReview } from './design-review/routes.js';
import { attachResearch } from './research.js';
import { matchFeatureItem } from '../lib/vision-writer.js';
import { attachBuildWorkReadRoutes } from './build-work-read.js';
import { attachBuildRoutes } from './build-routes.js';
import { attachBuildWorkActions } from './build-work-actions.js';
import { attachFeatureScaffoldRoutes } from './feature-scaffold-routes.js';
import { attachUsageRoutes } from './usage-routes.js';
import { attachJournalRoutes } from './journal-routes.js';
import { CoalescingBuffer } from './coalescing-buffer.js';
/** How often the open approvals are compared with the engine: an answer given elsewhere leaves the list this fast. */
const SETTLE_GATES_MS = 2_000;

/** Settings defaults (previously derived from contracts/lifecycle.json). */
export const SETTINGS_DEFAULTS = {
  phases: [
    { id: 'explore_design', defaultPolicy: null },
    { id: 'prd', defaultPolicy: 'skip' },
    { id: 'architecture', defaultPolicy: 'skip' },
    { id: 'blueprint', defaultPolicy: 'gate' },
    { id: 'verification', defaultPolicy: 'gate' },
    { id: 'plan', defaultPolicy: 'gate' },
    { id: 'execute', defaultPolicy: 'flag' },
    { id: 'report', defaultPolicy: 'skip' },
    { id: 'docs', defaultPolicy: 'flag' },
    { id: 'ship', defaultPolicy: 'gate' },
  ],
  iterationDefaults: {
    review: { maxIterations: 2, timeout: 15, maxTotal: 20 },
    coverage: { maxIterations: 15, timeout: 30, maxTotal: 50 },
  },
  policyModes: ['gate', 'flag', 'skip'],
};

import { getTargetRoot, getDataDir, resolveProjectPath } from './project-root.js';
import { relForDisplay } from '../lib/project-paths.js';
import { withPlace } from '../lib/item-place.js';
import { pipelineStepIds } from './settings-meta.js';

/** The pipelines Compose ships: a policy may be about one of their steps. */
const PACKAGED_PIPELINES = fileURLToPath(new URL('../pipelines', import.meta.url));

export class VisionServer {
  constructor(store, sessionManager = null, { config } = {}) {
    this.store = store;
    this.sessionManager = sessionManager;
    this._config = config || { capabilities: { stratum: true } };
    this.clients = new Set();
    this.phones = new WeakSet(); // the clients that are phones
    this.wss = null;
    this._coalescingBuffer = new CoalescingBuffer((flushed) => {
      if (flushed.visionState) {
        this.broadcastMessage({ type: 'visionState', ...flushed.visionState, ...this._sessionList() });
      }
    }, { intervalMs: 16 });
    this._coalescingBuffer.register('visionState', 'latest-wins');
    this._pendingSnapshots = new Map();
    if (store) store.onTakenIn = () => this.scheduleBroadcast();
    this._stratumSync = null;
    this._stream = { run: randomUUID(), seq: 0 }; // the place of the last message to all clients
  }

  /**
   * Create the Stratum poller on first use. Never called while
   * `capabilities.stratum` is false, so a stratum-disabled workspace keeps
   * `_stratumSync === null` (no timers, no poller) for its whole lifetime.
   */
  _ensureStratumSync() {
    if (!this._stratumSync) {
      this._stratumSync = new StratumSync(this.store, () => this.scheduleBroadcast());
    }
    return this._stratumSync;
  }

  /**
   * `startServices: false` registers the routes without starting the background services that can write to the workspace
   * (worktree GC, Stratum poller, CC-session watcher). switch() starts them later through refreshConfig() and resume().
   */
  attach(httpServer, app, { startServices = true } = {}) {
    // ── Settings store ────────────────────────────────────────────────────
    this.settingsStore = new SettingsStore(this.store?._dataDir, SETTINGS_DEFAULTS, {
      stepIds: () => pipelineStepIds([PACKAGED_PIPELINES, path.join(getTargetRoot(), 'pipelines')]),
    });

    // ── Settings routes ───────────────────────────────────────────────────
    attachSettingsRoutes(app, {
      settingsStore: this.settingsStore,
      broadcastMessage: (msg) => this.broadcastMessage(msg),
    });

    attachDevinSwitchRoutes(app); // the person's own, for the whole computer: not in the settings store

    // ── Environment-health route (COMP-PARITY-3) ──────────────────────────
    // Read-only GET /api/environment-health; resolves its own compose package
    // root + composeBin/Node defaults, reads hooks off req.workspace.
    attachHealthRoutes(app);

    // ── Cross-artifact validation findings (COMP-PARITY-6) ─────────────────
    // Read-only GET /api/validate; reads workspace off req.workspace.
    attachValidateRoutes(app, { remote: !['127.0.0.1', 'localhost'].includes(resolveComposeHost()) });

    // ── QA-scope affected-routes panel (COMP-PARITY-10) ────────────────────
    // Read-only GET /api/qa-scope?featureCode=…; reads off req.workspace.
    attachQaScopeRoutes(app, { remote: !['127.0.0.1', 'localhost'].includes(resolveComposeHost()) });

    // ── SmartMemory recall (COMP-SMARTMEMORY-RECALL, opt-in) ───────────────
    // Read-only GET /api/smartmemory/recall?featureCode=…; degrade-never-fail,
    // answers {enabled:false} from config alone when the flag is OFF.
    attachSmartmemoryRoutes(app);

    // ── Maya colleague relay (COMP-FOH FOH-6, opt-in) ──────────────────────
    // GET /api/maya/status (degrade-never-fail funnel probe) + POST
    // /api/maya/message. Auth-gated in remote mode — never allowlisted.
    attachMayaRoutes(app);

    // ── Vision CRUD + lifecycle routes ─────────────────────────────────────
    const { settleGates, closeGatesOf, requestDesignReview } = attachVisionRoutes(app, {
      store: this.store,
      scheduleBroadcast: () => this.scheduleBroadcast(),
      broadcastMessage: (msg) => this.broadcastMessage(msg),
      projectRoot: (this._snapshotRoot = getTargetRoot()),
      settingsStore: this.settingsStore,
      // COMP-MCP-ENFORCE: capabilities.guard gates STRAT-GUARD enforcement (default OFF).
      capabilities: this._config.capabilities,
    });

    // ── Activity + error routes ─────────────────────────────────────────────
    attachActivityRoutes(app, {
      store: this.store,
      sessionManager: this.sessionManager,
      scheduleBroadcast: () => this.scheduleBroadcast(),
      broadcastMessage: (msg) => this.broadcastMessage(msg),
      resolveItems: (fp) => this.resolveItems(fp),
    });

    // ── Session routes ──────────────────────────────────────────────────────
    attachSessionRoutes(app, {
      sessionManager: this.sessionManager,
      scheduleBroadcast: () => this.scheduleBroadcast(),
      broadcastMessage: (msg) => this.broadcastMessage(msg),
      spawnJournalAgent,
      projectRoot: getTargetRoot(),
      store: this.store,
    });

    // ── Pipeline authoring routes ──────────────────────────────────────────
    attachPipelineRoutes(app, {
      broadcastMessage: (msg) => this.broadcastMessage(msg),
      scheduleBroadcast: () => this.scheduleBroadcast(),
      getDataDir: () => getDataDir(),
      getPipelinesDir: () => path.join(getTargetRoot(), 'pipelines'),
      stratumClient: createEngineCheck(), // N5: a save or an approval is judged by the engine's own check
    });

    // ── Flow editor spec chat (COMP-PIPE-EDIT-CHAT-PANE-1) ─────────────────
    attachPipelineChatRoutes(app, {
      getDataDir: () => getDataDir(),
      getProjectRoot: () => getTargetRoot(),
    });

    // ── Ideabox routes ────────────────────────────────────────────────────────
    attachIdeaboxRoutes(app, {
      getProjectRoot: () => getTargetRoot(),
      getDataDir: () => getDataDir(),
      broadcastMessage: (msg) => this.broadcastMessage(msg),
    });

    // ── Discussions of an idea or a work item (COMP-ROOM-IDEAS, B-DI) ────────
    // GET/POST /api/discussions: loopback only, absent in remote mode; POST with the desktop token.
    attachDiscussions(app, { store: this.store, remote: !['127.0.0.1', 'localhost'].includes(resolveComposeHost()) });
    attachDesignReview(app, { remote: !['127.0.0.1', 'localhost'].includes(resolveComposeHost()) });
    // Questions and planning drafts (2.0 rows R02, R03): the same bounds.
    attachResearch(app, { broadcastMessage: (msg) => this.broadcastMessage(msg), remote: !['127.0.0.1', 'localhost'].includes(resolveComposeHost()) });

    // ── Design conversation routes ──────────────────────────────────────────
    // The workspace owns its manager; pending conversations retain their data root.
    let _designSessionManager = null;

    attachDesignRoutes(app, {
      requestDesignReview,
      getSessionManager: () => {
        if (!_designSessionManager) {
          _designSessionManager = new DesignSessionManager(getDataDir());
          this._designSessionManager = _designSessionManager;
        }
        return _designSessionManager;
      },
      getProjectRoot: () => getTargetRoot(),
    });

    // ── Build start/abort routes (sensitive) ───────────────────────────────
    // Use the active store directly. A loopback HTTP request loses the caller's authorization.
    attachBuildWorkReadRoutes(app); // read only
    attachBuildRoutes(app, {
      visionWriter: {
        closeGatesOf,
        findFeatureItem: code => matchFeatureItem(this.store.getState().items || [], code),
        updateItemStatus(id, status) { return this._directUpdateItemStatus(id, status); },
        _directUpdateItemStatus: (id, status) => {
          this.store.updateItem(id, { status });
          this.scheduleBroadcast();
        },
      },
    });
    attachBuildWorkActions(app);

    // ── Feature scaffolding (COMP-PARITY-9, sensitive) ─────────────────────
    // POST /api/features/scaffold — writes feature.json + a ROADMAP row.
    attachFeatureScaffoldRoutes(app, { getProjectRoot: () => getTargetRoot() });

    // ── Usage statistics (COMP-OBS-STATS-1, read-only) ───────────────────
    this.warmUsage = attachUsageRoutes(app).warm;

    // ── Snapshot route (stays inline: uses this._pendingSnapshots + this.clients) ──
    app.get('/api/snapshot', (req, res) => {
      const requestId = `snap-${Date.now()}`;
      const timeout = parseInt(req.query.timeout) || 3000;

      let target = null;
      for (const client of this.clients) {
        // The snapshot is the text on that client's screen: a phone gets a phone's, never the computer's.
        if (fromPhone(req) && !this.phones.has(client)) continue;
        if (client.readyState === 1) { target = client; break; }
      }
      if (!target) {
        return res.status(503).json({ error: 'No connected clients' });
      }

      const timer = setTimeout(() => {
        this._pendingSnapshots.delete(requestId);
        res.status(504).json({ error: 'Snapshot timeout' });
      }, timeout);

      this._pendingSnapshots.set(requestId, { res, timer });

      try {
        target.send(JSON.stringify({ type: 'snapshotRequest', requestId }));
      } catch (err) {
        clearTimeout(timer);
        this._pendingSnapshots.delete(requestId);
        res.status(500).json({ error: err.message });
      }
    });

    // ── Agent spawn routes + lifecycle services ────────────────────────────
    // TODO: Load lifecycle config (silenceKillMs, defaultTimeoutMs, memoryLimitMB,
    // gcIntervalMs, gcMaxAgeMs) from .compose/compose.json and pass to HealthMonitor
    // and WorktreeGC constructors. Defaults work fine for V1.
    const agentRegistry = this._agentRegistry = new AgentRegistry(getDataDir());
    this._healthMonitor = new HealthMonitor({
      broadcastMessage: (msg) => this.broadcastMessage(msg),
    });
    this._worktreeGC = new WorktreeGC({
      projectRoot: getTargetRoot(),
      parDir: path.join(getTargetRoot(), '.compose', 'par'),
    });
    if (startServices) this._worktreeGC.start();
    attachAgentSpawnRoutes(app, {
      projectRoot: getTargetRoot(),
      broadcastMessage: (msg) => this.broadcastMessage(msg),
      requireSensitiveToken,
      registry: agentRegistry,
      sessionManager: this.sessionManager,
      healthMonitor: this._healthMonitor,
      worktreeGC: this._worktreeGC,
    });

    // ── Feature scan routes ────────────────────────────────────────────────
    attachFeatureScanRoutes(app, {
      store: this.store,
      scheduleBroadcast: () => this.scheduleBroadcast(),
    });

    // ── Graph export routes ──────────────────────────────────────────────
    attachGraphExportRoutes(app, { store: this.store, requireSensitiveToken });

    // ── Journal & changelog routes (COMP-COCKPIT-9) ──────────────────────
    attachJournalRoutes(app, {
      projectRoot: () => getTargetRoot(),
      requireSensitiveToken,
    });

    // ── Stratum (conditional) ────────────────────────────────────────────
    const self = this;
    const stratumRouter = express.Router();
    stratumRouter.use('/api/stratum', createStratumRouter());
    attachStratumRoutes(stratumRouter, {
      store: this.store,
      scheduleBroadcast: () => this.scheduleBroadcast(),
      broadcastMessage: (msg) => this.broadcastMessage(msg),
      // Lazily resolved: the poller only exists while stratum is enabled
      // (capabilities can flip at runtime via refreshConfig/switch).
      get sync() { return self._stratumSync; },
    });
    app.use((req, res, next) => {
      if (this._config.capabilities?.stratum) return stratumRouter(req, res, next);
      if (req.path.startsWith('/api/stratum')) return res.status(503).json({ error: 'Stratum not enabled', hint: 'compose init (TS engine; python retired — see python-legacy branch)' });
      return next();
    });
    if (startServices && this._config.capabilities?.stratum) this._ensureStratumSync().start();

    // An approval answered on another page or in a terminal, or that nobody waits for any more, leaves this list too.
    this._watchGates = () => {
      clearInterval(this._gateWatch);
      settleGates();
      this._gateWatch = setInterval(settleGates, SETTLE_GATES_MS);
      this._gateWatch.unref();
    };
    if (startServices) this._watchGates();

    // ── COMP-OBS-BRANCH: CC-session watcher (opt-in) ──────────────────────
    // Default OFF. Enable by setting `capabilities.cc_session_watcher: true` in compose.json
    // or by setting the `CC_SESSION_WATCHER=1` env var. When enabled, Forge reads
    // `~/.claude/projects/**/*.jsonl` and emits BranchLineage + DecisionEvents tied to the
    // current feature via sessions.json's transcriptPath basename.
    this._refreshCCWatcher = () => {
    this._ccWatcher?.stop();
    this._ccWatcher = null;
    const ccWatcherEnabled =
      this._config.capabilities?.cc_session_watcher === true ||
      process.env.CC_SESSION_WATCHER === '1';
    if (ccWatcherEnabled) {
      try {
        const projectsRoot = transcriptsRoot();
        const sessionsFile = this.sessionManager?.sessionsFile || path.join(getDataDir(), 'sessions.json');
        const featureRoot = resolveProjectPath('features');

        const findItemIdByFeatureCode = (fc) => {
          for (const it of this.store.items.values()) {
            if (it.lifecycle?.featureCode === fc) return it.id;
          }
          return null;
        };

        const schemaValidator = new SchemaValidator();
        const postBranchLineage = async (itemId, lineage) => {
          // Validate at the producer boundary — the watcher path bypasses the HTTP
          // route, so we must re-check here to guarantee contract conformance.
          const { valid, errors } = schemaValidator.validate('BranchLineage', lineage);
          if (!valid) {
            throw new Error(`Invalid BranchLineage payload: ${JSON.stringify(errors)}`);
          }
          const item = this.store.items.get(itemId);
          const itemFC = item?.lifecycle?.featureCode;
          if (!itemFC || itemFC !== lineage.feature_code) {
            throw new Error(
              `feature_code mismatch: lineage=${lineage.feature_code} item=${itemFC || '<none>'}`
            );
          }
          this.store.updateLifecycleExt(itemId, 'branch_lineage', lineage);
          this.scheduleBroadcast();
          this.broadcastMessage({ type: 'branchLineageUpdate', itemId, ...lineage });
        };

        this._ccWatcher = new CCSessionWatcher({
          projectsRoot,
          sessionsFile,
          featureRoot,
          findItemIdByFeatureCode,
          postBranchLineage,
          broadcastMessage: (msg) => this.broadcastMessage(msg),
          // COMP-OBS-STATUS: inject emitStatusSnapshot for post-lineage status broadcast
          emitStatusSnapshot,
          getState: () => this.store,
          // COMP-OBS-DRIFT: inject emitDriftAxes for post-lineage drift broadcast
          emitDriftAxes,
          projectRoot: getTargetRoot(),
        });

        // Seed emitted_event_ids from any existing lineage so startup doesn't replay.
        for (const it of this.store.items.values()) {
          const l = it.lifecycle?.lifecycle_ext?.branch_lineage;
          if (l?.feature_code && Array.isArray(l.emitted_event_ids)) {
            this._ccWatcher.seedEmittedEventIds(l.feature_code, l.emitted_event_ids);
          }
        }

        this._ccWatcher.fullScan().catch(err => {
          console.warn('[vision] cc-session-watcher initial scan failed:', err.message);
        });
        this._ccWatcher.start();
        console.log(`[vision] cc-session-watcher enabled (projectsRoot=${projectsRoot})`);
      } catch (err) {
        console.warn('[vision] cc-session-watcher failed to start:', err.message);
      }
    }

    };
    if (startServices) this._refreshCCWatcher();

    // ── Haiku summary broadcast ─────────────────────────────────────────────
    if (this.sessionManager) {
      this.sessionManager.onSummary((summary, _batch, sessionId) => {
        this.broadcastMessage({ type: 'sessionSummary', ...summary, sessionId, timestamp: new Date().toISOString() });
      });
    }

    // ── WebSocket ───────────────────────────────────────────────────────────
    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

    this.wss.on('connection', (ws, req) => {
      this.clients.add(ws);
      if (fromPhone(req)) this.phones.add(ws);
      console.log(`[vision] Client connected (${this.clients.size} total)`);

      try {
        this.getVisionSnapshot(ws);
        ws.send(JSON.stringify({ type: 'settingsState', settings: this.settingsStore.get() }));
      } catch (err) {
        console.error('[vision] Error sending initial state:', err.message);
      }

      ws.on('message', (data) => this.onClientMessage(ws, data));

      ws.on('close', () => {
        this.clients.delete(ws);
        console.log(`[vision] Client disconnected (${this.clients.size} total)`);
      });

      ws.on('error', (err) => {
        console.error('[vision] WebSocket error:', err.message);
        this.clients.delete(ws);
      });
    });

    console.log('Vision server attached (REST + WebSocket at /ws/vision)');
  }

  /** What a page says: the answer to a snapshot request, or that it missed messages and wants the present state. */
  onClientMessage(ws, data) {
    let msg;
    try { msg = JSON.parse(data); } catch { return; } // ignore malformed messages
    if (msg?.type === 'catchUp') { this.getVisionSnapshot(ws); return; }
    if (msg?.type !== 'snapshotResponse' || !msg.requestId) return;
    const pending = this._pendingSnapshots.get(msg.requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this._pendingSnapshots.delete(msg.requestId);
    pending.res.json(msg.snapshot);
  }

  /** Schedule a coalesced broadcast via CoalescingBuffer (16ms interval, latest-wins) */
  scheduleBroadcast() {
    this._coalescingBuffer.put('visionState', this._stampedState());
  }

  /**
   * COMP-UI-GATES-IN-DRAWER-1 fix r2 (H1): every full snapshot names the workspace its records belong to (the same id the
   * gate resolve route checks), so a client never decides a gate from a list it cannot place. Null when unknown.
   */
  _stampedState() {
    let workspaceId = null;
    const root = this._snapshotRoot ?? getTargetRoot();
    try { workspaceId = deriveId({ root }).id; } catch { workspaceId = null; }
    const state = this.store.getState();
    const supersededBy = supersession(state.gates ?? []);
    return { ...state, items: withPlace(root, state.items ?? []), workspaceId, revision: this.store.revision, gates: (state.gates ?? []).map(g => withoutTexts(withStanding(gateReview(this.store, g, root), supersededBy))) };
  }

  /** A message as phones get it: the documents of its gates go through the file check. */
  _forPhone(msg) {
    if (!Array.isArray(msg?.gates)) return msg;
    const root = this._snapshotRoot ?? getTargetRoot();
    return { ...msg, gates: msg.gates.map(g => gateForPhone(root, g)) };
  }

  /** Send a hydrate snapshot to a single newly-connected WebSocket client */
  getVisionSnapshot(ws) {
    try {
      const state = this._stampedState();
      if ('type' in state) {
        throw new Error('store.getState() must not include a `type` field — would collide with hydrate envelope');
      }

      // COMP-OBS-TIMELINE: derive DecisionEvents for the active feature
      // (derive from all features present in state — client filters by featureCode)
      let decisionEventsSnapshot = [];
      try {
        const internalState = this.store;
        // Use internal items Map for deriveDecisionEvents (avoids serialization round-trip)
        const featureCodes = new Set();
        for (const item of (internalState.items?.values?.() || [])) {
          if (item?.lifecycle?.featureCode) featureCodes.add(item.lifecycle.featureCode);
        }
        for (const fc of featureCodes) {
          decisionEventsSnapshot = decisionEventsSnapshot.concat(
            deriveDecisionEvents(internalState, fc)
          );
        }
      } catch (snapshotErr) {
        console.error('[vision] decisionEventsSnapshot derivation error:', snapshotErr.message);
      }

      const snapshot = Object.assign(
        { type: 'hydrate' },
        state,
        {
          stream: { ...this._stream },
          sessions: this.sessionManager?.getRecentSessions?.() || [],
          decisionEventsSnapshot,
        }
      );
      ws.send(JSON.stringify(this.phones.has(ws) ? this._forPhone(snapshot) : snapshot));
    } catch (err) {
      console.error('[vision] Hydrate error:', err.message);
    }
  }

  /** Broadcast full state to all connected clients */
  broadcastState() {
    this.broadcastMessage({ type: 'visionState', ...this._stampedState(), ...this._sessionList() });
  }

  /** The list of sessions for a state message. Without a session manager nothing is said about sessions, which is not "none". */
  _sessionList() {
    return this.sessionManager?.getRecentSessions ? { sessions: this.sessionManager.getRecentSessions() } : {};
  }

  /** Broadcast any message to all connected clients, with its place in the stream (read by src/lib/liveOrder.js) */
  broadcastMessage(message) {
    this._stream.seq++;
    const msg = { ...message, stream: { ...this._stream } };
    const data = JSON.stringify(msg);
    let phoneData = null;
    for (const client of this.clients) {
      if (client.readyState === 1) {
        try {
          if (this.phones.has(client)) phoneData ??= JSON.stringify(this._forPhone(msg));
          client.send(this.phones.has(client) ? phoneData : data);
        } catch (err) {
          console.error('[vision] Broadcast error:', err.message);
        }
      }
    }
  }

  /** The live config object routes and the workspace binding both hold. */
  get config() { return this._config; }

  refreshConfig(config) {
    this._stratumSync?.stop();
    // C4: the incoming config may BE the object we already hold — the workspace
    // binding aliases it, so `switch(root, ctx.binding.config)` hands it straight
    // back. Snapshot first: clearing the holder would otherwise empty the very
    // config being installed, leaving the workspace with no capabilities at all.
    const next = JSON.parse(JSON.stringify(config ?? {}));
    // Existing routes hold this capabilities object; update it in place.
    const capabilities = this._config.capabilities ?? {};
    for (const key of Object.keys(capabilities)) delete capabilities[key];
    Object.assign(capabilities, next.capabilities);
    for (const key of Object.keys(this._config)) delete this._config[key];
    Object.assign(this._config, next, { capabilities });
    if (this.sessionManager) this.sessionManager._featureRoot = resolveProjectPath('features');
    this._refreshCCWatcher?.();
  }

  /** Whether memory holds changes a failed save did not put on disk. Closing this server then would lose them. */
  get hasUnsavedChanges() { return Boolean(this.store?.saveError || this._agentRegistry?.saveError); }

  suspend() {
    this._healthMonitor?.suspend();
    this._coalescingBuffer?.stop();
    this._stratumSync?.stop();
    this._ccWatcher?.stop();
    this._worktreeGC?.stop();
    clearInterval(this._gateWatch);
    for (const client of this.clients) client.close(1000, 'Workspace changed');
    this.clients.clear();
  }

  resume() {
    this._healthMonitor?.resume();
    this._coalescingBuffer?.start();
    if (this._config.capabilities?.stratum) this._ensureStratumSync().start();
    this._ccWatcher?.start();
    this._worktreeGC?.start();
    this._watchGates?.();
  }

  close() {
    this.suspend();
    this._designSessionManager?.destroy();
    this._coalescingBuffer?.stop();
    if (this._stratumSync) this._stratumSync.stop();
    if (this._healthMonitor) this._healthMonitor.destroy();
    if (this._worktreeGC) this._worktreeGC.stop();
    this._agentRegistry?.close();
    for (const client of this.clients) {
      client.close();
    }
    this.clients.clear();
    if (this.wss) this.wss.close();
  }

  /** Resolve a file path to matching tracker items */
  resolveItems(filePath) {
    const rel = filePath.startsWith(getTargetRoot())
      ? relForDisplay(getTargetRoot(), filePath)
      : filePath.replace(/^\.\//, '');
    const matches = [];
    const matchType = new Map();

    for (const item of this.store.items.values()) {
      if (item.files && item.files.length > 0) {
        for (const pattern of item.files) {
          if (pattern.endsWith('/')) {
            if (rel.startsWith(pattern)) { matches.push(item); matchType.set(item.id, 'prefix'); break; }
          } else {
            if (rel === pattern) { matches.push(item); matchType.set(item.id, 'exact'); break; }
          }
        }
      }
      if (rel.startsWith('docs/') && item.slug) {
        const slug = extractSlugFromPath(rel);
        if (slug && slug === item.slug) {
          if (!matches.find(m => m.id === item.id)) {
            matches.push(item);
            matchType.set(item.id, 'slug');
          }
        }
      }
    }

    const specificity = { exact: 0, prefix: 1, slug: 2 };
    matches.sort((a, b) => {
      if (a.status === 'in_progress' && b.status !== 'in_progress') return -1;
      if (b.status === 'in_progress' && a.status !== 'in_progress') return 1;
      const sa = specificity[matchType.get(a.id)] ?? 3;
      const sb = specificity[matchType.get(b.id)] ?? 3;
      if (sa !== sb) return sa - sb;
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    });

    return matches;
  }
}
