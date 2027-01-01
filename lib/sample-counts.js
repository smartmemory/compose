/** The same result counts in preview, the saved comparison and the service response. */
export function sampleCounts(rows, exclusions) {
  const removed = new Set(exclusions.map(e => e.runId));
  const counts = {total:rows.length, excluded:0, unknown:0, known:0, recurred:0, offered:0, used:0};
  for (const row of rows) {
    if (removed.has(row.runId)) { counts.excluded++; continue; }
    if (row.offered) counts.offered++;
    if (row.reportedUse) counts.used++;
    if (row.outcome === 'unknown') counts.unknown++;
    else counts.known++;
    if (row.outcome === 'not-holding') counts.recurred++;
  }
  if (counts.excluded !== removed.size) throw Error('Unmatched exclusion');
  return counts;
}
