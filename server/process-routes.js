/**
 * process-routes.js — `GET /api/process`, the read-only data behind the Process view (COMP-COCKPIT-13 U1).
 *
 * Two sources, each in its own single-flight cache:
 *   builder  the status builder's own output (`OPS/status/out/<name>/summary.json`, `master/process.json`) with its
 *            freshness, passed through unchanged: no figure is computed, renamed or rounded here.
 *   stamps   the lane stamp files (`unit_stamps.py`) for the P6 time split, the one derivation the builder lacks.
 *   history  the builder's daily KPI line per lane (`forge/status/kpi-history.jsonl`, U5) for the tile sparklines.
 * Fixed roots only, no request input reaches a path, nothing under ~/.claude is read, nothing is spawned.
 * Not mounted in remote mode (Mac-only).
 *
 * COMP-COCKPIT-FLEET-PROJECTS-1: the envelope also carries `fleet: {known, projects, error}`, the lanes the view can
 * show and the owner's saved order (`fleet.projects` in `.compose/compose.json`, read fresh on every request; null
 * when the key is absent). `POST /api/fleet/projects` writes that key: loopback callers only, known names only.
 *
 * COMP-COCKPIT-FLEET-PROJECTS-2: that file is the one of the project the server STARTED on, captured once at mount,
 * not the active project. The left bar now switches the cockpit's project, and a list read from the active project
 * would change under the owner after every switch. `GET /api/fleet/roots` maps each known lane to its Compose
 * project root: `DEFAULT_FLEET_ROOTS`, overridden per lane by `fleet.roots` in the same file (a path, or null for
 * none). A root counts only while `<root>/.compose` is a directory, checked on every request.
 *
 * COMP-COCKPIT-PROJECT-MODEL-1: when the host config has `projects.roots`, a project is a root folder with lanes and
 * modules (server/project-model.js). `GET /api/projects` lists them, `GET /api/projects/:name/graph` merges one
 * project's stores at read time (server/project-graph.js), `/api/fleet/roots` is derived from the model for one release
 * and `/api/process` `fleet` gains `laneIndex` (`fleet.projects` keeps its old meaning, the saved lane order). With the
 * key absent every route serves today's payload, so a rollback is "remove the key". None of these routes switches the
 * project, reads a workspace header or writes a store.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import express from 'express';
import { createSourceCache, visitMark } from './fleet-routes.js';
import { NAME_RE, opsStatusDirOf } from './ops-status-routes.js';
import { leadsOutside } from './page-files.js';
import { queueSources, laneEvidence } from '../lib/queue-sources.js';
import { nameOpsFolder, neverHad } from '../lib/ops-setup.js';
import { opsRootOf } from '../lib/ops-settings.js';
import { splitReading, evidenceRoute } from './process-evidence.js';
import { freshness, parseKpiHistory } from '../lib/process-metrics.js';
import { PublishRefused, buildPointer, detectSourceCheckout } from '../lib/process-publish.js';
import { COMPOSE_HOME, getStartupRoot, getTargetRoot } from './project-root.js';
import { localCaller } from './wiki-routes.js';
import { writeComposeJson } from '../lib/cli-remote.js';
import { fleetRootsFromModel, readComposeConfig, readProjects } from './project-model.js';
import { buildProjectGraph, readProjectDoc } from './project-graph.js';
import { exportShown, sendExport } from './graph-export.js';

export const PROCESS_ROUTE = '/api/process';
export const PUBLISH_ROUTE = '/api/process/publish';
export const FLEET_PROJECTS_ROUTE = '/api/fleet/projects';
export const FLEET_ROOTS_ROUTE = '/api/fleet/roots';
export const PROJECTS_ROUTE = '/api/projects';
export const BUILDER_TICK_S = 900; // launchd ai.smartmemory.status-build StartInterval; stale at two ticks
const TTL_MS = { builder: 60_000, stamps: 120_000, history: 300_000 };
const LOG = '[process]';
export const DEFAULT_QUEUES_DIR = join(homedir(), 'work/SmartMemory/ops/queues');
const DEFAULT_KPI_HISTORY = join(homedir(), 'work/forge/status/kpi-history.jsonl');

/**
 * Legacy fallback only (served while the host config has no `projects.roots`; removed with `fleet.*` once the project
 * model has run a week with no fallback hit, design section 8).
 * Lane -> Compose project root, from the builder configs (`OPS/status/configs/<lane>.json`: forge's `features` glob,
 * cadence-section's `cwd`, the `commits.repo` of 2.0 and maya, trader's ledger path). No other registry names a lane's
 * repo. A lane absent here has no project until `fleet.roots` names one.
 */
