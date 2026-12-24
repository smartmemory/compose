/**
 * laneLessons.js — the lessons and runs of one lane (COMP-V2-ACCEPTANCE-FIXES-1, row 064). Pure.
 *
 * Neither Stratum's runs nor its lessons know Cadence's lanes. The one recorded tie is the work item: a run names it
 * (`featureCode`), and the lane's stamp files list it. A run is the lane's when that name is exactly one of them, a lesson
 * when it came from, or was offered to, such a run. Whatever names no work item is counted apart, never guessed.
 *
 * 1. The address: lessonsPlace, lessonsAddress
 * 2. The lane's share: laneEvidence
 */

// ---- 1. The address ----------------------------------------------------------------------------------------------------
const LANE = 'lessonsLane';
const TREND = 'lessonsTrend';

/** `{lane, trend}` named by a location's search, or null. */
export function lessonsPlace(search) {
  const params = new URLSearchParams(search ?? '');
  const lane = params.get(LANE);
  return lane ? { lane, trend: params.get(TREND) } : null;
}

/** The search with `place` in it (null takes it out); every other parameter stays. */
export function lessonsAddress(search, place) {
  const params = new URLSearchParams(search ?? '');
  params.delete(LANE);
  params.delete(TREND);
  if (place) {
    params.set(LANE, place.lane);
    if (place.trend) params.set(TREND, place.trend);
  }
  return `?${params}`;
}

// ---- 2. The lane's share -----------------------------------------------------------------------------------------------
const newest = (a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0);

/**
 * `runs`: Stratum's list rows. `lessons`: a `stratum.lesson-evidence.v1` reading. `reading` is that reading cut down to the
 * lane: its lessons, and of each only the sources and offers this lane's runs saw.
 */
export function laneEvidence({ unitIds, runs, lessons }) {
  const units = new Set(unitIds);
  const own = runs.filter((run) => units.has(run.featureCode));
  const ownIds = new Set(own.map((run) => run.id));
  const named = new Set(runs.filter((run) => run.featureCode).map((run) => run.id));
  const seenBy = new Map(lessons.revisions.map((r) => [r.revisionId, r.origins.map((o) => o.runId)]));
  for (const offer of lessons.offers) seenBy.get(offer.revisionId)?.push(offer.runId);

  const mine = lessons.revisions.filter((r) => seenBy.get(r.revisionId).some((id) => ownIds.has(id)));
  const others = lessons.revisions.filter((r) => !mine.includes(r));
  const elsewhere = others.filter((r) => seenBy.get(r.revisionId).some((id) => named.has(id)));
  const revisionIds = new Set(mine.map((r) => r.revisionId));
  const clusterIds = new Set(mine.map((r) => r.clusterId));
  return {
    runs: [...own].sort(newest),
    runsWithoutLane: runs.filter((run) => !run.featureCode).length,
    lessonsOfOtherLanes: elsewhere.length,
    lessonsWithoutLane: others.length - elsewhere.length,
    reading: {
      ...lessons,
      revisions: mine.map((r) => ({ ...r, origins: r.origins.filter((o) => ownIds.has(o.runId)) })),
      offers: lessons.offers.filter((o) => ownIds.has(o.runId) && revisionIds.has(o.revisionId)),
      decisions: lessons.decisions.filter((d) => clusterIds.has(d.clusterId)),
    },
  };
}
