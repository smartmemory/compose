// Restore the active item even when the detail pane stacks below a narrow list.
import { groupSelection } from '../../../../lib/roadmap-group-selection.js';
export function returnToRow() {
  const parent = document.querySelector('.rr');
  const row =
    parent.querySelector('.rr-left [aria-pressed=true], .rr-event[aria-pressed=true]') ||
    parent.querySelector('[data-rm=show-selection]') ||
    (parent.querySelector('.rr-tabs')?.offsetWidth
      ? parent.querySelector('.rr-tabs [aria-current]')
      : parent.querySelector('.rr-mobile-head select'));
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'center' });
}

export function inspect(go, id, extra = {}) {
  go({ item: id, ...extra });
  requestAnimationFrame(() => {
    const panel = document.querySelector('.rr-inspect');
    if (panel) {
      panel.scrollTop = 0;
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'nearest' });
    }
  });
}

// "<project>/<id>" names work of a member project in the history. This roadmap has no such record to select.
const own = (id) => (id?.includes('/') ? '' : id);

// One explicit selection across reader views. The target is independent:
// inspecting a prerequisite must never change the path being examined.
export function readSelection(route, index) {
  const next = { ...route };
  const watched = ['work', 'activity'].includes(route.tab);
  const id = watched ? route.watch || route.item : route.item || (route.tab === 'history' && own(route.feature));
  for (const key of ['target', 'feature', 'center'])
    if (route[key]) next[key] = index.resolve(route[key])?.id ?? route[key];
  // A saved wave goal must never retarget a new namesake through an alias.
  if ((route.tab === 'work' && route.selection === 'target') || (route.tab === 'drafts' && route.proposal === 'new')) next.target = route.target;
  next.item = id ? (index.resolve(id)?.id ?? id) : '';
  if (watched) next.watch = next.item;
  return next;
}

export function changeSelection(route, changes, index, project) {
  const result = { ...changes };
  const tab = changes.tab ?? route.tab;
  if (route.proposal && !('proposal' in changes) && (tab !== 'drafts' || 'draft' in changes))
    Object.assign(result, { proposal: '', proposalRevision: '', against: '' });
  if (route.forecast && 'proposal' in result && !('forecast' in result)) result.forecast = '';
  // A plan review belongs to the target or proposal it was opened for.
  if (['target', 'proposal'].some((key) => key in changes && changes[key] !== route[key]) && !('planOwner' in changes))
    Object.assign(result, { planOwner: '', planVersion: '' });
  // Keep rm_group compatible with old History links without losing the Records scope.
  if (tab === 'history' && route.tab !== 'history') {
    result.recordGroup = route.group || '';
    result.group = changes.group || '';
  } else if (tab !== 'history' && route.tab === 'history') {
    result.group = changes.group ?? route.recordGroup ?? '';
    result.recordGroup = '';
  }
  if (tab !== 'history' && changes.group === '' && changes.status === '' && 'q' in changes)
    result.recordType = changes.recordType ?? '';
  if (changes.tab && !('item' in changes)) result.item = route.item;
  if ('watch' in changes) result.item = changes.watch;
  if (tab === 'history' && 'feature' in changes && !('item' in changes)) result.item = own(changes.feature);
  const id = result.item ?? route.item;
  const row = index.resolve(id);
  if ('item' in result) result.item = row?.id ?? id;
  if (tab === 'work' || tab === 'activity') {
    result.watch = row?.id ?? id;
    if (row && route.project && !('project' in changes)) result.project = row.project ?? project;
  } else if ('item' in result) result.watch = '';
  if (tab === 'history' && changes.tab && !('feature' in changes)) result.feature = id;
  return result;
}

export const focusAddress = (row, lens = 'direct') => ({
  tab: 'network',
  scale: 'features',
  cluster: row.parent,
  center: row.id,
  lens,
  item: row.id,
  target: row.id,
  find: '',
  source: '',
  dest: '',
});

// Only exact, project-qualified IDs from the current snapshot are eligible.
// A malformed or oversized deep link must never widen the plan.
export function pickedIds(value, data) {
  try {
    const ids = JSON.parse(value || '[]');
    if (ids?.groups) return new Set(groupSelection(data, ids).map((r) => r.id));
    if (Array.isArray(ids) && ids.length <= 100 && ids.every((id) => typeof id === 'string' && id)) return new Set(ids);
  } catch {
    // A truncated URL is an empty selection.
  }
  return new Set();
}

export const waveAddress = id => ({
  tab: 'work', mode: 'waves', selection: 'target', target: id, item: '', watch: '', wave: '', simulation: '', machineSlots: '', waveBase: '',
});

export const parallelAddress = (id = '', cluster = '', project = '', cohort = '') => ({
  cohort,
  tab: 'lanes',
  target: id,
  item: id,
  cluster,
  project,
  center: '',
  lens: '',
  stage: '',
  critical: '',
  rows: '',
  find: '',
});

export function ancestors(index, row) {
  const result = [],
    seen = new Set([row?.id]);
  let node = row;
  while (node?.itemParent && !seen.has(node.itemParent)) {
    node = index.byId.get(node.itemParent);
    if (!node) break;
    seen.add(node.id);
    result.unshift(node);
  }
  return result;
}

export function waveScope(route, data) {
  if (route.selection === 'target') return new Set([route.target]);
  if (route.selection === 'shortlist') return route.ownerIds ?? new Set();
  if (route.selection === 'picked') return pickedIds(route.picks, data);
  return route.selection || 'active';
}
