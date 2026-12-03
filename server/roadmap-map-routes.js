/**
 * roadmap-map-routes.js — `GET /api/roadmap/map` and `GET /api/roadmap/map/ideas` (COMP-ROADMAP-SCREEN-TWO-WAYS-1).
 *
 * The one read both roadmap screens use: one level of the roadmap records (blocks, one block's features, one
 * feature's tasks) a page at a time, sorted, with drift flags, the not-sure marker and per-block idea counts
 * (lib/roadmap-screen-read.js). Read-only; absent in remote mode, like the other cockpit reads.
 *
 * A new route file, not an extension: no `/api/roadmap*` route existed, and the nearest template
 * (`server/unit-index-routes.js`) reads unit stamp files, a different source with its own cache and lane filter.
 *
 * The records file (COMP-ROADMAP-RECORDS-LOADER-1): when the project names its roadmap (`paths.roadmap` in
 * `<project>/.compose/compose.json`) the live loader (lib/roadmap-live-records.js) builds `roadmap.records` (default
 * `.compose/data/roadmap-records.json`) from it on demand; else `roadmap.records` is read as it is; else, only under a
 * test runner or with no project root, the test roadmap fixture (TEST_RECORDS_FILE); else the read is a 404 naming the
 * missing setting. The block level carries `not_parsed` (entries the loader could not read, with line and reason).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { TEST_RECORDS_FILE, FEATURE_FLAGS } from '../lib/roadmap-map.js';
import { loadScreenSources, readScreenLevel, readBlockIdeas, localSourcePath, findInTree, SORTS, MAX_QUERY } from '../lib/roadmap-screen-read.js';
import { liveRecordsConfig, ensureLiveRecords, recordsFileId, UnsupportedRoadmapError } from '../lib/roadmap-live-records.js';
import { RecordsWriteRefused } from '../lib/roadmap-safe-write.js';

export const ROADMAP_MAP_ROUTE = '/api/roadmap/map';
export const ROADMAP_IDEAS_ROUTE = '/api/roadmap/map/ideas';
export const ROADMAP_UNITS_ROUTE = '/api/roadmap/map/units';
export const ROADMAP_FIND_ROUTE = '/api/roadmap/map/find';
const ID_RE = /^[A-Za-z0-9._-]{1,120}$/;

/** True under a test runner (node --test, vitest, NODE_ENV=test): the only place the fixture is a default. */
export const underTestRunner = () => Boolean(process.env.NODE_TEST_CONTEXT || process.env.VITEST || process.env.NODE_ENV === 'test');

/** A missing roadmap setting: the routes answer 404 with this message. */
export class NoRoadmapError extends Error {}

/**
 * The records file to read for a project root (see the file header): `{ path, live }`. A live project's file is
 * rebuilt here when stale (`ensure`, injectable for tests).
 */
export function resolveRoadmapRecords(root, { warn = console.warn, ensure = ensureLiveRecords } = {}) {
  const live = liveRecordsConfig(root, { warn });
  if (live) {
    const r = ensure(live, { warn });
    // fix r1 MEDIUM 5: live records' source paths are relative to the live workspace, so links resolve there
    return { path: r.path, live: true, rebuilt: Boolean(r.rebuilt), workspace: live.workspace };
  }
  return { path: resolveRecordsPath(root, { warn }), live: false, rebuilt: false, workspace: undefined };
}

/** The records file of a project with no live roadmap: `roadmap.records`, else the test fixture (tests, no root only). */
export function resolveRecordsPath(root, { warn = console.warn, testFallback = underTestRunner() || !root } = {}) {
  const cfgPath = root ? join(root, '.compose', 'compose.json') : null;
  if (cfgPath && existsSync(cfgPath)) {
    try {
      const rec = JSON.parse(readFileSync(cfgPath, 'utf8'))?.roadmap?.records;
      if (typeof rec === 'string' && rec) return isAbsolute(rec) ? rec : join(root, rec);
    } catch (e) {
      warn(`WARNING roadmap map: ${cfgPath} unreadable (${e.message}); no records setting read`);
    }
  }
  if (testFallback) return TEST_RECORDS_FILE;
  throw new NoRoadmapError(`roadmap map: no roadmap configured for ${root}: set paths.roadmap (the text roadmap) or roadmap.records in .compose/compose.json`);
}

