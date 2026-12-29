// Use only checked, saved work. A forecast must survive a later edit or a
// disconnected project without falling back to today's graph or launch queue.
import { catalog } from './model.js';
import { workName } from './proposalApi.js';
import { waveScenario } from './waveScenario.js';

function feature(row, proposed) {
  const { id, needs, title, remainingMinutes, priority, repositories } = row;
  const project = id.workspace + '/' + id.project;
  const planningFactors = proposed ? { version: 1, remainingMinutes } : row.planningFactors;
  return {
    id: workName(id), code: id.work, project, product: id.workspace + '/' + (row.product ?? id.project),
    title, status: proposed ? 'PLANNED' : row.status, proposed, priority, repositories, planningFactors,
    depends_on: needs.map(workName), outputs: [],
  };
}

export function proposalForecast({ content, scope, suggestions = [], revision }) {
  const { items, target, outputs, workers, machine } = content;
  const features = [...scope.map(row => feature(row, false)), ...items.map(row => feature(row, true))];
  const byId = new Map(features.map(row => [row.id, row]));
  const targets = new Set([workName(target), ...items.map(row => workName(row.id))]);
  const missing = () => { throw Error('This revision lacks a unique saved record for each required item.'); };
  if (features.length !== byId.size || !byId.has(workName(target))) missing();
  function requireInput(producer, consumer, output) {
    const source = workName(producer), row = byId.get(workName(consumer));
    if (!row || !byId.has(source)) missing();
    if (!row.depends_on.includes(source)) row.depends_on.push(source);
    if (output) row.outputs.push({ source, name: output.name, check: output.check });
    targets.add(row.id);
  }
  for (const output of outputs) requireInput(output.producer, output.consumer, output);
  for (const { edge, review, binding } of suggestions) {
    if (edge.origin !== 'inferred' || edge.disposition !== 'accepted' || edge.strength !== 'hard') continue;
    if (!review || !binding || !edge.decision) throw Error('This revision lacks the saved dependency review.');
    requireInput(edge.prerequisite, edge.consumer);
  }
  const data = { revision, features };
  const input = { data, index: catalog(features), route: {}, observations: { rows: [] }, targets };
  return waveScenario(input, { workers, machine });
}
