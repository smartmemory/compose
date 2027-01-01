/** A workspace owns its stores, routes and background services for its lifetime.
 * Requests and async work keep their binding even when the UI switches projects.
 */
import express from 'express';
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { hasPersistedWork } from './workspace-activity.js';
import { hasDesignWork, closeDesignStratum } from './design-routes.js';
import { FileWatcherServer } from './file-watcher.js';
import { VisionStore } from './vision-store.js';
import { VisionServer } from './vision-server.js';
import { SessionManager } from './session-manager.js';
import { attachGraphLayoutRoutes } from './graph-layout-routes.js';
import { attachAgentProxy } from './remote-utils.js';
import { followRecords, followRoadmap, recordStamps, scanFeatures, seedFeatures, scanSubPackages, seedSubPackages } from './feature-scan.js';
import { getTargetRoot, prepareProject, withProjectContext, resolveProjectPath, switchProject } from './project-root.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { probeStratumBin, resolveStratumBin } from '../lib/stratum-engine.js';
import { otherRecords, shownBeside } from '../lib/build-record.js';
import { buildStateView } from '../lib/build-stop.js';
import { withBuildFacts } from '../lib/build-facts.js';
import { clearUnfinished } from './unfinished-files.js';
import { withPlace } from '../lib/item-place.js';
import { resolveRoadmapPath } from '../lib/project-paths.js';

/** Methods that must not initialize a workspace for writing. */
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Which two, in words: the folder and the one it sits in, never the whole path. */
const placeOf = (root) => root.split(path.sep).filter(Boolean).slice(-2).join('/');
function sameIdError(id, roots) {
  const err = new Error(`two projects are both called "${id}" (${roots.map(placeOf).join(' and ')}). Give one its own workspaceId in its Compose settings, then open it again`);
  return Object.assign(err, { code: 'WorkspaceIdCollision', id, roots });
}

export class WorkspaceRuntime {
  constructor(httpServer, { agentPort = 4002, maxWorkspaces = 8 } = {}) {
    this.server = httpServer;
    this.agentPort = agentPort;
    if (!Number.isInteger(maxWorkspaces) || maxWorkspaces < 1) throw new Error("maxWorkspaces must be a positive integer");
    this.maxWorkspaces = maxWorkspaces;
    this.contexts = new Map();
    // COMP-WORKSPACE-ID-BINDING-1: canonical path -> root, for every root this server was started with or switched to. An
    // HTTP workspace id resolves against this and nothing else. It outlives eviction; contexts are only a cache.
    this.bound = new Map();
    this.active = null;
    // What every router of this server knows, as `app.locals`. The routers have none of their own, so without this a start never
    // heard the word of another open project (C9-G04-2). attachLocalReader puts its own, wider finder in.
    this.locals = { resolveWorkspace: (id) => this.comparisonBindings().find((item) => item.id === id) };
    // store -> the record folders its items were made from. An item somebody removed is not made again from a known folder.
    this.known = new WeakMap();
    this.away = new WeakMap(); // store -> the ids of its items that were not in this checkout at the last look
    // Monotonic stamp for LRU ordering; Date.now() ties within a millisecond.
    this._tick = 0;
  }

  /** Record a workspace as most-recently-used. */
  touch(context) { if (context) context.usedAt = ++this._tick; return context; }

  /**
   * Whether a retained workspace still has work that eviction would destroy.
   * The active workspace is never evictable. Everything else is judged on
   * signals the runtime can see: live vision/file sockets, an open session, a
   * running build (`active-build.json`), running spawned agents
   * (`agents.json`) and changes a failed save left only in memory. `isBusy` lets the host add its own signal.
   */
  busy(context) {
    if (context === this.active) return true;
    if (context.visionServer?.clients?.size) return true;
    if (context.fileWatcher?.clients?.size) return true;
    if (context.sessionManager?.hasOpenSessions ?? context.sessionManager?.currentSession) return true;
    if (context.requests || context.binding.activeWork) return true;
    if (context.visionServer?._healthMonitor?.hasActiveProcesses) return true;
    if (hasDesignWork(context.binding.targetRoot)) return true;
    if (hasPersistedWork(context.binding.dataDir)) return true;
    // COMP-VISION-PERSIST-1: this is the only copy of those changes until a retry saves them.
    if (context.visionServer?.hasUnsavedChanges) return true;
    return Boolean(this.isBusy?.(context));
  }

