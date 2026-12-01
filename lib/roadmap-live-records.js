/**
 * roadmap-live-records.js — the live roadmap records loader (COMP-ROADMAP-RECORDS-LOADER-1).
 *
 * Turns the project's text roadmap into the records file every roadmap screen reads, on demand, so a ROADMAP.md edit
 * shows on the next read with no snapshot step. One declared source: the records file is the setting `roadmap.records`
 * (default `.compose/data/roadmap-records.json`), and this loader is its one producer when the project names its
 * roadmap (`paths.roadmap` in `.compose/compose.json`).
 *
 * Cache rule (default by the COMP-ROADMAP-RECORDS-LOADER-1 author, not owner-set): the file is rebuilt when its
 * fingerprint changes (sha1 of the roadmap text, plus the mtimes of the work map, the block rules, the lane stamp files
 * and the units folder) or when it is older than `maxAgeMs` (5 minutes: a new report's VERDICT line inside an existing
 * unit folder changes no mtime we watch). Line dates (`git blame`) are kept in memory per roadmap text hash, so only a
 * roadmap edit pays for a blame. Every build is validated by lib/roadmap-records.js before it is written; an invalid
 * build is never written and the read fails with the errors listed.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync, renameSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildRoadmapRecords, DEFAULT_PATHS } from './roadmap-records-build.js';
import { validateRecords, checkTree } from './roadmap-records.js';

// 1. Settings -----------------------------------------------------------------------------------------------------------
export const DEFAULT_RECORDS_FILE = '.compose/data/roadmap-records.json';
export const MAX_AGE_MS = 5 * 60_000;
const FORMAT = 'roadmap-records-live/1';

const abs = (root, p) => (isAbsolute(p) ? p : join(root, p));

/**
 * The live settings of a project root, or null when the project names no roadmap.
 * `{ source, records, workspace, paths }`: `source` = `paths.roadmap`, `records` = `roadmap.records` (default
 * DEFAULT_RECORDS_FILE), `workspace` = `roadmap.workspace` (default the project root), `paths` = `roadmap.paths`
 * overrides of the work-map side files (workspace-relative).
 */
export function liveRecordsConfig(root, { warn = console.warn } = {}) {
  if (!root) return null;
  const cfgPath = join(root, '.compose', 'compose.json');
  if (!existsSync(cfgPath)) return null;
  let cfg;
  try { cfg = JSON.parse(readFileSync(cfgPath, 'utf8')); } catch (e) {
    warn(`WARNING roadmap records: ${cfgPath} unreadable (${e.message}); no live roadmap`);
    return null;
  }
  const src = cfg?.paths?.roadmap;
  if (typeof src !== 'string' || !src) return null;
  const rm = cfg.roadmap ?? {};
  return {
    root,
    source: abs(root, src),
    records: abs(root, typeof rm.records === 'string' && rm.records ? rm.records : DEFAULT_RECORDS_FILE),
    workspace: abs(root, typeof rm.workspace === 'string' && rm.workspace ? rm.workspace : '.'),
    paths: { ...DEFAULT_PATHS, ...(rm.paths && typeof rm.paths === 'object' ? rm.paths : {}) },
  };
}

// 2. Inputs -------------------------------------------------------------------------------------------------------------
function mtime(p) { try { return statSync(p).mtimeMs; } catch { return null; } }

function fingerprint(cfg, text) {
  const h = createHash('sha1').update(text);
  const ws = cfg.workspace;
  const qdir = join(ws, cfg.paths.queues);
  const stampFiles = existsSync(qdir) ? readdirSync(qdir).filter((n) => n.endsWith('-units.json')).sort() : [];
  for (const p of [cfg.paths.workMap, cfg.paths.blockRules, cfg.paths.units, ...stampFiles.map((n) => join(cfg.paths.queues, n))]) {
    h.update(`\0${p}:${mtime(join(ws, p))}`);
  }
  return h.digest('hex');
}

