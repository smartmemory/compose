import { attachDesktopAccess, refuseFraming } from './desktop-access.js';
import express from 'express';
import cors from 'cors';
import http from 'node:http';
import path from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { WorkspaceRuntime } from './workspace-runtime.js';
import { attachWorkControlRoutes } from './work-control-routes.js';
import { attachWorkspaceRoutes } from './workspace-routes.js';
import { createWorkspaceMiddleware, pairedWorkspace } from './workspace-middleware.js';
import { trackedSignInWarning } from '../lib/tracked-sign-in.js';
import { getTargetRoot, getStartupRoot, getDataDir, ensureDataDir, loadProjectConfig, requireProject, withProjectContext, COMPOSE_HOME } from './project-root.js';
import { resolveStratumEngine } from './stratum-client.js';
import { probeStratumBin, resolveStratumBin } from '../lib/stratum-engine.js';
import { createAuthStore } from './auth-store.js';
import { PAIRING_DAMAGED_TEXT, PairingStateError } from './auth-state-file.js';
import { createAuthGate, wsUpgradeAccess } from './auth-middleware.js';
import { trackSocket } from './auth-channels.js';
import { attachAuthRoutes } from './auth-routes.js';
import { configureAuthStore, requireSensitiveToken } from './security.js';
import { createWriteAuthority, keepDigest } from './write-authority.js';
import { resolveComposeHost, attachAgentProxy, hostPort, isRemoteHost, remoteRefusal } from './remote-utils.js';
import { attachOpsStatusRoutes } from './ops-status-routes.js';
import { attachFleetRoutes } from './fleet-routes.js';
import { attachNotifyStateRoutes } from './notify-state-routes.js';
import { attachProcessRoutes } from './process-routes.js';
import { attachUnitIndexRoutes } from './unit-index-routes.js';
import { attachUnitRecordRoutes } from './unit-record-routes.js';
import { attachReviewEvidenceRoutes } from './review-evidence-routes.js';
import { attachLaunchScopeRoutes } from './launch-scope-routes.js';
import { attachRibbonRoutes } from './ribbon-routes.js';
import { attachEffortsRoutes, verifyDecisionTask } from './efforts-routes.js';
import { attachInitiativePathsRoutes } from './initiative-paths-routes.js';
import { attachDecisionsRoutes } from './decisions-routes.js';
import { attachStratumUiRoutes, stratumUiAvailable } from './stratum-ui-routes.js';
import { attachStratumSpecRoutes } from './stratum-spec-routes.js';
import { attachCadenceUiRoutes } from './cadence-ui-routes.js';
import { attachWikiRoutes } from './wiki-routes.js';
import { attachRoadmapChanges } from './roadmap-changes.js';
import { attachRoadmapLinkRemove } from './roadmap-link-remove.js';
import { attachLessonEvidence } from './lesson-evidence.js';
import { attachProductObservation } from './product-observation.js';
import { attachReleaseRecord, healthIdentity, noteServed } from './release-record.js';
import { attachModelComparisons } from './model-comparisons.js';
import { attachLocalReader } from './roadmap-reader.js';
import { attachRoadmapMapRoutes } from './roadmap-map-routes.js';
import { loopbackGuard, guardUpgrade } from './loopback-guard.js';
import { attachRecordsMirrorDrain } from './records-mirror-drain.js';
import { VISION_STATE_UNREADABLE_EXIT } from '../lib/vision-state-guard.js';
import { hasOpsSetup } from '../lib/ops-setup.js';
import { buildsShareTheServer, endAgents } from '../lib/program-end.js';
import { attachPageFiles } from './page-files.js';
import { announcePorts } from '../lib/own-ports.js';

// Re-export for Boundary Map (S02) and tests
export { resolveComposeHost, attachAgentProxy };

// ---------------------------------------------------------------------------
// Remote mode detection — synchronous, before any app setup.
// Exits early if non-localhost bind without COMPOSE_REMOTE_AUTH=enabled.
// ---------------------------------------------------------------------------

const _host = resolveComposeHost();
const remoteMode = isRemoteHost(_host);

