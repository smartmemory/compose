/**
 * ops-status-routes.js — read-only mount of the Ops status pages (COMPOSE-OPS-TAB-1).
 *
 * Routes (only when the directory exists):
 *   GET /ops-status/<name>/status.html   static, GET/HEAD only, no directory listing
 *   GET /api/ops-status/index            { pages: [name, ...] } for subdirs holding status.html, and `warning` when the
 *                                        folder that `ops_root` names is not there
 *   GET /api/ops-status/:name/data       { name, asOf, ageS, progress, notices, eta } from the builder's data.json
 *                                        (COMP-COCKPIT-INIT-DATA-1; the native Ops view reads this, not the iframe)
 *
 * The directory comes from COMPOSE_OPS_STATUS_DIR, else `ops_root` in .compose/compose.json (default: the SmartMemory ops
 * checkout). Published npm installs have no such directory, so nothing is
 * mounted and the cockpit hides the Ops tab. Skipped in remote mode: the pages
 * are internal and /ops-status is outside the /api auth gate.
 *
 * A link that leads out of the folder is refused with 403 and a reason, for a page and for its data. The page stays in the
 * index, so a person who opens it reads why.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import express from 'express';
import { createSourceCache, runReader } from './fleet-routes.js';
import { freshness } from '../lib/process-metrics.js';
import { buildUnitIndex } from '../lib/unit-index.js';
import { jobRegistryDir } from '../lib/job-life.js';
import { initProgress, noticeCount } from '../lib/init-progress.js';
import { opsRootOf } from '../lib/ops-settings.js';
import { getStartupRoot } from './project-root.js';
import { fromPhone } from './auth-middleware.js';
import { LEADS_OUTSIDE, leadsOutside, refuseLinksOutside } from './page-files.js';
import { ProjectFileError, readProjectFile, resolveProjectFile } from './project-files.js';

export const DEFAULT_OPS_STATUS_DIR = join(homedir(), 'work/SmartMemory/ops/status/out');

export const NAME_RE = /^[A-Za-z0-9._-]+$/;

/** The pages folder, there or not: `COMPOSE_OPS_STATUS_DIR`, else under `ops_root` of the project the server started on, else the usual one. */
export function opsStatusDirOf(env = process.env, root = getStartupRoot()) {
  if (env.COMPOSE_OPS_STATUS_DIR) return env.COMPOSE_OPS_STATUS_DIR;
  const opsRoot = opsRootOf(root, { env });
  return opsRoot ? join(opsRoot, 'status', 'out') : DEFAULT_OPS_STATUS_DIR;
}

export function resolveOpsStatusDir(env = process.env, root = getStartupRoot()) {
  const dir = opsStatusDirOf(env, root);
  try { return statSync(dir).isDirectory() ? dir : null; } catch { return null; }
}

/** What to say when the pages folder comes from `ops_root` and is no folder; null when it is one, or when nobody named it. */
function opsStatusFault(env, root) {
  if (env.COMPOSE_OPS_STATUS_DIR || !opsRootOf(root, { env })) return null;
  if (resolveOpsStatusDir(env, root)) return null;
  return 'The status pages folder (status/out in ops_root of .compose/compose.json) is missing or is not a folder.';
}

export function listOpsPages(dir) {
  try {
    return readdirSync(dir)
      .filter((n) => NAME_RE.test(n) && !n.startsWith('.') && (leadsOutside(dir, join(n, 'status.html'), false) || existsSync(join(dir, n, 'status.html'))))
      .sort();
  } catch { return []; }
}

const ETA_TTL_MS = 15 * 60_000; // estimate.py reads the whole stamp history; the answer moves by hours, not minutes
const ETA_TIMEOUT_MS = 30_000;
const UNIT_INDEX_TTL_MS = 120_000; // the stamps TTL of /api/units/index
// `estimate.py plan --like` choices, from `estimate.py plan --help` (2026-10-31). A page outside it has no profile.
export const ESTIMATE_PROFILES = ['2.0', 'forge', 'hub', 'trader', 'maya', 'main', 'wiki', 'setup', 'web', 'bench', 'cadence', 'codegen', 'mcp', 'ops', 'sm20'];
const ESTIMATE_RE = /^ESTIMATE\s+\S+\s+P50\s+(\S+)\s+P80\s+(\S+).*?\bas_of\s+(\S+)/;

/**
 * Turns estimate.py's stdout into `{p50, p80, asOf, raw}`, or `{noData: true, raw}` when it says `NO DATA`.
 * `raw` is the one line that decided it. Throws when neither line is there, so the cache records the failure.
 */
