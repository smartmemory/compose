// Structural depth only. A layer makes no claim about available seats, time or authorization.
import { done, inactive, disputed, statusOf } from './model.js';

/** The most urgent first; an item without a priority comes last. */
export const priorityRank = (p) => ({ P0: 0, P1: 1, HIGH: 1, P2: 2, MEDIUM: 2, P3: 3, LOW: 3 })[p] ?? 4;
export const isOpen = (row) => !done(row) && !inactive(row);
export function ordering(index, project, defaultProject) {
  const pending = new Map(),
    levels = new Map(),
    depth = new Map(),
    queue = [];
  const held = new Set(),
    unknown = new Set(),
    included = [];
  for (const row of index.byId.values()) {
    const eligible = isOpen(row);
    if (eligible && (!project || (row.project ?? defaultProject) === project)) included.push(row);
    if (disputed(row) || inactive(row)) {
      unknown.add(row.id);
      continue;
    }
    if (done(row)) continue;
    if (statusOf(row) === 'BLOCKED') held.add(row.id);
    let waiting = 0;
    for (const dep of row.depends_on) {
      const other = index.byId.get(dep);
      if (!other || disputed(other) || inactive(other)) unknown.add(row.id);
      else if (!done(other)) waiting++;
    }
    pending.set(row.id, waiting);
    if (!waiting) queue.push(row.id);
  }
  for (const id of queue) {
    const n = depth.get(id) ?? 1;
    if (!unknown.has(id)) levels.set(id, n);
    for (const child of index.next.get(id) ?? []) {
      if (!pending.has(child)) continue;
      if (unknown.has(id)) unknown.add(child);
      if (held.has(id)) held.add(child);
      depth.set(child, Math.max(depth.get(child) ?? 0, n + 1));
      pending.set(child, pending.get(child) - 1);
      if (!pending.get(child)) queue.push(child);
    }
  }
  const layers = new Map(),
    check = [],
    blocked = [];
  for (const row of included) {
    if (unknown.has(row.id) || !levels.has(row.id)) {
      check.push(row);
      continue;
    }
    if (held.has(row.id)) {
      blocked.push(row);
      continue;
    }
    const n = levels.get(row.id);
    if (!layers.has(n)) layers.set(n, []);
    layers.get(n).push(row);
  }
  for (const rows of layers.values())
    rows.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.id.localeCompare(b.id));
  return { levels, layers: [...layers].sort(([a], [b]) => a - b), blocked, check, total: included.length };
}
