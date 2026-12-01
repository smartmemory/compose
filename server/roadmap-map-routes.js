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
 * The records file is the setting `roadmap.records` in `<project>/.compose/compose.json` (a path relative to the
 * project root, or absolute); with no setting it is the test roadmap fixture (TEST_RECORDS_FILE).
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { TEST_RECORDS_FILE, FEATURE_FLAGS } from '../lib/roadmap-map.js';
import { loadScreenSources, readScreenLevel, readBlockIdeas, localSourcePath, SORTS, MAX_QUERY } from '../lib/roadmap-screen-read.js';

export const ROADMAP_MAP_ROUTE = '/api/roadmap/map';
export const ROADMAP_IDEAS_ROUTE = '/api/roadmap/map/ideas';
export const ROADMAP_UNITS_ROUTE = '/api/roadmap/map/units';
const ID_RE = /^[A-Za-z0-9._-]{1,120}$/;

/** The records file for a project root: `roadmap.records` in .compose/compose.json, else the test fixture. */
export function resolveRecordsPath(root, { warn = console.warn } = {}) {
  const cfgPath = root ? join(root, '.compose', 'compose.json') : null;
  if (cfgPath && existsSync(cfgPath)) {
    try {
      const rec = JSON.parse(readFileSync(cfgPath, 'utf8'))?.roadmap?.records;
      if (typeof rec === 'string' && rec) return isAbsolute(rec) ? rec : join(root, rec);
    } catch (e) {
      warn(`WARNING roadmap map: ${cfgPath} unreadable (${e.message}); using the test roadmap`);
    }
  }
  return TEST_RECORDS_FILE;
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
  let cached = null; // { path, mtimeMs, src }
  function sources() {
    const path = resolveRecordsPath(getRoot(), { warn });
    const mtimeMs = statSync(path).mtimeMs;
    if (!cached || cached.path !== path || cached.mtimeMs !== mtimeMs) cached = { path, mtimeMs, src: loadScreenSources(path, { warn, workspaceRoot: resolveWorkspaceRoot(getRoot(), { warn }) }) };
    return cached;
  }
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
      res.json({ records_file: c.path, ...readScreenLevel(c.src, { block, feature, flag, q, sort, offset, limit }) });
    } catch (e) {
      const msg = String(e?.message ?? e);
      res.status(/^roadmap (map|screen):/.test(msg) ? 400 : 500).json({ error: msg });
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
      res.status(500).json({ error: String(e?.message ?? e) });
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
      res.status(500).json({ error: String(e?.message ?? e) });
    }
  });
  return true;
}
