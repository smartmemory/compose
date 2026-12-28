/**
 * roadmap-screen-read.js — the one read the roadmap screens use (COMP-ROADMAP-SCREEN-TWO-WAYS-1).
 *
 * Wraps `mapLevel` (lib/roadmap-map.js) with what a screen needs and the map read does not do:
 *   - paging: `offset` and `limit` over the children of one level
 *   - a sort choice: file order, status, last changed, drift first
 *   - a `not_sure` marker per feature, read from the record or, when the record has none, from the block
 *     assignment overlay beside the records file (the overlay is where the test roadmap keeps it)
 *   - an idea count per block from a small cluster-to-block table beside the records (`idea-clusters.json`);
 *     a block with no row in the table gets no `ideas` field at all, never a zero
 * Pure over its inputs apart from `loadScreenSources`, which reads files; never writes.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { loadMap, mapLevel, OPEN_STATUSES } from './roadmap-map.js';

// 1. Settings (defaults by job-16-opus, not owner-set)
export const SORTS = ['file', 'status', 'changed', 'drift'];
export const DEFAULT_LIMIT = 50;
export const MAX_QUERY = 200;
export const MAX_LIMIT = 200;
/** Status sort: open work first (blocked, then moving, then waiting), closed work after. */
const STATUS_RANK = ['BLOCKED', 'IN_PROGRESS', 'PARTIAL', 'PLANNED', 'PARKED', 'COMPLETE', 'SUPERSEDED', 'KILLED'];
export const IDEA_TABLE_FILE = 'idea-clusters.json';
export const ASSIGNMENT_FILE = 'block-assignment.json';

// 2. Side files beside the records
function readJson(path, warn) {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (e) { warn(`WARNING roadmap screen: ${path} unreadable (${e.message}); its data is left out`); return null; }
}

/** A count from a side table, or null (unknown) when what stands there is not a count. */
const countOf = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

/**
 * Per block: { count, clusters: [{cluster, line, ideas, new, promoted, killed, other, listed?}] } from the cluster table.
 * A row's `ideas` is a count, or the list of its idea ids (`listed`). One unknown count makes the block's sum unknown.
 */
export function ideasByBlock(table) {
  const out = new Map();
  for (const c of table?.clusters ?? []) {
    const e = out.get(c.block) ?? { count: 0, clusters: [] };
    const listed = Array.isArray(c.ideas) ? [...new Set(c.ideas.map(String))] : null;
    const ideas = listed ? listed.length : countOf(c.ideas);
    e.count = e.count === null || ideas === null ? null : e.count + ideas;
    e.clusters.push({ cluster: c.cluster, line: c.line, ideas, ...(listed && { listed }), new: c.new, promoted: c.promoted, killed: c.killed, other: c.other });
    out.set(c.block, e);
  }
  return out;
}

/** feature id -> not-sure note, from the overlay's `blocks[id].not_sure`. */
export function notSureOf(assignment) {
  const out = new Map();
  for (const [id, v] of Object.entries(assignment?.blocks ?? {})) if (v?.not_sure) out.set(id, String(v.not_sure));
  return out;
}

/** Load the map plus its side files. `recordsPath` is the records file; side files sit in its directory. */
export function loadScreenSources(recordsPath, { warn = console.warn, workspaceRoot = null } = {}) {
  const map = loadMap(recordsPath);
  return { map, ...screenAnnotations(recordsPath,warn), workspaceRoot };
}

export function screenAnnotations(recordsPath,warn=()=>{}) {
  const dir = dirname(recordsPath);
  const ideaTable = readJson(join(dir, IDEA_TABLE_FILE), warn);
  if (!ideaTable) warn(`WARNING roadmap screen: no ${IDEA_TABLE_FILE} beside ${recordsPath}; blocks show no idea count`);
  return { ideas: ideasByBlock(ideaTable), notSure: notSureOf(readJson(join(dir, ASSIGNMENT_FILE), warn)) };
}

// 3. Sorting
function lastChanged(map, n) {
  if (n.last_changed) return n.last_changed;
  if (n.level === 'block') {
    let best = '';
    for (const f of map.featuresOf.get(n.id) ?? []) if (f.last_changed > best) best = f.last_changed;
    return best || null;
  }
  return null;
}

