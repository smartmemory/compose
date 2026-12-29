import { declaredPrerequisites } from '../roadmap-prerequisite.js';

// Import keeps all claims. Live views use just the non-disputed prerequisites.
// Never promote an exported HTML line, a reverse inference or a related-item link.
export function projectRoadmap(data) {
  const rows = [...data.features, ...data.references];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const features = data.features.map((row) => {
    const review = [],
      depends_on = [];
    const proposed = new Set(row.alternative);
    const fromGraph = row.dependencySource === 'graph';
    for (const id of row.depends_on) {
      const target = byId.get(id);
      if (fromGraph) review.push({ id, reason: 'graph-only' });
      else if (row.ambiguous || target?.ambiguous) review.push({ id, reason: 'duplicate' });
      else if (row.invalidRecord || target?.invalidRecord) review.push({ id, reason: 'invalid-record' });
      else if (row.alternative && !proposed.has(id)) review.push({ id, reason: 'roadmap-only' });
      else if (['SUPERSEDED', 'KILLED'].includes(target?.status)) review.push({ id, reason: 'retired' });
      else depends_on.push(id);
      proposed.delete(id);
    }
    for (const id of proposed) review.push({ id, reason: 'record-only' });
    for (const id of new Set(row.graphDifference)) if (!proposed.has(id)) review.push({ id, reason: 'graph-only' });
    const { alternative, graphDifference, ...item } = row;
    if (fromGraph) delete item.dependencySource;
    return { ...item, depends_on, prerequisites: declaredPrerequisites(row), ...(review.length ? { review } : {}) };
  });
  return { ...data, features };
}

// Export exactly this cut, without rendering again, reading the disk or exposing document contents.
export function exportRelationships(data) {
  const rows = [...data.features, ...data.references];
  const ids = new Set(rows.map((f) => f.id));
  const dependencies = [],
    unresolved = [],
    review = [];
  for (const row of rows) {
    for (const from of row.depends_on) (ids.has(from) ? dependencies : unresolved).push({ from, to: row.id });
    for (const { id, reason } of row.review ?? []) review.push({ from: id, to: row.id, reason });
  }
  return {
    workspace: data.workspace,
    edgeDirection: 'prerequisite-to-dependent',
    portfolio: data.portfolio,
    execution: data.execution,
    suggestions: rows.flatMap((row) => (row.suggestions ?? []).map((from) => ({ from, to: row.id }))),
    build_requirements: rows.flatMap((row) =>
      (row.build_requirements ?? []).map((requirement) => ({ item: row.id, ...requirement })),
    ),
    project: data.project,
    revision: data.revision,
    at: data.at,
    groups: [
      ...data.blocks.map(({ id, title }) => ({ id, title })),
      ...(data.references.length ? [{ id: '@archive', title: 'Archived prerequisites' }] : []),
    ],
    items: rows.map(
      ({ id, title, status, parent, archived, itemParent, itemLevel, aliases, product, project, code }) => ({
        id,
        title,
        status,
        parent,
        archived,
        itemParent,
        itemLevel,
        aliases,
        product,
        project,
        code,
      }),
    ),
    dependencies,
    unresolved,
    review,
  };
}
