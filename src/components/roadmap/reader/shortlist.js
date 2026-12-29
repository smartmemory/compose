import { catalog, done, statusOf } from './model.js';
import { parallelPlan, traceLanes } from './parallel.js';
import { isOpen } from './schedule.js';
import { cycleFaults } from '../../../../lib/build-dag.js';
import { planRows, workKey } from '../../../../lib/roadmap-reader/plan-projection.js';
import { childLinks } from '../../../../lib/roadmap-reader/child-links.js';
import { conflictKeys } from '../../../../lib/roadmap-dispatch.js';
import { packWaves, waveCandidates } from './waves.js';

// Keep the original in the record and the search index. The compact list only needs the label.
export function summaryTitle(title) {
  return String(title ?? '')
    .replace(/\[([^\]\n]+)\]\([^()\n]+\)/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*|`([^`\n]+)`/g, '$1$2');
}

export { workKey };

/** The child link that stands for `name`: written that way, or its id in the child's or in the parent's own roadmap. */
export const childLink = (owner, name) => childLinks(owner).get(name);

export function combinedIndex(family) {
  const rows = [];
  for (const { owner, row, key, dependencies } of planRows(family)) {
    const ambiguous = [...dependencies.values()].filter(dep => dep.ambiguous).map(dep => dep.code);
    rows.push({
      ...row,
      id: key,
      localId: row.id,
      sourceRevision: owner.sourceRevision ?? owner.revision,
      ...(ambiguous.length && { ambiguousLinks: ambiguous }),
      title: summaryTitle(row.title),
      workspace: owner.id,
      // Relative paths in independent products cannot be matched on filename alone.
      product: workKey(owner.id, row.product ?? row.project ?? ''),
      depends_on: [...dependencies.keys()],
      invalidRecord: row.uncertain,
      release: isOpen(row) && row.planningFactors?.release === 'hold',
    });
  }
  return catalog(rows);
}

// Follow the same unfinished edges as the scheduler. A completed step ends a walk.
function explain(index, id) {
  const queue = new Set([id]);
  for (const key of queue) {
    const row = index.byId.get(key);
    if (!row) return key + ' is missing from the owning roadmap';
    if (row.uncertain) return key + ' needs a source check';
    if (done(row)) continue;
    if (row.ambiguousLinks) return 'Ambiguous prerequisite ' + row.ambiguousLinks.join(', ') + ' in ' + key;
    if (row.release) return key + ' has a release hold';
    if (!isOpen(row) || statusOf(row) === 'BLOCKED') return key + ' is ' + statusOf(row).toLowerCase();
    for (const dep of row.depends_on) queue.add(dep);
  }
  const unfinished = [...queue].map(key => index.byId.get(key)).filter(isOpen);
  const cycles = cycleFaults(unfinished.map(row => ({ code: row.id, deps: row.depends_on })));
  return cycles.values().next().value ?? 'Dependency cycle in the unfinished work';
}

export function shortlistPlan(index, picks, width) {
  const scope = new Set(picks);
  const plan = parallelPlan(index, '', '', '', scope);
  const path = traceLanes(plan);
  const { holds: releaseHolds, open } = waveCandidates(path);
  const holds = new Map();
  for (const id of scope) {
    const row = index.byId.get(id);
    if (!row) holds.set(id, 'Owner or record unavailable');
    else if (row.uncertain) holds.set(id, 'Source needs review');
    else if (!isOpen(row)) holds.set(id, 'Already ' + statusOf(row).toLowerCase());
    else if (releaseHolds.has(id)) holds.set(id, releaseHolds.get(id).reason);
    else if (plan.held.has(id) || !plan.level.has(id)) holds.set(id, explain(index, id));
  }
  const keys = conflictKeys({ features: open.columns.flat() });
  const waves = packWaves(open, width, row => ({
    row, entries: [], reasons: [], constraints: keys.get(row.id) ?? [],
  }));
  return { plan: { ...plan, releaseHolds }, path, waves, holds };
}
