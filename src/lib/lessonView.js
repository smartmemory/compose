/**
 * lessonView.js — one lesson as a person reads it (COMP-ROOM-LEARNING: B-LD, B-LE, B-LO, B-LG, 066). Pure.
 *
 * Input is a `stratum.lesson-evidence.v1` reading. A Stratum from before proposals leaves `proposals` and `groups` out: then
 * `records` is false and nothing here says "none" for what it could not read.
 *
 * 1. Words: day, person, REVIEW, count
 * 2. The lesson: lessonsOf
 * 3. What is missing: missingOf
 * 4. What happened, newest first: storyOf
 */

// ---- 1. Words ----------------------------------------------------------------------------------------------------------
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const stamp = (at) => (at ? new Date(at).toLocaleString() : 'time not recorded');

/** A review date is a calendar day, not a moment: no time zone may move it. */
export function day(value) {
  const [year, month, date] = value.split('-').map(Number);
  return new Date(year, month - 1, date).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}
export const person = (by) => (!by ? 'who is not recorded' : by === 'human' ? 'by a person in Compose' : `by ${by}`);

const RESULTS = { kept: 'kept', retired: 'the cause is fixed', withdrawn: 'withdrawn', dismissed: 'dismissed' };
export function reviewWords(proposal) {
  const { review, reviewOn } = proposal;
  switch (review.state) {
    case 'undecided': return 'Waiting for a decision';
    case 'declined': return 'Declined';
    case 'closed': return 'Closed without a decision';
    case 'replaced': return 'Replaced by a later proposal';
    case 'planned': return `Review on ${day(reviewOn)}`;
    case 'due': return 'Review due today';
    case 'overdue': return `Review overdue since ${day(reviewOn)}`;
    default: return `Review done: ${RESULTS[review.result]}`;
  }
}

// ---- 2. The lesson -----------------------------------------------------------------------------------------------------
const byTime = (a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0);
const STATES = { retire: 'withdrawn', dismiss: 'withdrawn', reactivate: 'open' };

/** Lessons in the order of the reading, each with its texts newest first and everything recorded about it. */
export function lessonsOf(reading) {
  const records = Array.isArray(reading.proposals);
  const lessons = new Map();
  for (const revision of reading.revisions) {
    if (!lessons.has(revision.clusterId)) lessons.set(revision.clusterId, []);
    lessons.get(revision.clusterId).push(revision);
  }
  return [...lessons].map(([clusterId, rows]) => {
    const mine = (row) => row.clusterId === clusterId;
    const texts = rows.map((row, i) => ({ ...row, number: row.number ?? i + 1 })).reverse();
    const decisions = reading.decisions.filter(mine);
    const proposals = (reading.proposals ?? []).filter(mine);
    const offers = reading.offers.filter(mine).sort(byTime);
    const active = texts.find((text) => text.activeReceipt) ?? null;
    return {
      clusterId, records, texts, active, current: active ?? texts[0], decisions, proposals, offers,
      proposal: proposals.at(-1) ?? null,
      groups: (reading.groups ?? []).filter(mine),
      version: reading.lessons?.find(mine)?.version ?? null,
      state: decisions.map((d) => STATES[d.kind]).filter(Boolean).at(-1) ?? 'open',
      used: offers.filter((offer) => offer.reportedUse).length,
      known: offers.filter((offer) => offer.outcome !== 'unknown').length,
    };
  });
}

// ---- 3. What is missing ------------------------------------------------------------------------------------------------
/** The follow-up nobody has done or recorded yet, in plain sentences. Shown only: nothing starts from it. */
export function missingOf(lesson, { deliver }) {
  const { records, active, state, offers, proposals, proposal, used, known, groups } = lesson;
  if (!records || state === 'withdrawn') return [];
  const approved = proposals.filter((p) => p.decision?.outcome === 'approved').at(-1);
  const out = [];
  if (!proposal) out.push('No proposal is recorded, so there is no measure and no review date.');
  if (proposal?.review.state === 'undecided') out.push('The proposal waits for a decision.');
  if (approved?.review.state === 'overdue') out.push(`The review was due on ${day(approved.reviewOn)} and has not been done.`);
  if (approved?.review.state === 'due') out.push('The review is due today.');
  if (approved && !active) out.push('The text is approved but not yet in the project guidance, so no run is offered it.');
  if (active && approved && approved.revisionId !== active.revisionId) out.push('The text in use is not the one that was approved.');
  if (active && !approved) out.push('Who approved the text in use is not known.');
  if (active && !deliver) out.push('Guidance delivery is off, so new runs are not offered it.');
  if (active && !offers.length) out.push('No run has been offered it yet.');
  if (offers.length > used) out.push(`Whether it was used is not known for ${offers.length - used} of ${count(offers.length, 'offer')}.`);
  if (offers.length > known) out.push(`The result is not known for ${offers.length - known} of ${count(offers.length, 'offer')}.`);
  if (groups.some((group) => group.tooFew)) out.push('There are too few known results to compare.');
  return out;
}

// ---- 4. What happened --------------------------------------------------------------------------------------------------
const VERBS = { ack: 'Looked at and kept', dismiss: 'Dismissed', retire: 'Retired, the cause is fixed', reactivate: 'Taken up again' };

/** Proposal, decision, review and withdrawal stay separate entries, each with its own reason and time. */
export function storyOf({ texts, proposals, decisions }) {
  const number = (revisionId) => texts.find((text) => text.revisionId === revisionId)?.number;
  const named = (revisionId) => (number(revisionId) ? ` · text ${number(revisionId)}` : '');
  return [
    ...proposals.map((p) => ({ at: p.at, what: `Proposed${named(p.revisionId)}`, who: person(p.by), reason: p.reason })),
    ...proposals.filter((p) => p.decision).map((p) => ({ at: p.decision.at, who: person(p.decision.by), reason: p.decision.reason,
      what: `${p.decision.outcome === 'approved' ? 'Approved' : 'Declined'}${named(p.revisionId)}` })),
    ...texts.flatMap((text) => (text.applied ?? (text.activeReceipt ? [text.activeReceipt] : [])).map(({ at, reverted }) => ({
      at, who: person(null), what: `Added to the project guidance · text ${text.number}`,
      reason: reverted ? 'It was taken out again. When is not recorded.' : null }))),
    ...decisions.map((d) => ({ at: d.at, who: person(d.by), reason: d.reason, fixRef: d.fixRef,
      what: d.withdrawn ? 'Withdrawn' : VERBS[d.kind] })),
  ].sort(byTime);
}
