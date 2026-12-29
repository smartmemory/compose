/** The project count and its rows come from the same complete queue reading. */
import { newsAfter } from './whatRules.js';

const identity = (lane, unit, at) => JSON.stringify([lane, unit, at]);
const unknown = why => ({ why, rows: null, covers: null });

// An ID-only link is safe only when it identifies one row across all the
// lanes the record panel can search, including those in other projects.
function identify(units) {
  const seen = new Set(), shared = new Set();
  for (const row of units) {
    if (seen.has(row?.id)) shared.add(row?.id);
    seen.add(row?.id);
  }
  return shared;
}

/** Ignore a retained reading during a switch or refresh. A project with
 * no connected queue does not have a verified zero. */
export function projectNews(source, id, after, already = new Set()) {
  if (source.error || source.stale) return unknown('Could not refresh project landings.');
  if (!id || source.loading || source.project !== id) return { loading: true };
  const index = source.data;
  const asOf = Date.parse(index?.asOf ?? '');
  if (!Array.isArray(index?.units) || !Array.isArray(index.projectLanes) || !Number.isFinite(asOf)) {
    return unknown('The activity reading is incomplete.');
  }
  const lanes = new Set(index.projectLanes);
  if (!index.projectQueues && !lanes.size) return { disconnected: true };
  if (index.reading?.stale || (index.projectQueues && (index.error || index.warnings?.length)) ||
    [...lanes].some(l => index.coverage?.[l]?.error || index.coverage?.[l]?.warnings?.length)) {
    return unknown('Some project activity could not be read.');
  }
  if (after !== null && asOf <= after) return { updating: true };
  const shared = identify(index.units);
  const rows = [], boundary = [], seen = new Set();
  let latest = null;
  for (const unit of index.units) {
    if (!lanes.has(unit?.lane) || !unit.landedAt) continue;
    const at = Date.parse(unit.landedAt);
    const key = identity(unit.lane, unit.id, at);
    if (!unit.id || !Number.isFinite(at) || seen.has(key)) return unknown('Some landing records are incomplete or repeated.');
    if (at > asOf) continue;
    seen.add(key);
    if (at > newsAfter(asOf)) boundary.push(key);
    if (after !== null && (at <= newsAfter(after) || already.has(key))) continue;
    const row = { key, at, lane: unit.lane, id: unit.id, title: unit.title, shared: shared.has(unit.id) };
    if (after !== null) rows.push(row);
    else if (!latest || at > latest.at) latest = row;
  }
  rows.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
  return { covers: asOf, boundary, latest, rows: after === null ? null : rows };
}
