import { itemFeatureCode } from '../../cockpit/focusedFeature.js';

/** Prerequisites as [needed, waiting] names: in both, only in the roadmap, only in the tracker. */
export function compareLinks(rows, items, connections) {
  const ids = new Set(rows.map(row => row.id)), codes = new Map();
  for (const { id, code = id } of rows) codes.set(code, codes.has(code) ? null : id);
  // A code that two projects use says nothing about which of them the tracker means.
  const names = new Map(items.map(item => {
    const code = itemFeatureCode(item);
    return [item.id, (ids.has(code) ? code : codes.get(code)) || code || item.title || item.id];
  }));
  const key = (from, to) => JSON.stringify([from, to]);
  const tracker = new Set(connections.filter(c => c.type === 'blocks' && names.has(c.fromId) && names.has(c.toId))
    .map(c => key(names.get(c.fromId), names.get(c.toId))));
  const roadmap = new Set(rows.flatMap(row => (row.depends_on ?? []).filter(id => ids.has(id)).map(id => key(id, row.id))));
  const list = keys => [...keys].map(one => JSON.parse(one));
  return {
    both: list(roadmap).filter(([from, to]) => tracker.has(key(from, to))),
    roadmap: list(roadmap).filter(([from, to]) => !tracker.has(key(from, to))),
    tracker: list(tracker).filter(([from, to]) => !roadmap.has(key(from, to))),
  };
}