  /**
   * Close the least-recently-used idle workspace to make room for another.
   * Retention is an LRU cache, not a hard wall: refusing at the cap stranded
   * users behind "restart to release retained sessions" while every retained
   * workspace sat idle. The cap still refuses when nothing is evictable.
   * @returns {boolean} whether a workspace was evicted
   */
  evictIdle() {
    let victimKey = null; let victim = null;
    for (const [key, context] of this.contexts) {
      if (this.busy(context)) continue;
      if (!victim || (context.usedAt ?? 0) < (victim.usedAt ?? 0)) { victimKey = key; victim = context; }
    }
    if (!victim) return false;
    victim.fileWatcher.close();
    victim.visionServer.close();
    void closeDesignStratum(victim.binding.targetRoot);
    this.contexts.delete(victimKey);
    console.error(`[workspace] Evicted idle workspace ${victim.binding.targetRoot} (cap ${this.maxWorkspaces})`);
    return true;
  }

  /**
   * Context-map key. The agent server (`createAgentApp`) realpaths its target
   * root, so keying on `path.resolve` alone made `/var/...` and
   * `/private/var/...` two entries for ONE directory — the two capacity counts
   * then disagreed. Both sides now key on the real path.
   */
  key(root) {
    const resolved = path.resolve(root);
    try { return realpathSync(resolved); } catch { return resolved; }
  }

  /** The retained context for a root, keyed on its real path. */
  get(root) { return this.contexts.get(this.key(root)); }

  /** Let HTTP requests address this root by its workspace id. Only startup and an explicit switch call it. */
  bind(root) { this.bound.set(this.key(root), path.resolve(root)); }

  /** Whether a root is bound and its path still leads to the directory that was bound (a re-pointed link is not). */
  isBound(root) { return this.bound.has(this.key(root)); }

  /** Seed the stores from the workspace's feature files. Writes vision-state.json; if that fails the seeded state stays in memory, unsaved. */
  seed(store) {
    const stamps = recordStamps(), features = scanFeatures(), said = new Map(features.map((feature) => [feature.name, feature.canonicalStatus]));
    store.derived(() => {
      seedFeatures(features, store);
      seedSubPackages(scanSubPackages(), store);
      followRoadmap(store, { all: true });
    });
    this.known.set(store, new Map([...stamps].map(([name, stamp]) => [name, { stamp, status: said.get(name) }])));
  }

  /**
   * Make an item of every record that came in since the last look, whoever wrote it: a promoted idea, a command, a hand (C6-D-5).
   * A change to a record’s text or priority does not reset a live status or links. A record that cannot be read yet is looked at again next time.
   */
  takeInRecords({ store, visionServer }) {
    const known = this.known.get(store);
    if (!known) return; // opened for a read: nothing may be written
    try {
      if (followRoadmap(store)) visionServer.scheduleBroadcast();
      // Items that went out of this checkout, or came back: nothing of them is stored, so open pages are told (C9-G12-6).
      const away = withPlace(getTargetRoot(), [...store.items.values()]).filter((item) => item.notHere).map((item) => item.id).join();
      if (away !== (this.away.get(store) ?? '')) { this.away.set(store, away); visionServer.scheduleBroadcast(); }
      const stamps = recordStamps(), moved = new Set([...stamps.keys()].filter((name) => known.get(name)?.stamp !== stamps.get(name)));
      if (!moved.size) return;
      const all = scanFeatures(undefined, moved).filter((feature) => !feature.featureJsonUnreadable);
      const read = all.filter(({ name }) => !known.has(name));
      const followed = followRecords(all.filter(({ name }) => known.has(name)), store, known);
      // An item that names the feature but was not started yet gets its lifecycle from whoever made it.
      const unbound = ({ name }) => !store.getItemByFeatureCode(name) && [...store.items.values()].some((item) => item.featureCode === name);
      store.derived(() => seedFeatures(read.filter((feature) => !unbound(feature)), store));
      for (const { name, canonicalStatus } of all) known.set(name, { stamp: stamps.get(name), status: canonicalStatus });
      if (followed || read.length) visionServer.scheduleBroadcast();
    } catch (err) { console.error('[compose] A new record was not taken in:', err.message); }
  }

