import { statusWord } from '../../../lib/statusWord.js';

export { statusWord };

// The graph, inspector and rows all read the same edges. Ordering is structural, never a time estimate.
export const stamp = (ts) => new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
/** The status that counts: of a copy that is out of date here, the one its own project gives (UNCONFIRMED: it gave none). */
export const statusOf = (row) => row.ownerSays?.status ?? row.status;
/** The word of the status for a person: a planned record whose build failed or was turned down says so (lib/shown-status.js). */
export const shownOf = (row) => row.shown ?? row.status;
export const saidOf = (row) => row.ownerSays?.status ?? shownOf(row);
export const done = (row) => ['COMPLETE', 'DONE', 'LANDED', 'SHIPPED'].includes(statusOf(row));
export const inactive = (row) => ['SUPERSEDED', 'KILLED', 'PARKED'].includes(statusOf(row));
/** A copy of another project's item which that project did not confirm in this reading. It never counts as done. */
export const unconfirmed = (row) => row.ownerSays?.status === 'UNCONFIRMED';
export const disputed = (row) =>
  unconfirmed(row) || row.ambiguous || row.invalidRecord || row.review?.length || row.alternative || row.graphDifference;
export const label = (token) =>
  String(token || 'Unknown')
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/^./, (c) => c.toUpperCase());

/** A copy of another project's item, out of date here: what that project says itself. Empty when they agree. */
export const ownerSays = (row) => !row.ownerSays ? ''
  : unconfirmed(row) ? 'not confirmed by ' + row.ownerSays.workspace
    : row.ownerSays.workspace + ' says ' + statusWord(row.ownerSays.status);

/** Why an open item has no place in the order. A copy that nobody confirmed is named, also behind other open work. */
export function reviewReason(index, row) {
  const seen = new Set([row.id]);
  for (const id of seen) {
    const at = index.byId.get(id);
    if (!at) continue;
    if (unconfirmed(at)) return (at === row ? 'Status ' : 'Waits for ' + id + ', ') + ownerSays(at);
    if (!done(at)) for (const dep of at.depends_on) seen.add(dep);
  }
  return 'Needs review';
}

export function graphStatus(row) {
  if (row.uncertain) return 'Check source';
  if (row.release === true) return 'Release hold';
  if (row.archived) return 'Archived · ' + statusWord(shownOf(row));
  return [statusWord(shownOf(row)), ownerSays(row)].filter(Boolean).join(' · ');
}

export function catalog(features) {
  const byId = new Map(features.map((row) => [row.id, row]));
  const next = new Map(features.map((row) => [row.id, []]));
  const unresolved = [];
  const children = new Map();
  for (const row of features) {
    if (row.itemParent) {
      if (!children.has(row.itemParent)) children.set(row.itemParent, []);
      children.get(row.itemParent).push(row.id);
    }
    for (const id of row.depends_on) {
      if (next.has(id)) next.get(id).push(row.id);
      else unresolved.push([row.id, id]);
    }
  }
  const aliases = new Map(),
    ambiguous = new Set();
  for (const row of features) {
    const names = new Set(row.aliases ?? []);
    if (row.project && row.code) {
      names.add(row.code);
      const prefix = row.project + ':';
      for (const name of row.aliases ?? []) if (name.startsWith(prefix)) names.add(name.slice(prefix.length));
    }
    for (const alias of names) {
      if (byId.has(alias) || ambiguous.has(alias)) continue;
      if (aliases.has(alias) && aliases.get(alias).id !== row.id) {
        ambiguous.add(alias);
        aliases.delete(alias);
      } else aliases.set(alias, row);
    }
  }
  return { byId, next, children, unresolved, ambiguous, resolve: (id) => byId.get(id) ?? aliases.get(id) };
}

// Walk iteratively so a large or cyclic plan cannot overflow the stack.
function collect(index, target) {
  const ids = new Set(),
    missing = new Set(),
    pending = [target];
  while (pending.length) {
    const id = pending.pop();
    if (ids.has(id)) continue;
    const row = index.byId.get(id);
    if (!row) {
      missing.add(id);
      continue;
    }
    ids.add(id);
    pending.push(...row.depends_on);
  }
  return { ids, missing: [...missing] };
}

