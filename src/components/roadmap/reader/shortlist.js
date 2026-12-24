import { catalog, done, statusOf } from './model.js';
import { parallelPlan, traceLanes } from './parallel.js';
import { isOpen } from './schedule.js';
import { packWaves } from './waves.js';

// Keep the original in the record and the search index. The compact list only needs the label.
export function summaryTitle(title) {
  return String(title ?? '')
    .replace(/\[([^\]\n]+)\]\([^()\n]+\)/g, '$1')
    .replace(/\*\*([^*\n]+)\*\*|`([^`\n]+)`/g, '$1$2');
}

// Workspace IDs cannot contain a slash. Keep any project qualifier in the local ID.
export const workKey = (workspace, id) => workspace + ' / ' + id;

/** The child link that stands for `name`: written that way, or its id in the child's or in the parent's own roadmap. */
export const childLink = (owner, name) =>
  owner.links.find((l) => l.code === name) ?? owner.links.find((l) => l.id === name || l.copy === name);

export function combinedIndex(family) {
  const rows = [];
  for (const owner of family.workspaces) {
    if (owner.unavailable) continue;
    for (const row of [...owner.rows, ...(owner.references ?? [])]) {
      const release = isOpen(row) && row.planningFactors?.release === 'hold';
      const dependencies = row.depends_on.map(code => {
        const link = childLink(owner, code);
        return link ? workKey(link.workspace, link.id ?? link.code) : workKey(owner.id, code);
      });
      rows.push({
        ...row,
        id: workKey(owner.id, row.id),
        localId: row.id,
        title: summaryTitle(row.title),
        workspace: owner.id,
        // Relative paths in independent products cannot be matched on filename alone.
        product: workKey(owner.id, row.product ?? row.project ?? ''),
        depends_on: [...new Set(dependencies)],
        invalidRecord: row.uncertain,
        status: release ? 'BLOCKED' : row.status,
        release,
      });
    }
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
    if (row.release) return key + ' has a release hold';
    if (!isOpen(row) || statusOf(row) === 'BLOCKED') return key + ' is ' + statusOf(row).toLowerCase();
    for (const dep of row.depends_on) queue.add(dep);
  }
  return 'Dependency cycle in the unfinished work';
}

export function shortlistPlan(index, picks, width) {
  const scope = new Set(picks);
  const plan = parallelPlan(index, '', '', '', scope);
  const path = traceLanes(plan);
  const holds = new Map();
  for (const id of scope) {
    const row = index.byId.get(id);
    if (!row) holds.set(id, 'Owner or record unavailable');
    else if (row.uncertain) holds.set(id, 'Source needs review');
    else if (!isOpen(row)) holds.set(id, 'Already ' + statusOf(row).toLowerCase());
    else if (plan.held.has(id) || !plan.level.has(id)) holds.set(id, explain(index, id));
  }
  const waves = packWaves(path, width, row => ({
    row, entries: [], reasons: [], constraints: [],
  }));
  return { plan, path, waves, holds };
}
