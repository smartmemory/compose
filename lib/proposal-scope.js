// Freeze just the proposed target, additions and required work from one trusted
// reading. New outputs describe a proposed prerequisite, never a filed link.
import { cycleFaults } from './build-dag.js';
import { DiscussionError } from './discussion.js';
import { proposalLinks, suggestionPair } from './proposal-suggestions.js';
import { completed, identityKey as key, planIdentity, planRows } from './roadmap-reader/plan-projection.js';
import { hash } from './roadmap-journal.js';

const owner = id => JSON.stringify([id.workspace, id.project]);
const label = id => [id.workspace, id.project, id.work].join('/');
const reject = message => { throw new DiscussionError(400, message); };

export function proposalScope(family, sent, prior, by) {
  const { graph, ...links } = proposalLinks(family, sent, prior, by);
  return { ...links, forecastVersion: 1, scope: checkedScope(family, sent.content, graph) };
}

function checkedScope(family, content, graph) {
  const owners = new Set(graph.records.map(row => owner(row.id)));
  const sources = new Map(graph.records.map(row => [key(row.id), row]));
  const records = new Map();
  for (const { owner, row } of planRows(family))
    records.set(key(planIdentity(owner.id, row.id, row.project)), row);
  const deps = new Map(graph.records.map(record => [key(record.id), []]));
  for (const edge of graph.edges)
    if (edge.origin === 'declared') deps.get(key(edge.consumer)).push(edge.prerequisite);
  const faults = new Map(graph.problems.map(problem => [key(problem.path[0]), problem.reason]));
  const { items, target, outputs } = content;
  for (const { id, needs } of items) {
    if (!owners.has(owner(id))) reject('Unknown project for ' + label(id));
    if (deps.has(key(id))) reject('This work already exists or appears twice. Choose another code for ' + label(id));
    if (new Set(needs.map(key)).size !== needs.length) reject('Choose each prerequisite only once for ' + label(id));
    deps.set(key(id), [...needs]);
  }
  // Keep the source links unchanged in the historical record, even when an
  // output adds a proposed prerequisite to an existing consumer.
  const additions = new Map(), names = new Set();
  const accepted = graph.edges.filter(edge => edge.origin === 'inferred' && edge.strength === 'hard' && edge.disposition === 'accepted');
  const proposed = outputs.concat(accepted.map(edge => ({ producer: edge.prerequisite, consumer: edge.consumer })));
  for (const { producer, consumer, name } of proposed) {
    const pair = JSON.stringify([key(producer), key(consumer), name]);
    if (names.has(pair)) reject('Choose a distinct output for each handoff.');
    names.add(pair);
    if (!deps.has(key(consumer))) reject('Unknown consumer ' + label(consumer));
    if (completed(records.get(key(consumer)) ?? {})) reject('A completed item cannot require new work.');
    if (!additions.has(key(consumer))) additions.set(key(consumer), []);
    additions.get(key(consumer)).push(producer);
  }
  const queue = [target, ...items.map(item => item.id), ...proposed.map(output => output.consumer)];
  const visited = new Set(), walk = [], scope = [];
  for (const id of queue) {
    const code = key(id);
    if (visited.has(code)) continue;
    visited.add(code);
    if (!deps.has(code)) reject('Unknown work ' + label(id));
    if (faults.has(code)) reject('Review ' + label(id) + '. ' + faults.get(code));
    const row = records.get(code);
    const needs = deps.get(code);
    if (row) {
      scope.push({ ...sources.get(code), title: row.title, status: row.status, needs, priority: row.priority ?? null,
        repositories: row.repositories ?? [], planningFactors: row.planningFactors ?? null });
      if (completed(row)) continue;
    }
    const required = needs.concat(additions.get(code) ?? []);
    walk.push({ code: label(id), deps: required.map(label) });
    for (const prerequisite of required) queue.push(prerequisite);
  }
  cycleFaults(walk, (_, reason) => reject(reason));
  return scope;
}

// Every change is keyed by qualified identity, so order alone never makes
// work look removed and reintroduced. Include both inputs for direct review.
export function compareProposals(before, after) {
  const changes = [];
  const facts = (kind, row) => {
    if (kind !== 'source') return row;
    const { sourceRevision: _revision, ...work } = row;
    return work;
  };
  const add = (kind, a, b) => changes.push({ kind, before: a ?? null, after: b ?? null,
    change: a === undefined ? 'added' : b === undefined ? 'removed' : hash(facts(kind, a)) === hash(facts(kind, b)) ? 'unchanged' : 'changed' });
  const rows = (kind, left, right, identify) => {
    const index = values => new Map(values.map(value => [identify(value), value]));
    const a = index(left), b = index(right);
    for (const id of new Set([...a.keys(), ...b.keys()])) add(kind, a.get(id), b.get(id));
  };
  for (const kind of ['name', 'brief', 'target', 'workers', 'machine', 'alternatives'])
    add(kind, before.content[kind], after.content[kind]);
  rows('item', before.content.items, after.content.items, row => key(row.id));
  rows('output', before.content.outputs, after.content.outputs, row => JSON.stringify([key(row.producer), key(row.consumer), row.name]));
  rows('suggestion', before.suggestions ?? [], after.suggestions ?? [], row => suggestionPair(row.edge));
  rows('source', before.scope, after.scope, row => key(row.id));
  return { against: before.revision, source: before.source, changes };
}