export const DEFAULT_FLEET_ROOTS = {
  forge: '~/work/forge/compose',
  cadence: '~/work/forge/cadence',
  '2.0': '~/work/SmartMemory/smart-memory-core',
  maya: '~/work/SmartMemory/maya',
  trader: '~/work/stock/trader',
};

const expandHome = (p) => (p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p);

/**
 * The work lists beside the queues folder, `[[lane, file, setting]]`: `COMPOSE_PROCESS_EXTRA` (`lane=file,lane=file`) when it is
 * set, else `fleet.queues` (`{lane: file}`, relative to the project) of `<root>/.compose/compose.json`, else none. `setting`
 * is what a person changes when the file is not there. An entry that is no lane with a file is left out with a WARNING.
 */
function extraQueues(env, root) {
  const bad = (setting, entry) => console.warn(`${LOG} WARNING ${setting}: ${JSON.stringify(entry)} names no work list, so it is left out`);
  if (env.COMPOSE_PROCESS_EXTRA !== undefined) {
    const setting = 'COMPOSE_PROCESS_EXTRA';
    return env.COMPOSE_PROCESS_EXTRA.split(',').map((s) => s.trim()).filter(Boolean).flatMap((s) => {
      const i = s.indexOf('=');
      if (i > 0 && s.slice(i + 1)) return [[s.slice(0, i), expandHome(s.slice(i + 1)), setting]];
      bad(setting, s);
      return [];
    });
  }
  const setting = 'fleet.queues in the project settings';
  const { config, error } = readComposeConfig(root);
  if (error) console.warn(`${LOG} WARNING ${error}, so ${setting} was not read`);
  const queues = config?.fleet?.queues ?? {};
  if (typeof queues !== 'object' || Array.isArray(queues)) { bad(setting, queues); return []; }
  return Object.entries(queues).flatMap(([lane, path]) => {
    if (lane && typeof path === 'string' && path) return [[lane, resolve(root, expandHome(path)), setting]];
    bad(setting, { [lane]: path });
    return [];
  });
}

/**
 * Where the operations records are: the variables, else `ops_root` in the settings of `root`, else the usual folders. The
 * parent of `queuesDir` is the operations folder of the ledger, the units, the ribbon and the launches.
 * Paths only; nothing is checked here, so a directory that appears after start is picked up by the next load (L6).
 */
export function resolveProcessSources(env = process.env, root = getStartupRoot()) {
  const opsRoot = opsRootOf(root, { env });
  nameOpsFolder(opsRoot, env.HOME || homedir());
  const queuesDir = expandHome(env.COMPOSE_PROCESS_QUEUES_DIR || (opsRoot ? join(opsRoot, 'queues') : DEFAULT_QUEUES_DIR));
  return {
    statusDir: opsStatusDirOf(env, root),
    queuesDir,
    queuesExpected: () => !neverHad(queuesDir, ['COMPOSE_PROCESS_QUEUES_DIR'], env),
    historyFile: expandHome(env.COMPOSE_PROCESS_KPI_HISTORY || DEFAULT_KPI_HISTORY),
    extra: extraQueues(env, root),
  };
}

const readIfExists = async (file) => {
  try { return await readFile(file, 'utf8'); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; }
};

