/**
 * efforts-links-sources.js — COMP-OVERVIEW-1 (plan section 1): the sources the efforts model reads to place work in
 * areas and to link it: roadmap records (features with their block and depends_on, tasks with their units), the legacy
 * feature.json dependency lists, and the lane stamp rows (blocked_on, owner waits).
 *
 * Read-only, like efforts-sources.js: the records file is read as it is, never rebuilt (ensureLiveRecords writes, so it
 * is not called here). Every read goes through the efforts source cache. A source that fails is returned as an error the
 * caller names in `sources`; nothing here returns [] where data was lost.
 */
import { localPrerequisite } from './roadmap-prerequisite.js';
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

/**
 * A feature.json's recorded dependencies, both shapes, each kept apart so its provenance travels with it: the legacy
 * `depends_on` string array and `links[]` entries `{kind: "depends_on", to_code}`. Map id -> {deps, linkDeps, file}.
 */
export function readFeatureDepends(cache, featuresDir, ids) {
  const out = new Map();
  for (const id of ids) {
    if (!/^[A-Z][A-Z0-9.-]*[A-Z0-9]$/.test(id)) continue;
    const file = join(featuresDir, id, 'feature.json');
    if (!cache.stat(file)) continue;
    let doc;
    try { doc = JSON.parse(cache.text(file)); } catch { continue; }
    const clean = (list) => [...new Set(list.filter((d) => typeof d === 'string' && d.trim()).map((d) => d.trim()))];
    const deps = clean(Array.isArray(doc?.depends_on) ? doc.depends_on : []);
    const linkDeps = clean((Array.isArray(doc?.links) ? doc.links : []).filter((l) => localPrerequisite(l)).map((l) => l.to_code));
    if (!deps.length && !linkDeps.length) continue;
    out.set(id, { deps, linkDeps, file });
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

/** What each unit's own unit.json says about the feature it belongs to. Map id -> {feature, roadmapId, unlinked} or {error}. */
export function readUnitRecords(cache, unitsDir, ids, warn) {
  const out = new Map();
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  for (const id of new Set(ids)) {
    const file = join(unitsDir, id, 'unit.json');
    if (!cache.stat(file)) continue;
    try {
      const doc = JSON.parse(cache.text(file));
      out.set(id, { feature: str(doc?.feature), roadmapId: str(doc?.roadmap_id), unlinked: str(doc?.no_home) });
    } catch (e) {
      out.set(id, { error: true });
      warn('[efforts] WARNING ' + id + ': its unit record is unreadable (' + (e?.code ?? 'not JSON') + '): the feature it names is not shown');
    }
  }
  return out;
}

// ---- 3. Cites -------------------------------------------------------------------------------------------------------
/** Where a feature's dependency is recorded: the cite suffix names it, the label says it in words. */
export const DEP_PROVENANCE = { roadmap: 'roadmap depends_on', 'feature.json': 'feature.json depends_on', links: 'feature.json links depends_on' };
/** `feature:<ID>#depends_on:<REF>@<provenance>`: one recorded dependency, resolved and checked against its own source. */
const CITE_ID_RE = /^[A-Z][A-Z0-9.-]{0,158}[A-Z0-9]$/;
/** A ref that is not a citable id keeps the feature-level cite (its heading), never a malformed one. */
export const depCite = (id, ref, prov) => (CITE_ID_RE.test(ref) && DEP_PROVENANCE[prov]
  ? 'feature:' + id + '#depends_on:' + ref + '@' + prov : 'feature:' + id);

const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** An exact id token: not part of a longer id on either side. */
const idToken = (id) => new RegExp('(?<![A-Za-z0-9.-])' + esc(id) + '(?![A-Za-z0-9]|[.-][A-Za-z0-9])');

/** The roadmap section of `id`: {head, end} line indexes, or {why} when it is not exactly one heading. */
function roadmapSection(lines, id) {
  const head = new RegExp('^#{1,6}\\s+' + esc(id) + '(?![A-Za-z0-9]|[.-][A-Za-z0-9])');
  const hits = [];
  lines.forEach((l, i) => { if (head.test(l)) hits.push(i); });
  if (hits.length !== 1) return { why: hits.length ? hits.length + ' headings for ' + id : 'no heading for ' + id };
  let end = hits[0] + 1;
  while (end < lines.length && !/^#{1,6}\s/.test(lines[end]) && !/^-{3,}\s*$/.test(lines[end])) end += 1;
  return { head: hits[0], end };
}

/** The roadmap file a record names, only when relative with no "..". */
function recordSource(id, { cache, recordsFile, recordsRoot }) {
  let rec = null;
  if (recordsFile) { try { rec = readRoadmapRecords(cache, recordsFile).features.get(id) ?? null; } catch { rec = null; } }
  const f = rec?.source?.file;
  if (typeof f !== 'string' || !f || isAbsolute(f) || f.split(/[\\/]/).includes('..')) return { rec, path: null };
  return { rec, path: join(recordsRoot, f) };
}

/** A note when the record's stored line no longer holds the cited text (the text is found by content, never by it). */
const driftNote = (rec, line) => (Number.isInteger(rec?.source?.line) && rec.source.line !== line
  ? 'the record says line ' + rec.source.line + '; the text is now at line ' + line : null);

/** The roadmap Depends On line of `id` naming `ref`: a hit, or {why}. */
function roadmapDepLine(id, ref, opts) {
  const { rec, path } = recordSource(id, opts);
  if (!path) return { why: 'no roadmap source recorded for ' + id };
  const lines = opts.cache.text(path).split('\n');
  const sec = roadmapSection(lines, id);
  if (sec.why) return { why: sec.why + ' in ' + path };
  const tok = idToken(ref);
  for (let i = sec.head + 1; i < sec.end; i += 1) {
    if (/^\W*depends\s+on\b/i.test(lines[i]) && tok.test(lines[i])) return { path, line: i + 1, text: lines[i], note: driftNote(rec, i + 1) };
  }
  return { why: 'the roadmap section of ' + id + ' no longer names ' + ref + ' under Depends On' };
}

/** The line of a feature.json that records `ref` in the given shape, checked against the parsed file: a hit, or {why}. */
function featureJsonDepLine(id, ref, prov, { cache, featuresDir }) {
  if (!featuresDir) return { why: 'no features folder' };
  const path = join(featuresDir, id, 'feature.json');
  if (!cache.stat(path)) return { why: 'no feature.json for ' + id };
  const text = cache.text(path);
  let doc;
  try { doc = JSON.parse(text); } catch { return { why: path + ' is not JSON' }; }
  const lines = text.split('\n');
  const quoted = new RegExp('"' + esc(ref) + '"');
  if (prov === 'feature.json') {
    if (!(Array.isArray(doc?.depends_on) && doc.depends_on.some((d) => typeof d === 'string' && d.trim() === ref))) return { why: id + ' feature.json depends_on no longer lists ' + ref };
    const k = lines.findIndex((l) => /"depends_on"\s*:/.test(l));
    for (let i = k; k >= 0 && i < lines.length; i += 1) {
      if (quoted.test(i === k ? lines[i].slice(lines[i].indexOf(':')) : lines[i])) return { path, line: i + 1, text: lines[i].trim() };
      if (i > k && /\]/.test(lines[i])) break;
    }
    return { why: 'the depends_on entry for ' + ref + ' could not be placed on a line of ' + path };
  }
  if (!(Array.isArray(doc?.links) && doc.links.some((l) => localPrerequisite(l) && l.to_code === ref))) return { why: id + ' feature.json links no longer hold depends_on ' + ref };
  const to = new RegExp('"to_code"\\s*:\\s*"' + esc(ref) + '"');
  for (let i = 0; i < lines.length; i += 1) {
    if (!to.test(lines[i])) continue;
    let a = i; while (a > 0 && !lines[a].includes('{')) a -= 1;
    let b = i; while (b < lines.length - 1 && !lines[b].includes('}')) b += 1;
    if (/"kind"\s*:\s*"depends_on"/.test(lines.slice(a, b + 1).join('\n'))) return { path, line: i + 1, text: lines.slice(a, b + 1).map((l) => l.trim()).join(' ') };
  }
  return { why: 'the links entry for ' + ref + ' could not be placed on a line of ' + path };
}

/**
 * One recorded dependency -> the line that states it, found by exact feature and relationship and checked against the
 * source as it is now. The record's stored line is never trusted. On drift the other recorded shapes that still state
 * the same dependency are tried, each said by name; when none does, {unavailable, why} and never a wrong line.
 */
export function resolveDependsCite(id, ref, prov, opts) {
  const order = [prov, ...Object.keys(DEP_PROVENANCE).filter((p) => p !== prov)];
  const whys = [];
  for (const p of order) {
    const hit = p === 'roadmap' ? roadmapDepLine(id, ref, opts) : featureJsonDepLine(id, ref, p, opts);
    if (!hit.why) {
      const fell = p !== prov ? 'cited as ' + DEP_PROVENANCE[prov] + ', which no longer states it (' + whys[0] + '); shown from ' + DEP_PROVENANCE[p] : null;
      return { ...hit, provenance: DEP_PROVENANCE[p], note: [fell, hit.note].filter(Boolean).join('; ') || null };
    }
    whys.push(hit.why);
  }
  return { unavailable: true, why: 'no source states that ' + id + ' depends on ' + ref + ' any more: ' + whys.join('; ') };
}

/**
 * `feature:<ID>` -> its roadmap heading, found by exact id in the record's source file; else its feature.json code line;
 * else unavailable. The record's stored line is only compared, never trusted.
 */
export function resolveFeatureCite(id, opts) {
  const { rec, path } = recordSource(id, opts);
  let why = 'no roadmap source recorded for ' + id;
  if (path) {
    const lines = opts.cache.text(path).split('\n');
    const sec = roadmapSection(lines, id);
    if (!sec.why) return { path, line: sec.head + 1, text: lines[sec.head], provenance: 'roadmap heading', note: driftNote(rec, sec.head + 1) };
    why = sec.why + ' in ' + path;
  }
  const file = opts.featuresDir ? join(opts.featuresDir, id, 'feature.json') : null;
  if (file && opts.cache.stat(file)) {
    const lines = opts.cache.text(file).split('\n');
    const i = lines.findIndex((l) => new RegExp('"code"\\s*:\\s*"' + esc(id) + '"').test(l));
    if (i >= 0) return { path: file, line: i + 1, text: lines[i].trim(), provenance: 'feature.json', note: 'roadmap: ' + why };
  }
  return { unavailable: true, why: why + '; no feature.json names it' };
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