  /**
   * Turn a context opened for a read into a full one, before its first write or before it becomes active. Throws when the
   * saved state cannot be read: nothing is seeded or saved, and the context stays read-only with its state, so a retry works.
   */
  makeWritable(context) {
    if (!context.readOnly) return;
    prepareProject(context.binding.targetRoot);
    withProjectContext(context.binding, () => {
      context.store.readOnly = false;
      try {
        context.store.reloadFrom(context.binding.dataDir);
        this.seed(context.store);
      } catch (err) { context.store.readOnly = true; throw err; }
      // Opened for a read some time ago: other writers may have registered agents since.
      context.visionServer._agentRegistry.reload();
      context.sessionManager.takeUpOpenSessions();
    });
    context.readOnly = false;
  }

  /**
   * Open (or refresh) a workspace. `readOnly` serves a read of a workspace that is not loaded: routes and in-memory stores
   * only, with no directory creation, migration write-back, feature seeding or background service.
   */
  prepare(root, config, { readOnly = false } = {}) {
    const existing = this.get(root);
    // Validate the destination before evicting any retained state.
    // The binding holds the real path, as the context key does: a link re-pointed later must not carry saves into its new target.
    const binding = prepareProject(this.key(root), { create: !readOnly });
    if (!existing && this.contexts.size >= this.maxWorkspaces && !this.evictIdle()) {
      throw Object.assign(new Error(`Workspace capacity reached (${this.maxWorkspaces}); every retained workspace is busy (open sockets, a live session, a running build or agent, unsaved changes)`), { code: 'WorkspaceCapacityExceeded' });
    }
    if (config) binding.config = config;
    else if (binding.config.capabilities?.stratum) {
      const probe = probeStratumBin(resolveStratumBin('cli', binding.targetRoot));
      if (!probe.ok) binding.config.capabilities.stratum = false;
    }
    if (!readOnly && (!existing || existing.readOnly)) withProjectContext(binding, () => clearUnfinished(binding.targetRoot));
    if (existing) {
      if (!readOnly) this.makeWritable(existing);
      withProjectContext(existing.binding, () => existing.visionServer.refreshConfig(binding.config));
      // One holder, two references: the binding and the vision server must not
      // drift apart, or a request resolved through the binding reads a config
      // the routes no longer use.
      existing.binding.config = existing.visionServer.config;
      return this.touch(existing);
    }
    return withProjectContext(binding, () => {
      const router = Object.assign(express.Router(), { locals: this.locals });
      const fileWatcher = new FileWatcherServer({ projectRoot: binding.targetRoot });
      const store = new VisionStore(binding.dataDir, { readOnly });
      // Opening on an empty store would show a workspace with nothing in it, and seeding would save that over the file.
      if (store.loadError) throw store.loadError;
      const sessionManager = new SessionManager({
        projectRoot: binding.targetRoot,
        sessionsFile: path.join(binding.dataDir, 'sessions.json'),
        featureRoot: resolveProjectPath('features'),
        getFeaturePhase: (code) => store.getItemByFeatureCode(code)?.lifecycle?.currentPhase || null,
      });
      if (!readOnly) sessionManager.takeUpOpenSessions();
      const visionServer = new VisionServer(store, sessionManager, { config: binding.config });
      const context = { binding, router, fileWatcher, store, sessionManager, visionServer, readOnly };
      try {
        attachGraphLayoutRoutes(router, { getGraph: () => store.getState() });
        attachAgentProxy(router, { agentPort: this.agentPort });
        fileWatcher.attach(this.server, router, { watch: !readOnly });
        visionServer.attach(this.server, router, { startServices: !readOnly });
        if (!readOnly) this.seed(store);
        fileWatcher.onFeatureChanged = () => {
          try { this.seed(store); visionServer.scheduleBroadcast(); }
          catch (err) { console.error('[compose] Feature reseed error:', err.message); }
        };
        fileWatcher.onRecordChanged = () => this.takeInRecords(context);
        // A pending gate says whether its document changed since it was opened, so open pages get the gates again (A08-Nc).
        fileWatcher.onDocChanged = (file) => {
          // The roadmap text can hold the status words: an edit of it is an edit of the records.
          if (file === resolveRoadmapPath(binding.targetRoot)) this.takeInRecords(context);
          const about = (g) => g.status === 'pending' && g.artifact && path.resolve(binding.targetRoot, g.artifact) === file;
          if ([...store.gates.values()].some(about)) visionServer.scheduleBroadcast();
        };
        fileWatcher.onBuildStateChanged = (state) => {
          if (state) visionServer.broadcastMessage({ type: 'buildState', ...withBuildFacts(buildStateView(state, binding.dataDir)) });
        };
        // The builds beside the latest one, all of them each time: one that ended or came back to the first place is then gone.
        fileWatcher.onOtherBuildsChanged = () => {
          const builds = otherRecords(binding.dataDir).map((record) => buildStateView(record, binding.dataDir)).filter(shownBeside);
          visionServer.broadcastMessage({ type: 'otherBuilds', builds: builds.map(withBuildFacts) });
        };
        fileWatcher.onSpecChanged = fileWatcher.onIdeaboxChanged = (msg) => visionServer.broadcastMessage(msg);
        return context;
      } catch (err) {
        fileWatcher.close();
        visionServer.close();
        throw err;
      }
    });
  }

