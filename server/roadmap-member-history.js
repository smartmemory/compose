// The history of a parent roadmap carries the changes of its member projects (F-17). Each member keeps its own plans, its own
// log and its own pages. Only a project that is open on this server is read, the others are named with the reason.
import { bindRoadmaps } from '../lib/roadmap-reader/composition.js';
import { inGroup, itemsById, localRef, sameShort } from '../lib/roadmap-reader/groups.js';
import { run } from './roadmap-cuts.js';

const AT_ONCE = 4;

async function readMember({ id, root }) {
  if (!root) return { id, reason: 'closed' };
  try {
    const snapshot = await run({ root });
    if (snapshot.data.workspace !== id) throw new Error('Another project answered');
    return { id, root, snapshot };
  } catch (error) {
    console.warn('[roadmap history] WARNING the changes of a member project are left out:', id, error.message);
    return { id, reason: 'unread' };
  }
}

async function readMembers({ root }, resolve) {
  let nodes;
  try {
    nodes = bindRoadmaps(root, resolve);
  } catch (error) {
    console.warn('[roadmap history] WARNING the list of member projects could not be read:', error.message);
    return { parent: true, opened: [], unopened: [], unread: true };
  }
  const found = [], queue = nodes.slice(1).entries();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (const [i, node] of queue) found[i] = await readMember(node);
  }));
  return {
    parent: nodes.length > 0,
    opened: found.filter((m) => m.snapshot),
    unopened: found.filter((m) => !m.snapshot).map(({ id, reason }) => ({ workspace: id, reason })),
  };
}

/** Read once per snapshot of the parent and kept with it, so its pages and plans stay one reading. */
export function membersOf(entry, resolve) {
  return (entry.members ??= readMembers(entry, resolve));
}

/** What the page needs to filter a member's changes without a second request. */
export const describeMember = ({ id, snapshot: { data } }) => ({
  workspace: id,
  project: data.project ?? id,
  blocks: data.blocks.map(({ id: block, title }) => ({ id: block, title })),
  items: [...itemsById(data).values()].map(({ id: item, title, parent, itemParent, itemLevel }) => ({ id: item, title, parent, itemParent, itemLevel })),
});

const FILTERS = ['item', 'since', 'until', 'project', 'initiative'];
export { FILTERS as HISTORY_FILTERS };

/** Every id the recorded changes speak of, so also of items that have left the roadmap. */
export const recordedIds = (events, revisions) => [...new Set([...events.map((e) => e.id ?? e.code),
  ...revisions.flatMap((r) => [...(r.changes ?? []).map((c) => c.id), ...(r.omitted ?? [])])].filter(Boolean))];

/**
 * What a person means by `ref`: {ids}, or `several` when the short code fits more than one item, or `unknown`.
 * An enrolled project writes "desk:MAIL": the short name finds it too, also when it has left the roadmap (C6-D-9).
 */
function meant({ blocks, byId }, recorded, ref) {
  const exact = blocks.some((b) => b.id === ref) || byId.has(ref);
  if (exact || (ref.includes(':') && recorded.includes(ref))) return { ids: [ref] };
  const found = sameShort([...new Set([...byId.keys(), ...recorded])].map((id) => ({ id })), ref).map((r) => r.id);
  const several = found.filter((id) => id.includes(':'));
  // The same code without a project is the item as it was written before its project was enrolled.
  if (several.length > 1) return { ids: [], several };
  return found.length ? { ids: found } : { ids: [], unknown: true };
}

/** In plain words why a filter found nothing: its code means no item, or several. Undefined when one source knows it. */
export function filterNote(query, filters, { more, unopened }) {
  const notes = ['item', 'initiative'].filter((name) => query[name] !== undefined).map((name) => {
    const asked = filters.map((f) => f.asked[name]);
    if (asked.some((a) => a.ids.length)) return null;
    const several = [...new Set(asked.flatMap((a) => a.several ?? []))];
    const what = name === 'item' ? 'item' : 'group';
    if (several.length) return `"${query[name]}" means more than one ${what}: ${several.join(', ')}. Name one of them in full.`;
    return `There is no ${what} "${query[name]}" in this roadmap, and no recorded change that was read names it.`
      + (more ? ' Older plans are not read yet.' : '') + (unopened ? ' A project that is not open here was not searched.' : '');
  }).filter(Boolean);
  return notes.length ? notes.join(' ') : undefined;
}

/** The filters of a history request: null without one, `{ error }` for one that cannot be read. A bare day in `until` counts whole. */
export function historyFilter(query) {
  if (FILTERS.every((name) => query[name] === undefined)) return null;
  const { item, since, until, initiative } = query;
  for (const [name, what] of [['item', 'roadmap item'], ['project', 'project'], ['initiative', 'initiative']])
    if (query[name] !== undefined && (typeof query[name] !== 'string' || !query[name].trim())) return { error: `Name one ${what} in "${name}".` };
  const at = (v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d(T|$)/.test(v) ? Date.parse(v) : NaN);
  const from = since === undefined ? -Infinity : at(since);
  const to = until === undefined ? Infinity : at(until) + (/T/.test(until) ? 0 : 86_400_000 - 1);
  if (Number.isNaN(from) || Number.isNaN(to))
    return { error: 'Write "since" and "until" as a day (2026-01-31) or a time (2026-01-31T09:00:00Z).' };
  const during = (row) => Date.parse(row.ts) >= from && Date.parse(row.ts) <= to;
  /** `member`: the project these rows belong to, none for the roadmap that was asked itself. `recorded`: the ids its changes name. */
  return (data, member, recorded = []) => {
    const source = { blocks: data.blocks, byId: itemsById(data) };
    const named = (asked) => {
      const ref = asked && ((member && localRef(member, asked)) ?? asked);
      // A "/" is left when another project was named: nothing here is meant then.
      return ref && (ref.includes('/') ? { ids: [], unknown: true } : meant(source, recorded, ref));
    };
    const asked = { item: named(item), initiative: named(initiative) };
    const about = (row) => {
      const id = row.id ?? row.code;
      return (item === undefined || asked.item.ids.some((one) => [id, row.code].includes(one))) &&
        (initiative === undefined || asked.initiative.ids.some((group) => inGroup(source, group, { ...row, id })));
    };
    return {
      asked,
      events: (rows) => rows.filter((e) => during(e) && about(e)),
      // Of a committed plan only what it changed on the item is left, and a plan that changed nothing on it is not a row.
      revisions: (rows) => rows.filter(during).flatMap((r) => {
        if (item === undefined && initiative === undefined) return [r];
        const changes = (r.changes ?? []).filter(about), omitted = (r.omitted ?? []).filter((id) => about({ id }));
        return changes.length || omitted.length ? [{ ...r, changes, omitted }] : [];
      }),
    };
  };
}

/** Which source a request names: the roadmap itself, one of its members, or `{ error }` that says what can be done. */
export function sourceNamed(project, own, { opened = [], unopened = [] } = {}) {
  if (project === undefined || project === own) return {};
  const member = opened.find((m) => m.id === project);
  if (member) return { member };
  return { error: unopened.some((m) => m.workspace === project)
    ? `The project "${project}" is part of this roadmap but could not be read here. Open it in Compose and reload the roadmap.`
    : `There is no project "${project}" in this roadmap. Projects that can be named: ${[own, ...opened.map((m) => m.id)].join(', ')}.` };
}
