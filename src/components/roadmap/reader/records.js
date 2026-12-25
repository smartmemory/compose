// Only roadmap records participate in filters and pagination, never supporting work evidence.
import { match, statusOf } from './model.js';

export const recordType = (row) => row.itemLevel || row.level || 'feature';
export const matchesType = (row, type) =>
  !type || !!row && (type === 'bug' ? row.bug || recordType(row) === type : recordType(row) === type);

export function filterRecords(features, { group, status, recordType: type, q }) {
  return features.filter((row) =>
    (!group || group === row.parent) && (!status || status === statusOf(row)) &&
    matchesType(row, type) && match(row, q || ''),
  );
}

// Visit each exact ID once. A filtered-out parent, missing parent or cycle cannot hide a hit.
export function recordTree(rows, collapsed) {
  const included = new Set(rows.map((r) => r.id));
  const children = new Map();
  const roots = [];
  for (const row of rows) {
    if (!included.has(row.itemParent)) roots.push(row);
    else {
      if (!children.has(row.itemParent)) children.set(row.itemParent, []);
      children.get(row.itemParent).push(row);
    }
  }
  const seen = new Set(), visible = [];
  function walk(root, cyclic) {
    const stack = [{ row: root, depth: 0, hidden: false }];
    while (stack.length) {
      const { row, depth, hidden } = stack.pop();
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const nested = children.get(row.id) ?? [];
      const folded = !cyclic && collapsed.has(row.id);
      if (!hidden) visible.push({ row, depth, count: cyclic ? 0 : nested.length, folded });
      for (let i = nested.length - 1; i >= 0; i--)
        stack.push({ row: nested[i], depth: depth + 1, hidden: hidden || folded });
    }
  }
  for (const root of roots) walk(root, false);
  for (const row of rows) if (!seen.has(row.id)) walk(row, true);
  return visible;
}

export const pageSize = 40;

export function recordPage(visible, route) {
  const selected = route.item ? visible.findIndex(({ row }) => row.id === route.item) : -1;
  const last = Math.max(0, Math.ceil(visible.length / pageSize) - 1);
  return selected >= 0 ? Math.floor(selected / pageSize) : Math.min(last, Math.max(0, parseInt(route.page, 10) || 0));
}
