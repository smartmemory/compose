// One binding pass for the combined map, selection, waves and portable G1 evidence.
// Workspace IDs cannot contain a slash. Keep the project qualifier in the local ID.
import { cycleFaults } from '../build-dag.js';
import { childLinks } from './child-links.js';

export const completed = row => ['COMPLETE', 'DONE', 'LANDED', 'SHIPPED'].includes(row.status);
export const workKey = (workspace, id) => workspace + ' / ' + id;

export function* planRows(family) {
  for (const owner of family.workspaces) {
    if (owner.unavailable) continue;
    const links = childLinks(owner);
    for (const row of [...owner.rows, ...(owner.references ?? [])]) {
      const dependencies = new Map();
      for (const code of row.depends_on) {
        const link = links.get(code);
        const workspace = link?.workspace ?? owner.id;
        const id = link?.id ?? code;
        dependencies.set(workKey(workspace, id), { workspace, id, code, ambiguous: link?.ambiguous });
      }
      yield { owner, row, key: workKey(owner.id, row.id), dependencies };
    }
  }
}

export function planIdentity(workspace, id, project) {
  const colon = id.indexOf(':');
  return { workspace, project: project ?? (colon < 0 ? workspace : id.slice(0, colon)), work: id.slice(colon + 1) };
}

export const identityKey = ({ workspace, project, work }) => JSON.stringify([workspace, project, work]);

// Completed records preserve evidence and end the live walk. Run the same check
// after reviewing proposed edges so advisory back edges never block a branch.
export function checkCycles(rows, plan) {
  const nodes = new Map();
  for (const { owner, row } of rows) {
    if (completed(row)) continue;
    const id = planIdentity(owner.id, row.id, row.project);
    nodes.set(identityKey(id), { id, code: owner.id + ' / ' + row.id, deps: [] });
  }
  for (const edge of plan.edges) {
    if (edge.disposition !== 'accepted' || edge.strength !== 'hard') continue;
    const target = nodes.get(identityKey(edge.prerequisite));
    if (target) nodes.get(identityKey(edge.consumer))?.deps.push(target.code);
  }
  const ids = new Map([...nodes.values()].map(node => [node.code, node.id]));
  plan.problems = plan.problems.filter(problem => problem.kind !== 'cycle');
  cycleFaults([...nodes.values()], (path, reason) => {
    plan.problems.push({ kind: 'cycle', path: path.map(code => ids.get(code)), reason });
  });
}

// Export only agreed hard prerequisites with known endpoints. Other declarations
// remain inspectable on the source row. A snapshot carries no approval or start authority.
export function declaredPlan(family, reviewed) {
  const { revision } = family;
  const unavailable = new Set(family.workspaces.filter(owner => owner.unavailable).map(owner => owner.id));
  const records = [], edges = [], problems = [];
  const byKey = new Map();
  const problem = (kind, path, reason) => problems.push({ kind, path, reason });
  for (const item of planRows(family)) {
    const { owner, row, key } = item;
    const id = planIdentity(owner.id, row.id, row.project);
    const sourceRevision = owner.sourceRevision ?? owner.revision;
    if (byKey.has(key) || row.ambiguous) {
      problem('duplicate', [id], 'More than one record matches ' + key);
      if (byKey.has(key)) continue;
    }
    byKey.set(key, { ...item, id });
    records.push({ id, product: row.product ?? id.project, sourceRevision });
    if (row.uncertain) problem('invalid', [id], row.note || 'Check the source for ' + key);
  }
  if (reviewed && reviewed.revision !== revision)
    problem('stale', [reviewed.id], 'The combined source changed. Review this selection again.');
  for (const { key, id: consumer, row, dependencies } of byKey.values()) {
    for (const [name, dep] of dependencies) {
      if (dep.ambiguous) {
        problem('ambiguous', [consumer], 'More than one project matches ' + dep.code);
        continue;
      }
      const target = byKey.get(name);
      if (!target) {
        const path = [consumer, planIdentity(dep.workspace, dep.id)];
        problem(unavailable.has(dep.workspace) ? 'unavailable' : 'missing', path, 'Check the owning roadmap for ' + name);
        continue;
      }
      edges.push({ consumer, prerequisite: target.id, origin: 'declared', strength: 'hard', disposition: 'accepted',
        evidence: row.source + ' · ' + key, reason: 'Declared prerequisite ' + dep.code });
    }
  }
  const plan = { version: 1, revision, policy: 'declared', records, edges, problems };
  checkCycles(byKey.values(), plan);
  return plan;
}

// Compare membership before scheduling. Include completed inputs once and leave
// missing identities in the set, even when their records cannot be read.
export function planSelection(targets, prerequisites, finished) {
  const selected = new Set(targets);
  for (const id of selected) {
    if (finished(id)) continue;
    for (const prerequisite of prerequisites(id) ?? []) selected.add(prerequisite);
  }
  return selected;
}
