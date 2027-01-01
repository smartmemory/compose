/**
 * unit-record-routes.js — one unit's record and its record files (COMP-UNIT-RECORD-PANEL-1). Loopback reads of the ops
 * tree, absent in remote mode, read-only:
 *   GET /api/units/:id/record        the join of `lib/unit-record.js` (why, waits on, verdicts, last events, job, files)
 *   GET /api/units/:id/file?name=    one record file's text (brief / report / review / verdict / real-use-notes *.md),
 *                                    capped at TEXT_CAP_BYTES, binary refused
 * The id is checked (`checkUnitId`) before any path is built; a file name must match `FILE_RE` AND be in the folder's own
 * listing; the folder and the file must be real (no symlink) and resolve inside the units directory.
 */
import { lstat, open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { getStartupRoot, getTargetRoot } from './project-root.js';
import { decisionWritersOf } from '../lib/ops-settings.js';
import { fileSnapshot, fileAttempts, attemptReaders } from './unit-file-evidence.js';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import YAML from 'yaml';
import { createSourceCache } from './fleet-routes.js';
import { resolveProcessSources } from './process-routes.js';
import { ledgerPath } from './decisions-routes.js';
import { listNotFound, queueSources } from '../lib/queue-sources.js';
import { queueIdentities } from '../lib/queue-identities.js';
import { laneRows } from '../lib/process-metrics.js';
import { parseLedger } from '../lib/decisions-ledger.js';
import { jobReading, readPrograms } from '../lib/job-life.js';
import {
  buildUnitRecord, checkUnitId, fileKind, ledgerEntriesFor, parseLandTsv, TEXT_CAP_BYTES, verdictLine, waveOf, waveStepOf,
} from '../lib/unit-record.js';

/** The folder that holds one folder per unit. */
export const unitsDirOf = (env = process.env, sources = resolveProcessSources(env)) =>
  env.COMPOSE_UNIT_INDEX_UNITS_DIR || join(dirname(sources.queuesDir), 'units');

export const UNIT_RECORD_ROUTE = '/api/units/:id/record';
export const UNIT_FILE_ROUTE = '/api/units/:id/file';
const JOB_DEPTH = 4; // folders below the unit folder that are read for job files
const TTL_MS = 120_000; // the stamps TTL of /api/units/index
const why = (e) => (e?.code === 'ENOENT' ? 'not found' : `unreadable (${String(e?.code ?? e?.message ?? e).slice(0, 120)})`);

/** A work item that is filed more than once, for a person. An id that is not shown elsewhere is not named here either. */
export const repeatedWords = ({ id, occurrences }) =>
  `${checkUnitId(id).ok ? `The work item ${id}` : 'A work item'} is filed ${occurrences.length} times (in ${[...new Set(occurrences.map((o) => o.lane))].join(', ')}). Keep one of the entries. Until then its state is not shown.`;

// 1. Source readers ----------------------------------------------------------------------------------------------------

/** Every lane's raw stamp rows -> `Map(id -> {row, lane})` with duplicate identities excluded across lanes. */
export async function readStampRows({ queuesDir, queuesExpected = () => true, extra = [] }) {
  const expected = queuesExpected();
  let names;
  try { names = (await readdir(queuesDir)).filter((n) => n.endsWith('-units.json')).sort(); } catch (e) {
    if (expected || e?.code !== 'ENOENT') throw e;
    names = []; // no such folder was ever here: only the extra lists count
  }
  const files = queueSources(queuesDir, names, extra);
  const identities = queueIdentities();
  const faults = [];
  const broken = new Set(); // lanes whose file could not be read, in whole or in part
  let read = 0; // lane files that gave their rows
  const fault = (lane, words) => { broken.add(lane); faults.push(words); };
  const entries = []; // every row read, kept so a repeated id can be read in the lane that was chosen
  for (const [lane, path, source, setting] of files) {
    let doc;
    try { doc = JSON.parse(await readFile(path, 'utf8')); } catch (e) { fault(lane, e?.code === 'ENOENT' && setting ? listNotFound(lane, setting) : `${lane}: ${e instanceof SyntaxError ? 'not JSON' : why(e)}`); continue; }
    const { rows, skipped, error } = laneRows(doc);
    if (error) { fault(lane, `${lane}: ${error}`); continue; }
    read++;
    if (doc.units && !Array.isArray(doc.units) &&
        Object.entries(doc.units).some(([id, row]) => row?.id != null && row.id !== id))
      fault(lane, lane + ': inconsistent unit identity');
    if (skipped || rows.some(r => r.id == null || !String(r.id).trim())) fault(lane, lane + ': missing unit identity');
    for (const row of rows) if (row.id != null) {
      identities.add(String(row.id), { row, lane, source });
      entries.push({ id: String(row.id), row, lane });
    }
  }
  const disputes = identities.report();
  faults.push(...disputes.map(repeatedWords));
  const inLane = (id, lane) => entries.filter((e) => e.id === id && e.lane === lane).map((e) => e.row);
  return { byId: identities.byId, faults, disputes, inLane, broken: [...broken], read };
}

/** The ledger parsed once per (mtime, size); `{entries}` or throws. */
export function ledgerReader(file, now = Date.now, writers = undefined) {
  let memo = null;
  return async () => {
    const s = await stat(file);
    const key = `${s.mtimeMs}:${s.size}`;
    if (memo?.key !== key) memo = { key, entries: parseLedger(await readFile(file, 'utf8'), { now: now(), writers }) };
    return memo.entries;
  };
}

/** The unit folder, if it is a real directory inside `unitsDir`: `{dir, names}` or null (no folder). Throws on a bad folder. */
async function unitFolder(unitsDir, id) {
  const dir = join(unitsDir, id);
  let st;
  try { st = await lstat(dir); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; }
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('unit folder is not a plain directory');
  const [real, base] = await Promise.all([realpath(dir), realpath(unitsDir)]);
  if (!real.startsWith(base + sep)) throw new Error('unit folder resolves outside the units directory');
  return { dir: real, names: await readdir(real) };
}

/** Record files of the folder with their VERDICT line: `[{name, kind, size, mtimeMs, verdict}]`. */
async function recordFiles(folder) {
  const out = [];
  for (const name of folder.names.filter((n) => fileKind(n)).sort()) {
    const st = await lstat(join(folder.dir, name));
    if (!st.isFile() || st.isSymbolicLink()) continue;
    try {
      const { head, revision, size, mtimeMs } = await fileSnapshot(join(folder.dir, name), TEXT_CAP_BYTES * 4);
      out.push({ name, kind:fileKind(name), size, mtimeMs, revision, verdict:verdictLine(head.toString('utf8')),
        ...(name === 'brief.md' ? { header:head.subarray(0,16384).toString('utf8') } : {}) });
    } catch (e) {
      const unavailable = fileFailure(e);
      out.push({ name, kind:fileKind(name), size:st.size, mtimeMs:st.mtimeMs, unavailable:unavailable.message });
    }
  }
  return out;
}

/** The jobs of a folder and of its subfolders (a unit keeps the files of a later pass in one). The end of a job stands beside it. */
async function folderJobs({ dir, names }, endOfJob, depth = 0) {
  const metas = []; const exits = {}; const inner = [];
  for (const n of names) {
    try {
      if (n.endsWith('.job.json')) metas.push(JSON.parse(await readFile(join(dir, n), 'utf8')));
      else if (n.endsWith('.exit')) exits[n.slice(0, -'.exit'.length)] = await readFile(join(dir, n), 'utf8');
    } catch { /* a half-written meta is skipped; the count below still names the folder as read */ }
  }
  // A job record says "running" for ever: one whose program is gone without a last word came to its end all the same.
  for (const meta of metas) if (meta?.pid && !exits[meta.label]) meta.lostAt = endOfJob(dir, meta.label)?.at;
  if (depth < JOB_DEPTH) {
    const folders = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && !/^(\.|node_modules$)/.test(e.name));
    for (const { name } of folders) {
      const sub = join(dir, name);
      inner.push(...await folderJobs({ dir: sub, names: await readdir(sub) }, endOfJob, depth + 1));
    }
  }
  return [...metas.map((meta) => ({ ...meta, exit: exits[meta?.label] })), ...inner];
}

