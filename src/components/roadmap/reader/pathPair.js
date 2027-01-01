// What remains to one target, and what two targets have in common. Lengths come from dependencyPlan, never from here.
import { dependencyPlan, disputed, done, inactive } from './model.js';
import { isOpen } from './schedule.js';

const amount = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);
export { amount };

/** The target and the items recorded under it. Finished and set aside items below it are no remaining work. */
export function family(index, id) {
  const ids = new Set([id]);
  for (const member of ids) for (const child of index.children.get(member) ?? []) ids.add(child);
  return [...ids].filter((member) => member === id || isOpen(index.byId.get(member)));
}

/** Unfinished items up to a target. A finished item stops the walk: its own prerequisites no longer hold anything. */
export function remainingIds(index, id) {
  const seen = new Set([id]), open = [], finished = new Set();
  for (const step of seen) {
    const row = index.byId.get(step);
    if (!row) continue;
    if (done(row)) {
      finished.add(step);
      continue;
    }
    open.push(step);
    for (const dep of row.depends_on) seen.add(dep);
  }
  return { open: new Set(open), finished };
}

/** What each length is called, on every page that shows one. */
export const NAMES = { steps: 'Longest path', effort: 'Longest path by recorded estimates', sum: 'All work, one after another' };

/**
 * The recorded minutes of all remaining work up to these targets, done one after another: each item once (A04-G3). An item
 * with no estimate is `missing`. One that is not in the plan, needs review or is set aside is a `gap`: neither it nor what lies
 * behind it is counted. With either of them the sum is only "at least".
 */
export function workSum(index, targets) {
  const seen = new Set(targets);
  let minutes = 0, counted = 0, missing = 0, gaps = 0;
  for (const id of seen) {
    const row = index.byId.get(id);
    if (!row || disputed(row) || inactive(row)) {
      gaps++;
      continue;
    }
    if (done(row)) continue;
    const left = row.planningFactors?.remainingMinutes;
    if (Number.isSafeInteger(left)) {
      minutes += left;
      counted++;
    } else missing++;
    for (const dep of row.depends_on) seen.add(dep);
  }
  return { minutes, counted, missing, gaps };
}

/** The sum in words: the same number and words wherever it stands. */
export function sumWords({ minutes, counted, missing, gaps }) {
  const why = [missing && amount(missing, 'estimate') + ' missing', gaps && amount(gaps, 'item') + ' could not be counted'].filter(Boolean).join('. ');
  if (why && !counted) return { text: 'Unknown', why };
  return { text: (why ? 'At least ' : '') + minutes + ' min', why };
}

/** Why a path has no length, in words. Empty when it has one. */
function unclear(plans) {
  const all = (key) => new Set(plans.flatMap((p) => p[key]));
  const missing = [...all('missing')];
  const [conflicts, unavailable] = ['conflicts', 'unavailable'].map((key) => all(key).size);
  return [
    missing.length && amount(missing.length, 'prerequisite is', 'prerequisites are') + ' not in this plan (' +
      missing.slice(0, 3).join(', ') + (missing.length > 3 ? ', +' + (missing.length - 3) : '') + ')',
    plans.some((p) => p.cycle) && 'The recorded order runs in a circle',
    conflicts && amount(conflicts, 'record needs', 'records need') + ' review',
    unavailable && amount(unavailable, 'item is', 'items are') + ' set aside or unreadable',
  ].filter(Boolean);
}

// The family is as long as its longest member. One member without a length leaves the family without one.
function longestOf(plans, read, trace) {
  const lengths = plans.map(read);
  if (lengths.includes(null)) return { length: null, tied: false, on: new Set() };
  const length = Math.max(0, ...lengths);
  const top = plans.filter((_, i) => lengths[i] === length).map(trace);
  return { length, tied: length > 0 && (top.length > 1 || top.some((t) => t.tied)), on: new Set(top.flatMap((t) => [...(t.longest ?? [])])) };
}

/** One target as both views read it: its remaining items, its length in steps and in recorded minutes, and what is unknown. */
export function readPath(index, id, whole = false) {
  const members = whole ? family(index, id) : [id];
  const plans = members.map((member) => dependencyPlan(index, member));
  const walks = members.map((member) => remainingIds(index, member));
  const open = new Set(walks.flatMap((w) => [...w.open]));
  return {
    row: index.byId.get(id), members,
    ids: [...new Set(plans.flatMap((p) => p.ids))].filter((step) => open.has(step)),
    finished: new Set(walks.flatMap((w) => [...w.finished]).filter((step) => step !== id)),
    unclear: unclear(plans),
    unestimated: [...new Set(plans.flatMap((p) => p.effort.unknown))],
    steps: longestOf(plans, (p) => p.steps, (p) => p),
    sum: workSum(index, members),
    effort: longestOf(plans, (p) => p.effort.minutes, (p) => p.effort),
  };
}

export function joinPaths(left, right) {
  const [a, b] = [new Set(left.ids), new Set(right.ids)];
  return {
    left: left.ids.filter((id) => !b.has(id)),
    both: left.ids.filter((id) => b.has(id)),
    right: right.ids.filter((id) => !a.has(id)),
    finished: new Set([...left.finished, ...right.finished]).size,
  };
}

/** A length in words. Unknown stays unknown and says what is missing. */
export function lengthWords(path, measure) {
  const { length } = path[measure];
  if (length != null) return { text: measure === 'effort' ? length + ' min' : amount(length, 'step'), why: '' };
  const gaps = measure === 'effort' && path.unestimated.length ? [amount(path.unestimated.length, 'estimate') + ' missing'] : [];
  return { text: 'Unknown', why: [...gaps, ...path.unclear].join('. ') };
}
