import { factorKeys } from '../roadmap-dispatch.js';
export const priorityRank = (p) => ({ P0: 0, P1: 1, HIGH: 1, P2: 2, MEDIUM: 2, P3: 3, LOW: 3 })[p] ?? 4;

// Break ties by work identity. Visual layout and the order of the picks can change between views.
const numeric = new Intl.Collator('en', { numeric: true });

// Every item once, each after its prerequisites: critical work first, then by priority. A prerequisite weighs as much as
// the heaviest item that waits for it. A column would put all its items before the critical work of the next one.
function inOrderOfWeight(path) {
  const rows = path.columns.flat();
  const weight = new Map(rows.map((row) => [row.id, (path.critical?.has(row.id) ? 0 : 10) + priorityRank(row.priority)]));
  // Columns run from prerequisites to dependents, so one pass from the end reaches the whole chain.
  for (const row of [...rows].reverse())
    for (const id of row.depends_on) if (weight.has(id)) weight.set(id, Math.min(weight.get(id), weight.get(row.id)));
  const taken = new Set(), order = [];
  let left = [...rows].sort((a, b) => weight.get(a.id) - weight.get(b.id) || numeric.compare(a.id, b.id) || a.id.localeCompare(b.id));
  while (left.length) {
    const next = left.find((row) => row.depends_on.every((id) => !weight.has(id) || taken.has(id))) ?? left[0];
    taken.add(next.id);
    order.push(next);
    left = left.filter((row) => row !== next);
  }
  return { order, weight };
}

// Both a single roadmap and a combined shortlist schedule the same dependency
// columns. The caller supplies evidence for each item and the parallel limit.
export function packWaves(path, width, details) {
  const waves = [],
    placed = new Map(),
    full = new Set();
  let firstFree = 0;
  const { order, weight } = inOrderOfWeight(path);
  for (const row of order) {
    const item = details(row);
    const after = row.depends_on.reduce((n, id) => Math.max(n, placed.get(id) ?? 0), 0);
    const keys = new Set(item.constraints);
    // Planning assumptions never become launcher claims.
    for (const key of factorKeys(row)) keys.add(key);
    for (const e of item.entries) if (e.lane) keys.add('lane ' + e.lane);
    let slot = Math.max(after, firstFree);
    const conflicts = new Set();
    while (waves[slot]) {
      const shared = [...keys].filter(k => waves[slot].keys.has(k));
      if (!shared.length && !full.has(slot)) break;
      for (const key of shared) conflicts.add(key);
      slot++;
    }
    item.conflicts = [...conflicts];
    const wave = (waves[slot] ??= { number: slot + 1, items: [], keys: new Set() });
    item.earliest = after + 1;
    item.wave = wave.number;
    item.weight = weight.get(row.id);
    item.keys = keys;
    item.deferred = slot > after;
    wave.items.push(item);
    for (const key of keys) wave.keys.add(key);
    placed.set(row.id, slot + 1);
    if (wave.items.length >= width) full.add(slot);
    while (full.has(firstFree)) firstFree++;
  }
  return waves;
}
