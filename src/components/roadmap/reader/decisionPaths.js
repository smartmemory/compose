// "What if this decision were taken": pure reading, nothing here writes. The recorded rows are never changed, an assumed plan is
// a second index over copies. Lengths come from readPath, so ties, missing estimates and unclear records keep their meaning.
import { catalog, disputed, statusOf } from './model.js';
import { isOpen } from './schedule.js';
import { readPath } from './pathPair.js';

// A short mark of the wording, so an address never applies an assumption to another decision of the same item.
const mark = (text) => {
  let n = 5381;
  for (const c of text) n = (n * 33 + c.codePointAt(0)) >>> 0;
  return n.toString(36);
};

/**
 * Every recorded decision that is still open and belongs to an open item of this plan. `unplaced` counts the open ones that name
 * no such item. Sources: the release hold of the plan, pending approvals, the owner entries of an initiative, questions to the owner.
 */
export function openDecisions(index, project, { vision, initiative, questions }) {
  const rows = [...index.byId.values()];
  // The approvals of this workspace are about its own project first, also when another project uses the same code.
  const find = (code) => (code && (rows.find((r) => r.code === code && r.project === project) ?? index.resolve(code))) || null;
  const list = rows.filter((row) => isOpen(row) && row.planningFactors?.release === 'hold')
    .map((row) => ({ key: 'release:' + row.id, rows: [row], text: 'Release hold' }));
  const nowhere = new Set();
  const add = (code, key, text) => {
    const row = find(code);
    const known = list.find((d) => d.key === key);
    if (!row || !isOpen(row)) return void nowhere.add(key);
    if (!known) list.push({ key, rows: [row], text });
    else if (!known.rows.includes(row)) known.rows.push(row);
  };
  const items = new Map((vision?.items ?? []).map((item) => [item.id, item]));
  for (const gate of vision?.gates ?? []) {
    if (gate.status !== 'pending') continue;
    const item = items.get(gate.itemId);
    add(item?.lifecycle?.featureCode || item?.featureCode, 'approval:' + gate.id, 'Approval: ' + (gate.summary || 'no question recorded'));
  }
  for (const [code, entry] of Object.entries(initiative?.entries ?? {}))
    for (const p of entry.people ?? []) {
      if (!p.blocks || !['decision', 'hold'].includes(p.kind)) continue;
      const text = (p.kind === 'hold' ? 'Owner hold: ' : 'Owner decision needed: ') + (p.text || p.role || 'no reason recorded');
      // One decision can be recorded for several items. Taken once, it is taken for all of them.
      add(code, 'record:' + mark(text + '\n' + (p.evidence ?? '')), text);
    }
  for (const question of questions?.gates ?? [])
    add(question.unit, question.id, 'Question to the owner: ' + (question.summary || 'no question recorded'));
  const name = (d) => d.rows[0].code ?? d.rows[0].id;
  list.sort((a, b) => name(a).localeCompare(name(b)) || a.text.localeCompare(b.text));
  return { list, unplaced: [...nowhere].filter((key) => !list.some((d) => d.key === key)).length };
}

/** Per item: every open decision and a recorded block. A block stays, whatever is assumed about a decision. */
export function holdsOf(index, decisions, assumed = null) {
  const holds = new Map();
  const add = (row, text) => holds.set(row.id, [...(holds.get(row.id) ?? []), { row, text }]);
  for (const d of decisions) if (d.key !== assumed) for (const row of d.rows) add(row, d.text);
  for (const row of index.byId.values()) if (statusOf(row) === 'BLOCKED') add(row, 'Recorded as blocked');
  return holds;
}

/** Open work that waits for these items, and the ends of those chains. The target on screen counts when it is one of them. */
export function affectedBy(index, from, target) {
  const ids = new Set(from);
  for (const step of ids)
    for (const next of index.next.get(step) ?? []) if (isOpen(index.byId.get(next))) ids.add(next);
  const ends = [...ids].filter((step) => !(index.next.get(step) ?? []).some((next) => next !== step && ids.has(next)));
  // A chain that runs in a circle has no end. Its items are still affected.
  const targets = ends.length ? ends : [...from];
  if (target && !from.includes(target) && ids.has(target) && !targets.includes(target)) targets.unshift(target);
  return { ids: [...ids].filter((step) => !from.includes(step)), targets };
}

/**
 * The plan as if nothing of this item were left. Its own prerequisites pass on to the work behind it, so they still count.
 * Only for an item with work behind it, no other hold on it and no unclear record: those would vanish with it.
 */
export function canSettle(index, decision, decisions) {
  const [row, ...more] = decision.rows;
  return !more.length && affectedBy(index, [row.id]).ids.length > 0 && !disputed(row) && !holdsOf(index, decisions, decision.key).has(row.id);
}
export function settle(index, id) {
  const own = index.byId.get(id).depends_on;
  return catalog([...index.byId.values()].filter((row) => row.id !== id).map((row) => (row.depends_on.includes(id)
    ? { ...row, depends_on: [...new Set(row.depends_on.flatMap((dep) => (dep === id ? own : [dep])))] }
    : row)));
}

/** One target: its path, the holds on it, and how many of its items wait behind one. */
export function readHeld(index, id, holds) {
  const path = readPath(index, id);
  const inside = new Set(path.ids);
  const waiting = new Set(path.ids.filter((step) => holds.has(step)));
  const own = [...waiting].flatMap((step) => holds.get(step));
  for (const step of waiting) for (const next of index.next.get(step) ?? []) if (inside.has(next)) waiting.add(next);
  return { path, holds: own, waiting };
}