const refusal = remoteRefusal(_host);
if (refusal) {
  console.error(`[compose] ${refusal}`);
  process.exit(1);
}

// Load project config and verify stratum capability matches reality.
// The probe targets the TS engine binary (COMP-STRATUM-TS).
const projectConfig = loadProjectConfig();
if (projectConfig.capabilities.stratum) {
  let stratumEngine;
  let stratumBin;
  try {
    stratumEngine = resolveStratumEngine();
    stratumBin = resolveStratumBin('cli', getTargetRoot());
  } catch (err) {
    console.error(`[compose] ${err.message}`);
    process.exit(1);
  }
  // C1: existence alone is not enough — a bare `stratum` on $PATH can EXIST yet
  // not speak the query contract (miniconda's CLI answers "Unknown command" and
  // even exits 0), which used to half-enable the adapter with every call broken.
  // The probe now verifies the binary actually returns the flows projection.
  const probe = probeStratumBin(stratumBin);
  if (!probe.ok) {
    console.error(`[compose] stratum ${stratumEngine} binary is unusable but capabilities.stratum=true: ${probe.reason}`);
    console.error('[compose] Install @smartmemory/stratum or set COMPOSE_STRATUM_TS_CLI_BIN to the live query/gate CLI; COMPOSE_STRATUM_TS_MCP_BIN selects the model catalog installation');
    projectConfig.capabilities.stratum = false;
  }
}

// Handle unexpected errors — fatal startup errors exit (supervisor retries),
// runtime errors keep the process alive to preserve PTY sessions.
//
// stdio death is fatal by design: when the parent process dies, stdout/stderr
// become dead sockets and every console.* write throws EPIPE. Logging from the
// uncaughtException handler then throws again, which re-enters the handler via
// the stream's error emission — an infinite setImmediate loop pinning a core
// (observed 2026-09-01: 2 days at 100% CPU as an orphan). So: stream errors on
// stdio exit immediately, and every log in an error/signal path is guarded.
const isDeadStdio = (err) =>
  err && (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED' || err.code === 'ERR_STREAM_WRITE_AFTER_END');
const safeLog = (...args) => {
  try {
    console.error(...args);
  } catch {
    leave(); // stdio is gone — parent died, nothing left to serve logs to
  }
};
// The end of the server is no wish to stop its builds: their agents end, their runs stay open and go on after the next start.
buildsShareTheServer();
let leaving = false;
function leave() {
  if (leaving) return;
  leaving = true;
  try { workspaces.keepSessions(); } catch (err) { safeLog('[compose] The open agent sessions were not saved:', err.message); }
  endAgents().finally(() => process.exit(0)).catch(() => {});
}
for (const out of [process.stdout, process.stderr]) out.on('error', (err) => { if (isDeadStdio(err)) leave(); });
let serverListening = false;
process.on('uncaughtException', (err) => {
  if (isDeadStdio(err)) return leave();
  if (!serverListening && err.code === 'EADDRINUSE') {
    safeLog(`[compose] Port in use, exiting for supervisor retry: ${err.message}`);
    process.exit(1);
  }
  safeLog('[compose] Uncaught exception (process kept alive):', err.message);
  safeLog(err.stack);
});
process.on('unhandledRejection', (reason) => {
  safeLog('[compose] Unhandled rejection (process kept alive):', reason);
});
// Ctrl+C and a closed window reach this process from the terminal, SIGTERM comes from the supervisor.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {
  if (!leaving) safeLog(`[compose] ${signal} received, shutting down gracefully`);
  leave();
});

const PORT = process.env.PORT || 4001;
const app = express();

// ---------------------------------------------------------------------------
// Host guard (local mode ONLY): the first middleware, before anything can answer.
// COMP-LOOPBACK-HOST-GUARD-1: local mode answers only a loopback Host/Origin (DNS rebinding makes a hostile page same-origin, so CORS
// alone cannot stop it). Remote mode is reached by a non-loopback Host on purpose and the auth gate below covers it.
// ---------------------------------------------------------------------------
if (!remoteMode) app.use(loopbackGuard());
refuseFraming(app);

