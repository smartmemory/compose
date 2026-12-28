// Two committed plans drawn at the same places. Which plans a date means, what is in the selection, and what differs.
import { day } from './historyModel.js';
import { layout } from './network.js';

/**
 * The two plans the address asks for, as places in `revisions` (newest first).
 * From a day: the plan as it stood before that day. Through a day: the last plan of that day, the whole day counts.
 * A plan picked by hand wins over a date. `problem` says why there is no pair, never a plan in place of the asked one.
 */
export function pickPlans(revisions, { old, recent, since, until }) {
  if (revisions.length < 2) return { problem: 'few' };
  const at = (sha) => revisions.findIndex((r) => r.sha === sha);
  const later = recent ? at(recent) : until ? revisions.findIndex((r) => day(r.ts) <= until) : 0;
  const earlier = old ? at(old) : since ? revisions.findIndex((r) => day(r.ts) < since) : revisions.length - 1;
  if (since && until && since > until && !old && !recent) return { problem: 'reversed' };
  if (later < 0) return { problem: recent ? 'absent' : 'no-later', reach: true };
  if (earlier < 0) return { later, problem: old ? 'absent' : 'no-earlier', reach: true };
  if (earlier === later) return { earlier, later, problem: 'same' };
  return { earlier, later, ...(earlier < later && { problem: 'reversed' }) };
}

/** Every item and link of both plans, each with the side it is on. A link comes from a recorded prerequisite only. */
export function joinPlans({ earlier, later, changes }) {
  const items = new Map();
  for (const row of earlier) items.set(row.id, { id: row.id, before: row, after: null, kind: 'removed' });
  for (const row of later) {
    const known = items.get(row.id);
    items.set(row.id, { id: row.id, before: known?.before ?? null, after: row, kind: known ? 'same' : 'added' });
  }
  for (const { id, before, after } of changes) if (before && after) items.get(id).kind = 'changed';
  const links = [], missing = new Set();
  for (const { id, before, after } of items.values()) {
    const was = new Set(before?.depends_on), is = new Set(after?.depends_on);
    for (const from of new Set([...was, ...is])) {
      if (!items.has(from)) {
        missing.add(from);
        continue;
      }
      links.push({ from, to: id, count: 1, state: !was.has(from) ? 'gained' : !is.has(from) ? 'lost' : 'same' });
    }
  }
  return { items, links, missing };
}

/** The chosen items and the work next to them. `whole` also takes chosen items that did not change. */
export function scopePlans(joined, belongs, whole) {
  const chosen = new Set([...joined.items.values()].filter((i) => belongs(i) && (whole || i.kind !== 'same')).map((i) => i.id));
  const links = joined.links.filter((l) => chosen.has(l.from) || chosen.has(l.to));
  const shown = new Set([...chosen, ...links.flatMap((l) => [l.from, l.to])]);
  return {
    chosen, links,
    items: [...shown].map((id) => joined.items.get(id)),
    leftOut: [...joined.items.values()].filter((i) => belongs(i) && !shown.has(i.id)).length,
  };
}

const words = {
  earlier: { removed: 'Removed later', changed: 'Changed later', added: 'Not in this plan yet' },
  later: { removed: 'No longer in this plan', changed: 'Changed', added: 'Added' },
};

/** One layout for both. A place that is empty on one side stays visible there, so the two pictures can be laid over each other. */
export function drawPair({ items, links, chosen }, layered = false) {
  const plot = layout(items.map((item) => ({ id: item.id, item })), links, false, layered);
  const side = (name) => ({
    ...plot,
    nodes: plot.nodes.map(({ item, cycle, ...place }) => {
      const row = name === 'earlier' ? item.before : item.after;
      return {
        ...place, ...(row ?? item.before ?? item.after), depends_on: undefined,
        mark: item.kind === 'same' ? null : row ? item.kind : 'absent',
        markText: words[name][item.kind] ?? (chosen.has(item.id) ? '' : 'Next to the selection'),
      };
    }),
    edges: plot.edges.filter((e) => e.state !== (name === 'earlier' ? 'gained' : 'lost')),
  });
  return { large: plot.large, earlier: side('earlier'), later: side('later') };
}