/** Entries the loader could not read: `{count, by_reason, items: [{id, line, reason, text}]}` from the records file. */
export function notParsedOf(meta = {}) {
  const items = Array.isArray(meta.not_parsed) ? meta.not_parsed
    // test-slice fixtures written before COMP-ROADMAP-RECORDS-LOADER-1: rejects plus the dropped duplicate copies
    : [...(meta.rejects ?? []).map((r) => ({ id: r.id, line: r.line, reason: r.reason, text: r.heading ?? null })),
      ...(meta.hand_fixes ?? []).filter((f) => f.kind === 'duplicate-id').map((f) => ({ id: f.id, line: f.line, reason: 'duplicate-id', text: f.text }))]
      .sort((a, b) => a.line - b.line);
  const by_reason = {};
  for (const r of items) by_reason[r.reason] = (by_reason[r.reason] ?? 0) + 1;
  return { count: items.length, by_reason, items };
}

/**
 * The folder the records' `source.file` paths are relative to: `roadmap.workspace` in .compose/compose.json, else the
 * SmartMemory workspace under the home folder when it exists (the test roadmap's files live there), else null (no links).
 */
export function resolveWorkspaceRoot(root, { warn = console.warn } = {}) {
  const cfgPath = root ? join(root, '.compose', 'compose.json') : null;
  if (cfgPath && existsSync(cfgPath)) {
    try {
      const ws = JSON.parse(readFileSync(cfgPath, 'utf8'))?.roadmap?.workspace;
      if (typeof ws === 'string' && ws) return isAbsolute(ws) ? ws : join(root, ws);
    } catch (e) { warn(`WARNING roadmap map: ${cfgPath} unreadable (${e.message}); no source links`); return null; }
  }
  const dflt = join(homedir(), 'reg', 'my', 'SmartMemory');
  return existsSync(dflt) ? dflt : null;
}

/**
 * Unit id -> the roadmap record that names it (COMP-PLAN-LOOK-1 fix r1), from the same records the roadmap screen reads.
 * A unit is named by a feature with its id, a task with its id, or a task listing it in `units[]` (the task's `parent` is
 * its feature). The first match in that order is the entry. Each entry keeps the record's identity and where it is written.
 * Fix r2: every record naming an id is kept; when they belong to more than one feature the entry carries
 * `ambiguous: [{id, level, feature, source}]` (never silently the first). `records` maps a record's own id (feature or task)
 * the same way, for a stamp row's declared `roadmap_id`.
 */
export function roadmapUnitLinks(src) {
  const { map } = src;
  const entryOf = (rec, via) => {
    const feature = rec.level === 'task' ? rec.parent : rec.id;
    const f = map.featureById.get(feature);
    return {
      id: rec.id, level: rec.level, via, title: rec.title ?? null, status: rec.status ?? null,
      feature, featureTitle: f?.title ?? null, block: f?.parent ?? null,
      source: rec.source?.file ? `${rec.source.file}${rec.source.line ? `:${rec.source.line}` : ''}` : null,
      source_path: localSourcePath(src, rec.source),
    };
  };
  const collect = () => {
    const all = new Map();
    return {
      put(key, rec, via) { if (key) { const k = String(key); if (!all.has(k)) all.set(k, []); all.get(k).push(entryOf(rec, via)); } },
      done() {
        const out = {};
        for (const [k, list] of all) {
          const features = new Set(list.map((e) => e.feature));
          out[k] = features.size > 1
            ? { ...list[0], ambiguous: list.map(({ id, level, feature, source }) => ({ id, level, feature, source })) }
            : list[0];
        }
        return out;
      },
    };
  };
  const units = collect();
  const records = collect();
  const tasks = [...map.tasksOf.values()].flat();
  for (const f of map.features) { units.put(f.id, f, 'feature'); records.put(f.id, f, 'feature'); }
  for (const t of tasks) { units.put(t.id, t, 'task'); records.put(t.id, t, 'task'); }
  for (const t of tasks) for (const u of t.units ?? []) units.put(u, t, 'task units');
  return { units: units.done(), records: records.done() };
}

