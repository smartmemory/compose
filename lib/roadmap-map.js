/**
 * roadmap-map.js — read the roadmap records as a map (COMP-ROADMAP-MAP-READ-1).
 *
 * Three reads over a records file (contracts/roadmap-record.schema.json):
 *   - mapLevel(map)                 the block level: one node per block
 *   - mapLevel(map, { block })      one block and its features
 *   - mapLevel(map, { feature })    one feature and its tasks
 * Every node has the same shape at every level (see `node()`), so a screen can
 * walk down without a different reader per level. `printBlocks()` renders the
 * block level as plain text under PRINT_BYTE_BOUND bytes.
 *
 * Drift flags are computed from the records on every read and never written
 * back: the text roadmap and the unit folders stay the source.
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRoadmapRecords } from './roadmap-records.js';

// 1. Settings (defaults by job-23-opus, not owner-set)
export const PRINT_BYTE_BOUND = 2000;
export const TEST_RECORDS_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'roadmap-test-slice', 'roadmap.json');
/** Statuses that mean work is still owed. PARKED is not owed (no task expected). */
export const OPEN_STATUSES = new Set(['PLANNED', 'IN_PROGRESS', 'PARTIAL', 'BLOCKED']);
/** Verdict state words that mean the task's code is on main. */
const LANDED_VERDICT_RE = /^(LANDED|DONE|DEPLOYED|COMPLETE)\b/;
export const FEATURE_FLAGS = ['all-tasks-landed-but-open', 'landed-stamp-but-verdict-not-landed', 'open-with-no-task', 'task-with-no-verdict'];
const STATUS_SHORT = { PLANNED: 'PL', IN_PROGRESS: 'IP', PARTIAL: 'PA', BLOCKED: 'BL', COMPLETE: 'CO', SUPERSEDED: 'SU', PARKED: 'PK', KILLED: 'KI' };

// 2. Task and feature flags
/** A task counts as landed when its stamp says so or its verdict is a landed state. */
export function taskLanded(t) {
  return Boolean(t.stamps?.landed) || (t.verdict != null && LANDED_VERDICT_RE.test(t.verdict));
}

/** A task still owed: open status and not landed by stamp or verdict. */
export function taskOpen(t) {
  return OPEN_STATUSES.has(t.status) && !taskLanded(t);
}

/** Flags on one task: the two task-level drift signals. */
export function taskFlags(t) {
  const flags = [];
  if (t.stamps?.landed && t.verdict != null && !LANDED_VERDICT_RE.test(t.verdict)) flags.push('landed-stamp-but-verdict-not-landed');
  if (t.verdict == null) flags.push('task-with-no-verdict');
  return flags;
}

/** Flags on one feature, from its own status and its tasks. Order follows FEATURE_FLAGS. */
export function featureFlags(f, tasks) {
  const open = OPEN_STATUSES.has(f.status);
  const set = new Set();
  if (open && tasks.length && tasks.every(taskLanded)) set.add('all-tasks-landed-but-open');
  for (const t of tasks) for (const fl of taskFlags(t)) set.add(fl);
  if (open && !tasks.length) set.add('open-with-no-task');
  return FEATURE_FLAGS.filter((fl) => set.has(fl));
}

// 3. Building the map
/**
 * Index records into a map: blocks, features and tasks in file order, with
 * tasks joined to features and flags computed. Pure; never writes.
 */
export function buildMap(records, meta = {}) {
  const blocks = records.filter((r) => r.level === 'block');
  const features = records.filter((r) => r.level === 'feature');
  const tasksOf = new Map(features.map((f) => [f.id, []]));
  for (const r of records) if (r.level === 'task') tasksOf.get(r.parent)?.push(r);
  const flagsOf = new Map(features.map((f) => [f.id, meta.taskEvidenceUnavailable ? [] : featureFlags(f, tasksOf.get(f.id))]));
  const featuresOf = new Map(blocks.map((b) => [b.id, []]));
  for (const f of features) featuresOf.get(f.parent)?.push(f);
  return { meta, blocks, features, tasksOf, flagsOf, featuresOf,
    blockById: new Map(blocks.map((b) => [b.id, b])), featureById: new Map(features.map((f) => [f.id, f])) };
}