// ---------------------------------------------------------------------------
// Auth store — created early so the gate can be mounted before route handlers.
// Created in BOTH modes (pairing setup on localhost is a supported flow).
// ensureDataDir() called here so getDataDir() is stable for the store.
// Without a store remote mode answers nothing but the reason. Local mode goes on without pairing.
// ---------------------------------------------------------------------------
ensureDataDir();
const pairedRoot = realpathSync(getStartupRoot());
let _authStore = null;
try {
  _authStore = createAuthStore(getDataDir());
} catch (error) {
  const damaged = error instanceof PairingStateError;
  const text = damaged ? PAIRING_DAMAGED_TEXT
    : 'Phone access is off because Compose cannot keep its private files safe on the computer. Check the rights of the project data folder there, then restart Compose.';
  console.warn('[compose] WARNING ' + (damaged ? error.detail + ' ' : '') + text);
  app.use(remoteMode ? '/' : '/api/auth', (req, res) => {
    if (remoteMode && !req.path.startsWith('/api/')) return res.status(503).type('text').send(text);
    return res.status(503).json({ error: text, code: damaged ? error.code : 'PairingUnavailable' });
  });
}
configureAuthStore(_authStore);

const trackedSignIn = trackedSignInWarning(getTargetRoot(), getDataDir());
if (trackedSignIn) console.warn(trackedSignIn);

app.use(cors({ origin: /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/ }));
// Remote mode exposes only the existing unavailability response.
if (remoteMode) await attachCadenceUiRoutes(app, { remote: true });
// Maps, workflow saves with recovery copies and Build all confirmations with
// one revision per item. Other routes keep the default JSON limit.
app.use(['/api/export', '/api/projects', '/api/pipeline/save', '/api/build/start', '/api/design-review'], express.json({ limit: '2mb', verify: keepDigest }));
// COMPOSE-STRAT-TAB-1: /api/stratum-ui/* reads its own request bodies, all but the saved flows.
const readJson = express.json({ verify: keepDigest });
app.use((req, res, next) => (/^\/api\/stratum-ui\/(?!specs(\/|$))/i.test(req.path) ? next() : readJson(req, res, next)));

// ---------------------------------------------------------------------------
// Auth gate (remote mode ONLY) — mounted AFTER express.json(), BEFORE all
// route handlers. When off: this block does not execute — zero behavior change.
// ---------------------------------------------------------------------------
if (remoteMode && _authStore) {
  const gate = createAuthGate({
    store: _authStore,
    allowlist: [
      '/m',                        // PWA shell + pair page and all sub-paths
      '/assets/',                  // static assets
      '/manifest.webmanifest',
      '/m-sw.js',
      '/api/health',               // health check (read-only, no secrets)
      '/api/auth/pair/complete',   // pairing bootstrap (code is the auth)
      '/api/auth/refresh',         // token refresh (refresh token is the auth)
    ],
    // Query-token (?token=) accepted ONLY on these exact stream paths —
    // EventSource cannot send headers. Everything else is header-auth.
    streamPaths: [
      '/api/agent/proxy/stream',
      '/api/design/stream',
    ],
  });
  app.use((req, res, next) => {
    if (process.env.COMPOSE_PACKAGED_UI === '1' && ['GET', 'HEAD'].includes(req.method) &&
        ['/', '/index.html', '/overview'].includes(req.path)) return next();
    return gate(req, res, next);
  });
}

