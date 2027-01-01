// Pure wave comparisons. Measured remaining work, elapsed waves and the
// dependency-only minimum answer different questions.
import { identityKey, planIdentity, planSelection, workKey } from '../../../../lib/roadmap-reader/plan-projection.js';
import { done, disputed, inactive } from './model.js';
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
  const selection = waveMembers(result, input, family);
  return { ...result, ...selection, plan, finished, ...measured, workers, machine, revision: input.revision, problems: input.problems };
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

// Walk the selected roots even when a hold, failed reading or completed input excluded them from placement.
function waveMembers(result, input, family) {
  const { plan, scope, waves, holds } = result;
  const { byId } = plan.index;
  const roots = scope instanceof Set ? scope : [...byId.values()].filter(row => plan.inside(row) && !done(row)).map(row => row.id);
  const placed = new Map(waves.flatMap(wave => wave.items.map(item => [item.row.id, wave.number])));
  const running = new Set(input.observations.rows.filter(row => row.current && row.state === 'running')
    .map(row => row.feature));
  const held = new Set(holds.filter(({ row, by }) => row.id === by.id).map(({ row }) => row.id));
  const { identify, labels, missing, owners } = waveIdentities(input, family);
  const sources = new Map([...byId.values()].map(row => [identify(row.id), row]));
  const needs = id => [...(sources.get(id)?.depends_on ?? []).map(identify), ...(missing.get(id) ?? [])];
  const complete = id => sources.has(id) && done(sources.get(id)) && !disputed(sources.get(id));
  const selected = planSelection([...roots].filter(Boolean).map(identify), needs, complete);
  // Keep the original schedule order for moved items, then append unplaced members.
  const ordered = new Set([...placed.keys()].map(identify).filter(id => selected.has(id)));
  for (const id of selected) ordered.add(id);
  const members = [];
  for (const id of ordered) {
    const row = sources.get(id);
    const label = row?.id ?? labels.get(id);
    const uncertain = !row || inactive(row) || (disputed(row) && !missing.has(id))
      || (scope instanceof Set && scope.has(label) && !plan.inside(row));
    const state = uncertain ? 'unavailable' : complete(id) ? 'complete' : running.has(label) ? 'running'
      : held.has(label) || row.planningFactors?.release === 'hold' ? 'held' : placed.has(label) ? 'placed' : 'blocked';
    members.push({ id, label, state, wave: state === 'placed' ? placed.get(label) : null,
      depends_on: complete(id) ? [] : needs(id) });
  }
  return { members, owners };
}

// Join by the qualified identity even if a linked owner is absent or a different project reuses a short code.
function waveIdentities({ index, data, problems }, family) {
  const ids = new Map(), labels = new Map(), missing = new Map(), owners = new Set();
  const remember = (label, work) => {
    const id = identityKey(work);
    ids.set(label, id);
    labels.set(id, label);
    owners.add(JSON.stringify([work.workspace, work.project]));
  };
  for (const owner of family?.workspaces ?? []) {
    if (owner.id === data.workspace || owner.unavailable) continue;
    for (const row of [...owner.rows, ...(owner.references ?? [])])
      remember(workKey(owner.id, row.id), planIdentity(owner.id, row.id, row.project));
  }
  const identify = label => {
    if (!ids.has(label)) {
      const row = index.byId.get(label);
      remember(label, planIdentity(data.workspace ?? '', label, row?.project));
    }
    return ids.get(label);
  };
  for (const label of index.byId.keys()) identify(label);
  for (const { kind, path } of problems) {
    if (!['missing', 'unavailable'].includes(kind) || path.length < 2) continue;
    const [consumer, work] = path;
    const id = identityKey(work), parent = identityKey(consumer);
    if (!missing.has(parent)) missing.set(parent, []);
    missing.get(parent).push(id);
    const code = work.project === work.workspace ? work.work : work.project + ':' + work.work;
    if (!labels.has(id)) labels.set(id, work.workspace === data.workspace ? code : workKey(work.workspace, code));
  }
  return { identify, labels, missing, owners: [...owners] };
}

// Scope and placement are independent. Keep unresolved branches visible without claiming a removal or lost link.
export function compareWaves(current, proposed) {
  const joined = joinPlans({ earlier: current.members, later: proposed.members, changes: [] });
  const summary = { same: 0, moved: [], added: [], removed: [], retained: [], unconfirmed: [] };
  const uncertain = new Set();
  const earlier = new Set(current.owners), later = new Set(proposed.owners);
  const complete = (owners, id) => owners.has(JSON.stringify(JSON.parse(id).slice(0, 2)));
  for (const { id, before, after } of joined.items.values()) {
    if (before?.state === 'unavailable' || after?.state === 'unavailable' ||
        (!before && !complete(earlier, id)) || (!after && !complete(later, id))) uncertain.add(id);
  }
  for (const id of uncertain) {
    const item = joined.items.get(id);
    for (const parent of [...(item.before?.depends_on ?? []), ...(item.after?.depends_on ?? [])]) {
      if (joined.items.has(parent) && joined.items.get(parent).kind !== 'same') uncertain.add(parent);
    }
  }
  const label = id => (joined.items.get(id).after ?? joined.items.get(id).before).label;
  for (const { id, before, after } of joined.items.values()) {
    const name = label(id);
    if (uncertain.has(id)) summary.unconfirmed.push(name);
    else if (!before) summary.added.push(name);
    else if (!after) summary.removed.push(name);
    else if (before.state !== 'placed' || after.state !== 'placed')
      summary.retained.push({ id: name, before, after });
    else if (before.wave === after.wave) summary.same++;
    else summary.moved.push({ id: name, from: before.wave, to: after.wave });
  }
  const common = joined.links.filter(link => {
    const item = joined.items.get(link.to);
    return item.kind === 'same' && item.before.state !== 'complete' && item.after.state !== 'complete'
      && !uncertain.has(link.to) && !uncertain.has(link.from);
  });
  const links = state => common.filter(link => link.state === state)
    .map(link => ({ ...link, from: label(link.from), to: label(link.to) }));
  summary.gained = links('gained');
  summary.lost = links('lost');
  summary.assumptions = ['workers', 'machine'].filter(key => (current[key] ?? null) !== (proposed[key] ?? null))
    .map(key => ({ key, before: current[key], after: proposed[key] }));
  return summary;
}

// Retain dated membership and placement facts in memory. Never keep a start offer or receipt.
export function waveReference(result, { data, route }) {
  const { revision, width, timing, plan, holds, path, waves, members, owners, workers, machine } = result;
  return {
    members: structuredClone(members), owners: [...owners], workers, machine,
    workspace: data.workspace, project: route.project, at: data.at, revision, width, timing: { ...timing }, finished: [...(result.finished ?? [])],
    path: { depth: path.columns.length, outside: path.outside }, unavailable: plan.unavailable,
    held: holds.length + plan.blocked.length + plan.check.length,
    waves: waves.map(({ number, items }) => ({
      number, items: items.map(({ row }) => ({ row: { id: row.id, depends_on: [...row.depends_on] } })),
    })),
  };
}
