/**
 * initiativePick.js (COMP-INITIATIVE-PATHS): what a link's initiative, target and step mean in a reading. Pure.
 *
 * 1. resolvePick: the tree, target and step shown, and the plain reason when a link names something not in the reading
 * 2. choicesFor: where a Roadmap feature opens
 * 3. lanesOf: the open steps by lane, with unrelated work apart
 * 4. Words
 * 5. Two initiatives, or two clear steps, side by side: dependencies, files and people are separate answers
 */
import { ALL_INITIATIVES } from '../../lib/view-keys.js';
import { overlaps } from '../../lib/file-scope.js';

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
  ['running', 'In progress'],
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
  const open = Object.values(reading.entries).filter((e) => e.kind !== 'out' && (members.has(e.code) || reading.running.includes(e.code)));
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

/** When something that waits on a slice bites. A later slice and the unit's own first step never hold the start. */
export const laterWords = (slice) => 'Applies to ' + slice + ' only, does not hold the start';

export function timingWords(blocker) {
  if (blocker.timing === 'start') return 'Holds the start';
  if (blocker.timing === 'first_step') return 'First step inside ' + (blocker.slice ?? 'the unit') + ', does not hold the start';
  return laterWords(blocker.slice);
}

/** What is known about the entry's named job, never from its record alone. */
export const JOB_WORDS = { verified: 'Job running now', unavailable: 'Job could not be checked', old: 'Old job result' };

/** Where a hold is written down. */
export const HOLD_WORDS = { queue: 'Held in the work list', config: 'Held in the graph settings', record: 'Held by its record' };
export const holdLines = (entry) => [...new Set((entry.holds ?? []).map((h) => HOLD_WORDS[h.from])), ...(entry.holdGap ? ['Hold status unavailable'] : [])];

export const START_WORDS = {
  running: 'In progress',
  waiting: 'Waiting',
  blocked: 'Blocked',
  not_confirmed: 'Not confirmed',
  candidate: 'Ready by its records',
  not_open: 'Not open',
};

const plainStatus = (s) => (s == null ? 'no status' : String(s).toLowerCase().replaceAll('_', ' '));

/** Why the status shown for a step may not be the one somebody expects, in one sentence; null when nothing is open. */
export function checkReason(entry) {
  if (entry.effective === 'UNCONFIRMED') return 'Its status is a copy that its own project has not confirmed.';
  const fields = entry.local?.fields;
  if (!fields) return null;
  if (!fields.status) return 'The folder has a change that is not committed. The committed record counts until you commit it.';
  return 'The folder says ' + plainStatus(fields.status) + ', but that is not committed. The committed status, ' + plainStatus(entry.status) + ', counts until you commit the change.';
}

/** One target in a line: "3 steps", "done", "a cycle", "no record". */
export function targetLine(target) {
  if (target.state === 'complete') return 'Done';
  if (target.state === 'missing') return 'No record';
  const steps = plural(target.steps, 'step');
  return target.state === 'cycle' ? steps + ', cycle detected' : steps;
}

// ---- 5. Side by side --------------------------------------------------------------------------------------------------
export const VERDICTS = {
  linked: 'Linked',
  independent: 'Independent by recorded links',
  no_recorded_link: 'No recorded link',
  not_confirmed: 'Not confirmed',
};

/** The files of two steps, in words: shared, not shared, or unknown. */
export function filesBetween(reading, a, b) {
  const unknown = [a, b].filter((c) => !reading.entries[c].scope.files);
  if (unknown.length) return 'Unknown for ' + unknown.join(' and ');
  const hit = overlaps(reading.entries[a].scope.files, reading.entries[b].scope.files)[0];
  if (!hit) return 'No shared file in their lists';
  return 'Both cover ' + [].concat(hit).reduce((a, b) => (b.length > a.length ? b : a));
}

/** The compared pairs a clear step is in: [{other, verdict, why, files}]. */
export function pairsOf(reading, code) {
  return reading.pairs.filter((p) => p.a === code || p.b === code)
    .map((p) => ({ other: p.a === code ? p.b : p.a, verdict: p.verdict, why: p.why, files: filesBetween(reading, p.a, p.b) }));
}

const personKey = (p) => [p.role, p.text, p.person].join(' | ');

/** People rows (a reviewer, a designer, a decision) recorded on open steps of both sides. */
function sharedPeople(reading, ma, mb) {
  const rowsOf = (members) => new Map(members.map((c) => reading.entries[c]).filter((e) => e.kind !== 'out').flatMap((e) => e.people).map((p) => [personKey(p), p]));
  const other = rowsOf(mb);
  return [...rowsOf(ma)].filter(([key]) => other.has(key)).map(([, p]) => p);
}

/** Every pair of initiatives, each kind of evidence on its own. */
export function comparisons(reading) {
  const tree = (key) => reading.trees.find((t) => t.key === key);
  return reading.across.map((x) => {
    const [a, b] = [tree(x.a), tree(x.b)];
    const between = (p) => (a.members.includes(p.a) && b.members.includes(p.b)) || (a.members.includes(p.b) && b.members.includes(p.a));
    const left = new Set(a.members);
    const right = new Set(b.members);
    const shared = [...left].filter((code) => right.has(code));
    const unique = left.size + right.size - shared.length;
    return { ...x, shared, unique, key: x.a + ' ' + x.b, name: a.name + ' and ' + b.name, people: sharedPeople(reading, a.members, b.members), pairs: reading.pairs.filter(between) };
  });
}