/** line (1-based) -> author time (epoch sec) of the working file, or null when it is not in a git checkout. */
function blameTimes(file, warn) {
  const r = spawnSync('git', ['-C', dirname(file), 'blame', '--line-porcelain', '--', file], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  if (r.status !== 0) { warn(`WARNING roadmap records: git blame of ${file} failed (${String(r.stderr).trim().slice(0, 120)}); every line dated by the file's mtime`); return null; }
  const times = [null];
  let t = null;
  for (const ln of r.stdout.split('\n')) {
    if (ln.startsWith('author-time ')) t = Number(ln.slice(12));
    else if (ln.startsWith('\t')) times.push(t);
  }
  return times;
}

const blameCache = new Map(); // `${file}:${textHash}` -> times (one entry per file)
function linesDated(file, textHash, warn) {
  const key = `${file}:${textHash}`;
  if (!blameCache.has(key)) {
    for (const k of blameCache.keys()) if (k.startsWith(`${file}:`)) blameCache.delete(k);
    blameCache.set(key, blameTimes(file, warn));
  }
  return blameCache.get(key);
}

// 3. Build --------------------------------------------------------------------------------------------------------------
/** Build the live records document (not written). Throws with every error when the records do not validate. */
export function buildLiveRecords(cfg, { warn = console.warn, now = Date.now() } = {}) {
  const text = readFileSync(cfg.source, 'utf8');
  const textHash = createHash('sha1').update(text).digest('hex');
  const ws = cfg.workspace;
  const mapFile = join(ws, cfg.paths.workMap);
  const fallbackTime = Math.floor((mtime(cfg.source) ?? now) / 1000);
  const built = buildRoadmapRecords({
    text, root: ws, roadmapFile: relative(ws, cfg.source), paths: cfg.paths, warn, fallbackTime,
    times: linesDated(cfg.source, textHash, warn) ?? [],
    mapTimes: existsSync(mapFile) ? (linesDated(mapFile, createHash('sha1').update(readFileSync(mapFile)).digest('hex'), warn) ?? []) : [],
    rulesTime: Math.floor((mtime(join(ws, cfg.paths.blockRules)) ?? now) / 1000),
  });
  const errors = [...validateRecords(built.records), ...checkTree(built.records)];
  if (errors.length) {
    const err = new Error(`roadmap records: ${errors.length} error(s) building from ${cfg.source}:\n  ${errors.slice(0, 50).join('\n  ')}`);
    err.errors = errors;
    throw err;
  }
  return {
    _method: 'COMP-ROADMAP-RECORDS-LOADER-1 live roadmap records, built on demand from the text roadmap by lib/roadmap-live-records.js. The text roadmap stays the source; this file is rebuilt, never edited.',
    format: FORMAT,
    source: { roadmap: relative(ws, cfg.source), workspace: ws, fingerprint: fingerprint(cfg, text), text_sha1: textHash, built: new Date(now).toISOString() },
    counts: built.counts, not_parsed: built.not_parsed, hand_fixes: built.hand_fixes, records: built.records,
  };
}

const headers = new Map(); // records path -> { mtimeMs, source } so a fresh read does not parse the whole file
function readHeader(path) {
  const m = mtime(path);
  if (m == null) return null;
  const memo = headers.get(path);
  if (memo && memo.mtimeMs === m) return memo.source;
  let source = null;
  try { const d = JSON.parse(readFileSync(path, 'utf8')); source = d?.format === FORMAT ? d.source : null; } catch { source = null; }
  headers.set(path, { mtimeMs: m, source });
  return source;
}

/**
 * The records file for a live project, rebuilt when stale. Returns `{ path, rebuilt, counts? }`.
 * A failed rebuild throws (the old file is left as it was, never served as if fresh).
 */
export function ensureLiveRecords(cfg, { warn = console.warn, now = Date.now(), maxAgeMs = MAX_AGE_MS } = {}) {
  if (!existsSync(cfg.source)) throw new Error(`roadmap records: the roadmap ${cfg.source} (paths.roadmap) does not exist`);
  const head = readHeader(cfg.records);
  if (head) {
    const fresh = now - Date.parse(head.built) < maxAgeMs;
    if (fresh && head.fingerprint === fingerprint(cfg, readFileSync(cfg.source, 'utf8'))) return { path: cfg.records, rebuilt: false };
  }
  const doc = buildLiveRecords(cfg, { warn, now });
  mkdirSync(dirname(cfg.records), { recursive: true });
  const tmp = `${cfg.records}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(doc) + '\n');
  renameSync(tmp, cfg.records);
  return { path: cfg.records, rebuilt: true, counts: doc.counts };
}
