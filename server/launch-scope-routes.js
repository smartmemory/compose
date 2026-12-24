/**
 * launch-scope-routes.js — the Launch button for filed units and wave steps (COMP-LAUNCH-SCOPE-1). Loopback only, absent in
 * remote mode. Compose is a CLIENT of the ops launcher, like the CLI: it adds no launch path and decides no gate.
 *   GET  /api/launch/list     ready units and wave steps, each launchable or not with why; read-only (stamps, briefs, wave
 *                             files, Stratum run files, and `cadence_list.py check --json` for the author hold line)
 *   GET  /api/launch/plan     ?kind=unit&id= | ?kind=wave&wave=&step=   the argv that WOULD run, its plain words and planHash;
 *                             starts nothing
 *   POST /api/launch          {kind, id | wave+step, planHash} behind the sensitive token: re-reads everything, rebuilds the
 *                             approval, refuses if the contents differ, then shares the durable start claim and returns the
 *                             job identity or the launcher's explicit refusal
 * The argv comes only from server reads (`lib/launch-scope.js`); the browser sends a target, never a path, flag or value.
 */
import { declaredLink } from '../lib/unit-index.js';
import { hash } from '../lib/roadmap-journal.js';
import { attachRoadmapDispatch, filedPlans } from './roadmap-dispatch.js';
import { execFile } from 'node:child_process';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import YAML from 'yaml';
import { readAttempts, readPrograms } from './launch-attempts.js';
import { resolveProcessSources } from './process-routes.js';
import { readStampRows } from './unit-record-routes.js';
import { requireSensitiveToken } from './security.js';
import { checkUnitId, waveStepOf } from '../lib/unit-record.js';
import {
  briefHeader, isReadyRow, isStartedRow, LAUNCHERS, parseTarget,
  unitEntry, unitPrerequisites, waveStepState,
} from '../lib/launch-scope.js';

export const LAUNCH_LIST_ROUTE = '/api/launch/list';
export const LAUNCH_PLAN_ROUTE = '/api/launch/plan';
export const LAUNCH_ROUTE = '/api/launch';
const HOLD_TIMEOUT_MS = 15_000;
const LAUNCH_TIMEOUT_MS = 180_000;
const why = (e) => (e?.code === 'ENOENT' ? 'not found' : String(e?.code ?? e?.message ?? e).slice(0, 160));

// 1. Config ------------------------------------------------------------------------------------------------------------

/** Server-side paths only (env, never the request). */
export function launchConfig(env = process.env, sources = resolveProcessSources(env)) {
  const opsRoot = dirname(sources.queuesDir);
  const home = env.HOME || homedir();
  return {
    sources,
    python: env.COMPOSE_LAUNCH_PYTHON || 'python3',
    scriptsDir: env.COMPOSE_LAUNCH_SCRIPTS_DIR || join(home, '.claude/scripts'),
    unitsDir: env.COMPOSE_UNIT_INDEX_UNITS_DIR || join(opsRoot, 'units'),
    queuesDir: sources.queuesDir,
    cwd: env.COMPOSE_LAUNCH_CWD || dirname(opsRoot),
    claimsDir: env.WAVE_CLAIMS_DIR || join(home, '.claude/session-state/wave-claims'),
    stratumRoot: env.STRATUM_STATE_ROOT || join(home, '.stratum/ts/flows'),
  };
}

/** Run a file with an argument list (never a shell). Resolves `{code, stdout, stderr, signal}`. */
export function runFile(file, args, { timeout, env }) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, env, maxBuffer: 1024 * 1024, shell: false }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || (err && typeof err.code !== 'number' ? String(err.message) : ''), signal: err?.signal ?? null });
    });
  });
}

/** The child env: the server's, minus Compose's own API token (the launcher never needs it). */
const childEnv = (env) => { const e = { ...env }; delete e.COMPOSE_API_TOKEN; delete e.COMPOSE_SM_KEY; return e; };

// 2. Reads -------------------------------------------------------------------------------------------------------------

/**
 * The brief text, or null (no brief). The folder and the brief must be plain (no symlink) and resolve inside `unitsDir`, the same
 * rule as the record route: the launcher reads the path this builds, so a link must not point it at another file. Throws otherwise.
 */
