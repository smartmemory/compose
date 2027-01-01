// "What if this decision were taken": pure reading, nothing here writes. The recorded rows are never changed, an assumed plan is
// a second index over copies. Lengths come from readPath, so ties, missing estimates and unclear records keep their meaning.
import { catalog, disputed, statusOf } from './model.js';
import { isOpen } from './schedule.js';
import { readPath } from './pathPair.js';
import { designCode, reusedItemId } from '../../../../lib/design-gate.js';
export { designCode };

// A short mark of the wording, so an address never applies an assumption to another decision of the same item.
const mark = (text) => {
  let n = 5381;
  for (const c of text) n = (n * 33 + c.codePointAt(0)) >>> 0;
  return n.toString(36);
};

// Plain workspaces store the code as the row ID. A portfolio has no top-level
// project name. Bind local review links to enrollment or the actual root records.
export function decisionProject(data) {
  if (data.enrollment?.project) return data.enrollment.project;
  if (!data.portfolio) return data.project;
  const root = data.portfolio.projects.filter(p => p.records === 'docs/features' &&
    data.portfolio.products.some(product => product.id === p.product && product.root === '.'));
  return root.length === 1 ? root[0].id : null;
}

/**
 * Every recorded decision that is still open and belongs to an open item of this plan. `unplaced` counts the open ones that name
 * no such item, `unclear` the design reviews whose feature cannot be told, so the list may lack a hold. Sources: the release hold of the plan, pending approvals, the owner entries of an initiative, questions to the owner.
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
  let unclear = 0;
  for (const gate of vision?.gates ?? []) {
    if (gate.status !== 'pending') continue;
    const item = items.get(gate.itemId) ?? items.get(reusedItemId(gate, (id) => items.has(id)));
    let code = item?.lifecycle?.featureCode || item?.featureCode;
    const design = designLink(gate, item, rows, project);
    if (design?.unclear) {
      unclear += 1;
      continue;
    }
    if (design) code = design.code;
    add(code, 'approval:' + gate.id, 'Approval: ' + (gate.summary || 'no question recorded'));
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
  return { list, unclear, unplaced: [...nowhere].filter((key) => !list.some((d) => d.key === key)).length };
}

/**
 * For the work pages: which of the project's tracker items an approval belongs to, or null when that cannot be told. Give it
 * every item of the project, never a filtered part, so that two items with one code are seen as two.
 */
export function gateItemFinder(items) {
  const byId = new Map();
  const byCode = new Map();
  for (const item of items) {
    byId.set(item.id, item);
    const codes = itemCodes(item);
    for (const code of codes) byCode.set(code, codes.size > 1 || byCode.has(code) ? null : item);
  }
  return gate => {
    const item = byId.get(gate.itemId) ?? null;
    const named = designCode(gate);
    if (!named) return item;
    if (gate.deletedItem || (gate.itemId && !item)) {
      // The review of a deleted item belongs to a later one only when the server verified the same design for it.
      const again = byId.get(reusedItemId(gate, id => byId.has(id)));
      return again && byCode.get(named) === again ? again : null;
    }
    if (!gate.itemId) return byCode.get(named) ?? null;
    // A stale direct link cannot jump to a new item with the old code, and a link that was a guess (an item that records no
    // code, or one of two that do) is not taken as the feature's.
    if (!item || [...itemCodes(item)].some(code => code !== named)) return null;
    return item.id === named || byCode.get(named) === item ? item : null;
  };
}

// Resolve against the full project first. Hiding another phase must not turn
// an ambiguous review into an action on whichever copy remains visible.
export function gatesForPhase(items, gates, phase) {
  if (!phase) return gates;
  const itemOf = gateItemFinder(items);
  return gates.filter(gate => itemOf(gate)?.phase === phase);
}

const itemCodes = item => new Set([item?.lifecycle?.featureCode, item?.featureCode].filter(Boolean));

/** One item's approvals, by the same reading. */
export function gatesOfItem(item, items, gates) {
  // The item on screen always counts, also when the list beside it does not carry it.
  const all = items?.some((other) => other.id === item.id) ? items : [...(items ?? []), item];
  const itemOf = gateItemFinder(all);
  return (gates ?? []).filter((gate) => itemOf(gate)?.id === item.id);
}

/**
 * The feature a design review names in its server-written link (`design-<feature code>`), never in its summary. It must be
 * exactly one item of this workspace's project and agree with the tracker item, if one is linked. Null for other approvals.
 */
function designLink(gate, item, rows, project) {
  const named = designCode(gate);
  // A build's own design step has a tracker item and no design link. It is placed by that item.
  if (gate.stepId !== 'design_gate' || (!named && gate.itemId)) return null;
  const plain = project && rows.every(row => row.project == null && row.code == null);
  const exact = rows.filter(row => plain ? row.id === named : project && row.project === project && row.code === named);
  const recorded = [...itemCodes(item)];
  const sure = named && exact.length === 1 && ((!gate.itemId && !gate.deletedItem) || item) && recorded.every((code) => code === named);
  return sure ? { code: named } : { unclear: true };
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
