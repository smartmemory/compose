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
import { gitSync } from './git-process.js';
import { buildRoadmapRecords, DEFAULT_PATHS } from './roadmap-records-build.js';
import { opsRootIn, roadmapPathsUnder } from './ops-settings.js';
import { validateRecords, checkTree } from './roadmap-records.js';
import { assertSafeRecordsDest, canonicalPath } from './roadmap-safe-write.js';
import { parseRoadmap } from './roadmap-parser.js';
import { isRoadmapId } from './roadmap-sections.js';
import { pageStatuses } from './roadmap-reader/record-status.js';
import { STATUS_TOKENS } from './roadmap-heading.js';

/** The roadmap is in a form the live loader does not read (a table-format roadmap): the Map shows this, never an empty list. */
export class UnsupportedRoadmapError extends Error {}
/** For a person: the Map, its find box and Cmd-K show this sentence as it is. */
const UNSUPPORTED_TABLES = 'The items of this roadmap stand in tables (a table-format roadmap). The Map and the search read only items that have a heading of their own.';

// 1. Settings -----------------------------------------------------------------------------------------------------------
export const DEFAULT_RECORDS_FILE = '.compose/data/roadmap-records.json';
export const MAX_AGE_MS = 5 * 60_000;
const FORMAT = 'roadmap-records-live/1';

const abs = (root, p) => (isAbsolute(p) ? p : join(root, p));

/**
 * The live settings of a project root, or null when the project names no roadmap.
 * `{ source, records, workspace, paths }`: `source` = `paths.roadmap`, `records` = `roadmap.records` (default
 * DEFAULT_RECORDS_FILE), `workspace` = `roadmap.workspace` (default the project root), `paths` = `roadmap.paths`
 * overrides of the work-map side files (workspace-relative), else those files under `ops_root`, else DEFAULT_PATHS.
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
  const workspace = abs(root, typeof rm.workspace === 'string' && rm.workspace ? rm.workspace : '.');
  const opsRoot = opsRootIn(cfg, root, { warn });
  return {
    root,
    // Curated roadmaps can contain reference tables. In ordinary projects a
    // generated row belongs to its record unless a text preference was set.
    mixedTables: rm.narrative === true ? false : (rm.status_source ?? 'record') === 'record' ? 'record' : 'narrative',
    source: abs(root, src),
    records: abs(root, typeof rm.records === 'string' && rm.records ? rm.records : DEFAULT_RECORDS_FILE),
    workspace,
    paths: { ...(opsRoot ? roadmapPathsUnder(opsRoot, workspace) : DEFAULT_PATHS), ...(rm.paths && typeof rm.paths === 'object' ? rm.paths : {}) },
  };
}

// 2. Inputs -------------------------------------------------------------------------------------------------------------
function mtime(p) { try { return statSync(p).mtimeMs; } catch { return null; } }
function stamp(p) { try { const s = statSync(p); return `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { return 'none'; } }

/**
 * Fix r1 MEDIUM 2: the identity of every input the build reads. It is taken BEFORE the build reads them, so an input
 * changed during a build leaves the written file labelled with the older state and the next read rebuilds; it names the
 * resolved source and workspace (an identical copy elsewhere is a different input) and each side file by mtime, size and
 * inode (a replacement with a tied mtime still differs).
 */
function fingerprint(cfg, text) {
  const h = createHash('sha1').update(text);
  const ws = cfg.workspace;
  h.update(`\0source:${canonicalPath(cfg.source)}\0workspace:${canonicalPath(ws)}\0mixed:${cfg.mixedTables}`);
  const qdir = join(ws, cfg.paths.queues);
  let stampFiles = [];
  try { stampFiles = existsSync(qdir) ? readdirSync(qdir).filter((n) => n.endsWith('-units.json')).sort() : []; } catch { stampFiles = []; }
  for (const p of [cfg.paths.workMap, cfg.paths.blockRules, cfg.paths.units, ...stampFiles.map((n) => join(cfg.paths.queues, n))]) {
    h.update(`\0${p}:${stamp(join(ws, p))}`);
  }
  return h.digest('hex');
}

