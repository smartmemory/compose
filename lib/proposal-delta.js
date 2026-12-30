// Derive the exact, additive backlog changes from the reviewed proposal. No
// client patch, workflow assignment, capacity claim or approval is an input.

// === 1. IMPORTS ===
import { checkChange, qualified } from './roadmap-model.js';
import { topoSort } from './build-dag.js';
import { identityKey } from './roadmap-reader/plan-projection.js';

// === 2. PUBLIC API ===
// Produce an independent before/after pair per affected record, grouped by owner.
export function filingDelta(workspace, config, plans, proposal) {
  const { items, target, outputs } = proposal.content;
  const rows = new Map(plans.flatMap(plan => plan.items.map(row => [qualified(plan.project, row.code), row])));
  const updates = new Map();
  // 1. Add all new identities before resolving prerequisites, regardless of display order.
  const local = id => {
    if (id.workspace !== workspace) throw Error('Open ' + id.workspace + ' to review its work. No other workspace can file it.');
    return qualified(id.project, id.work);
  };
  for (const item of items) {
    const key = local(item.id);
    if (rows.has(key) || updates.has(key)) throw Error('This code already exists: ' + key);
    updates.set(key, { id: item.id, before: null, after: backlog(item) });
  }
  if (!rows.has(local(target)) && !updates.has(local(target))) throw Error('The proposal target changed.');
  // 2. An output and a direct prerequisite can name the same edge.
  const add = (consumer, producer, strength = 'hard') => {
    const key = local(consumer);
    if (!rows.has(local(producer)) && !updates.has(local(producer))) throw Error('Missing prerequisite ' + local(producer));
    const before = rows.get(key);
    const after = updates.get(key)?.after ?? before;
    if (!after) throw Error('Missing consumer ' + key);
    const links = withLink(after, consumer, producer, strength);
    if (links !== after.links) updates.set(key, { id: consumer, before: before ?? null, after: { ...after, links } });
  };
  for (const item of items) for (const need of item.needs) add(item.id, need);
  for (const output of outputs) add(output.consumer, output.producer);
  for (const { edge } of proposal.suggestions ?? []) {
    if (edge.disposition === 'accepted') add(edge.consumer, edge.prerequisite, edge.strength);
  }
  // 3. Check the entire proposal as well as each permitted intermediate state.
  const all = [...updates.values()];
  if (!all.length) throw Error('No new work or dependencies to file.');
  checkChange(workspace, config, plans, withChanges(plans, all));
  return all;
}

// File new endpoints before links to them. An acyclic feature graph can
// still need a split into two proposals if whole projects wait on each other.
export function filingOwners(workspace, all) {
  const newIds = new Set(all.filter(row => !row.before).map(row => identityKey(row.id)));
  const groups = new Map();
  for (const { id: { project }, after } of all) {
    if (!groups.has(project)) groups.set(project, { count: 0, needs: new Map() });
    const group = groups.get(project);
    group.count++;
    for (const link of after.links) {
      if (link.kind !== 'depends_on' || !link.to_project || link.to_project === project) continue;
      const owner = link.to_project;
      const needed = identityKey({ workspace, project: owner, work: link.to_code });
      if (newIds.has(needed)) group.needs.set(needed, { project: owner, work: link.to_code });
    }
  }
  const order = [...groups].map(([code, group]) => ({
    code, deps: [...new Set([...group.needs.values()].map(row => row.project))],
  }));
  let sorted;
  try { sorted = topoSort(order); }
  catch { throw Error('Projects need each other’s new work. Split the proposal so the producers can be filed first.'); }
  return sorted.map(project => ({ project, count: groups.get(project).count, needs: [...groups.get(project).needs.values()] }));
}

// A single approval can only file one project. Require its external producers first.
export function projectDelta(workspace, catalog, all, owners, project, filed) {
  const selected = all.filter(row => row.id.project === project);
  if (!selected.length) throw Error('This project has no changes in the reviewed proposal.');
  const waiting = owners.find(row => row.project === project).needs.find(row => !filed.has(row.project));
  if (waiting) throw Error('File ' + waiting.project + ' / ' + waiting.work + ' first.');
  checkChange(workspace, catalog.config, catalog.plans, withChanges(catalog.plans, selected));
  return selected;
}

// === 3. INTERNAL HELPERS ===
// New features enter the backlog with the reviewed remaining effort, including zero.
function backlog({ id, title, remainingMinutes }) {
  return { code: id.work, description: title, level: 'feature', status: 'PLANNED', commitment: 'backlog', links: [],
    ...(remainingMinutes != null && { planningFactors: { version: 1, remainingMinutes } }) };
}

// Preserve every existing field and refuse to change the meaning of an existing link.
function withLink(row, consumer, producer, strength) {
  const prior = row.links.find(link => link.kind === 'depends_on' && link.to_code === producer.work
    && (link.to_project ?? consumer.project) === producer.project);
  if (prior) {
    if ((prior.strength ?? 'hard') !== strength) throw Error('Review the conflicting link on ' + consumer.work + ' first.');
    return row.links;
  }
  if (row.status !== 'PLANNED' || row.commitment === 'active')
    throw Error('Protect ' + consumer.work + '. Use a separate plan review to change active or held work.');
  return [...row.links, { kind: 'depends_on', to_code: producer.work,
    ...(producer.project !== consumer.project && { to_project: producer.project }),
    ...(strength === 'soft' && { strength }) }];
}

// Validate the proposed portfolio without mutating the snapshot being reviewed.
function withChanges(plans, changes) {
  return plans.map(plan => {
    const byCode = new Map(plan.items.map(item => [item.code, item]));
    for (const { id, after } of changes) if (id.project === plan.project) byCode.set(id.work, after);
    return { ...plan, items: [...byCode.values()] };
  });
}
