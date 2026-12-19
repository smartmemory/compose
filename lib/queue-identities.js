// Every occurrence of a repeated identity is evidence. None can authorize a start.
import { checkUnitId } from './unit-record.js';
import { isReadyRow } from './launch-scope.js';
import { declaredLink } from './unit-index.js';

function occurrence({ lane, row, source }) {
  const links = declaredLink(row);
  return {
    lane,
    source,
    state: typeof row.state === 'string' ? row.state : 'unknown',
    ready: isReadyRow(row),
    dispatched: Boolean(row.dispatched_at),
    landed: Boolean(row.landed_at || row.state === 'landed'),
    targets: [
      ...new Set(
        [links.roadmapId, ...(links.features ?? [])].filter((v) => v && v.split(':').every((p) => checkUnitId(p).ok)),
      ),
    ],
  };
}
export function queueIdentities() {
  const byId = new Map(),
    conflicts = new Map();
  function add(id, record) {
    if (byId.has(id)) {
      conflicts.set(id, [occurrence(byId.get(id))]);
      byId.delete(id);
    }
    if (conflicts.has(id)) conflicts.get(id).push(occurrence(record));
    else byId.set(id, record);
  }
  function report() {
    const disputes = [];
    for (const [id, occurrences] of conflicts) {
      const ready = occurrences.filter((r) => r.ready).length;
      const risk =
        ready && occurrences.some((r) => r.dispatched || r.landed)
          ? 'prior-work'
          : ready > 1
            ? 'multiple-ready'
            : ready
              ? 'ready'
              : 'other';
      disputes.push({ id, risk, occurrences });
    }
    return disputes.sort((a, b) => Number(a.risk === 'other') - Number(b.risk === 'other') || a.id.localeCompare(b.id));
  }
  return { add, report, byId };
}
