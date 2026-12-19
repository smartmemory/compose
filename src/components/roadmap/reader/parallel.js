// The same topological pass powers Work and Parallel paths. Apply scope after
// ordering so a different project or group never shortens a dependency chain.
import { ordering } from './schedule.js';

export function matchesScope(row, scope) {
  if (scope instanceof Set) return scope.has(row.id);
  return !scope || scope === 'all' || (row.commitment ?? 'backlog') === scope;
}

export function parallelPlan(index, group, project, defaultProject, scope = null) {
  const picked = scope instanceof Set;
  const ordered = ordering(index);
  const inside = (row) =>
    matchesScope(row, scope) &&
    (!group || row.parent === group) &&
    (!project || (row.project ?? defaultProject) === project);
  const stages = ordered.layers
    .map(([level, rows]) => ({ level, items: rows.filter(inside) }))
    .filter((s) => s.items.length);
  const blocked = ordered.blocked.filter(inside);
  const check = ordered.check.filter(inside);
  const held = new Set(ordered.blocked.map((f) => f.id));
  const level = new Map();
  for (const [n, rows] of ordered.layers) for (const f of rows) level.set(f.id, n);
  for (const f of ordered.blocked) level.set(f.id, ordered.levels.get(f.id));
  const last = stages.at(-1);
  const leaders = last && (scope || last.level > 1) ? last.items : [];
  const total = stages.reduce((n, s) => n + s.items.length, blocked.length + check.length);
  const unavailable = picked ? scope.size - total : 0;
  return { index, scoped: !!scope, unavailable, inside, stages, level, leaders, held, blocked, check, total };
}

// Include shorter parallel inputs and all ties. Only edges stepping down
// exactly one level from a critical card lie on a longest remaining path.
export function traceLanes(plan, target) {
  const { index, level, leaders, held, inside } = plan;
  // The longest chains set the critical path. Shorter selected chains and
  // independent work still belong on the diagram, including their prerequisites.
  const longest = target ? (level.has(target) ? [target] : []) : leaders.map((f) => f.id);
  const ends = plan.scoped && !target ? plan.stages.flatMap((s) => s.items.map((f) => f.id)) : longest;
  const pending = [...ends],
    seen = new Set(ends),
    critical = new Set(longest);
  const columns = [],
    edges = [];
  let joins = 0,
    outside = 0,
    tied = longest.length > 1;
  for (const id of pending) {
    const row = index.byId.get(id);
    const n = level.get(id);
    if (!inside(row)) outside++;
    (columns[n - 1] ??= []).push(row);
    const parents = row.depends_on.filter((dep) => level.has(dep));
    if (parents.length > 1) joins++;
    for (const dep of parents) {
      edges.push({ from: dep, to: id });
      if (!seen.has(dep)) {
        seen.add(dep);
        pending.push(dep);
      }
    }
  }
  for (let i = columns.length - 1; i >= 0; i--) {
    for (const row of columns[i]) {
      if (!critical.has(row.id)) continue;
      const deps = row.depends_on.filter((dep) => level.get(dep) === i);
      if (deps.length > 1) tied = true;
      for (const dep of deps) critical.add(dep);
    }
  }
  // Keep neighboring chains in the same visual order. Compare peers
  // within each band so short inputs never displace the critical lanes.
  const positions = new Map();
  for (const column of columns) {
    const rank = new Map();
    for (const row of column) {
      const previous = row.depends_on.filter((id) => level.get(id) === level.get(row.id) - 1);
      if (previous.length) rank.set(row.id, previous.reduce((sum, id) => sum + positions.get(id), 0) / previous.length);
    }
    column.sort(
      (a, b) =>
        Number(critical.has(b.id)) - Number(critical.has(a.id)) ||
        (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) ||
        a.id.localeCompare(b.id),
    );
    column.forEach((row, i) => positions.set(row.id, i));
  }
  for (const e of edges) e.critical = critical.has(e.to) && level.get(e.from) === level.get(e.to) - 1;
  return { columns, edges, critical, joins, tied, outside, blocked: ends.some((id) => held.has(id)) };
}
