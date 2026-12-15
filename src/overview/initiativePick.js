/**
 * initiativePick.js (COMP-INITIATIVE-PATHS): what a link's initiative, target and step mean in a reading. Pure.
 *
 * 1. resolvePick: the tree, target and step shown, and the plain reason when a link names something not in the reading
 * 2. choicesFor: where a Roadmap feature opens
 * 3. lanesOf: the open steps by lane, with unrelated work apart
 * 4. Words
 */
import { ALL_INITIATIVES } from '../../lib/view-keys.js';

// ---- 1. The pick ------------------------------------------------------------------------------------------------------
const defaultOf = (tree) => tree?.targets.find((t) => t.key === tree.defaultTarget) ?? tree?.targets[0] ?? null;

/** -> {tree, trees, target, targetTree, step, mismatch}. `tree` is null for all initiatives. */
export function resolvePick(reading, pick) {
  const all = !pick?.initiative || pick.initiative === ALL_INITIATIVES;
  const tree = all ? null : reading.trees.find((t) => t.key === pick.initiative) ?? null;
  const mismatch = [];
  if (!all && !tree) mismatch.push('No initiative "' + pick.initiative + '" in this workspace.');
  const trees = tree ? [tree] : reading.trees;
  const owner = pick?.target ? trees.find((t) => t.targets.some((x) => x.key === pick.target)) : null;
  if (pick?.target && !owner) mismatch.push('No target "' + pick.target + '" in ' + (tree ? tree.name : 'these initiatives') + '.');
  const known = pick?.step && reading.entries[pick.step] && trees.some((t) => t.members.includes(pick.step));
  if (pick?.step && !known) mismatch.push('"' + pick.step + '" is not a step of ' + (tree ? tree.name : 'these initiatives') + '.');
  // A link that names a step alone keeps no target, and one whose target is gone never shows another in its place.
  const fallback = pick?.step || pick?.target ? null : tree;
  const targetTree = owner ?? (defaultOf(fallback) ? fallback : null);
  const target = owner ? owner.targets.find((t) => t.key === pick.target) : defaultOf(fallback);
  return { tree, trees, target, targetTree, step: known ? pick.step : null, mismatch };
}

// ---- 2. A Roadmap feature ---------------------------------------------------------------------------------------------
/** The links a feature has into the page, one per initiative that holds it: [{name, pick}]. Empty when none does. */
export function choicesFor(reading, code) {
  const asTarget = reading.trees.filter((t) => t.targets.some((x) => x.end === code));
  if (asTarget.length) {
    return asTarget.map((t) => ({ name: t.name, pick: { initiative: t.key, target: t.targets.find((x) => x.end === code).key, step: null } }));
  }
  return reading.trees.filter((t) => t.members.includes(code)).map((t) => {
    const usual = defaultOf(t);
    const target = usual?.scope.includes(code) ? usual : t.targets.find((x) => x.scope.includes(code));
    return { name: t.name, pick: { initiative: t.key, target: target?.key ?? null, step: code } };
  });
}

// ---- 3. Lanes ---------------------------------------------------------------------------------------------------------
export const LANES = [
  ['running', 'Running'],
  ['clear', 'Clear of dependencies'],
  ['waiting', 'Waiting'],
  ['check', 'Record to check'],
];

export function laneOf(entry) {
  if (entry.kind === 'running') return 'running';
  if (entry.kind === 'conflict') return 'check';
  return entry.waits.length ? 'waiting' : 'clear';
}

/**
 * -> {lanes: [{key, name, steps}], other: [entry]}. Steps of the trees shown; with a target, steps outside its chain go to
 * `other`. Running work outside the trees shown still counts in every check, so it is listed in `other` too.
 */
export function lanesOf(reading, trees, target) {
  const members = new Set(trees.flatMap((t) => t.members));
  const open = Object.values(reading.entries).filter((e) => e.kind !== 'out' && (members.has(e.code) || e.kind === 'running'));
  const related = (e) => members.has(e.code) && (!target || target.scope.includes(e.code));
  return {
    lanes: LANES.map(([key, name]) => ({ key, name, steps: open.filter((e) => related(e) && laneOf(e) === key) })),
    other: open.filter((e) => !related(e)),
  };
}

/** The codes a target's every tied chain passes through. */
export const onChains = (target) => new Set(target?.chains.flat() ?? []);

// ---- 4. Words ---------------------------------------------------------------------------------------------------------
export const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

/** A blocker that is not a roadmap entry: "gate: ..." or "unrecorded: ...". */
export const isEntry = (reading, code) => Object.hasOwn(reading.entries, code);

export const START_WORDS = {
  running: 'Running',
  waiting: 'Waiting',
  blocked: 'Blocked',
  not_confirmed: 'Not confirmed',
  candidate: 'Ready by its records',
  not_open: 'Not open',
};

/** One target in a line: "3 steps", "done", "a cycle", "no record". */
export function targetLine(target) {
  if (target.state === 'complete') return 'Done';
  if (target.state === 'missing') return 'No record';
  const steps = plural(target.steps, 'step');
  return target.state === 'cycle' ? steps + ', cycle detected' : steps;
}
