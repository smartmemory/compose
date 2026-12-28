/**
 * initiative-paths-routes.js (COMP-INITIATIVE-PATHS): GET /api/initiative-paths, the initiative reading of the active
 * workspace (contracts/initiative-paths.schema.json).
 *
 * Loopback only, absent in remote mode, read-only: only a server-issued reading ID is accepted, never a path, ref or
 * repo. Requests that arrive while a reading of the same workspace is running share it.
 */
import { randomBytes } from 'node:crypto';
import { getTargetRoot } from './project-root.js';
import { effortsPaths } from './efforts-routes.js';
import { isLoopbackRequest } from './loopback-guard.js';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { createInitiativeCache } from '../lib/initiative-paths-sources.js';

const retained = new WeakMap();

// Only a reading held by this app, this workspace and the same local
// request context can be compared with current roadmap records.
export function heldInitiative(app, req, revision) {
  if (!isLoopbackRequest(req)) return null;
  return retained.get(app)?.(req.workspace?.id, revision);
}

export const INITIATIVE_PATHS_ROUTE = '/api/initiative-paths';

/** Returns true when mounted, false when skipped (remote mode). `deps` are for tests. */
export function attachInitiativePathsRoutes(app, { remote = false, env = process.env, deps = {} } = {}) {
  if (remote) return false;
  const warn = deps.warn ?? console.warn;
  const now = deps.now ?? Date.now;
  const load = deps.load ?? loadInitiativePaths;
  const cache = createInitiativeCache();
  const running = new Map();
  const history = new Map();
  const maxBytes = 32 * 1024 * 1024;
  let bytes = 0;
  function forget(id) {
    bytes -= history.get(id).size;
    history.delete(id);
  }
  function prune() {
    const at = now();
    for (const [id, item] of history) if (item.expires <= at) forget(id);
  }

  // Freeze the exact JSON, including warnings and unproven edges. A held
  // reading never reopens the mutable jobs, plans or working tree.
  function snapshot(key, data, evidence) {
    const body = JSON.stringify(data);
    const size = Buffer.byteLength(body) + Buffer.byteLength(JSON.stringify(evidence ?? {}));
    if (size > maxBytes || data.state !== 'ready') return { body };
    prune();
    while (history.size >= 128 || bytes + size > maxBytes) forget(history.keys().next().value);
    const revision = randomBytes(16).toString('hex');
    const item = { key, revision, body, evidence, size, expires: now() + 3600000 };
    bytes += size;
    history.set(revision, item);
    return item;
  }

  function live(key, paths) {
    if (!running.has(key)) {
      let evidence;
      const read = load({ paths, env, now: now(), cache, log: warn, onEvidence: value => { evidence = value; } });
      running.set(key, read.then((data) => snapshot(key, data, evidence)).finally(() => running.delete(key)));
    }
    return running.get(key);
  }

  retained.set(app, (workspace, revision) => {
    prune();
    const item = history.get(revision);
    if (!item?.evidence) return null;
    const paths = deps.paths?.() ?? effortsPaths(env, getTargetRoot());
    if (item.key !== JSON.stringify([workspace, paths.targetRoot, paths.opsRoot])) return null;
    return item;
  });

  app.get(INITIATIVE_PATHS_ROUTE, async (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ error: 'host not allowed' });
    const params = new URLSearchParams(req.url.split('?').slice(1).join('?'));
    const revision = params.get('revision');
    if (params.size && (params.size !== 1 || !/^[a-f0-9]{32}$/.test(revision ?? ''))) {
      return res.status(400).json({ error: 'Invalid initiative reading ID.' });
    }
    try {
      const paths = deps.paths?.() ?? effortsPaths(env, getTargetRoot());
      const key = JSON.stringify([req.workspace?.id, paths.targetRoot, paths.opsRoot]);
      prune();
      const item = revision ? history.get(revision) : await live(key, paths);
      if (revision && item?.key !== key) {
        return res.status(410).json({ error: 'This reading is no longer available in this workspace.' });
      }
      if (item.revision) res.set('X-Compose-Initiative-Revision', item.revision);
      return res.type('json').send(item.body);
    } catch (e) {
      warn('[initiative-paths] WARNING the initiative reading could not be built (' + (e?.message ?? e) + ')');
      return res.status(500).json({ error: 'The initiative reading could not be built. The server log says why.' });
    }
  });
  return true;
}