export function parseEstimate(stdout) {
  const lines = String(stdout).split('\n').map((l) => l.trim());
  const est = lines.find((l) => ESTIMATE_RE.test(l));
  if (est) { const m = ESTIMATE_RE.exec(est); return { p50: m[1], p80: m[2], asOf: m[3], raw: est }; }
  const nod = lines.find((l) => /NO DATA/.test(l));
  if (nod) return { noData: true, raw: nod };
  throw new Error('estimate.py printed no ESTIMATE or NO DATA line');
}

/** estimate.py's stderr `WARNING ...` lines (its fallbacks), home path scrubbed, at most 5 of 200 chars each. */
export function estimateWarnings(stderr) {
  const home = homedir();
  return String(stderr ?? '').split('\n').map((l) => l.trim()).filter((l) => /^WARNING\b/.test(l))
    .map((l) => (home && home !== '/' ? l.split(home).join('~') : l).slice(0, 200)).slice(0, 5);
}

/** The remaining (not landed) nodes as estimate.py's `[{id, deps}]`; a dep on a landed node is dropped. */
export function remainingForEstimate(nodes) {
  const left = nodes.filter((n) => !n.landedAt);
  const ids = new Set(left.map((n) => n.id));
  return left.map((n) => ({ id: n.id, deps: n.deps.filter((d) => ids.has(d)) }));
}

/** One `estimate.py plan` run per page name, cached `ttlMs`; the tmp input file is removed on every path. */
export function createEtaReader({ python = 'python3', script, env = process.env, run = runReader, now = Date.now, ttlMs = ETA_TTL_MS, warn = console.warn } = {}) {
  const slots = new Map(); // name -> {cache, input}
  return async function eta(name, remaining) {
    if (!ESTIMATE_PROFILES.includes(name)) return { noData: true, raw: `no estimate profile for ${name}` };
    if (!remaining.length) return { noData: true, raw: 'nothing left to estimate' };
    if (!slots.has(name)) {
      const slot = { input: remaining, cache: null };
      slot.cache = createSourceCache(`estimate ${name}`, async () => {
        const dirPath = await mkdtemp(join(tmpdir(), 'compose-eta-'));
        try {
          const file = join(dirPath, 'units.json');
          await writeFile(file, JSON.stringify(slot.input));
          const { stdout, stderr } = await run([python, script, 'plan', file, '--like', name, '--name', name], { timeoutMs: ETA_TIMEOUT_MS, env });
          const parsed = parseEstimate(stdout);
          // INIT-DATA M2: a successful estimate can still rest on a fallback; its WARNING lines travel with it.
          const warnings = estimateWarnings(stderr);
          for (const w of warnings) warn(`[ops-status] estimate ${name} WARNING ${w}`);
          return warnings.length ? { ...parsed, warnings } : parsed;
        } finally {
          await rm(dirPath, { recursive: true, force: true });
        }
      }, { ttlMs, now, warn, logPrefix: '[ops-status]' });
      slots.set(name, slot);
    }
    const slot = slots.get(name);
    slot.input = remaining; // read by the load only when the cache is cold or stale
    const entry = await slot.cache.get();
    return entry.value ?? { error: entry.error ?? 'estimate unavailable' };
  };
}

/**
 * Why this lane's stamps cannot be counted from a built index, or null when they can (COMP-COCKPIT-SOURCE-FAULTS-1,
 * INIT-DATA M1): the lane's coverage carries an error (file missing, not JSON, no units list), the queue directory
 * could not be listed, or the lane has no stamp file at all. Each would otherwise read as zero landed.
 */
export function laneFault(index, name) {
  const c = index?.coverage?.[name];
  if (c?.error) return `stamps unreadable: ${c.error}`;
  if (c) return null;
  if (index?.error) return `stamps unreadable: ${index.error}`;
  return `stamps unreadable: no stamp file for lane ${name}`;
}