function statusRank(s) { const i = STATUS_RANK.indexOf(s); return i < 0 ? STATUS_RANK.length : i; }

/** Stable sort of nodes; `file` keeps file order. Unknown sort throws. */
export function sortNodes(map, nodes, sort = 'file') {
  if (!SORTS.includes(sort)) throw new Error(`roadmap screen: unknown sort ${sort} (known: ${SORTS.join(', ')})`);
  const idx = nodes.map((n, i) => [n, i]);
  const cmp = {
    file: () => 0,
    status: (a, b) => statusRank(a.status) - statusRank(b.status),
    changed: (a, b) => String(lastChanged(map, b) ?? '').localeCompare(String(lastChanged(map, a) ?? '')),
    drift: (a, b) => b.drift - a.drift,
  }[sort];
  return idx.sort(([a, i], [b, j]) => cmp(a, b) || i - j).map(([n]) => n);
}

// 4. The read
/**
 * The record's source as a path the existing local opener takes (`~/...`, POST /api/fleet/open-path), or null when
 * there is no workspace root, the file is not on this machine, or it is outside the home folder. Never reads contents.
 */
export function localSourcePath(src, source) {
  if (!src.workspaceRoot || !source?.file) return null;
  const abs = isAbsolute(source.file) ? source.file : join(src.workspaceRoot, source.file);
  const home = homedir();
  if (!existsSync(abs) || !abs.startsWith(home + '/')) return null;
  return '~' + abs.slice(home.length);
}

function decorate(src, n) {
  const out = { ...n, open: OPEN_STATUSES.has(n.status), last_changed: lastChanged(src.map, n) };
  const feature = n.level === 'feature' && src.map.featureById.get(n.id);
  if (feature?.canonicalId) out.canonicalId = feature.canonicalId;
  if (feature?.archived) out.archived = true;
  if (feature?.statusNote) out.statusNote = feature.statusNote;
  if (n.source) out.source_path = localSourcePath(src, n.source);
  if (n.level === 'feature') out.not_sure = n.not_sure ?? src.notSure.get(n.id) ?? null;
  if (n.level === 'block') {
    const e = src.ideas.get(n.id);
    if (e) out.ideas = { count: e.count, clusters: e.clusters.length };
  }
  return out;
}

/** The search text: absent or empty = no search; otherwise a string of at most MAX_QUERY characters. */
function queryParam(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string' || v.length > MAX_QUERY) throw new Error(`roadmap screen: q must be text of at most ${MAX_QUERY} characters`);
  return v.trim().toLowerCase();
}

