// Routing can change without renaming an item. Neither a lane nor a workstream establishes ownership.
export const qualified = (project, code) => project + ':' + code;

function names(rows, kind) {
  const ids = new Map();
  for (const row of rows) {
    if (ids.has(row.id)) throw new Error('Duplicate ' + kind + ': ' + row.id);
    ids.set(row.id, row);
  }
  return ids;
}

// Index only explicit membership. Preserve empty lanes, unassigned items and parallel work.
export function executionIndex(index, execution = {}) {
  const { workstreams = [], lanes = [], assignments = [] } = execution;
  const streams = names(workstreams, 'workstream');
  const routes = names(lanes, 'lane');
  const items = new Map(),
    byLane = new Map(),
    byStream = new Map(),
    byWork = new Map();
  const seen = new Set();
  for (const binding of assignments) {
    const { project, code, lane, workstream, work } = binding;
    const item = qualified(project, code);
    if (!index.projects.has(project) || index.resolve(item)?.code !== code)
      throw new Error('Unknown assignment target: ' + item);
    if (lane && !routes.has(lane)) throw new Error('Unknown lane: ' + lane);
    if (workstream && !streams.has(workstream)) throw new Error('Unknown workstream: ' + workstream);
    const key = JSON.stringify([item, workstream, lane, work]);
    if (seen.has(key)) throw new Error('Duplicate assignment: ' + item);
    seen.add(key);
    for (const [map, id] of [
      [items, item],
      [byLane, lane],
      [byStream, workstream],
      [byWork, work],
    ]) {
      if (!id) continue;
      if (!map.has(id)) map.set(id, []);
      map.get(id).push(binding);
    }
  }
  return {
    workstreams,
    lanes,
    assignments,
    forItem: (id) => items.get(id) ?? [],
    forLane: (id) => byLane.get(id) ?? [],
    forStream: (id) => byStream.get(id) ?? [],
    forWork: (id) => byWork.get(id) ?? [],
  };
}
