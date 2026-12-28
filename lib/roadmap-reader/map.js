// One map projection for Records, the CLI and MCP. Preserve old links on a
// transferred roadmap and use qualified IDs in multi-project portfolios.
import { buildMap } from '../roadmap-map.js';

export function projectMap(data) {
  const idByFeature = new Map(),
    keys = new Set();
  const identify = (row) => {
    const id = data.enrollment ? (row.legacyId ?? row.code) : row.id;
    if (!id || keys.has(id)) throw Error('Ambiguous legacy map identity');
    keys.add(id);
    idByFeature.set(row.id, id);
    return { ...row, id, canonicalId: row.id };
  };
  const features = data.features.map(identify);
  const archived = data.references.map(identify);
  const tasks = data.tasks.map((task) => ({ ...task, parent: idByFeature.get(task.parent) ?? task.parent }));
  const blocks = data.blocks.map((row) => ({ parent: null, status: null, ...row }));
  const localEvidenceUnavailable = !!data.importSummary?.localEvidenceUnavailable;
  const taskEvidenceUnavailable =
    localEvidenceUnavailable || (!data.enrollment && !data.roadmapRevision && !tasks.length);
  const map = buildMap([...blocks, ...features, ...tasks], {
    not_parsed: data.skipped,
    taskEvidenceUnavailable,
    projected: true,
  });
  const unmatched = tasks
    .filter((t) => !map.featureById.has(t.parent))
    .map((t) => ({ id: t.id, parent: t.parent, reason: 'Missing current feature' }));
  const scope = {
    workspace: data.workspace,
    project: data.project,
    cut: data.cut,
    revision: data.revision,
    at: data.at,
    blocks: data.blocks.length,
    features: features.length,
    localEvidenceUnavailable,
    taskEvidenceUnavailable,
    source: data.importSummary?.source,
    tasks: taskEvidenceUnavailable ? null : tasks.length,
    archived: data.references.length,
    excluded: data.skipped.length,
    unmatchedTasks: unmatched.length,
    sourceChanged: data.importSummary?.sourceChanged === true,
  };
  return {
    path: null,
    unmatched,
    scope,
    // Archived prerequisites stay reachable without counting as current work.
    archive: buildMap([
      { level: 'block', parent: null, status: null, id: '@archive', title: 'Archived prerequisites' },
      ...archived,
    ]),
    map,
  };
}