function order({ byId, next }, ids) {
  const pending = new Map(), ordered = [];
  let joins = 0;
  for (const id of ids) {
    const degree = byId.get(id).depends_on.filter((dep) => ids.has(dep)).length;
    pending.set(id, degree);
    if (degree === 0) ordered.push(id);
    if (degree > 1) joins++;
  }
  for (const id of ordered) {
    for (const child of next.get(id)) {
      if (!ids.has(child)) continue;
      pending.set(child, pending.get(child) - 1);
      if (pending.get(child) === 0) ordered.push(child);
    }
  }
  return { ordered, joins };
}

// Retain the complete topology and its warnings, including historical edges.
export function dependencyPlan(index, target) {
  const { ids, missing } = collect(index, target);
  const { byId } = index;
  const { ordered, joins } = order(index, ids);
  const distance = new Map();
  for (const id of ordered) {
    const row = byId.get(id);
    const longest = Math.max(0, ...row.depends_on.map((dep) => distance.get(dep) ?? 0));
    distance.set(id, done(row) ? 0 : longest + 1);
  }
  const cycle = ordered.length !== ids.size;
  const conflicts = [...ids].filter(
    (id) =>
      unconfirmed(byId.get(id)) ||
      byId.get(id).review?.length || byId.get(id).alternative || byId.get(id).graphDifference || byId.get(id).ambiguous,
  );
  // Preserve historical edges for inspection. Only live inputs can hold the remaining work.
  const unavailable = [];
  const pending = new Set([target]);
  for (const id of pending) {
    const row = byId.get(id);
    if (!row) continue;
    if (inactive(row) || row.invalidRecord) unavailable.push(id);
    if (!done(row)) for (const parent of row.depends_on) pending.add(parent);
  }
  const steps = cycle || missing.length || conflicts.length || unavailable.length ? null : distance.get(target);
  const trace = remaining(byId, target, distance, steps);
  const effort = remainingEffort(index, target, new Set(conflicts));
  return { effort, ids: cycle ? [...ids] : ordered, missing, cycle, joins, steps, conflicts, unavailable, ...trace };
}

// Parallel branches contribute their maximum, not their sum. Stop at completed
// work. A total estimate, seat reading or past job duration cannot fill a gap.
function remainingEffort(index, target, conflicts) {
  const { byId } = index;
  const unknown = [];
  const unavailable = { minutes: null, unknown };
  const seen = new Set([target]), active = new Set();
  for (const id of seen) {
    const row = byId.get(id);
    if (!row || conflicts.has(id)) return unavailable;
    if (row.invalidRecord || inactive(row)) unknown.push(id);
    else if (!done(row) && !Number.isSafeInteger(row.planningFactors?.remainingMinutes)) unknown.push(id);
    if (done(row)) continue;
    active.add(id);
    for (const parent of row.depends_on) seen.add(parent);
  }
  if (unknown.length) return unavailable;
  const { ordered } = order(index, active);
  if (ordered.length !== active.size) return unavailable;
  const distance = new Map();
  for (const id of ordered) {
    const row = byId.get(id);
    const start = row.depends_on.reduce((max, dep) => Math.max(max, distance.get(dep) ?? 0), 0);
    distance.set(id, start + row.planningFactors.remainingMinutes);
  }
  return {
    minutes: distance.get(target) ?? 0,
    unknown,
    ...remaining(byId, target, distance, active.size, (row) => row.planningFactors.remainingMinutes),
  };
}

// Trace all tied chains without enumerating every possible path.
function remaining(byId, target, distance, steps, weight = () => 1) {
  const longest = new Set(),
    edges = new Set(),
    stack = steps ? [target] : [];
  let tied = false;
  while (stack.length) {
    const id = stack.pop();
    if (longest.has(id)) continue;
    longest.add(id);
    const row = byId.get(id);
    const required = distance.get(id) - weight(row);
    const parents = row.depends_on.filter((dep) => distance.get(dep) === required && !done(byId.get(dep)));
    if (parents.length > 1) tied = true;
    for (const dep of parents) {
      stack.push(dep);
      edges.add(dep + '>' + id);
    }
  }
  return { longest, edges, tied };
}

export function match(row, query) {
  return [row.id, row.title, ...(row.aliases ?? [])].join(' ').toLowerCase().includes(query.trim().toLowerCase());
}
