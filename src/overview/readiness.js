/**
 * readiness.js — COMP-OVERVIEW-1 (plan section 4, Plan next): which steps the draft may offer, within one scope.
 * - Scope: the chosen effort, else the chosen area, else none (the planner asks for one). Never the whole workspace.
 * - Offered: a step the source reports ready (`next`) whose every recorded prerequisite (an edge into the step) is done.
 * - Not offered, with the reason: a ready step whose prerequisite is not in the reading (unresolved), whose prerequisites
 *   loop back to it (cyclic), or one not done yet, an open owner ask among them; and a held step, with what it waits on.
 * - Outside prerequisites (in another effort, or recorded on the step's effort) are returned as context, never hidden.
 * Pure: computed from the current reading on every render, so a refresh rechecks everything. Nothing here writes.
 */
import { inArea } from './links.js';

/** -> {key, kind, name, efforts} | null. `key` keeps each scope's draft apart. */
export function planScope(data, focus, area) {
  const e = focus ? data.efforts.find((x) => x.id === focus) : null;
  if (e) return { key: 'effort:' + e.id, kind: 'effort', name: e.name, efforts: [e] };
  const a = area ? data.areas?.find((x) => x.id === area) : null;
  if (a) return { key: 'area:' + a.id, kind: 'area', name: a.name, efforts: inArea(data.efforts, a.id) };
  return null;
}

function nodes(data) {
  const at = new Map();
  for (const e of data.efforts) {
    at.set(e.id, { e, name: e.name, state: e.state });
    for (const p of e.pieces) at.set(p.id, { e, name: p.name, state: p.state });
  }
  return at;
}

const into = (data, id) => data.edges.filter((x) => x.to === id);

/** One recorded prerequisite, in words. */
function prerequisite(x, at, inScope) {
  if (x.kind === 'owner') return { name: 'your answer (' + x.cite + ')', done: false, outside: true, owner: true };
  const n = at.get(x.from);
  if (!n) return { name: x.from, done: false, outside: true, unresolved: true };
  return { name: n.name, state: n.state, done: n.state === 'done', outside: !inScope.has(n.e.id) };
}

function cyclic(id, data, at) {
  const seen = new Set();
  const stack = into(data, id).map((x) => x.from);
  while (stack.length) {
    const f = stack.pop();
    if (f === id) return true;
    if (seen.has(f) || !at.has(f)) continue;
    seen.add(f);
    stack.push(...into(data, f).map((x) => x.from));
  }
  return false;
}

const list = (rs) => rs.map((r) => r.name + (r.state ? ' (' + r.state + ')' : '')).join(', ');

function why(p, pre, data, at) {
  if (p.reportedReady) return p.decisionNote;
  if (p.state === 'held') return 'held' + (p.waits?.length ? ': waits on ' + p.waits.join(', ') : '');
  if (cyclic(p.id, data, at)) return 'its recorded prerequisites loop back to it';
  const lost = pre.filter((r) => r.unresolved);
  if (lost.length) return 'a prerequisite is not in this reading: ' + lost.map((r) => r.name).join(', ');
  const open = pre.filter((r) => !r.done);
  return open.length ? 'waits on ' + list(open) : null;
}

/** -> {offer: [{e, p, outside}], not: [{e, p, why, outside}]} | null with no scope. */
export function readiness(scope, data) {
  if (!scope) return null;
  const at = nodes(data);
  const inScope = new Set(scope.efforts.map((e) => e.id));
  const offer = [];
  const not = [];
  for (const e of scope.efforts) {
    const around = into(data, e.id).map((x) => ({ ...prerequisite(x, at, inScope), effort: true })).filter((r) => r.outside);
    for (const p of e.pieces) {
      if (!p.reportedReady && p.state !== 'next' && p.state !== 'held') continue;
      const pre = into(data, p.id).map((x) => prerequisite(x, at, inScope));
      const outside = [...pre.filter((r) => r.outside), ...around];
      const reason = why(p, pre, data, at);
      (reason ? not : offer).push({ e, p, outside, ...(reason ? { why: reason } : {}) });
    }
  }
  return { offer, not };
}

/** The outside prerequisites as one context line ('' when none). */
export function outsideLine(outside) {
  if (!outside.length) return '';
  return 'Outside this scope: after ' + outside.map((r) => r.name + (r.effort ? ' (its effort)' : '') + (r.done ? ', done' : r.unresolved ? ', not in this reading' : r.owner ? '' : ', ' + (r.state ?? 'state unknown'))).join('; ');
}