// ---------------------------------------------------------------------------
// Auth routes (BOTH modes) — pairing setup on localhost (ahead of enabling
// remote) is a supported flow. broadcast is a late-bound closure: visionServer
// is declared below; by the time any pairing request arrives the server is
// listening and visionServer is fully initialized.
// ---------------------------------------------------------------------------
if (_authStore) attachAuthRoutes(app, {
  store: _authStore,
  pairingProjectActive: () => {
    try { return realpathSync(getTargetRoot()) === pairedRoot; }
    catch { return false; }
  },
  // Configured public host (compose remote pair --public-host=...) so the
  // cockpit modal can compose the real pair URL. Read per-request: the CLI
  // may persist it while the server is running.
  getPublicHost: () => {
    try {
      const cfg = JSON.parse(readFileSync(path.join(getDataDir(), '..', 'compose.json'), 'utf-8'));
      return cfg?.remote?.public_host || null;
    } catch { return null; }
  },
  broadcast: (msg) => {
    if (typeof workspaces?.active?.visionServer?.broadcastMessage === 'function') {
      activeVision().broadcastMessage(msg);
    }
  },
  requireSensitive: requireSensitiveToken,
});

// ---------------------------------------------------------------------------
// Each workspace installs its agent proxy after workspace resolution. The
// proxy stamps the selected root and sensitive token for the SDK process.
// ---------------------------------------------------------------------------
// Keep device enrollment and credential administration on their own explicit guards.
if (!['off', 'false', '0', 'no'].includes(process.env.COMPOSE_LOCAL_DESKTOP?.trim().toLowerCase())) {
  attachDesktopAccess(app, { remote: remoteMode, packaged: process.env.COMPOSE_PACKAGED_UI === '1' });
}
// Being on this computer is no sign of the person: a build is there too. After this line every write has shown who asks.
const resolveKnownWorkspace = (id) => workspaces.resolveKnownWorkspace(id);
if (!remoteMode) app.use(createWriteAuthority({ resolveKnownWorkspace }));
await attachStratumUiRoutes(app, { remote: remoteMode, resolveKnownWorkspace });
const _agentPort = parseInt(process.env.AGENT_PORT || '4002', 10);

app.use(createWorkspaceMiddleware({ pairedRoot, resolveKnownWorkspace }));
// The fleet-wide board is read-only. Launch readiness also needs the selected project.
if (!remoteMode) await attachCadenceUiRoutes(app);
attachWorkspaceRoutes(app, { serves: (id) => Boolean(resolveKnownWorkspace(id)) });
// COMP-SUBAPP-STRAT-AUTHOR-1: the flow builder's Save / Open writes the request's workspace, so it sits after resolution.
if (stratumUiAvailable()) attachStratumSpecRoutes(app, { remote: remoteMode });

// `remote` lets clients (desktop cockpit served through a tunnel) detect
// remote mode at boot and switch their WS/SSE URLs to token-carrying form.
app.get('/api/health', (_req, res) => res.json({ ok: true, remote: remoteMode, ...healthIdentity(remoteMode) }));
app.get('/api/status', (_req, res) => res.json({ session: 2, phase: '0.4-brainstorm', upSince: new Date().toISOString() }));

// Project info + switching
app.get('/api/project', (_req, res) => {
  const root = getTargetRoot();
  res.json({
    targetRoot: root,
    name: path.basename(root),
    dataDir: getDataDir(),
  });
});

const server = http.createServer(app);
const workspaces = new WorkspaceRuntime(server, { agentPort: _agentPort });
try { workspaces.switch(getTargetRoot(), projectConfig); }
catch (err) {
  console.error(`[compose] Workspace startup failed: ${err.message}`);
  process.exit(err.code === 'VisionStateUnreadable' ? VISION_STATE_UNREADABLE_EXIT : 1);
}

// Accessors always select the current context; old requests retain their own router.
const activeVision = () => workspaces.active.visionServer;
app.post('/api/project/switch', (req, res) => {
  let { path: projectPath } = req.body || {};
  if (req.body?.workspaceId !== undefined) {
    if (remoteMode || projectPath !== undefined || typeof req.body.workspaceId !== 'string')
      return res.status(400).json({ error: 'Choose one open workspace.' });
    const target = workspaces.comparisonBindings().find(w => w.id === req.body.workspaceId);
    if (!target) return res.status(409).json({ error: 'Workspace unavailable. Reopen the project and refresh Portfolio.' });
    projectPath = target.root;
  }
  if (typeof projectPath !== 'string' || !projectPath) return res.status(400).json({ error: 'path is required' });
  try {
    requireProject(projectPath);
    const same = workspaces.sameIdAs(projectPath);
    if (same) return res.status(409).json({ error: same.message, code: same.code });
    const { binding } = workspaces.switch(projectPath);
    res.json({ ok: true, targetRoot: binding.targetRoot, name: path.basename(binding.targetRoot) });
  } catch (err) {
    res.status(400).json({ error: err.message, ...(err.code === 'NotAProject' && { code: err.code }) });
  }
});
app.use((req, res, next) => workspaces.handle(req, res, next));

