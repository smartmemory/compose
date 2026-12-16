/**
 * initiative-paths-routes.js (COMP-INITIATIVE-PATHS): GET /api/initiative-paths, the initiative reading of the active
 * workspace (contracts/initiative-paths.schema.json).
 *
 * Loopback only, absent in remote mode, read-only: it takes no parameter, so no request can name a path, a ref or a
 * repo. Requests that arrive while a reading of the same workspace is running share it.
 */
import { getTargetRoot } from './project-root.js';
import { effortsPaths } from './efforts-routes.js';
import { isLoopbackRequest } from './loopback-guard.js';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { createInitiativeCache } from '../lib/initiative-paths-sources.js';

export const INITIATIVE_PATHS_ROUTE = '/api/initiative-paths';

/** Returns true when mounted, false when skipped (remote mode). `deps` are for tests. */
export function attachInitiativePathsRoutes(app, { remote = false, env = process.env, deps = {} } = {}) {
  if (remote) return false;
  const warn = deps.warn ?? console.warn;
  const now = deps.now ?? Date.now;
  const load = deps.load ?? loadInitiativePaths;
  const cache = createInitiativeCache();
  const running = new Map();
  const read = (paths) => {
    const key = paths.targetRoot;
    if (!running.has(key)) {
      running.set(key, load({ paths, env, now: now(), cache, log: warn }).finally(() => running.delete(key)));
    }
    return running.get(key);
  };

  app.get(INITIATIVE_PATHS_ROUTE, async (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ error: 'host not allowed' });
    try {
      return res.json(await read(deps.paths?.() ?? effortsPaths(env, getTargetRoot())));
    } catch (e) {
      warn('[initiative-paths] WARNING the initiative reading could not be built (' + (e?.message ?? e) + ')');
      return res.status(500).json({ error: 'The initiative reading could not be built. The server log says why.' });
    }
  });
  return true;
}
