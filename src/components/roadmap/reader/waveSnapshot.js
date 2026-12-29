// Join a G1 graph to the source rows from the same reading. Only the server
// validates decisions. No simulation result can feed a start or change the reader.
import { identityKey, planIdentity, workKey } from '../../../../lib/roadmap-reader/plan-projection.js';
import { isOpen } from './schedule.js';
import { catalog } from './model.js';
import { matchesScope } from './parallel.js';
import { waveScope } from './navigation.js';

const changed = () => { throw Error('The planning source changed. Reload the roadmap before comparing.'); };

// Keep the local display IDs for navigation. Other owners supply prerequisites only.
export function waveSnapshot(ctx, graph, family) {
  const { data, route } = ctx;
  if (!graph) return { ...ctx, problems: [], revision: data.revision };
  const sources = new Map();
  const add = (owner, row, revision) => {
    const key = identityKey(planIdentity(owner, row.id, row.project));
    const local = owner === data.workspace;
    if (sources.has(key)) changed();
    sources.set(key, { revision, row: local ? row : {
      ...row, id: workKey(owner, row.id), product: workKey(owner, row.product ?? row.project ?? owner),
      invalidRecord: row.uncertain,
    } });
  };
  for (const row of ctx.index.byId.values()) add(data.workspace, row, data.sourceRevision);
  for (const owner of family?.workspaces ?? []) {
    if (owner.id === data.workspace || owner.unavailable) continue;
    for (const row of [...owner.rows, ...(owner.references ?? [])]) add(owner.id, row, owner.sourceRevision);
  }
  const { rows, problems } = rowsFromGraph(graph, sources);
  const index = catalog(rows);
  const scope = waveScope(route, data);
  const targets = scope instanceof Set ? scope : new Set(data.features
    .filter(row => matchesScope(row, scope) && (!route.project || (row.project ?? data.project) === route.project))
    .filter(row => index.byId.has(row.id) && isOpen(row))
    .map(row => row.id));
  return { ...ctx, data: { ...data, features: rows }, index, targets, problems, revision: graph.revision };
}

// Source problems and unresolved endpoints stay attached to the affected branch.
function rowsFromGraph(graph, sources) {
  const records = new Map();
  for (const record of graph.records) {
    const key = identityKey(record.id);
    const source = sources.get(key);
    if (!source || source.revision !== record.sourceRevision || records.has(key)) changed();
    records.set(key, { ...source.row, depends_on: [] });
  }
  for (const edge of graph.edges) {
    if (edge.disposition !== 'accepted' || edge.strength !== 'hard') continue;
    const row = records.get(identityKey(edge.consumer));
    const prerequisite = records.get(identityKey(edge.prerequisite));
    if (!row || !prerequisite) changed();
    row.depends_on.push(prerequisite.id);
  }
  for (const problem of graph.problems) {
    const row = records.get(identityKey(problem.path[0]));
    if (row) row.invalidRecord = true;
  }
  return { rows: [...records.values()], problems: graph.problems };
}
