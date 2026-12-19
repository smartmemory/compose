// Structural depth only. A layer makes no claim about available seats, time or authorization.
import { done } from './model.js';

const retired = (row) => ['SUPERSEDED', 'KILLED', 'PARKED'].includes(row.status);
export const isOpen = (row) => !done(row) && !retired(row);
const disputed = (row) =>
  row.ambiguous || row.invalidRecord || row.review?.length || row.alternative || row.graphDifference;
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
    if (disputed(row) || retired(row)) {
      unknown.add(row.id);
      continue;
    }
    if (done(row)) continue;
    if (row.status === 'BLOCKED') held.add(row.id);
    let waiting = 0;
    for (const dep of row.depends_on) {
      const other = index.byId.get(dep);
      if (!other || disputed(other) || retired(other)) unknown.add(row.id);
      else if (!done(other)) waiting++;
    }
    pending.set(row.id, waiting);
    if (!waiting) queue.push(row.id);
  }
  for (const id of queue) {
    const n = depth.get(id) ?? 1;
    levels.set(id, n);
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
  const rank = (p) => ({ P0: 0, P1: 1, HIGH: 1, P2: 2, MEDIUM: 2, P3: 3, LOW: 3 })[p] ?? 4;
  for (const rows of layers.values())
    rows.sort((a, b) => rank(a.priority) - rank(b.priority) || a.id.localeCompare(b.id));
  return { levels, layers: [...layers].sort(([a], [b]) => a - b), blocked, check, total: included.length };
}
