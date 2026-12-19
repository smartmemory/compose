// Selection and execution answer different questions. Historical PLANNED rows alone carry no commitment.
export const openForPlanning = (item) => ['PLANNED', 'IN_PROGRESS', 'PARTIAL', 'BLOCKED'].includes(item.status);
export function selectionCounts(items) {
  const counts = { backlog: 0, active: 0 };
  for (const item of items) if (openForPlanning(item)) counts[item.commitment === 'active' ? 'active' : 'backlog']++;
  return counts;
}