  switch(root, config) {
    // Preparation may fail. Never mutate the current root/services until it succeeds.
    const next = this.prepare(root, config);
    if (next === this.active) {
      // C8: switching to the workspace already active is a config refresh, not
      // a workspace change. suspend() closes every vision WebSocket with 1000,
      // so the old suspend/resume pair dropped the whole cockpit on a no-op
      // switch. prepare() has already refreshed the config in place; restart
      // only the OS watchers (paths may have moved) and re-arm the background
      // services that a config refresh stopped. Neither closes a socket.
      withProjectContext(next.binding, () => {
        // The document sockets stay open, so an update still waiting is sent, not dropped.
        next.fileWatcher.flushPending();
        next.fileWatcher.stopWatching(); next.fileWatcher.startWatching();
        next.visionServer.resume(); switchProject(next.binding.targetRoot);
      });
      return next;
    }
    const retained = this.get(next.binding.targetRoot) !== undefined;
    try {
      if (retained) this.startServices(next);
      switchProject(next.binding.targetRoot);
    } catch (err) {
      if (retained) {
        if (!next.awake) { next.fileWatcher.stopWatching(); next.visionServer.suspend(); }
      } else {
        next.fileWatcher.close(); next.visionServer.close();
      }
      throw err;
    }
    const left = this.active;
    this.contexts.set(this.key(next.binding.targetRoot), next);
    this.bind(root);
    this.active = this.touch(next);
    if (left) this.leave(left);
    // Pages that name their project keep it: each asks which project the computer shows now, and says so.
    for (const { visionServer } of this.contexts.values()) if (visionServer.clients?.size) visionServer.broadcastMessage({ type: 'projectSwitched' });
    return next;
  }

  /** (Re)start what keeps the pages of a retained workspace up to date. Safe to repeat. */
  startServices(context) {
    withProjectContext(context.binding, () => {
      context.fileWatcher.flushPending();
      context.fileWatcher.stopWatching(); context.fileWatcher.startWatching();
      context.visionServer.resume();
      this.takeInRecords(context); // nobody watched while it was in the background
    });
  }

  /**
   * The computer went on to another project. A page that did not name its project follows the computer, so its connection
   * ends here. One that did name it (keepProject) stays connected, and while there is one the services go on.
   */
  leave(context) {
    for (const { clients } of [context.fileWatcher, context.visionServer])
      for (const client of clients ?? []) if (!client.ownProject) { client.close(1000, 'Workspace changed'); clients.delete(client); }
    context.awake = true;
    this.rest(context);
  }

  /** End the services of a workspace that is not on screen, once no page is connected to it. */
  rest(context) {
    if (!context.awake || context === this.active || this.get(context.binding.targetRoot) !== context) return;
    if (context.fileWatcher.clients?.size || context.visionServer.clients?.size) return;
    context.awake = false;
    context.fileWatcher.stopWatching(); context.visionServer.suspend();
  }

  /** The open workspace with this id, kept up to date for the page that asks for its live channel. Null when the id is not open here. */
  keepProject(id) {
    const root = this.resolveKnownWorkspace(id)?.root;
    if (!root) return null;
    let context = this.get(root);
    if (!context) {
      context = this.prepare(root);
      this.contexts.set(this.key(context.binding.targetRoot), context);
      context.awake = true;
    } else if (context !== this.active && !context.awake) {
      this.makeWritable(context);
      this.startServices(context);
      context.awake = true;
    }
    return this.touch(context);
  }

  *boundIdentities() {
    for (const [physical, root] of this.bound) {
      // Only the original path may assert this identity. Ignore links that moved.
      try {
        if (realpathSync(root) !== physical) continue;
      } catch {
        continue;
      }
      const id = deriveId({ root: physical }).id;
      const alias = physical === root ? id : deriveId({ root }).id;
      yield { physical, root, id, alias };
    }
  }