/** Returns true when mounted, false when skipped (remote mode). */
export function attachRoadmapMapRoutes(app, { remote = false, getRoot = () => process.cwd(), warn = console.warn } = {}) {
  if (remote) return false;
  let cached = null; // { path, id, workspaceRoot, src, notParsed?, links? }
  function sources() {
    const { path, rebuilt, workspace } = resolveRoadmapRecords(getRoot(), { warn });
    statSync(path); // a missing file fails here, as before
    // fix r1 MEDIUM 1: the parsed Map, rejects and unit links are dropped on every rebuild and whenever the file's
    // mtime, size, inode or ctime differ (a replacement with a tied mtime is still a new file)
    const id = recordsFileId(path);
    const workspaceRoot = workspace ?? resolveWorkspaceRoot(getRoot(), { warn });
    if (rebuilt || !cached || cached.path !== path || cached.id !== id || cached.workspaceRoot !== workspaceRoot) {
      cached = { path, id, workspaceRoot, src: loadScreenSources(path, { warn, workspaceRoot }) };
    }
    return cached;
  }
  const errStatus = (e, otherwise) => (e instanceof NoRoadmapError ? 404 : e instanceof RecordsWriteRefused ? 409 : e instanceof UnsupportedRoadmapError ? 422 : otherwise);
  const bad = (res, msg) => res.status(400).json({ error: msg });

  app.get(ROADMAP_MAP_ROUTE, (req, res) => {
    const { block, feature, flag, q, sort, offset, limit } = req.query;
    for (const [k, v] of [['block', block], ['feature', feature]]) {
      if (v !== undefined && (typeof v !== 'string' || !ID_RE.test(v))) return bad(res, `${k} must match ${ID_RE}`);
    }
    if (q !== undefined && (typeof q !== 'string' || q.length > MAX_QUERY)) return bad(res, `q must be text of at most ${MAX_QUERY} characters`);
    if (flag !== undefined && (typeof flag !== 'string' || (flag !== '' && !FEATURE_FLAGS.includes(flag)))) return bad(res, `flag must be one of ${FEATURE_FLAGS.join(', ')}`);
    if (sort !== undefined && !SORTS.includes(sort)) return bad(res, `sort must be one of ${SORTS.join(', ')}`);
    try {
      const c = sources();
      res.set('cache-control', 'no-store');
      const level = readScreenLevel(c.src, { block, feature, flag, q, sort, offset, limit });
      c.notParsed ??= notParsedOf(c.src.map.meta);
      res.json({ records_file: c.path, ...level, ...(level.level === 'block' ? { not_parsed: c.notParsed } : {}) });
    } catch (e) {
      const msg = String(e?.message ?? e);
      res.status(errStatus(e, /^roadmap (map|screen):/.test(msg) ? 400 : 500)).json({ error: msg });
    }
  });

  // COMP-PLAN-LOOK-1 fix r1: the whole unit -> record lookup in one read, for the Live work join (built once per records file).
  app.get(ROADMAP_UNITS_ROUTE, (_req, res) => {
    try {
      const c = sources();
      c.links ??= roadmapUnitLinks(c.src);
      res.set('cache-control', 'no-store');
      res.json({ records_file: c.path, count: Object.keys(c.links.units).length, units: c.links.units, records: c.links.records });
    } catch (e) {
      res.status(errStatus(e, 500)).json({ error: String(e?.message ?? e) });
    }
  });

  // COMP-USABILITY-S3-FIND-FROM-TOP: one search over the whole tree (every level, each match with its path), for the Map's
  // find box and Cmd-K. Only `q` (text, at most MAX_QUERY characters) and `limit` are read; nothing names a file or path.
  app.get(ROADMAP_FIND_ROUTE, (req, res) => {
    const { q, limit } = req.query;
    if (q !== undefined && (typeof q !== 'string' || q.length > MAX_QUERY)) return bad(res, `q must be text of at most ${MAX_QUERY} characters`);
    if (limit !== undefined && typeof limit !== 'string') return bad(res, 'limit must be a whole number');
    try {
      const out = findInTree(sources().src, q ?? '', { limit });
      res.set('cache-control', 'no-store');
      res.json(out);
    } catch (e) {
      const msg = String(e?.message ?? e);
      res.status(errStatus(e, /^roadmap (map|screen):/.test(msg) ? 400 : 500)).json({ error: msg });
    }
  });

  app.get(ROADMAP_IDEAS_ROUTE, (req, res) => {
    const { block } = req.query;
    if (typeof block !== 'string' || !ID_RE.test(block)) return bad(res, 'block is required');
    try {
      const out = readBlockIdeas(sources().src, block);
      if (!out) return res.status(404).json({ error: `no idea clusters for block ${block}` });
      res.set('cache-control', 'no-store');
      res.json(out);
    } catch (e) {
      res.status(errStatus(e, 500)).json({ error: String(e?.message ?? e) });
    }
  });
  return true;
}
