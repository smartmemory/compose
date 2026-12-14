/**
 * efforts-routes.js — COMP-EFFORTS-MODEL-1: GET /api/efforts and GET /api/efforts/cite.
 *
 * What is being worked on, by name (contracts/efforts.schema.json), built by lib/efforts.js from the sources
 * lib/efforts-sources.js reads. Read-only. Loopback only: absent in remote mode, like /api/ribbon, and a non-loopback
 * Host or Origin gets 403. Every file read is cached by the file's mtime and size, so a poll with no source change reads
 * no file again; the seat reading (a usage_watch spawn) is cached for 60 s.
 *
 * Paths, each overridable for a sandbox: ops root COMPOSE_EFFORTS_OPS_ROOT (else the process routes' ops root), target
 * root (the project's root: ledger records and the records store), STRATUM_STATE_ROOT, WAVE_CLAIMS_DIR, the owner queue
 * file (resolveOwnerQueueFile). Settings: .compose/compose.json "efforts" {window_days, beats_max}.
 */
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { buildEfforts } from '../lib/efforts.js';
import { createSourceFileCache, readEffortsSources, resolveCite } from '../lib/efforts-sources.js';
import { resolveOwnerQueueFile } from '../lib/owner-gates.js';
import { createSourceCache } from './fleet-routes.js';
import { isLoopbackRequest } from './loopback-guard.js';
import { resolveProcessSources } from './process-routes.js';
import { getTargetRoot, loadProjectConfig } from './project-root.js';
import { readSeats } from './usage-routes.js';

export const EFFORTS_ROUTE = '/api/efforts';
export const EFFORTS_CITE_ROUTE = '/api/efforts/cite';
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})$/;

/** Every path the efforts sources are read from. */
export function effortsPaths(env = process.env, targetRoot = getTargetRoot()) {
  const home = env.HOME || homedir();
  return {
    opsRoot: env.COMPOSE_EFFORTS_OPS_ROOT || dirname(resolveProcessSources(env).queuesDir),
    targetRoot,
    stratumRoot: env.STRATUM_STATE_ROOT || join(home, '.stratum', 'ts', 'flows'),
    claimsDir: env.WAVE_CLAIMS_DIR || join(home, '.claude', 'session-state', 'wave-claims'),
    ownerQueueFile: resolveOwnerQueueFile(env),
  };
}

function effortsSettings(warn) {
  try {
    const c = loadProjectConfig()?.efforts;
    return c && typeof c === 'object' ? c : {};
  } catch (e) {
    warn('[efforts] WARNING .compose/compose.json unreadable (' + (e?.message ?? e) + '): using the default window and beat count');
    return {};
  }
}

/** Returns true when mounted, false when skipped (remote mode). \`deps\` are for tests. */
export function attachEffortsRoutes(app, { remote = false, env = process.env, deps = {} } = {}) {
  if (remote) return false;
  const warn = deps.warn ?? console.warn;
  const now = deps.now ?? Date.now;
  const cache = deps.cache ?? createSourceFileCache();
  const state = {};
  const seats = createSourceCache('efforts seats', deps.loadSeats ?? (() => readSeats({
    python: env.COMPOSE_FLEET_PYTHON || 'python3',
    script: env.COMPOSE_USAGE_WATCH || join(env.HOME || homedir(), '.claude', 'scripts', 'usage_watch.py'), env,
  })), { ttlMs: 60_000, now, warn, logPrefix: '[efforts]' });
  const paths = () => deps.paths ?? effortsPaths(env, getTargetRoot());
  const loadSeats = async () => {
    const r = await seats.get();
    if (!r?.value) throw new Error(r?.error ?? 'no seat reading');
    return r.value;
  };
  let lastSeats = null;

  app.get(EFFORTS_ROUTE, async (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ error: 'host not allowed' });
    const since = req.query.since;
    if (since !== undefined && (typeof since !== 'string' || !ISO_RE.test(since) || Number.isNaN(Date.parse(since)))) {
      return res.status(400).json({ error: 'since must be an ISO 8601 date-time' });
    }
    try {
      const src = await readEffortsSources({ ...paths(), now: now(), since: since ?? null, settings: effortsSettings(warn), cache, loadSeats, warn, state });
      lastSeats = src.seats;
      return res.json(buildEfforts(src));
    } catch (e) {
      warn('[efforts] WARNING the efforts model could not be built (' + (e?.message ?? e) + ')');
      return res.status(500).json({ error: 'efforts unavailable: ' + String(e?.message ?? e).slice(0, 200) });
    }
  });

  app.get(EFFORTS_CITE_ROUTE, (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ error: 'host not allowed' });
    const r = resolveCite(req.query.c, { ...paths(), cache, seats: lastSeats });
    if (r.error) return res.status(r.status).json({ error: r.error });
    return res.json(r);
  });
  return true;
}
