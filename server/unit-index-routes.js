/**
 * unit-index-routes.js — `GET /api/units/index` (COMP-COCKPIT-UNIT-INDEX-1): one server-side index of every lane's
 * units (title, stage, stamp times, waiting-on) that every cockpit part reads. Reads the same stamp files as
 * `/api/process`, with the same path resolution. Read-only; absent in remote mode.
 */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createSourceCache } from './fleet-routes.js';
import { resolveProcessSources } from './process-routes.js';
import { buildUnitIndex } from '../lib/unit-index.js';
import { freshness } from '../lib/process-metrics.js';

export const UNIT_INDEX_ROUTE = '/api/units/index';
const TTL_MS = 120_000; // the stamps TTL of /api/process
const LANE_RE = /^[a-z0-9.-]+$/;

/**
 * COMP-PLAN-LOOK-1 fix r1: which units have a folder in `unitsDir`, and which of brief.md / report.md it holds, so a view
 * can name a unit's own record when no other room shows it. One directory read per index build; `dir` is `~`-relative.
 */
export function unitFolders(unitsDir, ids) {
  let names;
  try { names = new Set(readdirSync(unitsDir)); } catch { return { dir: null, files: {} }; }
  const home = homedir();
  const dir = unitsDir.startsWith(home + '/') ? '~' + unitsDir.slice(home.length) : unitsDir;
  const files = {};
  for (const id of ids) {
    if (!names.has(id)) continue;
    files[id] = ['brief.md', 'report.md'].filter((f) => existsSync(join(unitsDir, id, f)));
  }
  return { dir, files };
}

/** Returns true when mounted, false when skipped (remote mode). */
export function attachUnitIndexRoutes(app, {
  remote = false,
  env = process.env,
  sources = resolveProcessSources(env),
  now = Date.now,
  warn = console.warn,
  info = console.log,
  ttlMs = TTL_MS,
} = {}) {
  if (remote) return false;
  // OPS/status holds configs/ and data/; the builder output dir (statusDir) is OPS/status/out.
  const statusRoot = env.COMPOSE_UNIT_INDEX_STATUS_ROOT || dirname(sources.statusDir);
  const unitsDir = env.COMPOSE_UNIT_INDEX_UNITS_DIR || join(dirname(sources.queuesDir), 'units');
  const cache = createSourceCache('unit-index',
    () => buildUnitIndex({ queuesDir: sources.queuesDir, extra: sources.extra, unitsDir, statusRoot, now: now() }),
    { ttlMs, now, warn, info, logPrefix: '[unit-index]' });
  const folderMemo = new WeakMap(); // index build -> unitFolders()
  app.get(UNIT_INDEX_ROUTE, async (req, res) => {
    const lane = req.query.lane;
    if (lane !== undefined && (typeof lane !== 'string' || !LANE_RE.test(lane))) {
      return res.status(400).json({ error: 'lane must match [a-z0-9.-]+' });
    }
    try {
      // A cache entry built before leaving Day cannot answer what landed
      // since then. Join a pending refresh instead of serving its predecessor.
      const mark = Number(req.headers?.['x-compose-visit-after']);
      const after = Number.isSafeInteger(mark) && mark > 0 && mark <= now() ? mark : null;
      const entry = await cache.get({after, waitForRefresh:true});
      if (!entry.value) return res.status(500).json({ error: entry.error ?? 'unit index unavailable' });
      // SOURCE-FAULTS-1: `error` (queue dir unlistable) and `warnings` reach the client; a partial index is never a clean one.
      const { units, coverage, glossary, asOf, error = null, warnings = [] } = entry.value;
      if (!folderMemo.has(entry.value)) folderMemo.set(entry.value, unitFolders(unitsDir, new Set(units.map((u) => u.id))));
      const folders = folderMemo.get(entry.value);
      const withFolder = (u) => (folders.files[u.id] ? { ...u, folder: { path: `${folders.dir}/${u.id}`, files: folders.files[u.id] } } : u);
      res.set('cache-control', 'no-store');
      res.json({
        units: (lane === undefined ? units : units.filter((u) => u.lane === lane)).map(withFolder),
        coverage, glossary, asOf, error, warnings,
        ageS: freshness({ mtimeMs: Date.parse(asOf), now: now() }).ageS,
      });
    } catch (error) {
      res.status(500).json({ error: String(error?.message ?? error) });
    }
  });
  return true;
}