// ---------------------------------------------------------------------------
// Static serving + SPA fallback (BOTH modes — additive)
// Mounted AFTER all API routes so /api/* is never shadowed.
// In dev Vite (5195) serves the SPA; in remote mode the built dist/ is used.
// ---------------------------------------------------------------------------
// COMPOSE-OPS-TAB-1: read-only Ops status pages (absent when the dir is absent).
attachOpsStatusRoutes(app, { remote: remoteMode });
// COMP-COCKPIT-12: GET /api/fleet (read-only Fleet view; behind the remote auth gate, loopback otherwise).
attachFleetRoutes(app, { verifyTask: verifyDecisionTask, notifyStore: attachNotifyStateRoutes(app) }); // NOTIFY-ACTIONS-1: /api/notify/state, its list on /api/fleet, POST /api/fleet/owner-answer
// COMP-COCKPIT-13: GET /api/process (read-only Process view data; loopback only, absent in remote mode).
attachProcessRoutes(app, { remote: remoteMode });
// COMP-COCKPIT-UNIT-INDEX-1: GET /api/units/index (one per-unit index of the stamp files; loopback only, absent in remote mode).
attachWorkControlRoutes(app, {
  remote: remoteMode, intervalMs: process.env.COMPOSE_WORK_MONITOR === 'enabled' ? 30000 : 0,
});
// COMP-ROOM-REVIEW: GET /api/review-evidence (+ /compare), what is under review and what landed (loopback only, absent in remote mode).
attachReviewEvidenceRoutes(app, { remote: remoteMode });
attachReleaseRecord(app, { remote: remoteMode });
attachUnitIndexRoutes(app, { remote: remoteMode });
// COMP-UNIT-RECORD-PANEL-1: GET /api/units/:id/record and /api/units/:id/file (one unit's record in place; loopback only, absent in remote mode).
attachUnitRecordRoutes(app, { remote: remoteMode });
// COMP-LAUNCH-SCOPE-1: GET /api/launch/list|plan, POST /api/launch (runs the ops launcher; loopback + sensitive token, absent in remote mode).
attachLaunchScopeRoutes(app, { remote: remoteMode });
// COMP-COCKPIT-RIBBON-FEED-1: GET /api/ribbon (one feed for the Day ribbon; loopback only, absent in remote mode).
attachRibbonRoutes(app, { remote: remoteMode });
// COMP-EFFORTS-MODEL-1: GET /api/efforts (+ /cite), what is being worked on, by name (loopback only, absent in remote mode).
attachEffortsRoutes(app, { remote: remoteMode });
attachInitiativePathsRoutes(app, { remote: remoteMode });
// COMP-COCKPIT-DECISIONS-1: GET /api/decisions (the Decisions pane in Projects › Review; loopback only, absent in remote mode).
attachDecisionsRoutes(app, { remote: remoteMode, deps: { storeFor: root => workspaces.get(root)?.store } });
// COMPOSE-WIKI-TAB-1: /api/wiki/* proxies the wiki DataClient's calls (wiki-eng only; absent in remote mode).
attachWikiRoutes(app, { remote: remoteMode });
// COMP-ROADMAP-SCREEN-TWO-WAYS-1: GET /api/roadmap/map (+ /ideas), the roadmap records a level and a page at a time (loopback only).
attachRoadmapMapRoutes(app, { remote: remoteMode, getRoot: getTargetRoot });
if (!remoteMode) {
  attachLocalReader(app, workspaces);
  attachLessonEvidence(app);
  attachProductObservation(app);
  attachModelComparisons(app);
  attachRoadmapChanges(app);
  attachRoadmapLinkRemove(app);
}
// COMP-RECORDS-SM-DRAIN-1: this process holds the SmartMemory key, so it sends the records mirror queue (startup root and
// COMPOSE_RECORDS_ROOT; each only while its own block has the mirror on). GET /api/records/mirror/status (loopback only).
attachRecordsMirrorDrain(app, { remote: remoteMode, startupRoot: getStartupRoot() });