/** The Stratum run a started wave runs in and its finished steps, from the launcher's claims file; no run before its start. The wave id is checked by `waveOf`. */
async function readWaveRun(claimsDir, wave) {
  let text;
  try { text = await readFile(join(claimsDir, `${wave}.json`), 'utf8'); } catch (e) { if (e?.code === 'ENOENT') return { run: null, done: [] }; throw e; }
  const doc = JSON.parse(text);
  const run = doc?.run_id;
  return {
    run: typeof run === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(run) ? run : null,
    done: Object.entries(doc?.claims ?? {}).filter(([, c]) => c?.status === 'done').map(([step]) => step),
  };
}

async function readWave(unitsDir, briefText, id) {
  const wave = waveOf(briefText);
  if (!wave) return null;
  const doc = YAML.parse(await readFile(join(unitsDir, wave, 'wave.stratum.yaml'), 'utf8'));
  const step = waveStepOf(doc, id);
  return { wave, step: step?.step ?? null, after: step?.after ?? [] };
}

// 2. The record --------------------------------------------------------------------------------------------------------

/** Runs `fn`, records `ok` or why it failed under `sources[name]`, returns its value or `fallback`. */
async function leg(sources, name, fn, fallback) {
  try { const v = await fn(); sources[name] = sources[name] ?? 'ok'; return v; } catch (e) { sources[name] = why(e); return fallback; }
}