async function readBrief(unitsDir, id) {
  const dir = join(unitsDir, id); const path = join(dir, 'brief.md');
  let st;
  try { st = await lstat(dir); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; }
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('unit folder is not a plain directory');
  try { st = await lstat(path); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; }
  if (!st.isFile() || st.isSymbolicLink()) throw new Error('brief.md is not a plain file');
  const [real, base] = await Promise.all([realpath(path), realpath(unitsDir)]);
  if (!real.startsWith(base + sep)) throw new Error('brief resolves outside the units directory');
  // Preserve BOM and CRLF. Never replace malformed bytes before approval.
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(path));
}

async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; }
}

/** `{step, state}` for a unit's wave step, read from the wave file, wave_plan's claims file and Stratum's run file. */
async function readWaveStep(cfg, waveId, unitId) {
  if (!checkUnitId(waveId).ok) return { step: null, state: { choosable: false, why: 'wave id not in the checked form' } };
  const raw = await readFile(join(cfg.unitsDir, waveId, 'wave.stratum.yaml'), 'utf8');
  const doc = YAML.parse(raw);
  const step = waveStepOf(doc, unitId)?.step ?? null;
  if (!step) return { step: null, state: null };
  const claims = await readJson(join(cfg.claimsDir, `${waveId}.json`));
  const runId = claims?.run_id;
  const run = runId && /^[A-Za-z0-9-]{1,80}$/.test(runId) ? await readJson(join(cfg.stratumRoot, `${runId}.json`)) : null;
  return { step, approval:hash([raw,runId,run?.steps?.[step]?.dispatchToken]), state: waveStepState({ claims, run, step }) };
}

/** Both launcher scripts present as files: `null`, or the cause. */
async function launcherProblem(cfg) {
  for (const l of Object.values(LAUNCHERS)) {
    const p = join(cfg.scriptsDir, l.script);
    try { if (!(await stat(p)).isFile()) return `launcher ${p} is not a file`; } catch (e) { return `launcher not found at ${p} (${why(e)})`; }
  }
  return null;
}

/** The author hold line from `cadence_list.py check --json` (read-only): `{decision, line}` or `{decision:'unknown', line}`. */
async function holdFor(cfg, entry, run) {
  if (!entry.launchable || entry.workKind !== 'author') return null;
  const r = await run(cfg.python, [join(cfg.scriptsDir, 'cadence_list.py'), 'check', entry.id, '--work-kind', 'author', '--json'], { timeout: HOLD_TIMEOUT_MS });
  try {
    const doc = JSON.parse(r.stdout);
    return { decision: String(r.code === 2 ? 'hold' : r.code === 0 ? doc.decision ?? 'unknown' : 'unknown'), line: String(doc.line ?? doc.why ?? '').slice(0, 600) };
  } catch { return { decision: 'unknown', line: `cadence_list check gave no reading (exit ${r.code}): ${(r.stderr || r.stdout).trim().slice(0, 300)}` }; }
}

/** Every ready, undispatched unit as an entry, plus the read faults. `withHolds` runs the Cadence check per launchable author entry. */
export async function loadLaunchables(cfg, { run, withHolds = true, attempts = null }) {
  const sources = {};
  const launcher = await launcherProblem(cfg);
  sources.launcher = launcher ?? 'ok';
  let r, rows, disputes;
  try {
    r = await readStampRows(cfg.sources);
    // readStampRows already excludes every disputed ID. Other faults can hide a second owner.
    disputes = r.disputes.filter(d => checkUnitId(d.id).ok);
    sources.disputed = disputes.length;
    sources.readable = r.disputes.length === r.faults.length;
    rows = r.byId; sources.stamps = r.faults.length ? `partial (${r.faults.join('; ').slice(0, 200)})` : 'ok';
  } catch (e) { sources.stamps = `unreadable: ${why(e)}`; return { entries: [], sources, readOnly: true }; }
  const entries = [];
  for (const [id, { row, lane }] of rows) {
    if (!checkUnitId(id).ok) continue;
    // A unit started from here leaves the ready list; it comes back as one that can be tried again.
    const attempt = isReadyRow(row) || isStartedRow(row) ? attempts?.of(id) : null;
    if (!isReadyRow(row) && !attempt) continue;
    let brief = null; let wave = null;
    try { brief = await readBrief(cfg.unitsDir, id); } catch (e) { entries.push({ id, lane, kind: 'unit', launchable: false, why: `brief unreadable: ${why(e)}` }); continue; }
    const w = brief ? briefHeader(brief).wave : null;
    if (w) { try { wave = await readWaveStep(cfg, w, id); } catch (e) { wave = { step: null, state: { choosable: false, why: `wave file unreadable: ${why(e)}` } }; } }
    let priorJobs = [];
    try { priorJobs = (await readdir(join(cfg.unitsDir, id))).filter((n) => n.endsWith('.job.json')).map((n) => n.slice(0, -'.job.json'.length)); } catch (e) { if (e?.code !== 'ENOENT') priorJobs = [`unreadable folder: ${why(e)}`]; }
    const entry = unitEntry({ id, row, lane, brief, wave, priorJobs, attempt, prerequisites: unitPrerequisites(row, rows, r.disputes) });
    Object.defineProperties(entry, {
      approvalBrief: { value:hash(brief) }, approvalWave: { value:wave?.approval??null },
    });
    Object.assign(entry, declaredLink(row));
    if (entry.launchable && (!sources.readable || cfg.sources.extra?.some(([name,path])=>name===lane && path!==join(cfg.queuesDir,lane+'-units.json'))))
      Object.assign(entry, { launchable:false, why: sources.readable ? 'Supplemental queue cannot be launched using the default path' : 'Queue identity check incomplete' });
    entries.push(entry);
  }
  const readOnly = Boolean(launcher);
  if (readOnly) for (const e of entries) if (e.launchable) Object.assign(e, { launchable: false, why: launcher });
  if (withHolds) await Promise.all(entries.map(async (e) => { e.hold = await holdFor(cfg, e, run); }));
  entries.sort((a, b) => Number(b.launchable) - Number(a.launchable) || a.id.localeCompare(b.id));
  return { entries, sources, readOnly, disputes };
}

