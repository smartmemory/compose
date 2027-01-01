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

import { creditedReading } from '../../lib/learning-credit.js';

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

/** The two counts of a comparison group over this lane's runs only. */
function laneGroup(group, offers, ownIds) {
  const within = (at) => at >= group.from && (!group.to || at < group.to);
  const count = (rows) => {
    const of = (outcome) => rows.filter((row) => row.outcome === outcome).length;
    return { runs: rows.length, held: of('held'), cameBack: of('not-holding'), unknown: of('unknown') };
  };
  const others = group.others.filter((row) => ownIds.has(row.runId));
  const offered = count(offers.filter((o) => o.revisionId === group.revisionId && within(o.offeredAt)));
  const without = count(others);
  return { ...group, others, offered, without,
    tooFew: [offered, without].some((side) => side.held + side.cameBack < group.minKnown) };
}

/**
 * `runs`: Stratum's list rows. `lessons`: a `stratum.lesson-evidence.v1` reading. `reading` is that reading cut down to the
 * lane: its lessons, and of each only the sources and offers this lane's runs saw.
 */
export function laneEvidence({ unitIds, runs, lessons: recorded }) {
  const lessons = creditedReading(recorded); // before the cut, while every text and decision of the lesson is there
  const units = new Set(unitIds);
  const own = runs.filter((run) => units.has(run.featureCode));
  const ownIds = new Set(own.map((run) => run.id));
  const named = new Set(runs.filter((run) => run.featureCode).map((run) => run.id));
  const seenBy = new Map(lessons.revisions.map((r) => [r.revisionId, r.origins.map((o) => o.runId)]));
  for (const offer of lessons.offers) seenBy.get(offer.revisionId)?.push(offer.runId);

  // A lesson keeps all its texts: the one in use now may be another than the one this lane was offered.
  const lessonsSeenBy = (ids) => new Set(lessons.revisions.filter((r) => seenBy.get(r.revisionId).some((id) => ids.has(id))).map((r) => r.clusterId));
  const clusterIds = lessonsSeenBy(ownIds);
  const namedIds = lessonsSeenBy(named);
  const others = [...new Set(lessons.revisions.map((r) => r.clusterId))].filter((id) => !clusterIds.has(id));
  const elsewhere = others.filter((id) => namedIds.has(id));
  const mine = lessons.revisions.filter((r) => clusterIds.has(r.clusterId));
  const revisionIds = new Set(mine.map((r) => r.revisionId));
  const offers = lessons.offers.filter((o) => ownIds.has(o.runId) && revisionIds.has(o.revisionId));
  const ofMine = (row) => clusterIds.has(row.clusterId);
  return {
    runs: [...own].sort(newest),
    runsWithoutLane: runs.filter((run) => !run.featureCode).length,
    lessonsOfOtherLanes: elsewhere.length,
    lessonsWithoutLane: others.length - elsewhere.length,
    reading: {
      ...lessons,
      revisions: mine.map((r) => ({ ...r, origins: r.origins.filter((o) => ownIds.has(o.runId)) })),
      offers,
      decisions: lessons.decisions.filter(ofMine),
      ...(lessons.proposals && { proposals: lessons.proposals.filter(ofMine) }),
      ...(lessons.groups && { groups: lessons.groups.filter((g) => revisionIds.has(g.revisionId)).map((g) => laneGroup(g, offers, ownIds)) }),
    },
  };
}