/** One builder JSON file: `{value, error, asOf, ageS, stale, failed}`; `value` is the parsed file, unchanged. */
async function readBuilderFile(dir, name, file, label, now) {
  const path = join(dir, name, file);
  if ([file, 'BUILD-FAILED.txt'].some((f) => leadsOutside(dir, join(name, f), false)))
    return { value: null, error: `${name}: ${label} is a link to a place outside its folder`, asOf: null, ageS: null, stale: false, failed: null };
  let st;
  try { st = await stat(path); } catch (e) {
    if (e?.code === 'ENOENT') return { value: null, error: `${name}: ${label} not found`, asOf: null, ageS: null, stale: false, failed: null };
    throw e;
  }
  const failedText = await readIfExists(join(dir, name, 'BUILD-FAILED.txt'));
  const fresh = freshness({ mtimeMs: st.mtimeMs, now, failedText, staleAfterS: 2 * BUILDER_TICK_S });
  let value = null;
  let error = null;
  try { value = JSON.parse(await readFile(path, 'utf8')); } catch { error = `${name}: ${label} not JSON`; }
  const asOf = typeof value?.as_of === 'string' ? value.as_of : null;
  return { value, error, asOf, ...fresh };
}

export async function readBuilderOutput(dir, { now = Date.now() } = {}) {
  let st;
  try { st = await stat(dir); } catch { throw new Error('status dir not found'); }
  if (!st.isDirectory()) throw new Error('status dir not found');

  const master = await readBuilderFile(dir, 'master', 'process.json', 'process.json', now);
  let names;
  if (Array.isArray(master.value?.projects)) {
    names = master.value.projects.map((p) => p?.name).filter((n) => typeof n === 'string' && NAME_RE.test(n) && !n.startsWith('.'));
  } else {
    names = [];
    for (const n of (await readdir(dir)).sort()) {
      if (!NAME_RE.test(n) || n.startsWith('.') || n === 'master') continue;
      try { if ((await stat(join(dir, n, 'summary.json'))).isFile()) names.push(n); } catch { /* no summary: not a page */ }
    }
  }
  const pages = {};
  for (const n of names) pages[n] = await readBuilderFile(dir, n, 'summary.json', 'summary.json', now);
  return {
    table: master.value,
    tableError: master.value ? null : master.error,
    asOf: master.asOf, ageS: master.ageS, stale: master.stale, failed: master.failed,
    pages,
  };
}

export async function readStamps({ queuesDir, extra }, note = () => {}) {
  let names;
  try { names = (await readdir(queuesDir)).filter((n) => n.endsWith('-units.json')).sort(); } catch { throw new Error('queues dir not found'); }
  const groups = await laneEvidence(queueSources(queuesDir, names, extra));
  const lanes = {};
  for (const [lane, { rows, origins, skipped, error, warnings: sourceWarnings }] of groups) {
    if (error) {
      lanes[lane] = { value: null, error, warnings: sourceWarnings, timeSplit: null };
      note(lane, 0, error);
      continue;
    }
    const warnings = skipped ? [`${skipped} rows skipped (not an object)`] : [];
    warnings.push(...sourceWarnings);
    lanes[lane] = splitReading(lane, rows, origins, warnings);
    const split = lanes[lane].timeSplit;
    note(lane, skipped + split.byRule['U-e'], null, { skipped, rejected: split.byRule['U-e'] });
  }
  return { lanes };
}

/**
 * U5: `{lanes: {lane: [{date, ...kpis}]}, warnings}`. No file yet is the normal first-day state: empty lanes, no
 * warning, nothing logged. A skipped line is counted in `warnings`, the same field the stamps lanes use.
 */
export async function readKpiHistory(file) {
  let text;
  try { text = await readIfExists(file); } catch (e) {
    // The fs message carries the absolute path; the response and the log line get the code and the source name only.
    throw new Error(`history: could not read the KPI history file (${e?.code ?? 'unknown error'})`);
  }
  if (text === null) return { lanes: {}, warnings: [] };
  const { lanes, skipped } = parseKpiHistory(text);
  return { lanes, warnings: skipped ? [`${skipped} history lines skipped (not JSON, or no date or lane)`] : [] };
}