// Source checkouts keep Vite/HMR on :5195. Published installs have no Vite or
// src/ by design, so compose start serves the prebuilt desktop shell on :4001.
attachPageFiles(app, { distDir: path.join(COMPOSE_HOME, 'dist'), packaged: process.env.COMPOSE_PACKAGED_UI === '1' });

// Manual WebSocket upgrade routing — avoids the ws library bug where multiple
// WebSocketServers on the same HTTP server write 400 on each other's connections
server.on('upgrade', (req, socket, head) => {
  if (!remoteMode && !guardUpgrade(req, socket)) return;
  // S02: remote-mode WS auth — check ?token= (sensitive or JWT) before upgrade
  // Token value is never logged.
  const access = remoteMode && _authStore ? wsUpgradeAccess(_authStore, req) : { ok: !remoteMode, deviceId: null };
  if (!access.ok) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  let workspaceId = req.headers['x-compose-workspace-id'] || url.searchParams.get('workspaceId');
  if (access.deviceId) {
    const own = pairedWorkspace(pairedRoot, workspaceId, resolveKnownWorkspace);
    if (!own) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    workspaceId = own.id;
  }
  let context = workspaces.active;
  if (workspaceId) {
    try { context = workspaces.keepProject(workspaceId); } catch (err) {
      console.error('[compose] live channel not opened:', err.message);
      context = null;
    }
    if (!context) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    socket.once('close', () => setImmediate(() => workspaces.rest(context))); // after the page left the list of clients
  }
  const { fileWatcher, visionServer } = context;
  const wss = url.pathname === '/ws/files' ? fileWatcher.wss
    : url.pathname === '/ws/vision' ? visionServer.wss : null;
  if (!wss) { socket.destroy(); return; }
  trackSocket(_authStore, access.deviceId, socket); // a revoke closes it, not only the next one
  withProjectContext(context.binding, () => {
    wss.handleUpgrade(req, socket, head, (ws) => { ws.ownProject = Boolean(workspaceId); wss.emit('connection', ws, req); });
  });
});

server.listen(PORT, _host, () => {
  serverListening = true;
  announcePorts();
  noteServed(getTargetRoot());
  // No stdin listener: background jobs must never take input from the shell.
  if (_authStore && process.argv.includes('--pair-browser') && !remoteMode && process.env.COMPOSE_PACKAGED_UI === '1' &&
      process.stdout.isTTY) {
    const { code } = _authStore.createPairingCode();
    process.stdout.write('[compose] Private browser pairing code (5 minutes, one use): ' + code + '\n');
  }
  if (hasOpsSetup()) {
    workspaces.active?.visionServer?.warmUsage?.(); // not awaited: the ~29 s first hourly read fills while the server is already answering
    app.locals.warmRibbon?.(); // not awaited: the ribbon's slow first read fills while the server is already answering
  } else {
    console.log('[compose] Optional operations panels have no sources on this machine and stay empty.');
  }
  console.log(`Compose server running on http://${hostPort(_host, PORT)}`);
  console.log(`File watcher WebSocket: ws://${hostPort(_host, PORT)}/ws/files`);
  console.log(`Vision WebSocket: ws://${hostPort(_host, PORT)}/ws/vision`);
  if (remoteMode) {
    console.log('[compose] WARNING: bound to ' + _host + ' — accessible from local network and beyond');
    console.log('[compose] Auth gate active: protected requests require authorization, including localhost.');
    console.log('[compose] Run `compose remote pair --public-host=<URL>` from the cockpit terminal to add a device.');
  }
});