/** Load a records file (validated by the loader) and build its map. */
export function loadMap(path = TEST_RECORDS_FILE) {
  const { meta, records } = loadRoadmapRecords(path);
  return buildMap(records, { ...meta, records_file: path });
}

function countBy(items, key) {
  const out = {};
  for (const it of items) out[key(it)] = (out[key(it)] ?? 0) + 1;
  return out;
}

/** The open child last changed longest ago (ties: first in file order), or null. */
function oldestOpen(children, projected) {
  let best = null;
  for (const c of children) {
    if (!OPEN_STATUSES.has(c.status)) continue;
    // In an enrolled roadmap an unstamped open row makes the oldest unknowable.
    if (projected && !c.last_changed) return null;
    if (!best || c.last_changed < best.last_changed) best = c;
  }
  return best ? { id: best.id, last_changed: best.last_changed } : null;
}

/**
 * One node, same shape at every level:
 *   { id, level, title, status, parent, children, by_status, open_tasks, oldest_open, flags, drift }
 * children  = count of the level below (features for a block, tasks for a feature, 0 for a task)
 * by_status = children counted by status
 * open_tasks = tasks still owed under this node (open status and not landed by stamp or verdict)
 * oldest_open = the open child changed longest ago
 * flags     = { flag: count } — block: features carrying each flag; feature: its own flags (1 each); task: its own
 * drift     = block: features with at least one flag; feature or task: number of flags
 */
export function node(map, rec) {
  const shown = map.shown ?? ((row) => row.status); // the pages say what the item says (shown-status.js)
  const base = { id: rec.id, level: rec.level, title: rec.title, status: shown(rec), parent: rec.parent };
  const unavailable = map.meta.taskEvidenceUnavailable;
  if (unavailable) base.taskEvidenceUnavailable = true;
  if (rec.canonicalId) base.canonicalId = rec.canonicalId;
  if (rec.archived) base.archived = true;
  if (rec.level === 'block') {
    const feats = map.featuresOf.get(rec.id) ?? [];
    const flags = {};
    let drift = 0;
    for (const f of feats) {
      const fl = map.flagsOf.get(f.id);
      if (fl.length) drift++;
      for (const x of fl) flags[x] = (flags[x] ?? 0) + 1;
    }
    const openTasks = feats.reduce((n, f) => n + map.tasksOf.get(f.id).filter(taskOpen).length, 0);
    return { ...base, children: feats.length, by_status: countBy(feats, shown), open_tasks: unavailable ? null : openTasks,
      oldest_open: oldestOpen(feats, map.meta.projected), flags: orderFlags(flags), drift: unavailable ? null : drift };
  }
  if (rec.level === 'feature') {
    const tasks = map.tasksOf.get(rec.id) ?? [];
    const fl = map.flagsOf.get(rec.id) ?? [];
    return { ...base, children: unavailable ? null : tasks.length, by_status: countBy(tasks, (t) => t.status),
      open_tasks: unavailable ? null : tasks.filter(taskOpen).length, oldest_open: oldestOpen(tasks.filter(taskOpen), map.meta.projected),
      flags: Object.fromEntries(fl.map((x) => [x, 1])), drift: unavailable ? null : fl.length,
      priority: rec.priority, placed_by: rec.placed_by ?? null, source: rec.source, last_changed: rec.last_changed ?? null };
  }
  const fl = taskFlags(rec);
  return { ...base, children: 0, by_status: {}, open_tasks: taskOpen(rec) ? 1 : 0, oldest_open: null,
    flags: Object.fromEntries(fl.map((x) => [x, 1])), drift: fl.length,
    units: rec.units, verdict: rec.verdict, stamps: rec.stamps, source: rec.source, last_changed: rec.last_changed ?? null };
}

function orderFlags(flags) {
  return Object.fromEntries(FEATURE_FLAGS.filter((x) => flags[x]).map((x) => [x, flags[x]]));
}