export async function loadUnitRecord(id, { unitsDir, claimsDir, stamps, landFile, ledger, now, programs, lane: chosen = null }) {
  const sources = {};
  let filed = null; // the lanes of an id that is filed more than once
  let stampLanes = null; // the lanes whose stamp file did not read
  let stateOfUnit = null; // the state of another unit, for the ones this unit waits on
  let chosenRow = null; // the one entry of a repeated id in the chosen lane
  let otherLane = null; // where a once-filed id stands when that is not the chosen lane
  const stamp = await leg(sources, 'stamps', async () => {
    const e = await stamps(); if (!e.value) throw new Error(e.error ?? 'stamps unavailable');
    // A repeated id is not a failed read: the files were read, and the record says how often the work is filed.
    const repeated = new Set(e.value.disputes?.map(repeatedWords));
    const faults = e.value.faults.filter((f) => !repeated.has(f));
    if (faults.length) {
      sources.stamps = `${e.value.read === 0 ? 'unreadable' : 'partial'} (${faults.join('; ').slice(0, 200)})`;
      stampLanes = e.value.broken;
    }
    const conflict = e.value.disputes?.find(entry => entry.id === id);
    stateOfUnit = (other) => (e.value.disputes?.some((d) => d.id === other) ? 'filed more than once' : e.value.byId.get(other)?.row?.state ?? null);
    if (conflict) filed = conflict.occurrences.map((r) => r.lane);
    const own = conflict && chosen ? e.value.inLane(id, chosen) : [];
    if (own.length === 1) chosenRow = own[0];
    const found = e.value.byId.get(id) ?? null;
    if (found && chosen && found.lane !== chosen) { otherLane = found.lane; return null; }
    return found;
  }, null);
  const landRows = await leg(sources, 'land outcomes', async () => parseLandTsv(await readFile(landFile, 'utf8')).filter((r) => r.unit === id), []);
  const folder = await leg(sources, 'unit folder', () => unitFolder(unitsDir, id), null);
  if (folder === null && sources['unit folder'] === 'ok') sources['unit folder'] = 'not found';
  const files = folder ? await leg(sources, 'record files', () => recordFiles(folder), []) : [];
  const { endOfJob } = jobReading({ programs });
  const metas = folder ? await leg(sources, 'jobs', () => folderJobs(folder, (dir, label) => {
    try { return endOfJob(dir, label); } catch (e) {
      sources.jobs = `partial (${e.code === 'NO_PROGRAMS' ? e.message : why(e)}, so a job that died can still read "running")`;
      return null;
    }
  }), []) : [];
  const brief = files.find((f) => f.name === 'brief.md');
  const wave = brief?.header ? await leg(sources, 'wave', () => readWave(unitsDir, brief.header, id), null) : null;
  if (brief?.unavailable) sources.wave = 'unreadable (the brief could not be read)';
  if (wave) Object.assign(wave, await leg(sources, 'wave run', () => readWaveRun(claimsDir, wave.wave), { run: null, done: [] }));
  if (files.length) {
    const attempts = await leg(sources, 'review evidence', () => attemptReaders(getTargetRoot(), id, folder.dir), []);
    for (const file of files) file.attempts = fileAttempts(file, attempts);
  }
  const ledgerRows = await leg(sources, 'ledger', async () => ledgerEntriesFor(await ledger(), id), []);
  const known = stamp || filed || folder || landRows.length || otherLane;
  if (!known) return null;
  return buildUnitRecord({ id, row: stamp?.row ?? null, lane: stamp?.lane ?? null, filed, chosen, chosenRow, otherLane, landRows, files, jobMetas: metas, wave, ledger: ledgerRows, sources, stampLanes, stateOfUnit, now: now() });
}

/** One record file's text: `{name, kind, size, text, truncated}`, at most `cap` bytes; throws `{status, message}` on a refusal. */
export async function readUnitFile(unitsDir, id, name, revision, cap = TEXT_CAP_BYTES) {
  try { return await readVersion(unitsDir, id, name, revision, cap); }
  catch (e) { throw fileFailure(e); }
}

