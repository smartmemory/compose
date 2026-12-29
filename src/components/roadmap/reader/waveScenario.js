// Pure wave comparisons. Measured remaining work, elapsed waves and the
// dependency-only minimum answer different questions.
import { done, disputed } from './model.js';
import { joinPlans } from './planPair.js';
import { wavePlan } from './waves.js';
import { waveSnapshot } from './waveSnapshot.js';

export function waveScenario(ctx, { graph, family, workers, machine, reading }) {
  const slots = n => Number.isInteger(n) && n >= 1 && n <= 32;
  if (!slots(workers) || (machine != null && !slots(machine))) throw Error('Choose between 1 and 32 places.');
  const input = waveSnapshot(ctx, graph, family);
  const width = Math.min(workers, machine ?? workers);
  const result = wavePlan(input, reading, { width, targets: input.targets });
  // The general parallel view counts every excluded selection as unavailable.
  // A forecast can explain the ones already done without treating them as work.
  const finished = result.scope instanceof Set ? [...result.scope].filter(id => {
    const row = result.plan.index.byId.get(id);
    return row && result.plan.inside(row) && done(row) && !disputed(row);
  }) : [];
  const plan = { ...result.plan, unavailable: result.plan.unavailable - finished.length };
  const measured = measure({ ...result, plan, finished });
  return { ...result, plan, finished, ...measured, workers, machine, revision: input.revision, problems: input.problems };
}

// Each wave starts after all work in the previous wave. Partial estimates do
// not establish a total. Unknown or held work cannot produce a finish time.
export const waveTiming = result => measure(result).timing;

function measure({ plan, path, waves, holds, finished }) {
  const timed = new Set();
  const rows = path.columns.flat();
  const remaining = row => row.planningFactors?.remainingMinutes;
  const missing = rows.filter(row => !Number.isSafeInteger(remaining(row)) || remaining(row) < 0).length;
  if (missing || (!rows.length && !finished?.length) || plan.check.length || plan.blocked.length || plan.unavailable)
    return { timed, timing: { total: null, longest: null, elapsed: null, missing } };
  const ends = new Map();
  let total = 0, longest = 0;
  for (const row of rows) {
    const start = row.depends_on.reduce((max, id) => Math.max(max, ends.get(id) ?? 0), 0);
    const minutes = remaining(row);
    ends.set(row.id, start + minutes);
    longest = Math.max(longest, start + minutes);
    total += minutes;
  }
  const elapsed = holds.length ? null : waves.reduce((sum, wave) =>
    sum + Math.max(...wave.items.map(item => remaining(item.row))), 0);
  // Walk backward through tied predecessors once. Step depth drives packing
  // and stays separate from the paths that determine the time minimum.
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i], end = ends.get(row.id);
    if (end === longest) timed.add(row.id);
    if (timed.has(row.id)) {
      for (const id of row.depends_on) if (ends.get(id) === end - remaining(row)) timed.add(id);
    }
  }
  return { timed, timing: { total, longest, elapsed, missing } };
}

// Compute the full explanation only when the person opens a placement.
export function placement(result, item) {
  const { waves, width, workers, machine } = result;
  const preceding = waves[item.earliest - 2]?.items ?? [];
  const after = preceding.filter(other => item.row.depends_on.includes(other.row.id)).map(other => other.row.id);
  const delays = [];
  for (let n = item.earliest; n < item.wave; n++) {
    const wave = waves[n - 1];
    const shared = [...item.keys].filter(key => wave.keys.has(key));
    const limit = wave.items.length < width ? null : machine != null && machine < workers ? 'machine' : 'worker';
    const peers = wave.items.filter(other => limit || shared.some(key => other.keys.has(key)));
    const preference = peers.some(other => other.weight < 10 && item.weight >= 10) ? 'critical path'
      : peers.some(other => other.weight < item.weight) ? 'priority' : 'numeric order';
    delays.push({ wave: n, limit, winners: peers.map(other => other.row.id), shared, preference });
  }
  return { after, delays };
}

// Align identical work across both readings. A changed scope is not a move.
export function compareWaves(current, proposed) {
  const rows = result => result.waves.flatMap(wave =>
    wave.items.map(({ row }) => ({ id: row.id, wave: wave.number, depends_on: row.depends_on })));
  const joined = joinPlans({ earlier: rows(current), later: rows(proposed), changes: [] });
  const summary = { same: 0, moved: [], added: [], removed: [] };
  for (const { id, before, after } of joined.items.values()) {
    if (!before) summary.added.push(id);
    else if (!after) summary.removed.push(id);
    else if (before.wave === after.wave) summary.same++;
    else summary.moved.push({ id, from: before.wave, to: after.wave });
  }
  // A new goal can bring its own links. Only describe a changed prerequisite
  // when the dependent itself is present in both forecasts.
  const common = joined.links.filter(link => joined.items.get(link.to).kind === 'same');
  summary.gained = common.filter(link => link.state === 'gained');
  summary.lost = common.filter(link => link.state === 'lost');
  return summary;
}


// Retain only dated placement facts in memory. Never keep a start offer or receipt.
export function waveReference(result, { data, route }) {
  const { revision, width, timing, plan, holds, path, waves } = result;
  return {
    workspace: data.workspace, project: route.project, at: data.at, revision, width, timing: { ...timing }, finished: [...(result.finished ?? [])],
    path: { depth: path.columns.length, outside: path.outside }, unavailable: plan.unavailable,
    held: holds.length + plan.blocked.length + plan.check.length,
    waves: waves.map(({ number, items }) => ({
      number, items: items.map(({ row }) => ({ row: { id: row.id, depends_on: [...row.depends_on] } })),
    })),
  };
}
