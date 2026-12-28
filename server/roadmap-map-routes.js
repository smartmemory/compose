import { mapSnapshots, evidenceHits } from './roadmap-map-snapshot.js';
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
 * Enrolled workspaces use the same snapshot as Records, including frozen evidence.
 * Otherwise the records file (COMP-ROADMAP-RECORDS-LOADER-1): when the project names its roadmap (`paths.roadmap` in
 * `<project>/.compose/compose.json`) the live loader (lib/roadmap-live-records.js) builds `roadmap.records` (default
 * `.compose/data/roadmap-records.json`) from it on demand; else `roadmap.records` is read as it is; else, only under a
 * test runner or with no project root, the test roadmap fixture (TEST_RECORDS_FILE); else the read is a 404 naming the
 * missing setting. The block level carries `not_parsed` (entries the loader could not read, with line and reason).
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import YAML from 'yaml';
import { TEST_RECORDS_FILE, FEATURE_FLAGS, buildMap } from '../lib/roadmap-map.js';
import { pageStatuses } from '../lib/roadmap-reader/record-status.js';
import { loadScreenSources, readScreenLevel, readBlockIdeas, localSourcePath, findInTree, SORTS, MAX_QUERY } from '../lib/roadmap-screen-read.js';
import { liveRecordsConfig, ensureLiveRecords, recordsFileId, UnsupportedRoadmapError } from '../lib/roadmap-live-records.js';
import { RecordsWriteRefused } from '../lib/roadmap-safe-write.js';
import { itemStatusOf } from '../lib/item-statuses.js';
import { shownStatus } from '../lib/shown-status.js';
import { collectRecordLinks } from '../lib/roadmap-unit-links.js';
import { checkEntryId, planText, looksSealed, EntryReadError, guardedFile, roadmapLines, entryAt, planOf, wavesOf, absUnder } from '../lib/roadmap-entry-read.js';
import { checkUnitId, waveOf, waveStepOf } from '../lib/unit-record.js';
import { loadFeaturesDir } from '../lib/project-paths.js';
import { noRoadmapYet, NO_ROADMAP_YET } from '../lib/roadmap-start.js';

export const ROADMAP_MAP_ROUTE = '/api/roadmap/map';
export const ROADMAP_IDEAS_ROUTE = '/api/roadmap/map/ideas';
export const ROADMAP_UNITS_ROUTE = '/api/roadmap/map/units';
export const ROADMAP_FIND_ROUTE = '/api/roadmap/map/find';
export const ROADMAP_NAMES_ROUTE = '/api/roadmap/map/names';
export const ROADMAP_ENTRY_ROUTE = '/api/roadmap/map/entry';
/** The named answer for a project whose roadmap is a records file only (no text to read). */
export const NO_TEXT_ROADMAP = 'no text roadmap configured for this project (set paths.roadmap in .compose/compose.json)';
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
  throw new NoRoadmapError(noRoadmapYet(root) ? NO_ROADMAP_YET
    : 'The map does not know the roadmap of this project. Name its file as paths.roadmap in the Compose settings of the project.');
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
  const dflt = join(homedir(), 'work', 'SmartMemory');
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
      id: rec.id, level: rec.level, via, title: rec.title ?? null, status: map.shown?.(rec) ?? rec.status ?? null,
      ...(rec.statusNote && { statusNote: rec.statusNote }),
      ...(f?.canonicalId && {canonicalId: f.canonicalId}),
      feature, featureTitle: f?.title ?? null, block: f?.parent ?? null, blockTitle: map.blockById?.get(f?.parent)?.title ?? null,
      source: rec.source?.file ? `${rec.source.file}${rec.source.line ? `:${rec.source.line}` : ''}` : null,
      source_path: localSourcePath(src, rec.source),
    };
  };
  const tasks = [...map.tasksOf.values()].flat();
  return collectRecordLinks(map.features, tasks, entryOf);
}

/** The configured roadmap's path relative to its workspace, for the `source` of a line read. */
function relSource(live) {
  return live.source.startsWith(live.workspace + '/') ? live.source.slice(live.workspace.length + 1) : live.source;
}

/** True when two paths name the same file (by real path; a missing file is never the same). */
function sameFile(a, b) {
  try { return realpathSync(a) === realpathSync(b); } catch { return false; }
}

/** Returns true when mounted, false when skipped (remote mode). */
// Phase names can include punctuation and spaces. Accept only labels
// already present in this bound snapshot. They never become file paths.
function mapKey(view, key, value) {
  if (typeof value !== 'string') return false;
  if (ID_RE.test(value)) return true;
  if (!view) return false;
  return key === 'block' ? view.src.map.blockById.has(value) || value === '@archive'
    : view.src.map.featureById.has(value);
}

