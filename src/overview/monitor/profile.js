// Scope the index once. All charts count the same dated occurrences. Record
// totals count the lane rows carrying them, even when a unit has many reviews.
import { matchesWork } from './workSearch.js';

export const kinds = ['dispatch', 'review', 'fix', 'land'];
export const labels = ['Dispatched', 'Review', 'Fix', 'Landed'];
export const dayKey = d => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const hour = 3_600_000;
const fmt = (d, options) => d.toLocaleDateString('en-US', options);

// Construct each midnight in local time. A day can have 23 or 25 hours.
export function daysEnding(end, days) {
  const last = new Date(end + 'T00:00:00');
  if (dayKey(last) !== end || ![1, 7, 14, 28].includes(days)) return [];
  const start = n => new Date(last.getFullYear(), last.getMonth(), last.getDate() + n);
  const out = [];
  for (let n = 1 - days; n <= 0; n++) {
    const d = start(n), until = +start(n + 1);
    if (days === 1) {
      for (let from = +d; from < until; from += hour) {
        const local = new Date(from);
        out.push({ from, until: Math.min(until, from + hour), label: local.toTimeString().slice(0, 5),
          title: local.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', timeZoneName: 'short' }) });
      }
    } else out.push({ from: +d, until, label: fmt(d, { month: 'short', day: 'numeric' }), title: fmt(d, { dateStyle: 'medium' }) });
  }
  return out;
}

function recordOf(unit, asOf, key, duplicate) {
  const events = [];
  const times = [[unit.dispatchedAt], unit.milestones?.review ?? [unit.reviewDoneAt], unit.milestones?.fix ?? [], [unit.landedAt]];
  for (const [i, stamps] of times.entries()) {
    for (const stamp of stamps) {
      const at = Date.parse(stamp ?? '');
      if (at <= asOf) events.push({ kind: kinds[i], at, key, lane: unit.lane });
    }
  }
  events.sort((a, b) => b.at - a.at);
  const features = [...new Set([unit.roadmapId, ...unit.features ?? []].filter(Boolean))];
  const text = [unit.id, unit.title, unit.lane, unit.state, unit.repo, ...features].join(' ').toLowerCase();
  return { key, duplicate, unit, events, features, text };
}

export function inspectIndex(index, stale = false) {
  const asOf = Date.parse(index?.asOf ?? '');
  if (!Array.isArray(index?.units) || !Array.isArray(index?.projectLanes) || !Number.isFinite(asOf)) {
    return { available: false, partial: true, records: [] };
  }
  const lanes = new Set(index.projectLanes);
  const partial = Boolean((index.projectQueues && (index.error || index.warnings?.length)) ||
    [...lanes].some(l => index.coverage?.[l]?.error || index.coverage?.[l]?.warnings?.length));
  // The index can include multiple sources for one lane. Do not substitute
  // a different observation when it reorders or another record arrives.
  const rows = index.units.filter(u => lanes.has(u.lane));
  const id = u => JSON.stringify([u.lane, u.id]);
  const seen = new Set(), duplicates = new Set();
  const firstLane = new Map(), multipleLanes = new Set();
  for (const u of rows) {
    const key = id(u);
    if (!firstLane.has(u.id)) firstLane.set(u.id, u.lane);
    if (firstLane.get(u.id) !== u.lane) multipleLanes.add(u.id);
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  const records = rows.map((u, i) => {
    const key = id(u), duplicate = duplicates.has(key);
    const record = recordOf(u, asOf, duplicate ? key + ':' + asOf + ':' + i : key, duplicate);
    if (multipleLanes.has(u.id)) record.multipleLanes = true;
    return record;
  });
  return { available: Boolean(index.projectQueues || lanes.size), asOf, records, stale,
    partial: partial || duplicates.size > 0 };
}

export function recentChanges(read, after) {
  if (!read.available || read.partial || read.stale || !Number.isFinite(after) || read.asOf <= after) return null;
  return read.records.filter(r => r.events.some(e => e.at > after)).length;
}

const mixOf = events => {
  const count = [0, 0, 0, 0];
  for (const e of events) count[kinds.indexOf(e.kind)]++;
  return count;
};

function match(row, { lane, repo, find }) {
  if (lane && row.unit.lane !== lane) return false;
  if (repo && (row.unit.repo || '?') !== repo) return false;
  return matchesWork(row, find);
}

// Keep the period visible while a highlighted interval filters the exact rows.
// A lane selection keeps its neighboring lanes available for comparison.
export function profile(input, period, selection) {
  const { from, until, lane, kind } = selection;
  const buckets = period.map(b => ({ ...b, events: [] }));
  const lanes = new Map(), records = [], events = [];
  const totals = { all: 0, dispatch: 0, review: 0, fix: 0, land: 0 };
  const scope = { ...selection, lane: null };
  // Include dated readiness only in an explicit lookup. It never contributes
  // to an event bucket or substitutes for an observed dispatch.
  const showReady = !kind && (selection.find?.trim() || selection.status === 'ready');
  let readyOnly = 0;
  for (const row of input) {
    if (!match(row, scope)) continue;
    const selected = [], present = new Set();
    const name = row.unit.lane;
    for (const event of row.events) {
      if (event.at < period[0].from || event.at >= period.at(-1).until) continue;
      const index = period.findIndex(b => event.at < b.until);
      const active = from == null || (event.at >= from && event.at < until);
      if (active && (!lane || lane === name)) present.add(event.kind);
      if (kind && kind !== event.kind) continue;
      if (!lanes.has(name)) lanes.set(name, { name, events: [], buckets: period.map(b => ({ ...b, events: [] })) });
      const l = lanes.get(name);
      l.buckets[index].events.push(event);
      if (active) l.events.push(event);
      if (lane && lane !== name) continue;
      buckets[index].events.push(event);
      if (active) { selected.push(event); events.push(event); }
    }
    if (present.size) totals.all++;
    for (const k of present) totals[k]++;
    if (selected.length) records.push({ ...row, events: selected, latest: selected[0].at });
    else if (showReady && row.readyAt != null && (!lane || lane === name) &&
      (from == null || (row.readyAt >= from && row.readyAt < until))) {
      records.push({ ...row, events: [], latest: row.readyAt });
      readyOnly++;
    }
  }
  for (const b of buckets) b.mix = mixOf(b.events);
  for (const l of lanes.values()) l.mix = mixOf(l.events);
  records.sort((a, b) => b.latest - a.latest || a.key.localeCompare(b.key));
  return { records, events, totals, readyOnly, mix: mixOf(events), buckets,
    lanes: [...lanes.values()].sort((a, b) => b.events.length - a.events.length || a.name.localeCompare(b.name)) };
}
