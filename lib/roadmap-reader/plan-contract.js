// The caller supplies a fresh server reading. A draft can add suggestions, never
// replace the declared records, remove a hold or supply an approval as a command.
import { readFileSync } from 'node:fs';
import { compileInternal, fingerprint } from '../work-contracts.js';
import { checkCycles, declaredPlan, identityKey as key, planRows } from './plan-projection.js';

const check = compileInternal(JSON.parse(readFileSync(
  new URL('../../docs/features/COMP-V21-GRAPH/plan-contract.json', import.meta.url), 'utf8')));
const pair = edge => JSON.stringify([key(edge.consumer), key(edge.prerequisite)]);
const byOwner = plan => new Map(plan.records.map(record => [key(record.id), record]));

function immutable(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}

// G2 keeps the result with the attributable decision. Verify against the trusted
// decision store independently of a draft's account of who accepted an edge.
export function reviewBinding(plan, edge, records = byOwner(plan)) {
  const endpoints = [edge.consumer, edge.prerequisite].map(id => records.get(key(id)));
  if (endpoints.some(record => !record)) throw Error('Unknown suggestion endpoint. Check the owning roadmap.');
  return fingerprint({ edge, endpoints });
}

// An exact, inert projection. Existing broken branches retain their own diagnostics.
export function checkedPlan(family, { revision, suggestions = [], decisions } = {}) {
  if (!Array.isArray(suggestions)) throw Error('Expected a list of suggested dependencies.');
  if ((revision !== undefined || suggestions.length) && revision !== family.revision)
    throw Error('The source changed. Review the proposal again.');
  const plan = declaredPlan(family);
  const additions = structuredClone(suggestions);
  check({ ...plan, edges: plan.edges.concat(additions) });
  const records = byOwner(plan);
  if (records.size !== plan.records.length) throw Error('Duplicate qualified work identity.');
  if (!additions.length) return immutable(plan);
  const seen = new Set(plan.edges.map(pair));
  for (const edge of additions) {
    if (edge.origin !== 'inferred') throw Error('Only inferred links can be added for review.');
    if (key(edge.consumer) === key(edge.prerequisite)) throw Error('A suggestion cannot point to itself.');
    if (seen.has(pair(edge))) throw Error('Duplicate dependency. Review the existing link.');
    seen.add(pair(edge));
    const binding = reviewBinding(plan, edge, records);
    if (edge.disposition === 'proposed' ? edge.decision !== undefined : decisions?.get(edge.decision) !== binding)
      throw Error('The decision is missing or does not match the current evidence.');
  }
  additions.sort((a, b) => pair(a).localeCompare(pair(b)));
  plan.edges.push(...additions);
  checkCycles(planRows(family), plan);
  plan.revision = fingerprint([family.revision, additions]);
  return immutable(check(plan));
}