function scopedPlan(view, feature, withText) {
  const id = feature.canonicalId;
  const exists = !!feature.files?.['plan.md'];
  const info = { name: 'plan.md', exists };
  if (!exists || !withText) return info;
  const doc = view.document(id, 'plan.md');
  if (!doc || doc.changed) throw new EntryReadError(409, 'Plan changed. Reload the roadmap.');
  return planText(Buffer.from(doc.text));
}

export function attachRoadmapMapRoutes(app, { remote = false, getRoot = () => process.cwd(), warn = console.warn } = {}) {
  if (remote) return false;
  app.get([ROADMAP_MAP_ROUTE, ROADMAP_FIND_ROUTE, ROADMAP_ENTRY_ROUTE, ROADMAP_IDEAS_ROUTE, ROADMAP_UNITS_ROUTE, ROADMAP_NAMES_ROUTE], mapSnapshots(getRoot));
  let cached = null; // { path, id, workspaceRoot, src, text?, stamp?, notParsed?, links? }
  function sources() {
    const { path, live, rebuilt, workspace } = resolveRoadmapRecords(getRoot(), { warn });
    statSync(path); // a missing file fails here, as before
    // fix r1 MEDIUM 1: the parsed Map, rejects and unit links are dropped on every rebuild and whenever the file's
    // mtime, size, inode or ctime differ (a replacement with a tied mtime is still a new file)
    const id = recordsFileId(path);
    const workspaceRoot = workspace ?? resolveWorkspaceRoot(getRoot(), { warn });
    if (rebuilt || !cached || cached.path !== path || cached.id !== id || cached.workspaceRoot !== workspaceRoot) {
      cached = { path, id, workspaceRoot, src: loadScreenSources(path, { warn, workspaceRoot }) };
    }
    if (live) withRecordStatuses();
    return cached;
  }
  /** What this request reads. The words of the items are asked each time: they change without a change of the roadmap. */
  function read(req) {
    const view = req.roadmapSnapshot ?? sources();
    const said = itemStatusOf(getRoot() ?? '', view.scope?.project);
    view.src.map.shown = (row) => (row.level === 'feature' ? shownStatus(row.status, said(row)) : row.status);
    return view;
  }
  // The live records come from the roadmap text alone. The page also reads each feature's own record, so the map does
  // too: one status for one feature, before counts, flags and unit links are built, and again when a record changes.
  function withRecordStatuses() {
    try {
      cached.text ??= cached.src;
      const { map } = cached.text;
      const read = pageStatuses(getRoot(), map.meta.tableRecordIds, map.meta.tableHeadingStatuses);
      const stamp = read.stamp(map.features);
      if (stamp === cached.stamp) return;
      const tasks = [...map.tasksOf.values()].flat();
      cached.src = { ...cached.text, map: buildMap([...map.blocks, ...map.features.map(read.apply), ...tasks], map.meta) };
      cached.stamp = stamp;
      cached.links = undefined;
    } catch (e) {
      warn(`WARNING roadmap map: feature records unreadable (${e.message}); showing the statuses of the roadmap text`);
      if (cached.text) cached.src = cached.text;
      cached.stamp = cached.links = undefined;
    }
  }
  const errStatus = (e, otherwise) => (e instanceof NoRoadmapError ? 404 : e instanceof RecordsWriteRefused ? 409 : e instanceof UnsupportedRoadmapError ? 422 : otherwise);
  const bad = (res, msg) => res.status(400).json({ error: msg });

  app.get(ROADMAP_MAP_ROUTE, (req, res) => {
    const { block, feature, flag, q, sort, offset, limit } = req.query;
    for (const [k, v] of [['block', block], ['feature', feature]]) {
      if (v !== undefined && (!mapKey(req.roadmapSnapshot, k, v))) return bad(res, `${k} must match ${ID_RE}`);
    }
    if (q !== undefined && (typeof q !== 'string' || q.length > MAX_QUERY)) return bad(res, `q must be text of at most ${MAX_QUERY} characters`);
    if (flag !== undefined && (typeof flag !== 'string' || (flag !== '' && !FEATURE_FLAGS.includes(flag)))) return bad(res, `flag must be one of ${FEATURE_FLAGS.join(', ')}`);
    if (sort !== undefined && !SORTS.includes(sort)) return bad(res, `sort must be one of ${SORTS.join(', ')}`);
    try {
      const c = read(req);
      res.set('cache-control', 'no-store');
      const src = block === '@archive' && c.archive && !c.src.map.blockById.has(block) ? {...c.src,map:c.archive} : c.src;
      const level = readScreenLevel(src, { block, feature, flag, q, sort, offset, limit });
      if (level.level === 'task' && c.scope?.taskEvidenceUnavailable) level.total = null;
      c.notParsed ??= notParsedOf(c.src.map.meta);
      res.json({ ...(c.scope && { scope: c.scope }), records_file: c.path, ...level, ...(level.level === 'block' ? { not_parsed: c.notParsed } : {}) });
    } catch (e) {
      const msg = String(e?.message ?? e);
      res.status(errStatus(e, /^roadmap (map|screen):/.test(msg) ? 400 : 500)).json({ error: msg });
    }
  });

  // COMP-PLAN-LOOK-1 fix r1: the whole unit -> record lookup in one read, for the Live work join (built once per records file).
  app.get(ROADMAP_UNITS_ROUTE, (req, res) => {
    try {
      const c = read(req);
      c.links ??= roadmapUnitLinks(c.src);
      res.set('cache-control', 'no-store');
      res.json({ ...(c.scope && { scope: c.scope, unmatched: c.unmatched }), project_root: getRoot(), records_file: c.path, count: Object.keys(c.links.units).length, units: c.links.units, records: c.links.records,
        blocks: Object.fromEntries(c.src.map.blocks.map((b) => [b.id, b.title ?? null])) });
    } catch (e) {
      res.status(errStatus(e, 500)).json({ error: String(e?.message ?? e) });
    }
  });

  // Every name a feature of this roadmap answers to (id, project:code, short code, alias, archived ones too), and nothing
  // else: what a link asks before it says that a feature does not exist. A short name of two features opens neither.
  app.get(ROADMAP_NAMES_ROUTE, (req, res) => {
    try {
      const c = read(req);
      const names = new Map(); // name -> the id of its feature, null when it is the short name of two
      const ids = new Set();
      const add = (name, id) => names.set(name, names.has(name) && names.get(name) !== id ? null : id);
      for (const row of [...c.src.map.features, ...(c.archive?.features ?? [])]) {
        for (const name of [row.id, row.canonicalId, row.code, ...(row.aliases ?? [])]) {
          if (typeof name !== 'string' || !name) continue;
          add(name, row.id);
          if (row.project && name.startsWith(row.project + ':')) add(name.slice(row.project.length + 1), row.id);
        }
        ids.add(row.id);
      }
      res.set('cache-control', 'no-store');
      res.json({ names: [...names].filter(([name, id]) => id !== null || ids.has(name)).map(([name]) => name) });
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
      const c = read(req);
      const out = findInTree(c.src, q ?? '', { limit });
      res.set('cache-control', 'no-store');
      res.json(c.scope ? { ...out, scope: c.scope, evidence: evidenceHits(c, out) } : out);
    } catch (e) {
      const msg = String(e?.message ?? e);
      res.status(errStatus(e, /^roadmap (map|screen):/.test(msg) ? 400 : 500)).json({ error: msg });
    }
  });

  // COMP-USABILITY-S5-FEATURE-PANEL: one roadmap entry's own text, plan file and wave, for the Map's feature panel.
  //   ?id=<feature id>            the feature's entry (located by its record's own source line), plan line, waves
  //   ?id=<feature id>&part=plan  the feature's plan.md text (<paths.features>/<id>/plan.md), capped
  //   ?line=<n>                   the entry at a line the server itself reported in `not_parsed` (COMP-USABILITY-S7)
  // No path is taken from the request: an id is checked (`..` refused) and must be a feature the records name before any
  // path is built; a line must be a member of the server's own not-parsed list. Read-only.
  app.get(ROADMAP_ENTRY_ROUTE, (req, res) => {
    const { id, line, part } = req.query;
    if ((id === undefined) === (line === undefined)) return bad(res, 'give exactly one of id or line');
    if (part !== undefined && part !== 'entry' && part !== 'plan') return bad(res, 'part must be entry or plan');
    if (id !== undefined) {
      const known = typeof id === 'string' && req.roadmapSnapshot?.src.map.featureById.has(id);
      const chk = known && !id.includes('..') && !looksSealed(id) && /^(?:[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}:)?[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(id)
        ? { ok: true } : checkEntryId(id);
      if (!chk.ok) return res.status(chk.status).json({ error: chk.why });
    } else if (typeof line !== 'string' || !/^[1-9][0-9]{0,6}$/.test(line)) return bad(res, 'line must be a whole number');
    if (line !== undefined && part === 'plan') return bad(res, 'part=plan needs an id');
    try {
      const c = read(req);
      res.set('cache-control', 'no-store');
      const root = getRoot();
      const live = liveRecordsConfig(root, { warn });
      const readEntry = (n, opts) => {
        if (c.scope?.sourceChanged) throw new EntryReadError(409,'Original source changed. Inspect the saved roadmap evidence.');
        if (!live) throw new EntryReadError(404, NO_TEXT_ROADMAP);
        const real = guardedFile(live.source, dirname(live.source));
        return entryAt(roadmapLines(real), n, opts);
      };
      if (line !== undefined) {
        const n = Number(line);
        c.notParsed ??= notParsedOf(c.src.map.meta);
        const item = c.notParsed.items.find((r) => r.line === n);
        if (!item) return res.status(404).json({ error: `line ${n} is not one the roadmap reported as not parsed` });
        return res.json({ ...(c.scope && {scope: c.scope}), line: n, not_parsed: { id: item.id ?? null, reason: item.reason }, entry: readEntry(n, { sourceRel: live && relSource(live) }) });
      }
      const f = c.src.map.featureById.get(id) ?? c.archive?.featureById.get(id);
      if (!f) return res.status(404).json({ error: 'not on the roadmap', id, not_on_roadmap: true });
      const featuresDir = root ? absUnder(root, loadFeaturesDir(root)) : null;
      const catalogPlan = c.snapshot && (!c.snapshot.data.enrollment || id.length > 120);
      if (part === 'plan') {
        if (catalogPlan) return res.json({ scope: c.scope, id, canonicalId: f.canonicalId, plan: scopedPlan(c, f, true) });
        const plan = planOf(featuresDir, id, { withText: true });
        if (c.snapshot) {
          const doc = c.document(f.canonicalId, 'plan.md');
          if (doc?.changed || Boolean(doc) !== plan.exists)
            return res.status(409).json({ error: 'Plan changed. Reload the roadmap.' });
          return res.json({ scope: c.scope, id, canonicalId: f.canonicalId, plan });
        }
        return res.json({ id, plan });
      }
      const block = (f.archived && c.archive || c.src.map).blockById.get(f.parent);
      const out = {
        id, title: f.title ?? null, status: c.src.map.shown(f) ?? null, ...(f.statusNote && { statusNote: f.statusNote }), block: block ? { id: block.id, title: block.title ?? null } : null,
        flags: c.src.map.flagsOf.get(id) ?? [],
        source: f.source?.file ? `${f.source.file}${f.source.line ? `:${f.source.line}` : ''}` : null,
        source_path: localSourcePath(c.src, f.source),
        entry: null, entry_missing: null,
      };
      try {
        if (c.snapshot) {
          out.scope = c.scope;
          out.canonicalId = f.canonicalId;
          if (f.archived) out.archived = true;
          out.entry = c.document(f.canonicalId, 'entry');
          if (!out.entry) out.entry_missing = !c.snapshot.data.enrollment && f.files?.['feature.json']
            ? 'Defined in the feature record.' : 'No original entry in this snapshot';
        } else {
          if (!f.source?.line) throw new EntryReadError(404, 'the record names no roadmap line');
          if (live && !sameFile(absUnder(live.workspace, f.source.file), live.source)) throw new EntryReadError(409, `the entry is in ${f.source.file}, not the configured roadmap`);
          out.entry = readEntry(f.source.line, { mustName: id, sourceRel: f.source.file });
        }
      } catch (e) {
        if (!(e instanceof EntryReadError)) throw e;
        out.entry_missing = e.message;
      }
      out.plan = catalogPlan ? scopedPlan(c, f, false) : planOf(featuresDir, id);
      const unitIds = (c.src.map.tasksOf.get(id) ?? []).flatMap((t) => (Array.isArray(t.units) && t.units.length ? t.units : [t.id]));
      out.waves = wavesOf(live ? join(live.workspace, live.paths.units) : null, unitIds, { checkUnit: checkUnitId, waveOf, waveStepOf, parseYaml: (t) => YAML.parse(t), warn });
      return res.json(out);
    } catch (e) {
      if (e instanceof EntryReadError) return res.status(e.status).json({ error: e.message });
      const msg = String(e?.message ?? e);
      res.status(errStatus(e, /^roadmap (map|screen):/.test(msg) ? 400 : 500)).json({ error: msg });
    }
  });

  app.get(ROADMAP_IDEAS_ROUTE, async (req, res) => {
    const { block } = req.query;
    if (!mapKey(req.roadmapSnapshot, 'block', block)) return bad(res, 'block is required');
    try {
      const c = read(req);
      const found = readBlockIdeas(c.src, block);
      // Loaded here, so that the map's other reads do not pull in the idea stores.
      const { withIdeaRefs } = await import('../lib/roadmap-idea-refs.js');
      const out = found && await withIdeaRefs(found, { root: getRoot(), warn });
      if (!out) return res.status(404).json({ error: `no idea clusters for block ${block}` });
      res.set('cache-control', 'no-store');
      res.json(c.scope ? {...out,scope: c.scope} : out);
    } catch (e) {
      res.status(errStatus(e, 500)).json({ error: String(e?.message ?? e) });
    }
  });
  return true;
}