// 4. Public reads
/**
 * Read one level of the map.
 * @param {object} map from buildMap/loadMap
 * @param {{block?: string, feature?: string, flag?: string, limit?: number}} [opts]
 *   no block/feature: the block level; block: that block and its features; feature: that feature and its tasks.
 *   flag: keep only children carrying that flag; limit: cap on children (default all).
 * @returns {{ level, node: object|null, children: object[], total: number, truncated: boolean }}
 */
export function mapLevel(map, opts = {}) {
  const { block, feature, flag, limit } = opts;
  let parent = null, kids;
  if (feature != null) {
    const f = map.featureById.get(feature);
    if (!f) throw new Error(`roadmap map: no feature ${feature}`);
    parent = node(map, f);
    kids = (map.tasksOf.get(feature) ?? []).map((t) => node(map, t));
  } else if (block != null) {
    const b = map.blockById.get(block);
    if (!b) throw new Error(`roadmap map: no block ${block}`);
    parent = node(map, b);
    kids = (map.featuresOf.get(block) ?? []).map((f) => node(map, f));
  } else {
    kids = map.blocks.map((b) => node(map, b));
  }
  if (flag) {
    if (!FEATURE_FLAGS.includes(flag)) throw new Error(`roadmap map: unknown flag ${flag} (known: ${FEATURE_FLAGS.join(', ')})`);
    kids = kids.filter((k) => k.flags[flag]);
  }
  const total = kids.length;
  const cap = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : total;
  return { level: feature != null ? 'task' : block != null ? 'feature' : 'block', node: parent, children: kids.slice(0, cap), total, truncated: cap < total };
}

/** Totals over the whole map, for the print header. */
export function mapTotals(map) {
  let drift = 0;
  for (const f of map.features) if (map.flagsOf.get(f.id).length) drift++;
  if (map.meta.taskEvidenceUnavailable) return {blocks:map.blocks.length,features:map.features.length,tasks:null,open_tasks:null,drift:null};
  const tasks = [...map.tasksOf.values()].flat();
  return { blocks: map.blocks.length, features: map.features.length, tasks: tasks.length,
    open_tasks: tasks.filter(taskOpen).length, drift };
}

/**
 * The block level as plain text: a header line, then one line per block.
 * Stays under PRINT_BYTE_BOUND bytes for the test roadmap (asserted by test); a
 * longer result is cut at a line boundary with a final "... cut" line, never silently.
 */
export function printBlocks(map) {
  const t = mapTotals(map);
  const lines = [`ROADMAP blocks ${t.blocks} features ${t.features} tasks ${t.tasks ?? 'unavailable'} open-tasks ${t.open_tasks ?? 'unknown'} drift ${t.drift ?? 'unknown'}`,
    'id state title | features by status | open tasks | oldest open | drift'];
  for (const n of mapLevel(map).children) {
    const st = Object.entries(n.by_status).sort((a, b) => b[1] - a[1]).map(([s, c]) => `${STATUS_SHORT[s] ?? s} ${c}`).join(' ');
    const old = n.oldest_open ? `${n.oldest_open.id} ${n.oldest_open.last_changed ?? 'unknown'}` : '-';
    lines.push(`${n.id} ${STATUS_SHORT[n.status] ?? n.status ?? '-'} ${n.title.slice(0, 40)} | ${n.children}: ${st || '-'} | ${n.open_tasks ?? 'unknown'} | ${old} | ${n.drift ?? 'unknown'}`);
  }
  lines.push('PL planned IP in progress PA partial BL blocked CO complete SU superseded PK parked KI killed');
  let out = lines.join('\n') + '\n';
  if (Buffer.byteLength(out) > PRINT_BYTE_BOUND) {
    const kept = [];
    let size = 0;
    for (const l of lines) { if (size + Buffer.byteLength(l) + 1 > PRINT_BYTE_BOUND - 40) break; kept.push(l); size += Buffer.byteLength(l) + 1; }
    out = kept.join('\n') + `\n... cut: ${lines.length - kept.length} lines over ${PRINT_BYTE_BOUND} bytes\n`;
  }
  return out;
}
