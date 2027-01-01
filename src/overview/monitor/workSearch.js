// Only a resolved roadmap link can supply an additional title or alias.
// Raw references remain searchable even when the record is unassigned.
export function featureKeys(feature) {
  const keys = new Set([feature.code, feature.id].filter(Boolean));
  const prefix = feature.project + ':';
  for (const alias of feature.aliases ?? []) {
    keys.add(alias);
    if (alias.startsWith(prefix)) keys.add(alias.slice(prefix.length));
  }
  return keys;
}

// The exact form is also used by links from a record to related activity.
export function matchesWork(row, find, groupName) {
  const query = find?.trim().toLowerCase();
  if (!query) return true;
  const exact = query.startsWith('feature:');
  const needle = exact ? query.slice(8).trim() : query;
  if (!needle) return false;
  if (exact) {
    if (row.features?.some(f => f.toLowerCase() === needle)) return true;
  } else if ([row.text, row.feature?.title, row.target, groupName].some(v => v?.toLowerCase().includes(needle))) return true;
  if (!row.feature) return false;
  for (const key of featureKeys(row.feature)) {
    if (exact ? key.toLowerCase() === needle : key.toLowerCase().includes(needle)) return true;
  }
  return false;
}
