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
import { getTargetRoot } from './project-root.js';
import { fileSnapshot, fileAttempts, attemptReaders } from './unit-file-evidence.js';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import YAML from 'yaml';
import { createSourceCache } from './fleet-routes.js';
import { resolveProcessSources } from './process-routes.js';
import { ledgerPath } from './decisions-routes.js';
import {queueSources} from '../lib/queue-sources.js';
import { queueIdentities } from '../lib/queue-identities.js';
import { laneRows } from '../lib/process-metrics.js';
import { parseLedger } from '../lib/decisions-ledger.js';
import {
  buildUnitRecord, checkUnitId, fileKind, ledgerEntriesFor, parseLandTsv, TEXT_CAP_BYTES, verdictLine, waveOf, waveStepOf,
} from '../lib/unit-record.js';

export const UNIT_RECORD_ROUTE = '/api/units/:id/record';
export const UNIT_FILE_ROUTE = '/api/units/:id/file';
const TTL_MS = 120_000; // the stamps TTL of /api/units/index
const why = (e) => (e?.code === 'ENOENT' ? 'not found' : `unreadable (${String(e?.code ?? e?.message ?? e).slice(0, 120)})`);

// 1. Source readers ----------------------------------------------------------------------------------------------------

/** Every lane's raw stamp rows -> `Map(id -> {row, lane})` with duplicate identities excluded across lanes. */
export async function readStampRows({ queuesDir, extra = [] }) {
  const names = (await readdir(queuesDir)).filter((n) => n.endsWith('-units.json')).sort();
  const files = queueSources(queuesDir, names, extra);
  const identities = queueIdentities();
  const faults = [];
  for (const [lane, path, source] of files) {
    let doc;
    try { doc = JSON.parse(await readFile(path, 'utf8')); } catch (e) { faults.push(`${lane}: ${e instanceof SyntaxError ? 'not JSON' : why(e)}`); continue; }
    const { rows, skipped, error } = laneRows(doc);
    if (error) { faults.push(`${lane}: ${error}`); continue; }
    if (doc.units && !Array.isArray(doc.units) &&
        Object.entries(doc.units).some(([id, row]) => row?.id != null && row.id !== id))
      faults.push(lane + ': inconsistent unit identity');
    if (skipped || rows.some(r => r.id == null || !String(r.id).trim())) faults.push(lane + ': missing unit identity');
    for (const row of rows) if (row.id != null) identities.add(String(row.id), { row, lane, source });
  }
  const disputes = identities.report();
  for (const entry of disputes) faults.push('duplicate unit identity');
  return { byId: identities.byId, faults, disputes };
}