/** Keep nodes whose id or title contains every word of the search (case-insensitive). */
export function searchNodes(nodes, q, map) {
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return nodes;
  return nodes.filter((n) => {
    const feature = n.level === 'feature' && map?.featureById.get(n.id);
    const hay = [n.id, n.title, feature?.canonicalId, ...(feature?.aliases ?? [])].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

function intParam(v, dflt, max) {
  if (v === undefined || v === null || v === '') return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`roadmap screen: expected a whole number >= 0, got ${v}`);
  return max != null ? Math.min(n, max) : n;
}

/**
 * One page of one level.
 * @param {{map, ideas, notSure}} src from loadScreenSources
 * @param {{block?, feature?, flag?, q?, sort?, offset?, limit?}} q  (q: search over id and title of the whole level, before paging)
 * @returns {{level, node, children, total, offset, limit, next_offset: number|null, sort}}
 */
export function readScreenLevel(src, q = {}) {
  const sort = q.sort || 'file';
  const offset = intParam(q.offset, 0);
  const limit = intParam(q.limit, DEFAULT_LIMIT, MAX_LIMIT);
  const lvl = mapLevel(src.map, { block: q.block ?? undefined, feature: q.feature ?? undefined, flag: q.flag || undefined });
  const found = searchNodes(lvl.children, queryParam(q.q), src.map);
  const total = found.length;
  const sorted = sortNodes(src.map, found, sort);
  const page = sorted.slice(offset, offset + limit).map((n) => decorate(src, n));
  const end = offset + page.length;
  return { level: lvl.level, node: lvl.node ? decorate(src, lvl.node) : null, children: page, total,
    offset, limit, next_offset: end < total ? end : null, sort };
}

/** The per-cluster idea list of one block, or null when the table has no row for it. */
export function readBlockIdeas(src, block) {
  const e = src.ideas.get(block);
  if (!e) return null;
  return { block, count: e.count, clusters: [...e.clusters].sort((a, b) => b.ideas - a.ideas) };
}

// 5. Find from the top (COMP-USABILITY-S3-FIND-FROM-TOP) -----------------------------------------------------------------
// Defaults by job-17-opus, not owner-set.
export const FIND_DEFAULT_LIMIT = 20;
export const FIND_MAX_LIMIT = 100;
/** Match kinds, best first: the whole id, the start of the id, inside the id or a task's unit id, the title words only. */
const FIND_RANK = { exact: 0, prefix: 1, id: 2, title: 3 };

function findRank(rec, words) {
  const id = String(rec.id).toLowerCase();
  const units = [...(rec.units ?? []), ...(rec.aliases ?? []), ...(rec.canonicalId ? [rec.canonicalId] : [])].map((u) => String(u).toLowerCase());
  const first = words[0];
  if (words.length === 1 && (id === first || units.includes(first))) return 'exact';
  if (id.startsWith(first) || units.some((u) => u.startsWith(first))) return 'prefix';
  if (id.includes(first) || units.some((u) => u.includes(first))) return 'id';
  return 'title';
}

/**
 * Search the whole roadmap tree (blocks, features, tasks) by id and title words, case-insensitive: a record matches when
 * every word of the query is in its id, its title or (a task) one of its unit ids. Ranked whole id, id start, inside an id,
 * title only; file order within a rank. Each match carries its path (block > feature) so a screen can open it there.
 * @returns {{q, total, limit, more, matches: [{level, id, title, status, rank, path: [{level, id, title}]}]}}
 */
export function findInTree(src, q, { limit } = {}) {
  const text = queryParam(q);
  const cap = intParam(limit, FIND_DEFAULT_LIMIT, FIND_MAX_LIMIT);
  const words = text.split(/\s+/).filter(Boolean);
  const counts = (src.projected || src.enrolled) ? { block: 0, feature: 0, task: 0 } : null;
  if (!words.length) return { q: '', total: 0, limit: cap, more: 0, matches: [], ...(counts && { counts }) };
  const { map } = src;
  const crumb = (r) => (r ? { level: r.level, id: r.id, title: r.title ?? null } : null);
  const pathOf = (rec) => {
    if (rec.level === 'block') return [];
    const f = rec.level === 'task' ? map.featureById.get(rec.parent) : rec;
    const b = f ? map.blockById.get(f.parent) : null;
    return [crumb(b), rec.level === 'task' ? crumb(f) : null].filter(Boolean);
  };
  const hits = [];
  const consider = (rec) => {
    const hay = `${rec.id} ${rec.canonicalId ?? ''} ${rec.title ?? ''} ${(rec.units ?? []).join(' ')} ${(rec.aliases ?? []).join(' ')}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) return;
    if (counts) counts[rec.level]++;
    hits.push({ rec, rank: findRank(rec, words), i: hits.length });
  };
  for (const b of map.blocks) consider(b);
  for (const f of map.features) consider(f);
  for (const f of map.features) for (const t of map.tasksOf.get(f.id) ?? []) consider(t);
  hits.sort((a, b) => FIND_RANK[a.rank] - FIND_RANK[b.rank] || a.i - b.i);
  const matches = hits.slice(0, cap).map(({ rec, rank }) => ({
    ...(rec.canonicalId && { canonicalId: rec.canonicalId }),
    level: rec.level, id: rec.id, title: rec.title ?? null, status: map.shown?.(rec) ?? rec.status ?? null, rank, path: pathOf(rec),
  }));
  return { ...(counts && { counts }), q: text, total: hits.length, limit: cap, more: hits.length - matches.length, matches };
}