// 3. Routes ------------------------------------------------------------------------------------------------------------

/** Returns true when mounted, false when skipped (remote mode). `run` is injectable so tests use a stub launcher. */
export function attachLaunchScopeRoutes(app, {
  remote = false, env = process.env, cfg = launchConfig(env), run = (f, a, o) => runFile(f, a, { ...o, env: childEnv(env) }),
  guard = requireSensitiveToken, log = console.log, standalone = false, programs = readPrograms,
} = {}) {
  if (remote) return false;
  let inFlight = false;
  const ctx = {
    cfg, guard, standalone, env: childEnv(env),
    brief: id => readBrief(cfg.unitsDir, id),
    attempts: root => readAttempts(root, cfg.unitsDir, programs),
    load: attempts => loadLaunchables(cfg, { run, attempts }),
    execute: argv => run(argv[0], argv.slice(1), { timeout: LAUNCH_TIMEOUT_MS }),
    async exclusive(fn) {
      if (inFlight) throw Error('A launch is already in progress');
      inFlight = true;
      try { return await fn(); } finally { inFlight = false; }
    },
  };
  attachRoadmapDispatch(app,ctx);
  const plans=filedPlans(ctx);
  const fail = (res, status, error) => res.status(status).json({ error });
  const problem = (res, e) => res.status(e.status ?? 409).json({
    error: e.code ? 'Launch check unavailable' : String(e.message).slice(0,300),
    ...(e.notSubmitted && { notSubmitted: true }),
  });

  app.get(LAUNCH_LIST_ROUTE, async (req, res) => {
    res.set('cache-control', 'no-store');
    try { res.json(await plans.list(req)); } catch (e) { problem(res, e); }
  });

  app.get(LAUNCH_PLAN_ROUTE, async (req, res) => {
    res.set('cache-control', 'no-store');
    const q = req.query.kind === 'wave' ? { kind: 'wave', wave: req.query.wave, step: req.query.step } : { kind: req.query.kind, id: req.query.id };
    const t = parseTarget(q, { needHash: false });
    if (!t.ok) return fail(res, t.status, t.why);
    try { res.json(await plans.preview(req,t.target)); } catch(e){problem(res,e);}
  });

  app.post(LAUNCH_ROUTE, guard, async (req, res) => {
    res.set('cache-control', 'no-store');
    const t = parseTarget(req.body);
    if (!t.ok) return fail(res, t.status, t.why);
    if (inFlight) return fail(res, 429, 'a launch from this Compose is already running; wait for its answer');
    try {
      const out = await plans.launch(req,t.target,t.planHash);
      log(`[launch-scope] ${out.unit}: ${out.ok ? 'accepted' : 'refused'}`);
      res.status(out.ok ? 200 : 422).json(out);
    } catch(e) { problem(res,e); }
  });
  return true;
}
