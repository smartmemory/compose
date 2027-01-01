// Stratum measures each revision from its first offer. A proposal date or
// source observation does not establish that a run saw the guidance.
const results = { held: 'held', 'not-holding': 'cameBack', unknown: 'unknown' };
function sameSteps(left, right) {
  const steps = new Set(left);
  return steps.size > 0 && steps.size === left.length && left.length === right.length &&
    right.every(step => steps.delete(step));
}

// A drill-down must account for exactly the results in the displayed group.
function verified(rows, tally, steps, seen) {
  if (rows.length !== tally.runs) return false;
  const counts = { held: 0, cameBack: 0, unknown: 0 };
  for (const row of rows) {
    const pair = JSON.stringify([row.runId, row.stepId]);
    if (seen.has(pair) || !steps.includes(row.stepId) || !Object.hasOwn(results, row.outcome)) return false;
    seen.add(pair);
    counts[results[row.outcome]]++;
  }
  return Object.keys(counts).every(key => counts[key] === tally[key]);
}

function period(lesson, text, seen) {
  const matches = lesson.groups.filter(g => g.revisionId === text.revisionId);
  const g = matches[0];
  if (matches.length !== 1 || g.clusterId !== lesson.clusterId || g.flow !== text.flow || g.minKnown <= 0) return null;
  const start = Date.parse(g.from);
  const end = g.to === null ? Infinity : Date.parse(g.to);
  if (!(start < end)) return null;
  const inside = at => start <= Date.parse(at) && Date.parse(at) < end;
  const offered = lesson.offers.filter(row => row.revisionId === text.revisionId && inside(row.offeredAt));
  if (!offered.length || !verified(offered, g.offered, g.steps, seen) ||
      !g.others.every(row => inside(row.at)) || !verified(g.others, g.without, g.steps, seen)) return null;
  return { text, start, end, group: g, offered, without: g.others,
    tooFew: g.tooFew || [g.offered, g.without].some(side => side.runs - side.unknown < g.minKnown) };
}

/** Compare adjacent versions only. Never bridge a missing version or substitute the most recent two with data. */
export function lessonComparison(lesson) {
  const [newest, previous] = lesson.texts;
  if (!previous || !lesson.records || !lesson.groups.length) return null;
  const seen = new Set();
  const first = period(lesson, previous, seen);
  const last = period(lesson, newest, seen);
  if (!first || !last || first.end > last.start || newest.number !== previous.number + 1 ||
      first.group.flow !== last.group.flow || !sameSteps(first.group.steps, last.group.steps)) {
    return { unavailable: true };
  }
  const offers = [...first.offered, ...last.offered];
  return {
    first, last,
    unchanged: !!newest.guidance && newest.guidance === previous.guidance,
    used: offers.filter(row => row.reportedUse).length, offers: offers.length,
    tooFew: first.tooFew || last.tooFew,
  };
}
