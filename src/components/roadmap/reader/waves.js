import { packWaves } from '../../../../lib/roadmap-reader/pack-waves.js';
export { packWaves };
import { isOpen } from './schedule.js';
// A what-if schedule. Each row keeps the original hard dependency order and can
// move later for conflicts. A proposed place in a wave never authorizes a start.
import {
  deliveryHold,
  entryHold,
  executionLinks,
  occupiedKeys,
  resourceHold,
} from '../../../../lib/roadmap-dispatch.js';
import { parallelPlan, traceLanes } from './parallel.js';
import { waveScope } from './navigation.js';
import { startBound } from '../../../overview/initiativeAvailability.js';

export function learnFrom(rows, index) {
  const buckets = new Map();
  for (const r of rows) {
    const type = index.byId.get(r.feature)?.class;
    if (r.state !== 'ended' || !Number.isFinite(r.durationMs) || r.durationMs <= 0) continue;
    for (const kind of type ? [type, null] : [null]) {
      const key = JSON.stringify([r.project, kind]);
      if (!buckets.has(key)) buckets.set(key, { project: r.project, type: kind, samples: [] });
      buckets.get(key).samples.push(r);
    }
  }
  for (const group of buckets.values()) {
    const times = group.samples.map((r) => r.durationMs).sort((a, b) => a - b);
    const mid = Math.floor(times.length / 2);
    if (times.length >= 3) group.median = (times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2;
  }
  return buckets;
}

export const proposedWidth = route => Math.min(32, Math.max(1, parseInt(route.width, 10) || 3));

export function waveWidth(route, reading) {
  const limit = reading?.waveLimit?.max;
  return Math.min(proposedWidth(route), Number.isSafeInteger(limit) && limit > 0 ? limit : 3);
}

// A release hold is a decision not to start the item yet. It takes no place in a wave, and neither does work that waits
// for it. Columns run from prerequisites to dependents, so one pass reaches the whole chain.
export function releaseHolds(path) {
  const holds = new Map();
  for (const row of path.columns.flat()) {
    if (isOpen(row) && row.planningFactors?.release === 'hold') holds.set(row.id, { row, by: row, reason: 'On release hold' });
    else {
      const by = row.depends_on.map((id) => holds.get(id)?.by).find(Boolean);
      if (by) holds.set(row.id, { row, by, reason: 'Waits for ' + (by.code ?? by.id) + ', which is on release hold' });
    }
  }
  return holds;
}

// Trace the whole selection before applying a temporary release decision. An
// independent input stays possible even when the selected goal has to wait.
export function waveCandidates(path) {
  const holds = releaseHolds(path);
  const columns = path.columns.map(column => column.filter(row => !holds.has(row.id)));
  return { holds, open: { ...path, columns } };
}

export function wavePlan({ data, index, route, observations, handoffs }, reading, simulation) {
  const scope = simulation?.targets ?? waveScope(route, data);
  const plan = parallelPlan(index, '', route.project, data.project, scope);
  const path = traceLanes(plan);
  const links = executionLinks(data, handoffs, reading?.entries, reading?.disputes);
  const attempts = observations.rows;
  const resources = occupiedKeys(data, links, attempts);
  const offers = new Map((reading?.entries ?? []).map((e) => [e.id, e]));
  const history = learnFrom(attempts, index);
  const width = simulation ? proposedWidth(simulation) : waveWidth(route, reading);
  const details = (row) => {
    const units = [...(links.byFeature.get(row.id) ?? [])];
    const entries = units.map((id) => offers.get(id)).filter(Boolean);
    const clear = entries.filter((e) => !entryHold(e, row.id, links));
    const current = attempts.filter((a) => a.feature === row.id && a.current);
    const constraints = resources.keys.get(row.id) ?? new Set();
    const specific = history.get(JSON.stringify([row.project, row.class]));
    const estimate = specific?.median ? specific : history.get(JSON.stringify([row.project, null]));
    const reasons = [deliveryHold(row, links, current), resourceHold(row.id, resources)];
    if (row.depends_on.some((id) => plan.level.has(id))) reasons.push('Waiting for prerequisites');
    if (!entries.length && links.conflicts.has(row.id)) reasons.unshift('Duplicate queue identity');
    if (!reading?.complete) reasons.push('Launch reading unavailable');
    else if (!entries.length) {
      if (!links.conflicts.has(row.id)) reasons.push(units.length ? 'No eligible filed unit' : 'No linked unit');
    } else if (!clear.length) reasons.push(entryHold(entries[0], row.id, links));
    return {
      row,
      current,
      units,
      entries,
      clear,
      constraints,
      estimate,
      critical: path.critical.has(row.id),
      outside: !plan.inside(row),
      reasons: reasons.filter(Boolean),
    };
  };
  const { holds, open } = waveCandidates(path);
  const waves = packWaves(open, width, details);
  return { plan, path, links, waves, width, history, scope, holds: [...holds.values()] };
}

// The first-wave summary and every card must use the same offer and lane. An item starts through any entry that is clear, so a
// busy lane holds it only when no clear entry has a free one. Full slots are no hold of the item itself (`busy` leaves them out).
export function waveOffer({ entries = [], clear = entries.filter((e) => e.launchable) }, live) {
  const taken = (e) => Boolean(e?.lane && live.busy?.some((j) => j.session === e.lane));
  const offer = clear.find((e) => !taken(e)) ?? clear[0] ?? entries[0];
  const busy = taken(offer) ? 'Lane occupied' : null;
  return { offer, busy, hold: live.free === 0 ? 'No free slots' : busy };
}

/** How many of one wave can start now, as startBound says it. Null when there is no wave. */
export function waveStarts(wave, live, handoffs) {
  if (!wave) return null;
  // Assignments that were not read miss links, and a missing link reads as a hold.
  const read = live.reading?.complete && !handoffs?.stale && (handoffs?.asOf || handoffs?.off);
  const free = (item) => item.clear.filter((e) => waveOffer({ entries: [e], clear: [e] }, live).busy == null);
  const clear = wave.items.filter((item) => !item.reasons.length && free(item).length);
  const waveSteps = clear.filter((item) => free(item).every((e) => e.kind === 'wave')).length;
  return startBound(live.slots, read ? { total: wave.items.length, clear: clear.length, waveSteps } : null, live.reading?.waveLimit);
}
