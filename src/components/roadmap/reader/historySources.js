// The history of a parent roadmap: its own changes and those of every member project that is open here, each from its own
// plans and log. An id of a member is written "<project>/<id>" here, so the same id in two projects stays two things (F-17).
import { useEffect, useMemo, useState } from 'react';
import { groupsOf, inGroup, localRef, memberRef } from '../../../../lib/roadmap-reader/groups.js';
import { joinPages, timeline } from './historyModel.js';
import { useRead } from './useReader.js';

const pagesOf = (older, workspace) => older.filter((o) => o.workspace === workspace).map((o) => o.page);

/** The first answer and every older page after it. `next` of each project is that of its last page. */
function joinSources(first, older) {
  const join = (part, workspace) => {
    const pages = [part, ...pagesOf(older, workspace)];
    return { ...joinPages(pages), next: pages.at(-1).next };
  };
  return { ...join(first), ...(first.members && { members: first.members.map((m) => join(m, m.workspace)) }) };
}

/** Which projects the page shows: the chosen one, else all. Two plans are always of one project, without a choice the parent's. */
const shown = (route) => (workspace, own) =>
  route.member ? route.member === workspace : own || !route.compare;

/** The recorded changes as they are read, newest first. `more` goes one page back in every project that is shown. */
export function useHistoryPages(workspace, data, route, enabled) {
  const [older, setOlder] = useState([]);
  const [asking, ask] = useState([]);
  const [next] = asking;
  const first = useRead(workspace, enabled ? '/history?cut=' + data.cut : null);
  const page = useRead(workspace, next ? '/history?cut=' + data.cut + '&before=' + next.before
    + (next.workspace ? '&project=' + encodeURIComponent(next.workspace) : '') : null);
  useEffect(() => {
    if (!next || !page.data) return;
    setOlder((list) => [...list, { workspace: next.workspace, page: page.data }]);
    ask((list) => list.slice(1));
  }, [next, page.data]);
  return useMemo(() => {
    if (!first.data) return first;
    const all = joinSources(first.data, older);
    const show = shown(route);
    const open = [
      ...(show(data.workspace, true) && all.next ? [{ before: all.next }] : []),
      ...(all.members ?? []).filter((m) => m.next && show(m.workspace)).map((m) => ({ workspace: m.workspace, before: m.next })),
    ];
    return { data: all, more: open.length ? () => ask(open) : null, loading: !!next, error: page.error };
  }, [first, older, next, page.error, route.member, route.compare]);
}

/** Every project of the history, the parent first: what it is called, its groups, its items and its changes. */
export function sourcesOf(history, data, index) {
  const { members = [], unopened, ...own } = history;
  return [
    { workspace: data.workspace, own: true, name: data.project ?? data.workspace, blocks: data.blocks, byId: index.byId, history: own },
    ...members.map((m) => ({
      workspace: m.workspace, name: m.workspace, blocks: m.blocks, byId: new Map(m.items.map((row) => [row.id, row])), history: m,
    })),
  ];
}
export const shownSources = (sources, route) => sources.filter((s) => shown(route)(s.workspace, s.own));

const ref = (source, id) => (source.own ? id : memberRef(source.workspace, id));

/** The rows of the timeline. A member's row knows its project, and its key names it too. */
export function eventsOf(sources) {
  return sources.flatMap((source) => timeline(source.history).map((e) => ({
    ...e, source: e.source, from: source, ref: ref(source, e.id), key: source.own ? e.key : memberRef(source.workspace, e.key),
  }))).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
}

/** The choices of the group filter: [{project, groups: [{value, title}]}]. */
export const groupChoices = (sources) => sources.map((source) => ({
  project: source.name, groups: groupsOf(source).map(({ id, title }) => ({ value: ref(source, id), title })),
}));

export function inChosenGroup(source, value, row) {
  const group = source.own ? value : localRef(source.workspace, value);
  return group !== null && inGroup(source, group, row);
}

/** One project's plans in the page that compares two: the same address, with the ids that project uses itself. */
export function comparisonOf(ctx, source) {
  if (source.own) return { ...ctx, source };
  const local = (value) => (value && (localRef(source.workspace, value) ?? value)) || '';
  const outer = (value) => value && memberRef(source.workspace, value);
  return {
    ...ctx, source,
    data: { ...ctx.data, blocks: source.blocks, project: source.name },
    index: { byId: source.byId },
    route: { ...ctx.route, feature: local(ctx.route.feature), group: local(ctx.route.group) },
    report: { ...ctx.report, data: source.history },
    go: (changes, replace) => ctx.go({
      ...changes,
      ...('feature' in changes && { feature: outer(changes.feature) }),
      ...('group' in changes && { group: outer(changes.group) }),
    }, replace),
  };
}
