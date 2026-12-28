import { done } from './model.js';
import { isOpen } from './schedule.js';

// A local schedule cannot prove an external dependency, even if an old local
// pointer happens to have the same code. Keep those paths in the combined view.
function crossesOwners(index, start) {
  const queue = new Set([start]);
  for (const row of queue) {
    if (done(row)) continue;
    for (const id of row.depends_on) {
      const dep = index.byId.get(id);
      if (!dep || dep.workspace !== start.workspace) return true;
      queue.add(dep);
    }
  }
  return false;
}

export function ownerGroups(family, index, picks, holds) {
  const groups = new Map(family.workspaces.map(owner => [owner.id, { owner, ids: [], outside: [] }]));
  for (const id of picks) {
    const row = index.byId.get(id);
    if (!row || holds.has(id)) continue;
    const group = groups.get(row.workspace);
    (crossesOwners(index, row) ? group.outside : group.ids).push(row.localId);
  }
  return [...groups.values()].filter(g => g.ids.length || g.outside.length);
}

const prefix = 'compose.portfolio.review.v1.';
export function saveOwnerPlan({ owner, ids }, family, width, store = sessionStorage) {
  if (owner.portfolioOnly || !owner.revision || !ids.length) throw Error('Owner selection unavailable');
  const batch = crypto.randomUUID();
  const peers = family.comparison ? family.workspaces.slice(1).map(w => w.id).join(',') : '';
  store.setItem(prefix + batch, JSON.stringify({
    owner: owner.id, revision: owner.ownerRevision ?? owner.revision, membership: owner.membershipRevision, ids, source: family.root, peers, fromInitiative: family.fromInitiative || undefined,
  }));
  return { tab: 'work', mode: 'waves', selection: 'shortlist', batch, width: String(width),
    match: '', record: '', kept: '', branch: '', part: '', picks: '', project: '', item: '', watch: '', wave: '', cluster: '', target: '', cohort: '' };
}

export function readOwnerPlan(batch, data, store) {
  const unavailable = { error: 'This private selection is unavailable in this tab. Reopen it from Portfolio.' };
  if (!batch || !/^[a-f0-9-]{36}$/.test(batch)) return unavailable;
  try {
    const record = JSON.parse((store ?? sessionStorage).getItem(prefix + batch));
    if (!record || record.owner !== data.workspace || typeof record.source !== 'string' ||
        !Array.isArray(record.ids) || !record.ids.length) return unavailable;
    const { source, peers, revision, ids, fromInitiative } = record;
    const current = new Map(data.features.map(f => [f.id, f]));
    const invalid = id => {
      const row = current.get(id);
      return !row || row.ownershipHold || !isOpen(row);
    };
    if (!revision || revision !== data.revision || record.membership !== data.membershipRevision || ids.some(invalid))
      return { source, peers, fromInitiative, error: 'The owning roadmap changed. Review the shortlist again before checking readiness.' };
    return { source, peers, fromInitiative, ids: new Set(ids) };
  } catch {
    return unavailable;
  }
}
