// Keep attention, effort states, scheduler decisions and provider limits independent.
import { projectQuestions } from './monitor/personal.js';
import { activeForUnit } from '../../lib/decision-place.js';
import { figureTimes, fleetTime, isKept } from './figures.js';

export const statuses = {
  held: 'Held',
  moving: 'In progress',
  next: 'Ready',
  wait: 'Waiting',
  done: 'Done',
  you: 'Needs you',
  unknown: 'Unknown',
};
// The served effort order (lib/efforts.js STATE_ORDER, pinned equal by test/overview-model.test.js).
export const STATE_ORDER = ['you', 'held', 'moving', 'next', 'wait', 'done', 'unknown'];
export const stateOf = (value) => (Object.hasOwn(statuses, value) ? value : 'unknown');
export const count = (items, key) => items.filter((i) => i.state === key).length;
export const lower = (text) => String(text ?? '').toLowerCase();
export const matches = (query, ...parts) => lower(parts.join(' ')).includes(lower(query.trim()));
export const time = (iso) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
/** fix r2 (Astra Q4): the header's readable time: "21:30" today, else "15 Dec 21:30"; the full stamp is its title. */
export function shortStamp(iso, now = Date.now()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return new Date(now).toDateString() === d.toDateString() ? time : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + time;
}
export function stamp(iso) {
  const date = new Date(iso);
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

const WRITTEN_STAMP = /(\d{4})-(\d\d)-(\d\d)T(\d\d):\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)/g;

/** A served sentence with its machine stamps in the app's time form. One that names no real date or time stays as written. */
export const localStamps = (text) =>
  String(text).replace(WRITTEN_STAMP, (written, year, month, day, hour) => {
    const real = new Date(Date.UTC(year, month - 1, day)).toISOString().startsWith(`${year}-${month}-${day}`) && Number(hour) < 24;
    return real && !Number.isNaN(Date.parse(written)) ? stamp(written) : written;
  });

// Keep the reported step state for receipts and evidence. Do not present
// a possible match as a confirmed hold or offer a step as ready unchecked.
function showDecisionChecks(efforts, waiting) {
  const pending = new Map();
  for (const q of waiting ?? []) {
    if (q.unit && (q.step || q.matchCount > 1)) pending.set(q.unit, q);
  }
  if (!pending.size) return;
  for (const e of efforts) {
    for (const p of e.pieces) {
      const q = pending.get(p.unit);
      if (!q || !activeForUnit(p, q.unit)) continue;
      const possible = q.matchCount > 1;
      if (!possible && (q.effort !== e.id || q.step !== p.id)) continue;
      p.decisionNote = possible ? 'An open question matches ' + q.matchCount + ' active tasks. Check which one needs an answer.'
        : 'Waiting on a decision.';
      if (p.state === 'next') {
        p.reportedReady = true;
        p.state = 'wait';
      }
    }
    if (e.state === 'next' && e.pieces.some(p => p.reportedReady) && !e.pieces.some(p => p.state === 'next')) {
      e.state = 'wait';
    }
  }
}