/** The lanes the view can show: builder pages in builder order, then lanes only the stamps know, in stamps order. */
export function knownLanes(builder, stamps) {
  const out = [];
  for (const n of [...Object.keys(builder?.value?.pages ?? {}), ...Object.keys(stamps?.value?.lanes ?? {})]) {
    if (!out.includes(n)) out.push(n);
  }
  return out;
}

/** `fleet.projects` of `<root>/.compose/compose.json`: `{projects, error}`, projects null when the key is absent. */
export async function readFleetProjects(root) {
  const text = await readIfExists(join(root, '.compose', 'compose.json'));
  if (text === null) return { projects: null, error: null };
  let cfg;
  try { cfg = JSON.parse(text); } catch { return { projects: null, error: 'compose.json is not JSON' }; }
  const list = cfg?.fleet?.projects;
  return { projects: Array.isArray(list) ? list.filter((n) => typeof n === 'string') : null, error: null };
}

/**
 * COMP-DAYVIEW-SPLIT-2: `fleet.paused` of `<root>/.compose/compose.json`, the lanes the owner deliberately paused:
 * `{paused, error}`. A missing file or key pauses nothing (`error` null). A malformed value (not JSON, not an array of
 * strings) pauses nothing and names the problem in `error`, which the caller logs. Paused is only ever this list, never
 * inferred from inactivity.
 */
export async function readFleetPaused(root) {
  const text = await readIfExists(join(root, '.compose', 'compose.json'));
  if (text === null) return { paused: [], error: null };
  let cfg;
  try { cfg = JSON.parse(text); } catch { return { paused: [], error: 'compose.json is not JSON, so fleet.paused was not read' }; }
  const list = cfg?.fleet?.paused;
  if (list === undefined) return { paused: [], error: null };
  if (!Array.isArray(list) || !list.every((n) => typeof n === 'string')) {
    return { paused: [], error: `fleet.paused must be an array of lane names, got ${JSON.stringify(list).slice(0, 80)}` };
  }
  return { paused: [...new Set(list)], error: null };
}

/**
 * `{roots: {lane: {root, hasCompose}}, error}` for each known lane: `fleet.roots[lane]` when the key is present (a
 * string path, or null for none), else the default. A malformed `fleet.roots` is ignored whole, with `error` set.
 */
export async function readFleetRoots(root, known, defaults = DEFAULT_FLEET_ROOTS) {
  let overrides = {};
  let error = null;
  const text = await readIfExists(join(root, '.compose', 'compose.json'));
  if (text !== null) {
    let cfg = null;
    try { cfg = JSON.parse(text); } catch { error = 'compose.json is not JSON'; }
    const raw = cfg?.fleet?.roots;
    if (raw !== undefined && raw !== null) {
      const ok = typeof raw === 'object' && !Array.isArray(raw)
        && Object.values(raw).every((v) => v === null || (typeof v === 'string' && v.trim() !== ''));
      if (ok) overrides = raw;
      else error = 'fleet.roots must map lane names to a path or null';
    }
  }
  const roots = {};
  for (const lane of known) {
    const given = Object.hasOwn(overrides, lane) ? overrides[lane] : (defaults[lane] ?? null);
    const path = given === null ? null : expandHome(given.trim());
    let hasCompose = false;
    if (path && isAbsolute(path)) {
      try { hasCompose = (await stat(join(path, '.compose'))).isDirectory(); } catch { /* absent */ }
    }
    roots[lane] = { root: path, hasCompose };
  }
  return { roots, error };
}

/** A POST body checked against the known lanes: `{projects}` or `{error}` (no duplicates, known names only). */
export function checkFleetProjects(body, known) {
  const list = body?.projects;
  if (!body || typeof body !== 'object' || !Array.isArray(list)) return { error: 'body must be {"projects": [names]}' };
  if (list.length > known.length) return { error: `at most ${known.length} projects` };
  const seen = new Set();
  for (const n of list) {
    if (typeof n !== 'string' || !known.includes(n)) return { error: `unknown project: ${String(n).slice(0, 80)}` };
    if (seen.has(n)) return { error: `duplicate project: ${n}` };
    seen.add(n);
  }
  return { projects: list };
}

