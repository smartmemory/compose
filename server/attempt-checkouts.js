// History of checkouts recorded for a verified start. The folder is a label,
// never a link to a path that a different job might now occupy.
import { worktreeRows, shortFolder, MAX_PLACES } from './fleet-job-facts.js';

const outcomes = new Set(['created', 'removing', 'gone', 'removed', 'kept']);
const branchName = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._+/-]{0,199}$/i.test(value) && !value.includes('..');

function history(events, row, asOf) {
  const places = [];
  const latest = new Map();
  const finish = Date.parse(row.placement.finishedAt);
  const matching = events.filter(e => e.label === row.placement.label && e.mark === row.job && outcomes.has(e.event) &&
    typeof e.path === 'string' && e.path.startsWith('/') && Number.isFinite(e.at) && e.at > 0 && e.at * 1000 <= asOf);
  for (const e of matching.sort((a, b) => a.at - b.at)) {
    const at = new Date(e.at * 1000).toISOString();
    if (e.event === 'created') {
      // Cleanup may follow the result. A new checkout cannot belong to a
      // finished job, and its later cleanup must not update a reused path.
      latest.delete(e.path);
      if (Number.isFinite(finish) && e.at * 1000 > finish) continue;
      const folder = shortFolder(e.path);
      if (!folder || folder.length > 240) continue;
      const place = { folder, createdAt: at, last: e.event, at };
      if (branchName(e.branch)) place.branch = e.branch;
      if (typeof e.head === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(e.head)) place.head = e.head;
      places.push(place);
      latest.set(e.path, place);
    } else {
      const place = latest.get(e.path);
      if (place && place.at <= at) Object.assign(place, { last: e.event, at });
    }
  }
  return { places: places.slice(-MAX_PLACES), more: Math.max(0, places.length - MAX_PLACES) };
}

// Only the unit drill-down asks for the ledger. Read a reused label once
// per request, with a distinct result for every launch mark.
export async function withCheckouts(rows, readAt, dir) {
  const byLabel = new Map(), result = [...rows];
  for (const [i, row] of rows.entries()) {
    const label = row.placement?.label;
    if (!label || !row.job) continue;
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label).push(i);
  }
  for (const [label, indices] of byLabel) {
    const events = await worktreeRows(label, dir);
    for (const i of indices) {
      const row = rows[i];
      result[i] = { ...row, checkouts: history(events, row, Date.parse(readAt)) };
    }
  }
  return result;
}