  // A single pass counts physical names and aliases. Offer a physical identity
  // only if no other open workspace can answer to it.
  comparisonBindings(extras = new Map()) {
    const counts = new Map();
    const bindings = [...this.boundIdentities()];
    const opened = new Set(bindings.map(b => b.physical));
    for (const entry of extras.values()) if (!opened.has(entry.physical)) bindings.push(entry);
    for (const { id, alias } of bindings)
      for (const name of new Set([id, alias])) counts.set(name, (counts.get(name) ?? 0) + 1);
    return bindings.filter(b => counts.get(b.id) === 1).map(b => ({
      id: b.id, root: b.physical, ...(b.portfolioOnly && { portfolioOnly: true }),
    }));
  }

  /**
   * An open project another folder would share its id with, or null (A02-F2). Opening both would leave every later request
   * for that id refused, so the switch route asks first and the project on screen stays usable.
   */
  sameIdAs(root) {
    const physical = this.key(root);
    const names = new Set([deriveId({ root: physical }).id, deriveId({ root: path.resolve(root) }).id]);
    for (const entry of this.boundIdentities())
      if (entry.physical !== physical && (names.has(entry.id) || names.has(entry.alias)))
        return sameIdError(names.has(entry.id) ? entry.id : entry.alias, [entry.root, path.resolve(root)]);
    return null;
  }

  /** The one bound root with this id, or null. Never looks at ancestors, descendants or siblings of a bound root. */
  resolveKnownWorkspace(id) {
    const matches = [];
    for (const entry of this.boundIdentities())
      if (entry.id === id || entry.alias === id) matches.push(entry.root);
    if (matches.length > 1) {
      throw sameIdError(id, matches);
    }
    return matches.length ? { id, root: matches[0], source: 'explicit-header' } : null;
  }

  handle(req, res, next) {
    let context = req.workspace?.root ? this.get(req.workspace.root) : this.active;
    // C6: ONLY workspace preparation is translated into a workspace error. A
    // route that throws is a route bug, not an unavailable workspace, and
    // reporting it as `400 {error: <internal text>}` both mislabels it and
    // leaks internals past the error handler.
    const readOnly = READ_METHODS.has(req.method);
    try {
      if (!context && req.workspace?.root) {
        // The middleware only yields bound roots; this keeps any other caller from opening (and seeding) an arbitrary one.
        if (!this.isBound(req.workspace.root)) {
          return res.status(400).json({ error: 'Workspace is not served by this Compose server', code: 'WorkspaceUnknown' });
        }
        context = this.prepare(req.workspace.root, undefined, { readOnly });
        context.fileWatcher.stopWatching(); context.visionServer.suspend();
        this.contexts.set(this.key(context.binding.targetRoot), context);
      } else if (context && !readOnly) this.makeWritable(context);
    } catch (error) {
      const status = { WorkspaceCapacityExceeded: 409, VisionStateUnreadable: 500, VisionStateNotSaved: 500 }[error.code] ?? 400;
      return res.status(status).json({ error: error.plain ?? error.message, code: error.code ?? 'WorkspaceUnavailable', ...(error.plain && { detail: error.message }) });
    }
    if (!context) return res.status(409).json({ error: 'No workspace selected', code: 'WorkspaceUnset', root: null });
    this.touch(context);
    context.requests = (context.requests ?? 0) + 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      context.requests--;
      res.off('finish', release); res.off('close', release);
    };
    res.once('finish', release); res.once('close', release);
    try {
      return withProjectContext(context.binding, () => {
        // The list is right even where no folder is watched: a project in the background, or the moment before the watch reports.
        if (req.method === 'GET' && req.path === '/api/vision/items') this.takeInRecords(context);
        return context.router(req, res, error => { release(); next(error); });
      });
    } catch (error) {
      release();
      return next(error);
    }
  }

  /** Before the server ends: write down what only memory holds of the agents' sessions. */
  keepSessions() {
    for (const { sessionManager, readOnly } of this.contexts.values()) if (!readOnly) sessionManager?.keepOpenSessions?.();
  }

  close() {
    this.keepSessions();
    for (const context of this.contexts.values()) {
      context.fileWatcher.close(); context.visionServer.close();
      void closeDesignStratum(context.binding.targetRoot);
    }
    this.contexts.clear();
    this.active = null;
  }
}