/** Returns true when mounted, false when skipped (dir absent). `deps` are for tests: eta, loadUnitIndex, now. */
export function attachOpsStatusRoutes(app, { env = process.env, root = getStartupRoot(), dir = null, remote = false, warn = console.warn, deps = {} } = {}) {
  const fromSettings = dir === null;
  dir ??= resolveOpsStatusDir(env, root);
  let told = false;
  /** The pages, with the reason when a folder that somebody named is not there: never an empty list alone. */
  const indexOf = () => {
    const warning = fromSettings ? opsStatusFault(env, root) : null;
    if (warning && !told) warn(`[ops-status] WARNING ${warning} It is ${opsStatusDirOf(env, root)}`);
    told = Boolean(warning);
    return { pages: dir ? listOpsPages(dir) : [], ...(warning ? { warning } : {}) };
  };
  if (!remote) indexOf(); // said at the start too, not only when somebody opens the page
  if (!dir || remote || !existsSync(dir)) {
    app.get('/api/ops-status/index', (_req, res) => res.json(remote ? { pages: [] } : indexOf())); // no builder pages here: an answer, not a failed request
    return false;
  }
  const now = deps.now ?? Date.now;
  const eta = deps.eta ?? createEtaReader({
    python: env.COMPOSE_FLEET_PYTHON || 'python3',
    script: env.COMPOSE_ESTIMATE_PY || join(homedir(), '.claude', 'scripts', 'estimate.py'),
    env, now,
  });
  // The unit index is built here from the same paths /api/units/index uses; loaded lazily because process-routes imports this file.
  const unitIndexCache = createSourceCache('init-data unit index', deps.loadUnitIndex ?? (async () => {
    const { resolveProcessSources } = await import('./process-routes.js');
    const sources = resolveProcessSources(env);
    return buildUnitIndex({
      queuesDir: sources.queuesDir, queuesExpected: sources.queuesExpected, extra: sources.extra, now: now(),
      statusRoot: env.COMPOSE_UNIT_INDEX_STATUS_ROOT || dirname(sources.statusDir),
      unitsDir: env.COMPOSE_UNIT_INDEX_UNITS_DIR || join(dirname(sources.queuesDir), 'units'), jobsDir: jobRegistryDir(env),
    });
  }), { ttlMs: UNIT_INDEX_TTL_MS, now, logPrefix: '[ops-status]' });

  app.get('/api/ops-status/index', (_req, res) => res.json(indexOf()));
  app.get('/api/ops-status/:name/data', async (req, res) => {
    const { name } = req.params;
    if (!NAME_RE.test(name) || name.startsWith('.')) return res.status(400).json({ error: 'bad page name' });
    let doc;
    let mtimeMs;
    try {
      const file = join(name, 'data.json');
      const forPhone = fromPhone(req);
      mtimeMs = (await stat(resolveProjectFile(dir, file, forPhone))).mtimeMs;
      doc = JSON.parse(readProjectFile(dir, file, forPhone));
    } catch (e) {
      if (e instanceof ProjectFileError && e.status === 403) return res.status(403).json({ error: LEADS_OUTSIDE });
      if (e?.code === 'ENOENT' || (e instanceof ProjectFileError && e.status === 404)) return res.status(404).json({ error: 'no data.json yet; the builder writes it on its next tick' });
      return res.status(500).json({ error: 'data.json is unreadable' });
    }
    const out = { name, asOf: doc.as_of ?? null, ageS: freshness({ mtimeMs, now: now() }).ageS, notices: noticeCount(doc) };
    // The builder page may advance before a reader opens it. Return the actual
    // notices with this lane, keeping the older count for existing clients.
    out.noticeDetails = Array.isArray(doc.notices)
      ? doc.notices.map(note => typeof note === 'string' ? note : null) : [];
    const index = await unitIndexCache.get();
    out.stampsAsOf = index.value?.asOf ?? null;
    const fault = index.value ? laneFault(index.value, name) : `unit index unavailable: ${index.error ?? 'unknown'}`;
    if (!fault) {
      out.progress = initProgress(doc, index.value.units.filter((u) => u.lane === name));
      out.eta = await eta(name, remainingForEstimate(out.progress.nodes));
      const w = index.value.coverage?.[name]?.warnings;
      if (Array.isArray(w) && w.length) out.progressWarnings = w;
    } else {
      out.progress = null; // never a count of zero landed: the stamps could not be read
      out.progressError = fault;
      out.eta = null;
    }
    res.set('cache-control', 'no-store');
    res.json(out);
  });
  app.use('/ops-status', (req, res, next) => (
    req.method === 'GET' || req.method === 'HEAD' ? next() : res.status(405).end()
  ), refuseLinksOutside(dir), express.static(dir, { index: false, redirect: false, dotfiles: 'ignore', fallthrough: false }));
  // fallthrough:false forwards misses to the error handler; answer 404 here.
  app.use('/ops-status', (err, _req, res, _next) => res.status(err.status === 403 ? 404 : (err.status || 404)).end());
  return true;
}