/** line (1-based) -> author time (epoch sec) of the working file, or null when it is not in a git checkout. */
function blameTimes(file, warn) {
  const r = gitSync(['-C', dirname(file), 'blame', '--line-porcelain', '--', file], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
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
  const fp = fingerprint(cfg, text); // before the side inputs are read (MEDIUM 2)
  const ws = cfg.workspace;
  const mapFile = join(ws, cfg.paths.workMap);
  const fallbackTime = Math.floor((mtime(cfg.source) ?? now) / 1000);
  const built = buildRoadmapRecords({
    text, root: ws, roadmapFile: relative(ws, cfg.source), paths: cfg.paths, warn, fallbackTime, mixedTables: cfg.mixedTables,
    times: linesDated(cfg.source, textHash, warn) ?? [],
    mapTimes: existsSync(mapFile) ? (linesDated(mapFile, createHash('sha1').update(readFileSync(mapFile)).digest('hex'), warn) ?? []) : [],
    rulesTime: Math.floor((mtime(join(ws, cfg.paths.blockRules)) ?? now) / 1000),
  });
  // fix r1 MEDIUM 4: a table-format roadmap (Compose's own ROADMAP.md shape) gives no section or list entries; it is
  // declined by name instead of being published as an empty Map
  if (built.records.every((r) => r.level !== 'feature')) {
    const rows = parseRoadmap(text).filter((e) => isRoadmapId(e.code)).length;
    if (rows > 0) throw new UnsupportedRoadmapError(UNSUPPORTED_TABLES);
  }
  const tableRecordIds = cfg.mixedTables === 'record' ? [...built.tableLines.keys()] : [];
  const headings = Object.fromEntries([...built.tableLines].filter(([, source]) => source.headingStatus)
    .map(([id, source]) => [id, source.headingStatus]));
  if (tableRecordIds.length && Object.keys(headings).length) {
    const reader = pageStatuses(cfg.root, tableRecordIds);
    for (const row of built.records) {
      if (row.level !== 'feature' || !Object.hasOwn(headings, row.id)) continue;
      const { status } = reader.apply(row);
      if (STATUS_TOKENS.includes(status)) row.status = status;
    }
    const counts = {};
    for (const row of built.records) if (row.level === 'feature') counts[row.status] = (counts[row.status] ?? 0) + 1;
    built.counts.features_by_status = counts;
  }
  const errors = [...validateRecords(built.records), ...checkTree(built.records)];
  if (errors.length) {
    const err = new Error(`roadmap records: ${errors.length} error(s) building from ${cfg.source}:\n  ${errors.slice(0, 50).join('\n  ')}`);
    err.errors = errors;
    throw err;
  }
  return {
    _method: 'COMP-ROADMAP-RECORDS-LOADER-1 live roadmap records, built on demand from the text roadmap by lib/roadmap-live-records.js. The text roadmap stays the source; this file is rebuilt, never edited.',
    format: FORMAT,
    source: { roadmap: relative(ws, cfg.source), workspace: ws, fingerprint: fp, text_sha1: textHash, built: new Date(now).toISOString() },
    ...(tableRecordIds.length && { tableRecordIds, tableHeadingStatuses: headings }),
    counts: built.counts, not_parsed: built.not_parsed, hand_fixes: built.hand_fixes, records: built.records,
  };
}

/** Every file the build reads (the records destination may be none of them). */
export function liveInputs(cfg) {
  const ws = cfg.workspace;
  const qdir = join(ws, cfg.paths.queues);
  let stamps = [];
  try { stamps = existsSync(qdir) ? readdirSync(qdir).filter((n) => n.endsWith('-units.json')).map((n) => join(qdir, n)) : []; } catch { stamps = []; }
  return [cfg.source, join(ws, cfg.paths.workMap), join(ws, cfg.paths.blockRules), join(cfg.root, '.compose', 'compose.json'), ...stamps];
}

/** True when `text` is a records file this loader wrote. */
export function isLiveOutput(text) {
  try { return JSON.parse(text)?.format === FORMAT; } catch { return false; }
}

const headers = new Map(); // records path -> { id, source } so a fresh read does not parse the whole file
function readHeader(path) {
  const id = stamp(path); // mtime, size and inode (fix r1 MEDIUM 1: a tied mtime alone is not the same file)
  if (id === 'none') return null;
  const memo = headers.get(path);
  if (memo && memo.id === id) return memo.source;
  let source = null;
  try { const d = JSON.parse(readFileSync(path, 'utf8')); source = d?.format === FORMAT ? d.source : null; } catch { source = null; }
  headers.set(path, { id, source });
  return source;
}

/** Identity of a records file for a reader's cache: mtime, size, inode, ctime (never mtime alone). */
export const recordsFileId = (p) => { try { const s = statSync(p); return `${s.mtimeMs}:${s.size}:${s.ino}:${s.ctimeMs}`; } catch { return null; } };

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
  // Fix r1 HIGH 1: the destination (and its staging file) must not be any input under any spelling, and an existing
  // file there must be this loader's own output; checked before anything is staged.
  const guard = { inputs: liveInputs(cfg), inputDirs: [join(cfg.workspace, cfg.paths.units), join(cfg.workspace, cfg.paths.queues)], isOwnOutput: isLiveOutput };
  assertSafeRecordsDest(cfg.records, guard);
  const doc = buildLiveRecords(cfg, { warn, now });
  mkdirSync(dirname(cfg.records), { recursive: true });
  const tmp = `${cfg.records}.tmp-${process.pid}`;
  assertSafeRecordsDest(tmp, { ...guard, isOwnOutput: () => true });
  writeFileSync(tmp, JSON.stringify(doc) + '\n');
  assertSafeRecordsDest(cfg.records, guard); // again just before the rename: the setting or the disk may have moved
  renameSync(tmp, cfg.records);
  headers.delete(cfg.records);
  return { path: cfg.records, rebuilt: true, counts: doc.counts };
}