/** Returns true when mounted, false when skipped (remote mode). */
export function attachProcessRoutes(app, {
  remote = false,
  env = process.env,
  sources = resolveProcessSources(env),
  now = Date.now,
  warn = console.warn,
  info = console.log,
  ttlMs = TTL_MS,
  hasSourceCheckout = detectSourceCheckout(COMPOSE_HOME),
  // Captured once: the project the server started on, never the one a later switch makes active (FLEET-PROJECTS-2).
  projectRoot = ((root) => () => root)(getTargetRoot()),
  defaultRoots = DEFAULT_FLEET_ROOTS,
} = {}) {
  if (remote) return false;
  const opts = (name) => ({ ttlMs: ttlMs[name], now, warn, info, logPrefix: LOG });
  const last = new Map(); // lane -> last warned state, so a change (not every refresh) is logged once
  const note = (lane, count, error, detail) => {
    const key = error ?? String(count);
    const prev = last.get(lane) ?? '0';
    if (key === prev) return;
    last.set(lane, key);
    if (error) warn(`${LOG} ${error}`);
    else if (count > 0) warn(`${LOG} ${lane}: ${detail.skipped} rows skipped, ${detail.rejected} units with a rejected stamp`);
    else info(`${LOG} ${lane} recovered`);
  };
  const caches = {
    builder: createSourceCache('builder', () => readBuilderOutput(sources.statusDir, { now: now() }), opts('builder')),
    stamps: createSourceCache('stamps', () => readStamps(sources, note), opts('stamps')),
    history: createSourceCache('history', () => readKpiHistory(sources.historyFile), { ...opts('history'),
      firstMoment: ({ lanes }) => Object.values(lanes).map((points) => points[0]?.date).filter(Boolean).sort()[0] ?? null }),
  };
  app.get(PROCESS_ROUTE + '/evidence', evidenceRoute(caches.stamps));
  app.get(PROCESS_ROUTE, async (req, res) => {
    try {
      const after = visitMark(req, now);
      const visit = { after, waitForRefresh: after !== null };
      const [builder, stamps, history] = await Promise.all([caches.builder, caches.stamps, caches.history].map((c) => c.get(visit)));
      const known = knownLanes(builder, stamps);
      const fleet = { known, ...(await readFleetProjects(projectRoot())) };
      const model = readProjects(projectRoot(), known);
      if (model.configured) fleet.laneIndex = model.laneIndex;
      res.set('cache-control', 'no-store');
      res.json({ generated: new Date(now()).toISOString(), sources: { builder, stamps, history }, fleet });
    } catch (error) {
      res.status(500).json({ error: String(error?.message ?? error) });
    }
  });
  // COMP-COCKPIT-FLEET-PROJECTS-2: which lanes open a Compose project when the left bar selects them.
  app.get(FLEET_ROOTS_ROUTE, async (_req, res) => {
    res.set('cache-control', 'no-store');
    try {
      const [builder, stamps] = await Promise.all([caches.builder.get(), caches.stamps.get()]);
      const known = knownLanes(builder, stamps);
      const model = readProjects(projectRoot(), known);
      if (model.configured) return res.json({ roots: fleetRootsFromModel(model, known), error: null });
      res.json(await readFleetRoots(projectRoot(), known, defaultRoots));
    } catch (error) {
      res.status(500).json({ error: String(error?.message ?? error) });
    }
  });
  // COMP-COCKPIT-PROJECT-MODEL-1: read-only, from disk on every request (contract: docs/features/COMP-COCKPIT-PROJECT-MODEL-1).
  const modelNow = async () => {
    const [builder, stamps] = await Promise.all([caches.builder.get(), caches.stamps.get()]);
    return readProjects(projectRoot(), knownLanes(builder, stamps), { enrolledView: true });
  };
  app.get(PROJECTS_ROUTE, async (_req, res) => {
    res.set('cache-control', 'no-store');
    try { res.json(await modelNow()); } catch (error) { res.status(500).json({ error: String(error?.message ?? error) }); }
  });
  const findProject = async (req, res) => {
    const model = await modelNow();
    const project = model.projects.find((p) => p.name === req.params.name);
    if (!project) res.status(404).json({ error: `unknown project: ${String(req.params.name).slice(0, 80)}` });
    return project ?? null;
  };
  app.get(`${PROJECTS_ROUTE}/:name/graph`, async (req, res) => {
    res.set('cache-control', 'no-store');
    try {
      const project = await findProject(req, res);
      if (!project) return;
      const lane = typeof req.query.lane === 'string' && req.query.lane ? req.query.lane : null;
      res.json(buildProjectGraph(project, { lane }));
    } catch (error) { res.status(500).json({ error: String(error?.message ?? error) }); }
  });
  // F-04: the merged map as a page of its own, from the same records the map is drawn from. Writes nothing.
  app.post(`${PROJECTS_ROUTE}/:name/graph/export`, express.json({ limit: '2mb' }), async (req, res) => {
    try {
      const project = await findProject(req, res);
      if (!project) return;
      const { items, connections } = buildProjectGraph(project);
      sendExport(res, () => exportShown({ root: project.root, project: project.name, items, connections }, req.body ?? {}));
    } catch (error) { res.status(500).json({ error: String(error?.message ?? error) }); }
  });
  app.get(`${PROJECTS_ROUTE}/:name/doc`, async (req, res) => {
    res.set('cache-control', 'no-store');
    try {
      const project = await findProject(req, res);
      if (!project) return;
      const { status, body } = readProjectDoc(project, String(req.query.id ?? ''));
      res.status(status).json(body);
    } catch (error) { res.status(500).json({ error: String(error?.message ?? error) }); }
  });
  // U3: the loopback link for the Publish control. Takes no input (query, body and Host are ignored), reads only env
  // and the checkout check, writes nothing, and carries no Process data. Mounted only here, so not in remote mode.
  app.get(PUBLISH_ROUTE, (_req, res) => {
    res.set('cache-control', 'no-store');
    try {
      res.json(buildPointer({ env, hasSourceCheckout, now }));
    } catch (error) {
      if (!(error instanceof PublishRefused)) return res.status(500).json({ error: 'publish failed' });
      warn(`${LOG} publish refused: ${error.message}`);
      res.status(409).json({ error: error.message });
    }
  });
  // COMP-COCKPIT-FLEET-PROJECTS-1: the left bar's PROJECTS list. The body names lanes only; the file is fixed.
  app.post(FLEET_PROJECTS_ROUTE, express.json({ limit: '16kb' }), async (req, res) => {
    res.set('cache-control', 'no-store');
    if (!localCaller(req)) return res.status(403).json({ error: 'loopback callers only' });
    try {
      const [builder, stamps] = await Promise.all([caches.builder.get(), caches.stamps.get()]);
      const checked = checkFleetProjects(req.body, knownLanes(builder, stamps));
      if (checked.error) return res.status(400).json({ error: checked.error });
      const root = projectRoot();
      const text = await readIfExists(join(root, '.compose', 'compose.json'));
      if (text === null) {
        try { if (!(await stat(join(root, '.compose'))).isDirectory()) throw new Error(); } catch { return res.status(409).json({ error: 'the project has no .compose directory' }); }
      } else {
        try { JSON.parse(text); } catch { return res.status(409).json({ error: 'compose.json is not JSON: not overwriting it' }); }
      }
      writeComposeJson(root, { fleet: { projects: checked.projects } });
      info(`${LOG} fleet.projects saved (${checked.projects.length})`);
      res.json({ projects: checked.projects });
    } catch (error) {
      warn(`${LOG} fleet.projects not saved: ${String(error?.message ?? error)}`);
      res.status(500).json({ error: 'not saved' });
    }
  });
  return true;
}
