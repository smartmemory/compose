// Inventory only. Emit private JSON to stdout, never write source records or inferred links.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { pathToFileURL } from 'node:url';

const { code, status } = JSON.parse(
  readFileSync(new URL('../contracts/feature-json.schema.json', import.meta.url)),
).properties;
const validId = new RegExp(code.pattern);
const closed = new Set(['COMPLETE', 'KILLED', 'SUPERSEDED']);

export function migrationAudit(data) {
  const { project, revision, features, references, extra, skipped, graph } = data;
  const ids = new Set([...features, ...references].map((f) => f.id));
  const missing = { current: [], parked: [], historical: [] };
  const conflicts = [],
    unresolved = [],
    graphOnly = [],
    statusReview = [];
  let matching = 0;
  for (const f of features) {
    const { id, status: state, source } = f;
    if (!f.files['feature.json']) {
      const bucket = closed.has(state) ? 'historical' : state === 'PARKED' ? 'parked' : 'current';
      missing[bucket].push({
        id,
        state,
        source,
        idCompatible: validId.test(id),
        statusCompatible: status.enum.includes(state),
        duplicate: !!f.ambiguous,
      });
    } else if (f.statusNote || f.invalidRecord) statusReview.push({ id, source, note: f.statusNote });
    else matching++;
    if (f.ambiguous || f.alternative || f.graphDifference)
      conflicts.push({
        id,
        source,
        duplicate: !!f.ambiguous,
        shown: f.depends_on,
        record: f.alternative,
        graphExtras: f.graphDifference,
      });
    for (const prerequisite of f.depends_on) {
      if (!ids.has(prerequisite)) unresolved.push({ id, prerequisite, source });
      if (f.dependencySource === 'graph') graphOnly.push({ id, prerequisite });
    }
  }
  return {
    project,
    revision,
    total: features.length,
    matching,
    missing,
    statusReview,
    conflicts,
    unresolved,
    graphOnly,
    graphOutsideScope: graph?.unmatched,
    archivedPrerequisites: references.length,
    extra,
    skipped,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw new Error('Usage: node scripts/roadmap-migration-audit.mjs PROJECT_ROOT');
  console.log(JSON.stringify(migrationAudit(capture(resolve(process.argv[2])).data), null, 2));
}