// Only project fields needed by the read-only view. No processes or raw logs.
// COMP-OVERVIEW-1: `a` is the GET /api/efforts payload (useEfforts), `f` the GET /api/fleet body (useFleet's `data`, the last
// good one), `meta` the fleet source state ({error, stale, fetchedAt}) so a kept reading is shown as kept, never as current.
export function model(workspace, a, f, meta = {}) {
  // Unread and nothing known = null, never zero. What could be read is kept, with `asksUnread` saying the rest is missing.
  const asksSource = a.sources?.asks;
  const asksUnread = asksSource?.ok === false;
  const asksUnavailable = asksUnread && !a.waiting?.length;
  const efforts = (a.efforts ?? []).map((e) => ({
    id: e.id,
    kind: e.kind,
    name: e.name,
    state: stateOf(e.state),
    updated: e.updatedAt,
    area: e.area ?? null,
    areaWhy: e.areaWhy ?? null,
    feature: e.feature ?? null,
    // COMP-OVERVIEW-1 (plan section 2): the effort's own cited line, its recorded moments and what comes next, for the
    // drawer's evidence and history (what the retired Storylines showed).
    text: e.line?.text ?? null,
    cites: e.line?.cites ?? [],
    beats: e.beats ?? [],
    next: e.next ?? null,
    pieces: (e.pieces ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      unit: p.today?.unit,
      ...(p.workflow && { workflow: p.workflow }),
      ...(p.recorded && { recorded: p.recorded }),
      ...(p.doneAt !== undefined && { doneAt: p.doneAt }),
      ...(p.today?.gone && { gone: true }),
      state: stateOf(p.state),
      text: p.line?.text,
      cites: p.line?.cites ?? [],
      waits: p.waits ?? [],
    })),
  }));
  if (!a.workElsewhere) showDecisionChecks(efforts, a.waiting);
  const sources = f?.sources;
  const loading = name => Boolean(meta.loading && (!sources || sources[name]?.pending));
  const read = (source) => (source?.error ? null : source?.value);
  const stale = Object.entries(sources ?? {})
    .filter(([, s]) => s.value && isKept(s))
    .map(([key, s]) => ({
      name: { cadence: 'Cadence', stratum: 'Stratum', sm_status: 'Status' }[key] || key,
      time: s.ts,
    }));
  const stratum = read(sources?.stratum);
  const scheduler = read(sources?.cadence);
  const status = read(sources?.sm_status);
  const sessions = read(status?.sessions);
  const jobs = read(status?.jobs);
  return {
    workspace,
    projectWork: a.projectWork,
    roadmapDiffers: a.roadmapDiffers ?? null,
    ...(a.workElsewhere && { workElsewhere: true }),
    stale,
    asOf: a.asOf,
    since: a.since ?? null,
    historyAvailable: a.sources?.ledger?.ok !== false,
    historyAbsent: a.sources?.ledger?.absent === true, // this project keeps no ledger: nothing is missing
    fleetAt: fleetTime(f),
    missing: Object.entries(a.sources ?? {})
      .filter(([, v]) => v?.ok === false)
      .map(([k]) => k),
    // A06 F7: the records the efforts are built from were not all read, so an empty list is not "none".
    effortsUnread: ['ledger', 'waves', 'verdicts'].some((k) => a.sources?.[k]?.ok === false),
    // Whether a step is held also comes from its run: with a run unread, no held step is not "none".
    heldUnread: ['ledger', 'waves', 'verdicts', 'stratum'].some((k) => a.sources?.[k]?.ok === false),
    decisions: asksUnavailable ? null : projectQuestions(a)?.map((w) => w.title || w.line?.text),
    // The open owner asks as the feed gives them, for the existing answer flow (WaitingOnYou). Null when the feed is down.
    asks: asksUnavailable ? null : (a.waiting ?? []),
    asksUnread,
    asksWhy: asksUnread ? (asksSource.why ?? null) : null,
    // The project never had a decision record (nothing broke).
    asksAbsent: !asksUnread && asksSource?.absent === true,
    fleetError: meta.error ?? null,
    fleetRefreshing: Boolean(f?.refreshing?.length),
    queueRefreshing: Boolean(f?.refreshing?.includes('cadence')),
    fleetLoading: { status: loading('sm_status'), slots: loading('stratum'), queue: loading('cadence') },
    fleetStale: Boolean(meta.stale),
    fleetFetchedAt: meta.fetchedAt ?? null,
    // fix r1 (Capacity recovery): each figure's own source time and state (src/overview/figures.js).
    times: figureTimes(a, f),
    efforts,
    // Every relation keeps its kind, label and evidence through to the drawer (plan 1: the projection dropped both).
    edges: (a.edges ?? []).map(edgeOf),
    // null = the work map could not be read; [] or an area with 0 efforts is a healthy, empty map.
    areas: Array.isArray(a.areas) ? a.areas.map(({ id, name, efforts: n, cite }) => ({ id, name, count: n ?? 0, cite: cite ?? null })) : null,
    links: a.links ?? [],
    seats: a.sources?.seats?.ok === false ? null : a.seats?.bars,
    ...(Array.isArray(stratum?.slots) ? { slots: stratum.slots } : {}),
    ...(stratum?.scope === 'detached-claude' && { slotScope: stratum.scope }),
    active: stratum?.count,
    max: stratum?.max,
    agents: stratum?.jobs?.map(({ session, label }) => ({ session, label })),
    busy: Array.isArray(sessions) ? sessions.filter((s) => s.busy).length : null,
    openJobs: Array.isArray(jobs) ? jobs.length : null,
    // fix r2 (correction 5): the raw reason the jobs count is missing, shown only on demand under one plain line.
    jobsError: loading('sm_status') || Array.isArray(jobs)
      ? null
      : sources?.sm_status?.error ?? status?.jobs?.error ?? (sources?.sm_status ? 'the status reading has no jobs list' : 'no status reading yet'),
    // Never set up on this computer (nothing broke): the pages name no reading of it.
    statusAbsent: sources?.sm_status?.absent === true,
    queueAbsent: sources?.cadence?.absent === true,
    schedulerAt: scheduler?.generatedAt,
    launchable: scheduler?.readiness?.launchable,
    launchableReason: scheduler?.readiness?.unavailableReason,
    nextEvaluation: scheduler?.nextEvaluationAt ?? null,
    queue: scheduler?.ready?.map(({ id, lane, title, decision, blocker, blockers, since }) => ({
      id,
      lane,
      title,
      decision,
      blocker,
      since,
      blockers: [...new Set([blocker, ...(Array.isArray(blockers) ? blockers : [])]
        .filter(reason => typeof reason === 'string' && reason.trim()))],
    })),
  };
}

function edgeOf(x) {
  const evidence = x.evidence ?? (x.cite ? [{ label: x.label ?? null, cite: x.cite }] : []);
  return { from: x.from, to: x.to, kind: x.kind ?? null, label: x.label ?? null, cite: x.cite ?? null, evidence, fromArea: x.fromArea ?? null, toArea: x.toArea ?? null };
}

// Longest prerequisite depth. Never invent ordering among unrelated pieces.
export function layout(effort, edges) {
  const nodes = new Map(effort.pieces.map((p) => [p.id, { ...p, parents: [], children: [] }]));
  for (const { from, to, kind } of edges) {
    if (kind === 'owner' || !nodes.has(from) || !nodes.has(to)) continue;
    if (nodes.get(to).parents.includes(from)) continue;
    nodes.get(to).parents.push(from);
    nodes.get(from).children.push(to);
  }
  const levels = [];
  const loose = [];
  for (const p of nodes.values()) {
    if (!p.parents.length && !p.children.length) loose.push(p);
    else if (!p.parents.length) p.depth = 0;
  }
  const pending = [...nodes.values()].filter((n) => n.depth === 0);
  for (const p of pending) {
    (levels[p.depth] ??= []).push(p);
    for (const id of p.children) {
      const child = nodes.get(id);
      const parents = child.parents.map((k) => nodes.get(k).depth);
      if (parents.every(Number.isInteger) && child.depth === undefined) {
        child.depth = 1 + Math.max(...parents);
        pending.push(child);
      }
    }
  }
  const unresolved = [...nodes.values()].filter((n) => n.depth === undefined && !loose.includes(n));
  return { nodes, levels, loose, unresolved };
}
