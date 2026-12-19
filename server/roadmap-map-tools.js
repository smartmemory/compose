// An explicit file is an offline inspection. Otherwise bind to one workspace
// before reading anything. Never reconstruct a transferred roadmap from prose.
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { loadMap, mapLevel, printBlocks, TEST_RECORDS_FILE } from '../lib/roadmap-map.js';
import { projectMap } from '../lib/roadmap-reader/map.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { projectRoadmap } from '../lib/roadmap-reader/relationships.js';
import { liveRecordsConfig } from '../lib/roadmap-live-records.js';
import { resolveFeaturesPath } from '../lib/project-paths.js';
import { resolveRecordsPath, NoRoadmapError } from './roadmap-map-routes.js';

export function readToolMap(root, { records, block, feature, flag, limit, offset = 0, revision } = {}) {
  if (limit != null && (!Number.isSafeInteger(limit) || limit < 0)) throw Error('Expected a non-negative map limit');
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error('Expected a non-negative map offset');
  const portfolio = !records && lstatSync(join(root, '.compose/roadmap-portfolio.json'), { throwIfNoEntry: false });
  let map,
    scope,
    file = records;
  if (!file && !portfolio && !liveRecordsConfig(root)) {
    try {
      file = resolveRecordsPath(root, { testFallback: false });
    } catch (error) {
      if (!(error instanceof NoRoadmapError)) throw error;
    }
  }
  if (file) {
    map = loadMap(file);
  } else {
    const { data, path } = capture(root);
    if (portfolio && !data.portfolio) throw Error('Roadmap changed. Reload the workspace.');
    const read = projectMap(projectRoadmap(data));
    scope = read.scope;
    map = block === '@archive' ? read.archive : read.map;
    scope.source ??= path ?? (portfolio ? '.compose/roadmap-portfolio.json' : resolveFeaturesPath(root));
    file = null;
  }
  if (revision !== undefined && (!scope || revision !== scope.revision)) {
    throw Error('Roadmap revision changed or unavailable. Restart at the first page.');
  }
  const level = mapLevel(map, { block, feature, flag });
  const children = level.children.slice(offset, limit == null ? undefined : offset + limit);
  const end = offset + children.length;
  const out = {
    records_file: file,
    test_roadmap: file === TEST_RECORDS_FILE,
    ...(scope && { scope }),
    ...level,
    total: scope?.taskEvidenceUnavailable && level.level === 'task' ? null : level.total,
    children,
    offset,
    truncated: children.length < level.total,
    next_offset: children.length && end < level.total ? end : null,
  };
  if (block == null && feature == null) out.print = printBlocks(map);
  return out;
}
