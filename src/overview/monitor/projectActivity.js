// Calendar events, current states and recorded targets answer different questions.
export const sum = values => values.reduce((n, value) => n + value, 0);
export const count = (n, singular, plural = singular + 's') => n + ' ' + (n === 1 ? singular : plural);
export const landed = row => row.events.some(e => e.kind === 'land');
export const stamp = n => new Date(n).toLocaleString('en-US', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

const rank = ['held', 'blocked', 'fix', 'review', 'authoring', 'dispatched', 'ready', 'waiting'];
const statusLabel = {
  held: 'held', blocked: 'blocked', fix: 'fix', review: 'in review', authoring: 'in progress', dispatched: 'dispatched',
  ready: 'ready', waiting: 'waiting',
};

export function openStates(rows) {
  const byStatus = new Map();
  for (const row of rows) byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + 1);
  return rank.filter(k => byStatus.has(k)).map(id => ({
    id, n: byStatus.get(id), text: byStatus.get(id) + ' ' + (id === 'fix' && byStatus.get(id) > 1 ? 'fixes' : statusLabel[id]),
  }));
}

// Versions come only from the target field. Preserve prerelease labels and
// exact patch values in the detail. A source version is never a target.
export function targetSeries(rows) {
  const series = new Map();
  for (const row of rows) {
    const family = row.target?.match(/^v?(\d+\.\d+)(?:\.|$|-)/i)?.[1];
    if (!family) continue;
    if (!series.has(family)) series.set(family, []);
    series.get(family).push(row);
  }
  return [...series.entries()].sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true }))
    .map(([id, items]) => {
      const versions = [...new Set(items.map(r => r.target))].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
      const label = versions.length > 1 ? id + '.x' : versions[0];
      return { id, label, versions, items };
    });
}

export function evidenceRows(group, detail, day) {
  if (!group) return [];
  if (detail.day != null) return day ? group.rows.filter(r => r.events.some(e => e.at >= day.from && e.at < day.until)) : [];
  if (detail.status) return group.rows.filter(r => r.status === detail.status);
  if (detail.series) return targetSeries(group.rows).find(s => s.id === detail.series)?.items ?? [];
  if (detail.landings) return group.rows.filter(landed);
  return group.rows;
}
