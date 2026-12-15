/**
 * efforts-links-sources.js — COMP-OVERVIEW-1 (plan section 1): the sources the efforts model reads to place work in
 * areas and to link it: roadmap records (features with their block and depends_on, tasks with their units), the legacy
 * feature.json dependency lists, and the lane stamp rows (blocked_on, owner waits).
 *
 * Read-only, like efforts-sources.js: the records file is read as it is, never rebuilt (ensureLiveRecords writes, so it
 * is not called here). Every read goes through the efforts source cache. A source that fails is returned as an error the
 * caller names in `sources`; nothing here returns [] where data was lost.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DEFAULT_RECORDS_FILE } from './roadmap-live-records.js';

// ---- 1. Paths -------------------------------------------------------------------------------------------------------
const abs = (root, p) => (isAbsolute(p) ? p : join(root, p));

/**
 * Where the roadmap side lives, from the workspace's .compose/compose.json (read here, never written): the records file,
 * the root its `source.file` paths are relative to, and the features folder. Missing config = the defaults.
 */
export function roadmapPathsOf(targetRoot) {
  let cfg = {};
  try { cfg = JSON.parse(readFileSync(join(targetRoot, '.compose', 'compose.json'), 'utf8')) ?? {}; } catch { cfg = {}; }
  const rm = cfg.roadmap ?? {};
  const str = (v, d) => (typeof v === 'string' && v ? v : d);
  return {
    recordsFile: abs(targetRoot, str(rm.records, DEFAULT_RECORDS_FILE)),
    recordsRoot: abs(targetRoot, str(rm.workspace, '.')),
    featuresDir: abs(targetRoot, str(cfg.paths?.features, 'docs/features')),
  };
}

// ---- 2. Readers -----------------------------------------------------------------------------------------------------
/** Roadmap records: {features: Map id -> record, tasks: record[]}. Throws when the file is missing or not records. */
export function readRoadmapRecords(cache, recordsFile) {
  return cache.memo('roadmap-records:' + recordsFile, [recordsFile], () => {
    const doc = JSON.parse(readFileSync(recordsFile, 'utf8'));
    if (!Array.isArray(doc?.records)) throw new Error('roadmap records file has no records list');
    const features = new Map();
    const tasks = [];
    for (const r of doc.records) {
      if (!r || typeof r.id !== 'string') continue;
      if (r.level === 'feature') features.set(r.id, r);
      else if (r.level === 'task') tasks.push(r);
    }
    return { features, tasks };
  });
}

/** The legacy feature.json `depends_on` list of each id asked for that has one: Map id -> {deps, lineNo}. */
export function readFeatureDepends(cache, featuresDir, ids) {
  const out = new Map();
  for (const id of ids) {
    if (!/^[A-Z][A-Z0-9.-]*[A-Z0-9]$/.test(id)) continue;
    const file = join(featuresDir, id, 'feature.json');
    if (!cache.stat(file)) continue;
    let doc; const text = cache.text(file);
    try { doc = JSON.parse(text); } catch { continue; }
    const deps = (Array.isArray(doc?.depends_on) ? doc.depends_on : []).filter((d) => typeof d === 'string' && d.trim()).map((d) => d.trim());
    if (!deps.length) continue;
    const lineNo = text.split('\n').findIndex((l) => l.includes('"depends_on"')) + 1 || 1;
    out.set(id, { deps, file, lineNo });
  }
  return out;
}

/** Lane stamp rows by unit id, each with the queue file it came from. Shapes: {units: {id: row}}, {units: [row]}, [row]. */
export function readStamps(cache, queuesDir) {
  const names = cache.list(queuesDir).filter((n) => n.endsWith('-units.json')).sort();
  const byId = new Map();
  const bad = [];
  for (const n of names) {
    const file = join(queuesDir, n);
    let d;
    try { d = JSON.parse(cache.text(file)); } catch (e) { bad.push(n + ' (' + String(e?.message ?? e).slice(0, 80) + ')'); continue; }
    const holder = Array.isArray(d) ? d : (d?.units ?? d?.rows ?? null);
    let rows = Array.isArray(holder) ? holder : null;
    if (!rows && holder && typeof holder === 'object') rows = Object.entries(holder).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v)).map(([k, v]) => ({ id: v.id ?? k, ...v }));
    if (!rows) continue;
    for (const r of rows) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string') continue;
      if (!byId.has(r.id)) byId.set(r.id, []);
      byId.get(r.id).push({ ...r, _file: file });
    }
  }
  return { byId, bad };
}

// ---- 3. Cites -------------------------------------------------------------------------------------------------------
/**
 * `feature:<ID>` -> its roadmap record's line (source.file under recordsRoot), else its feature.json depends_on line.
 * The id is pattern-checked by the caller's CITE_RE; source.file is used only when relative with no "..".
 */
export function resolveFeatureCite(id, { cache, recordsFile, recordsRoot, featuresDir }) {
  let rec = null;
  if (recordsFile) { try { rec = readRoadmapRecords(cache, recordsFile).features.get(id) ?? null; } catch { rec = null; } }
  const f = rec?.source?.file;
  if (typeof f === 'string' && f && !isAbsolute(f) && !f.split(/[\\/]/).includes('..') && Number.isInteger(rec.source.line)) {
    const path = join(recordsRoot, f);
    return { path, line: rec.source.line, text: cache.text(path).split('\n')[rec.source.line - 1] ?? '' };
  }
  const dep = featuresDir ? readFeatureDepends(cache, featuresDir, [id]).get(id) : null;
  if (dep) return { path: dep.file, line: dep.lineNo, text: cache.text(dep.file).split('\n')[dep.lineNo - 1] ?? '' };
  return null;
}

/** `stamp:<UNIT>` -> the first line of a lane queue file that opens the unit's row (key or id field). */
export function resolveStampCite(id, { cache, queuesDir }) {
  const key = '"' + id + '"';
  for (const n of cache.list(queuesDir).filter((x) => x.endsWith('-units.json')).sort()) {
    const path = join(queuesDir, n);
    const lines = cache.text(path).split('\n');
    const i = lines.findIndex((l) => { const t = l.trim(); return t.startsWith(key + ':') || t.startsWith(key + ' :') || new RegExp('"id"\\s*:\\s*' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(t); });
    if (i >= 0) return { path, line: i + 1, text: lines[i] };
  }
  return null;
}