function fileFailure(e) {
  if (e.status) return e;
  const [status, message] = ['EACCES','EPERM','ELOOP'].includes(e.code) ? [403,'Access denied']
    : e.code === 'ENOENT' ? [404,'File no longer available'] : [500,'File unreadable'];
  return Object.assign(new Error(message), { status });
}

async function readVersion(unitsDir, id, name, revision, cap) {
  const fail = (status, message) => Object.assign(new Error(message), { status });
  if (!fileKind(name)) throw fail(403, 'only brief, report, review, verdict and real-use-notes .md files are served');
  const folder = await unitFolder(unitsDir, id);
  if (!folder || !folder.names.includes(name)) throw fail(404, `no ${name} in ${id}`);
  const path = join(folder.dir, name);
  const st = await lstat(path);
  if (!st.isFile() || st.isSymbolicLink()) throw fail(403, `${name} is not a plain file`);
  if (revision !== undefined && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision))) {
    throw fail(400, 'Invalid file revision');
  }
  const { head:buf, revision:actual, size } = await fileSnapshot(path, cap);
  if (revision !== undefined && actual !== revision) throw fail(409, 'File changed. Refresh the unit record to see the new revision.');
  if (buf.subarray(0, 8192).includes(0)) throw fail(415, 'This is not a text file.');
  return { name, kind: fileKind(name), size, revision: actual, text: buf.toString('utf8'), truncated: size > cap };
}

/**
 * A unit's paper by the path a wave plan writes for it: `units/<ID>/<name>`, found as the record finds it. Null when
 * `path` is not such a name (`..`, a deeper path, another kind of file) or no such paper is there.
 */
export async function readUnitPaper(unitsDir, path, cap) {
  const [, id, name] = /^units\/([^/]+)\/([^/]+)$/.exec(path) ?? [];
  const allowed = checkUnitId(id);
  if (allowed.status === 400 || !fileKind(name)) return null;
  if (!allowed.ok) throw Object.assign(new Error(allowed.why), { status: allowed.status });
  try { return await readUnitFile(unitsDir, id, name, undefined, cap); } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

// 3. Routes ------------------------------------------------------------------------------------------------------------

/** Returns true when mounted, false when skipped (remote mode). */
export function attachUnitRecordRoutes(app, {
  remote = false, env = process.env, sources = resolveProcessSources(env), now = Date.now, warn = console.warn, info = console.log, ttlMs = TTL_MS, programs = readPrograms,
} = {}) {
  if (remote) return false;
  const opsRoot = dirname(sources.queuesDir);
  const unitsDir = unitsDirOf(env, sources);
  const landFile = env.COMPOSE_UNIT_RECORD_LAND_FILE || join(homedir(), '.claude/session-state/land-repo/land-time.tsv');
  const claimsDir = env.WAVE_CLAIMS_DIR || join(homedir(), '.claude/session-state/wave-claims'); // as launch-scope-routes.js
  const stamps = createSourceCache('unit-record-stamps', () => readStampRows(sources), { ttlMs, now, warn, info, logPrefix: '[unit-record]' });
  const deps = { unitsDir, claimsDir, landFile, now, programs, stamps: () => stamps.get(), ledger: ledgerReader(ledgerPath(env, opsRoot), now, decisionWritersOf(getStartupRoot(), warn)) };
  const checked = (req, res) => {
    const c = checkUnitId(req.params.id);
    if (!c.ok) res.status(c.status).json({ error: c.why });
    return c.ok;
  };
  app.get(UNIT_RECORD_ROUTE, async (req, res) => {
    if (!checked(req, res)) return;
    try {
      const lane = typeof req.query.lane === 'string' && req.query.lane ? req.query.lane : null;
      const record = await loadUnitRecord(req.params.id, { ...deps, lane });
      res.set('cache-control', 'no-store');
      if (!record) return res.status(404).json({ error: `unknown unit: no stamp row, unit folder or land row for ${req.params.id}` });
      res.json(record);
    } catch (e) { res.status(500).json({ error: String(e?.message ?? e).slice(0, 300) }); }
  });
  app.get(UNIT_FILE_ROUTE, async (req, res) => {
    if (!checked(req, res)) return;
    try {
      res.set('cache-control', 'no-store');
      res.json(await readUnitFile(unitsDir, req.params.id, typeof req.query.name === 'string' ? req.query.name : '', req.query.revision));
    } catch (e) { res.status(e.status ?? 500).json({ error: String(e?.message ?? e).slice(0, 300) }); }
  });
  return true;
}
