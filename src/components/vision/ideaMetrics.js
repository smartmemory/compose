// Each saved record contributes to exactly one current status. Historical
// wording can name a promotion without proving its destination still exists.
const states = new Map([
  ['NEW', 'New'], ['DISCUSSING', 'Discussing'], ['PROMOTED', 'Promoted'],
  ['DEFERRED', 'Deferred'],
]);

export function ideaStatusKey(idea) {
  const token = String(idea.status ?? '').trim().split(/[\s(:]/, 1)[0];
  if (idea.setAside || ['PARKED', 'HOLD'].includes(token)) return 'DEFERRED';
  // An idea somebody already commented on is being discussed, whatever its age.
  if (token === 'NEW' && idea.discussion?.length) return 'DISCUSSING';
  return states.has(token) ? token : 'OTHER';
}

export const statusOptions = [...states, ['OTHER', 'Other']];

export function ideaState(idea) {
  return states.get(ideaStatusKey(idea)) ?? 'Other';
}

export const isDeferred = idea => ideaStatusKey(idea) === 'DEFERRED';

export const needsTriage = idea => (!idea.priority || idea.priority === '—') &&
  !idea.status?.startsWith('PROMOTED') && !idea.promotedTo && !isDeferred(idea);

export function scored(idea) {
  return ['S', 'M', 'L'].includes(idea.effort) && ['low', 'medium', 'high'].includes(idea.impact);
}

export function matrixRows(ideas, group) {
  return group ? ideas.filter(i => (i.clusterHandle ?? '-') === group) : ideas;
}

function breakdown(records, identity, name) {
  const byKey = new Map();
  for (const { idea, state } of records) {
    const key = identity(idea);
    const bucket = byKey.get(key) ?? { key, name: name(idea), total: 0, promoted: 0 };
    bucket.total++;
    if (state === 'Promoted') bucket.promoted++;
    byKey.set(key, bucket);
  }
  return [...byKey.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export function ideaMetrics(ideas, killed = []) {
  const records = [
    ...ideas.map(idea => ({ idea, state: ideaState(idea) })),
    ...killed.map(idea => ({ idea, state: 'Killed' })),
  ];
  const counts = Object.fromEntries([...states.values(), 'Other', 'Killed'].map(s => [s, 0]));
  let withoutLink = 0;
  for (const { idea, state } of records) {
    counts[state]++;
    if (state === 'Promoted' && !idea.promotedTo) withoutLink++;
  }
  const sources = breakdown(records, i => i.source?.trim() || null, i => i.source?.trim() || 'No source');
  const groups = breakdown(records, i => i.clusterHandle ?? i.cluster ?? null, i => i.cluster || 'Ungrouped');
  const names = new Set();
  const repeated = new Set();
  for (const group of groups) {
    if (names.has(group.name)) repeated.add(group.name);
    names.add(group.name);
  }
  for (const group of groups) {
    if (group.key && repeated.has(group.name)) group.name += ' · ' + group.key;
  }
  return { counts, total: records.length, sources, groups, withoutLink };
}

/** Why the ideas cannot be counted: 'failed', 'loading', or null when they were read. A list kept from an earlier reading counts. */
export function ideasUnread({ ideas, known, error, loading }) {
  if (known || ideas.length) return null;
  return error ? 'failed' : loading ? 'loading' : null;
}
