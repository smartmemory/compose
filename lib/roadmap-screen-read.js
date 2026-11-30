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
import { dirname, join } from 'node:path';
import { loadMap, mapLevel, OPEN_STATUSES } from './roadmap-map.js';

// 1. Settings (defaults by roadmap-screen-two-ways-opus, not owner-set)
export const SORTS = ['file', 'status', 'changed', 'drift'];
export const DEFAULT_LIMIT = 50;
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

/** Per block: { count, clusters: [{cluster, line, ideas, new, promoted, killed, other}] } from the cluster table. */
export function ideasByBlock(table) {
  const out = new Map();
  for (const c of table?.clusters ?? []) {
    const e = out.get(c.block) ?? { count: 0, clusters: [] };
    e.count += c.ideas;
    e.clusters.push({ cluster: c.cluster, line: c.line, ideas: c.ideas, new: c.new, promoted: c.promoted, killed: c.killed, other: c.other });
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
export function loadScreenSources(recordsPath, { warn = console.warn } = {}) {
  const map = loadMap(recordsPath);
  const dir = dirname(recordsPath);
  const ideaTable = readJson(join(dir, IDEA_TABLE_FILE), warn);
  if (!ideaTable) warn(`WARNING roadmap screen: no ${IDEA_TABLE_FILE} beside ${recordsPath}; blocks show no idea count`);
  return { map, ideas: ideasByBlock(ideaTable), notSure: notSureOf(readJson(join(dir, ASSIGNMENT_FILE), warn)) };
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
function decorate(src, n) {
  const out = { ...n, open: OPEN_STATUSES.has(n.status), last_changed: lastChanged(src.map, n) };
  if (n.level === 'feature') out.not_sure = n.not_sure ?? src.notSure.get(n.id) ?? null;
  if (n.level === 'block') {
    const e = src.ideas.get(n.id);
    if (e) out.ideas = { count: e.count, clusters: e.clusters.length };
  }
  return out;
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
 * @param {{block?, feature?, flag?, sort?, offset?, limit?}} q
 * @returns {{level, node, children, total, offset, limit, next_offset: number|null, sort}}
 */
export function readScreenLevel(src, q = {}) {
  const sort = q.sort || 'file';
  const offset = intParam(q.offset, 0);
  const limit = intParam(q.limit, DEFAULT_LIMIT, MAX_LIMIT);
  const lvl = mapLevel(src.map, { block: q.block ?? undefined, feature: q.feature ?? undefined, flag: q.flag || undefined });
  const sorted = sortNodes(src.map, lvl.children, sort);
  const page = sorted.slice(offset, offset + limit).map((n) => decorate(src, n));
  const end = offset + page.length;
  return { level: lvl.level, node: lvl.node ? decorate(src, lvl.node) : null, children: page, total: lvl.total,
    offset, limit, next_offset: end < lvl.total ? end : null, sort };
}

/** The per-cluster idea list of one block, or null when the table has no row for it. */
export function readBlockIdeas(src, block) {
  const e = src.ideas.get(block);
  if (!e) return null;
  return { block, count: e.count, clusters: [...e.clusters].sort((a, b) => b.ideas - a.ideas) };
}
