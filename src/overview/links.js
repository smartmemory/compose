// COMP-OVERVIEW-1 (plan section 1, "Work and dependencies"): pure helpers over the Overview model (model.js).
// Areas -> efforts -> steps, the focus order, and the links between efforts. Nothing here infers a link: every relation
// comes from a served edge (lib/efforts-areas.js, lib/efforts.js), and a cycle is named, never ordered.
import { STATE_ORDER } from './model.js';

// ---- 1. Order -------------------------------------------------------------------------------------------------------
/** Rank of a state in the served order (lib/efforts.js STATE_ORDER); unknown states sort last. */
export const rank = (state) => {
  const i = STATE_ORDER.indexOf(state);
  return i < 0 ? STATE_ORDER.length : i;
};
export const FOCUS_ORDER_NOTE =
  'Ordered by state: needs you, held, in progress, ready, waiting, done, unknown. Within a state, the newest update comes first, then the ID.';
/** needs you > held > moving > ready > waiting > done, then newest update, then stable ID. */
export const byFocus = (a, b) =>
  rank(a.state) - rank(b.state) ||
  String(b.updated ?? '').localeCompare(String(a.updated ?? '')) ||
  String(a.id).localeCompare(String(b.id));

// ---- 2. Areas -------------------------------------------------------------------------------------------------------
/** Efforts in one area (all efforts when no area is chosen), in focus order. */
export const inArea = (efforts, area) => efforts.filter((e) => !area || e.area === area).sort(byFocus);
/** Work in focus: up to `n` efforts of the chosen area (or the whole workspace), in focus order. */
export const focusEfforts = (efforts, area, n = 5) => inArea(efforts, area).slice(0, n);

/**
 * COMP-OVERVIEW-1 (plan section 2, ported from the retired Briefing): an open ask that is its own effort (kind `ask`) is
 * shown once, on Decisions with its options, never again as a work row. An ask effort whose ask record is missing, or any
 * ask effort while the asks feed is down (`asks` null), stays listed so nothing disappears.
 */
export function withoutAnswerable(efforts, asks) {
  if (!Array.isArray(asks)) return efforts;
  const asked = new Set(asks.map((w) => w.effort).filter(Boolean));
  return efforts.filter((e) => !(e.kind === 'ask' && asked.has(e.id)));
}

/**
 * All work grouped by area, in work-map order. `areas` null = the work map could not be read: one ungrouped list,
 * flagged. A healthy area with no active work stays as an empty group. Efforts with no area (open asks tied to no work)
 * close the list.
 */
export function byArea(efforts, areas) {
  if (!areas) return [{ id: null, name: 'All work', unavailable: true, efforts: [...efforts].sort(byFocus) }];
  const groups = areas.map((a) => ({ id: a.id, name: a.name, efforts: inArea(efforts, a.id) }));
  const known = new Set(areas.map((a) => a.id));
  const rest = efforts.filter((e) => !known.has(e.area)).sort(byFocus);
  if (rest.length) groups.push({ id: null, name: 'Not in an area', efforts: rest });
  return groups;
}
export const areaName = (areas, id) => areas?.find((a) => a.id === id)?.name ?? null;

/** Step counts of one effort, held and waiting kept apart. */
export function stepCounts(e) {
  const n = (k) => e.pieces.filter((p) => p.state === k).length;
  return { total: e.pieces.length, you: n('you'), held: n('held'), moving: n('moving'), next: n('next'), wait: n('wait'), done: n('done') };
}

// ---- 3. Links between efforts ---------------------------------------------------------------------------------------
/** The effort that holds an id: an effort id itself, or the effort of a step id. */
function ownerIndex(efforts) {
  const of = new Map();
  for (const e of efforts) {
    of.set(e.id, e.id);
    for (const p of e.pieces) of.set(p.id, e.id);
  }
  return of;
}

/**
 * Effort-level graph: one entry per pair of different efforts joined by a recorded edge (depends_on, or a step that
 * waits on a step of another effort). Owner holds are not prerequisites and stay out. Each pair keeps every edge.
 * Returns {before: Map effortId -> [{id, edges}], after: Map effortId -> [{id, edges}]}.
 */
export function effortGraph(data) {
  const of = ownerIndex(data.efforts);
  const pairs = new Map();
  for (const edge of data.edges) {
    if (edge.kind === 'owner') continue;
    const from = of.get(edge.from);
    const to = of.get(edge.to);
    if (!from || !to || from === to) continue;
    const k = from + '\u0000' + to;
    if (!pairs.has(k)) pairs.set(k, { from, to, edges: [] });
    pairs.get(k).edges.push(edge);
  }
  const before = new Map();
  const after = new Map();
  const add = (m, k, v) => (m.get(k) ?? m.set(k, []).get(k)).push(v);
  for (const { from, to, edges } of pairs.values()) {
    add(before, to, { id: from, edges });
    add(after, from, { id: to, edges });
  }
  return { before, after };
}

/** Every effort reachable one way ('before' = prerequisites, 'after' = downstream), nearest first; cycles stop. */
export function trace(graph, id, way) {
  const seen = new Set([id]);
  const out = [];
  let level = [id];
  for (let depth = 1; level.length; depth++) {
    const next = [];
    for (const k of level)
      for (const { id: n } of graph[way].get(k) ?? []) {
        if (seen.has(n)) continue;
        seen.add(n);
        out.push({ id: n, depth });
        next.push(n);
      }
    level = next;
  }
  return out;
}

/** Ids of efforts that sit on a recorded cycle (they reach themselves). Their order is never drawn. */
export function cyclic(graph) {
  const ids = new Set([...graph.after.keys()]);
  return new Set([...ids].filter((id) => (graph.after.get(id) ?? []).some(({ id: n }) => n === id || trace(graph, n, 'after').some((x) => x.id === id))));
}

/** Recorded references from this effort or its steps that point at nothing placeable here (missing, outside, ambiguous). */
export function unresolvedOf(data, e) {
  const own = new Set([e.id, ...e.pieces.map((p) => p.id)]);
  return (data.links ?? []).filter((l) => own.has(l.from));
}

/** Open owner asks that hold this effort or step (kept apart from prerequisites). */
export const ownerHolds = (data, id) => data.edges.filter((x) => x.kind === 'owner' && x.to === id);

const LINK_WHY = {
  missing: 'no record of it in this workspace',
  outside: 'recorded in this workspace, but its work is not loaded in this view (done, outside the time window or not active)',
  ambiguous: 'matches more than one effort',
};
/** Plain words for an unresolved reference. */
export const linkWhy = (l) =>
  LINK_WHY[l.reason] + (l.reason === 'ambiguous' && l.candidates?.length ? ': ' + l.candidates.join(', ') : '');
