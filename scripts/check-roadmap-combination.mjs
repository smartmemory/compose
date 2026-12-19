// Compare independent owners before introducing parent classifications or cross-owner links.
// Report counts only. Do not publish membership or modify a source.
import { realpathSync } from 'node:fs';
import { deriveId } from '../lib/discover-workspaces.js';
import { membershipOf } from '../lib/roadmap-reader/membership.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { projectRoadmap } from '../lib/roadmap-reader/relationships.js';
import { composedRoadmaps } from '../lib/roadmap-reader/composition.js';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { ordering } from '../src/components/roadmap/reader/schedule.js';
import { combinedIndex, workKey } from '../src/components/roadmap/reader/shortlist.js';

const ids = new Set();
const nodes = process.argv.slice(2).map(path => {
  const root = realpathSync(path);
  const { id } = deriveId({ root });
  if (membershipOf(root)) throw Error('Supply independent workspaces only. Parent found at ' + id);
  if (ids.has(id)) throw Error('Repeated workspace identity ' + id);
  ids.add(id);
  return { root, id };
});
if (!nodes.length) throw Error('Usage: node scripts/check-roadmap-combination.mjs <workspace> ...');
const family = composedRoadmaps(nodes);
const index = combinedIndex(family);
const all = ordering(index);
const block = new Set(all.blocked.map(r => r.id));
const review = new Set(all.check.map(r => r.id));
for (const { root, id } of nodes) {
  const owner = family.workspaces.find(w => w.id === id);
  if (owner.unavailable) {
    console.error(id, owner.unavailableReason);
    process.exitCode = 1;
    continue;
  }
  const data = projectRoadmap(capture(root, { readOnly: true }).data);
  if (owner.revision !== data.revision) {
    console.error(id, 'Source changed during comparison. Check this owner again.');
    process.exitCode = 1;
    continue;
  }
  const local = ordering(catalog([...data.features, ...data.references]));
  const blocked = new Set(local.blocked.map(r => r.id));
  const checks = new Set(local.check.map(r => r.id));
  const differences = data.features.filter(row => {
    const key = workKey(id, row.id);
    return !index.byId.has(key) || local.levels.get(row.id) !== all.levels.get(key) ||
      blocked.has(row.id) !== block.has(key) || checks.has(row.id) !== review.has(key);
  });
  console.log(id, { levels: local.levels.size, blocked: blocked.size, review: checks.size, differences: differences.length });
  if (differences.length) process.exitCode = 1;
}