/** The ledger parsed once per (mtime, size); `{entries}` or throws. */
export function ledgerReader(file, now = Date.now) {
  let memo = null;
  return async () => {
    const s = await stat(file);
    const key = `${s.mtimeMs}:${s.size}`;
    if (memo?.key !== key) memo = { key, entries: parseLedger(await readFile(file, 'utf8'), { now: now() }) };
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

async function folderJobs(folder) {
  const metas = []; const exits = {};
  for (const n of folder.names) {
    try {
      if (n.endsWith('.job.json')) metas.push(JSON.parse(await readFile(join(folder.dir, n), 'utf8')));
      else if (n.endsWith('.exit')) exits[n.slice(0, -'.exit'.length)] = await readFile(join(folder.dir, n), 'utf8');
    } catch { /* a half-written meta is skipped; the count below still names the folder as read */ }
  }
  return { metas, exits };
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

export async function loadUnitRecord(id, { unitsDir, stamps, landFile, ledger, now }) {
  const sources = {};
  const stamp = await leg(sources, 'stamps', async () => {
    const e = await stamps(); if (!e.value) throw new Error(e.error ?? 'stamps unavailable');
    if (e.value.faults.length) sources.stamps = `partial (${e.value.faults.join('; ').slice(0, 200)})`;
    const conflict = e.value.disputes?.find(entry => entry.id === id);
    if (conflict) sources.stamps = 'Disputed unit identity in ' + conflict.occurrences.map(r=>r.lane).join(', ');
    return e.value.byId.get(id) ?? null;
  }, null);
  const landRows = await leg(sources, 'land outcomes', async () => parseLandTsv(await readFile(landFile, 'utf8')).filter((r) => r.unit === id), []);
  const folder = await leg(sources, 'unit folder', () => unitFolder(unitsDir, id), null);
  if (folder === null && sources['unit folder'] === 'ok') sources['unit folder'] = 'not found';
  const files = folder ? await leg(sources, 'record files', () => recordFiles(folder), []) : [];
  const { metas, exits } = folder ? await leg(sources, 'jobs', () => folderJobs(folder), { metas: [], exits: {} }) : { metas: [], exits: {} };
  const brief = files.find((f) => f.name === 'brief.md');
  const wave = brief?.header ? await leg(sources, 'wave', () => readWave(unitsDir, brief.header, id), null) : null;
  if (files.length) {
    const attempts = await leg(sources, 'review evidence', () => attemptReaders(getTargetRoot(), id, folder.dir), []);
    for (const file of files) file.attempts = fileAttempts(file, attempts);
  }
  const ledgerRows = await leg(sources, 'ledger', async () => ledgerEntriesFor(await ledger(), id), []);
  const known = stamp || folder || landRows.length;
  if (!known) return null;
  return buildUnitRecord({ id, row: stamp?.row ?? null, lane: stamp?.lane ?? null, landRows, files, jobMetas: metas, exits, wave, ledger: ledgerRows, sources, now: now() });
}

/** One record file's text: `{name, kind, size, text, truncated}`; throws `{status, message}` on a refusal. */
export async function readUnitFile(unitsDir, id, name, revision) {
  try { return await readVersion(unitsDir, id, name, revision); }
  catch (e) { throw fileFailure(e); }
}

function fileFailure(e) {
  if (e.status) return e;
  const [status, message] = ['EACCES','EPERM','ELOOP'].includes(e.code) ? [403,'Access denied']
    : e.code === 'ENOENT' ? [404,'File no longer available'] : [500,'File unreadable'];
  return Object.assign(new Error(message), { status });
}

async function readVersion(unitsDir, id, name, revision) {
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
  const { head:buf, revision:actual, size } = await fileSnapshot(path, TEXT_CAP_BYTES);
  if (revision !== undefined && actual !== revision) throw fail(409, 'File changed. Refresh the unit record to see the new revision.');
  if (buf.subarray(0, 8192).includes(0)) throw fail(415, `${name} is binary, not shown`);
  return { name, kind: fileKind(name), size, revision: actual, text: buf.toString('utf8'), truncated: size > TEXT_CAP_BYTES };
}

// 3. Routes ------------------------------------------------------------------------------------------------------------

/** Returns true when mounted, false when skipped (remote mode). */
export function attachUnitRecordRoutes(app, {
  remote = false, env = process.env, sources = resolveProcessSources(env), now = Date.now, warn = console.warn, info = console.log, ttlMs = TTL_MS,
} = {}) {
  if (remote) return false;
  const opsRoot = dirname(sources.queuesDir);
  const unitsDir = env.COMPOSE_UNIT_INDEX_UNITS_DIR || join(opsRoot, 'units');
  const landFile = env.COMPOSE_UNIT_RECORD_LAND_FILE || join(homedir(), '.claude/session-state/land-repo/land-time.tsv');
  const stamps = createSourceCache('unit-record-stamps', () => readStampRows(sources), { ttlMs, now, warn, info, logPrefix: '[unit-record]' });
  const deps = { unitsDir, landFile, now, stamps: () => stamps.get(), ledger: ledgerReader(ledgerPath(env, opsRoot), now) };
  const checked = (req, res) => {
    const c = checkUnitId(req.params.id);
    if (!c.ok) res.status(c.status).json({ error: c.why });
    return c.ok;
  };
  app.get(UNIT_RECORD_ROUTE, async (req, res) => {
    if (!checked(req, res)) return;
    try {
      const record = await loadUnitRecord(req.params.id, deps);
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
