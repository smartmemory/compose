/**
 * lookData.js — the pure join behind the Live work view (COMP-PLAN-LOOK-1): GET /api/units/index -> one data block that the
 * Flow, Skyline and Board looks all draw. Shape follows the accepted sketch (ops units/COMP-UI-FULL-AUDIT-1/
 * sketches/real-compare.html): `{asOf, days: [{date, label, isToday, items}], unlinked, warnings}`.
 *
 * Rules (default by this unit, not owner-set):
 * - An item is one unit on one day: a stamp of the unit is dated that day, or (today only) the unit is still open: no
 *   landing and a lane state that is not closed (`CLOSED_STATES`). Held units are open (they are stuck). Fix r1: no age
 *   cutoff, so an old open queue or review row is on Today, as the frozen definition and the footnote say.
 * - A block with no stamp of its own that day is `carried`: it has no time on that day (`since` null, so no hour on the
 *   Skyline axis) and keeps the unit's last stamp as context (`lastStamp`).
 * - Its state is the unit's lane step for today, `landed` on the day it landed, and `worked` (moved, did not land) on past
 *   days, because past steps are not recorded in the stamp files. Nothing is guessed: an unknown lane state is `unknown`.
 * - `stepState` is the seam for COMP-PLAN-STEP-STATE-1 (live step states). It is always `unknown` here.
 * - The roadmap link: first the stamp row's declared `roadmap_id` and `feature` (fix r2), then (fix r1) the unit against the roadmap records the roadmap screen reads (GET
 *   /api/roadmap/map/units: a feature with the id, a task with the id, or a task listing the unit in `units[]`), then
 *   against the current project's Vision feature codes. `linkState` is `linked`, `ambiguous` (records of several features name
 *   the id), `unlinked` (the lookup was read and names nothing) or `unknown` (the lookup could not be read: never counted as missing). Never dropped.
 */

import { projectOfRoot } from '../decisionsPaneLogic.js';
import { JOB_END_WORDS as END_WORDS } from '../../../../lib/job-end-words.js';

// 1. Constants ----------------------------------------------------------------------------------------------------------

export const DAY_COUNT = 7;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * One home for every state: label, colour, zone. Colours and groups are the accepted sketch's (COMP-PLAN-LOOK-DAY-1, sketch
 * `real-compare.html` `COL`): STUCK = held on the owner, held / land refused; MOVING = running, ready in lane, waits on
 * another step, worked not landed, unknown; LANDED. NOT STARTED = any of the MOVING states on a unit nobody has started
 * (`startedBy`): a ready or queued row is not work in motion. The Cadence step (author, review, fix, gate, filed...) is kept on the item
 * as `kind` and named in the tip and the panel; it is never a group of its own.
 */
export const LOOK_STATES = {
  owner:   { label: 'held on the owner', color: '#f85149', zone: 'stuck' },
  held:    { label: 'held / land refused', color: '#d29922', zone: 'stuck' },
  stopped: { label: 'stopped by a person', color: '#db6d28', zone: 'stuck' },
  failed:  { label: 'ended with an error', color: '#ff7b72', zone: 'stuck' },
  lost:    { label: 'ended without a result', color: '#ff7b72', zone: 'stuck' },
  running: { label: 'running', color: '#58a6ff', zone: 'moving' },
  queued:  { label: 'ready in lane', color: '#79c0ff', zone: 'moving' },
  waiting: { label: 'waits on another step', color: '#8b949e', zone: 'moving' },
  worked:  { label: 'worked, not landed', color: '#a371f7', zone: 'moving' },
  unknown: { label: 'unknown', color: '#6e7681', zone: 'moving' },
  unstarted: { label: 'not started', color: '#8b949e', zone: 'unstarted' },
  landed:  { label: 'landed', color: '#3fb950', zone: 'landed' },
};
export const STUCK_STEPS = ['owner', 'held', 'stopped', 'failed', 'lost'];
export const MOVE_STEPS = ['running', 'queued', 'waiting', 'worked', 'unknown'];
export const UNSTARTED_STEPS = ['queued', 'waiting', 'unknown', 'unstarted'];
/** Steps only known live (today); on a past day they read "not recorded", never zero. */
export const LIVE_ONLY_STEPS = ['running', 'queued', 'waiting'];
/** Cadence step kind -> drawn state (default by COMP-PLAN-LOOK-DAY-1, not owner-set). */
export const KIND_STATE = { owner: 'owner', held: 'held', queued: 'queued', author: 'running', review: 'running', fix: 'running',
  gate: 'running', filed: 'waiting', blocked: 'waiting', unknown: 'unknown',
  stopped: 'stopped', failed: 'failed', lost: 'lost', ended: 'worked',
  waiting: 'waiting', 'waiting on review': 'waiting', 'waiting on the gate': 'waiting' };
/** What the unit's own job says of its end (unit index `jobEnd`), in words. The lane state learns of an end only when somebody stamps it. */
const JOB_END_WORDS = { ...END_WORDS, ended: 'job ended' };
export const stateOfKind = (kind) => KIND_STATE[kind] ?? 'unknown';
export const STEP_STATE_UNKNOWN = 'unknown';
/** The drawn state plus the Cadence step it folds (`running (review)`), so the step is never lost by the grouping. */
export function stateText({ state, kind }) {
  if (state === 'waiting' && /^waiting on /.test(kind)) return kind; // the words of Lanes
  const { label } = LOOK_STATES[state];
  return kind && kind !== state && !['owner', 'held', 'unknown', 'queued', 'ended'].includes(kind) ? `${label} (${kind})` : label;
}

const LANE_STEP = { queue: 'queued', queued: 'queued', ready: 'queued', dispatched: 'author', author: 'author',
  authoring: 'author', review: 'review', fix: 'fix', fixing: 'fix', gate: 'gate', land: 'gate', held: 'held', filed: 'filed',
  planned: 'filed', blocked: 'blocked' };
/** Lane states that close a unit without a landing (unit-index DEAD_STATES minus `held`, which is open and stuck). */
export const CLOSED_STATES = new Set(['retired', 'superseded', 'folded', 'parked', 'closed', 'done', 'cancelled', 'killed', 'landed', 'deployed']);
const STAMPS = [['readyAt', 'ready'], ['dispatchedAt', 'dispatched'], ['authorDoneAt', 'author done'],
  ['reviewDoneAt', 'review done'], ['gateDoneAt', 'gate done'], ['landedAt', 'landed'], ['deployedAt', 'deployed'],
  ['ownerWaitSince', 'owner wait started']];

// 2. Time helpers -------------------------------------------------------------------------------------------------------

const ms = (v) => { if (v == null || v === '') return null; const t = Date.parse(v); return Number.isNaN(t) ? null : t; };
/** Local calendar day `YYYY-MM-DD` of `t` at `offsetMin` east of UTC. */
export const dayKey = (t, offsetMin) => new Date(t + offsetMin * MIN).toISOString().slice(0, 10);
/** Epoch ms of local midnight starting `date`. */
export const dayStart = (date, offsetMin) => Date.parse(`${date}T00:00:00Z`) - offsetMin * MIN;
/** `HH:MM` local. */
export const hhmm = (t, offsetMin) => (t == null ? '' : new Date(t + offsetMin * MIN).toISOString().slice(11, 16));
const localOffset = (now) => -new Date(now).getTimezoneOffset();

function windowDays(now, offsetMin, count) {
  const today = dayKey(now, offsetMin);
  const out = [];
  for (let k = count - 1; k >= 0; k -= 1) {
    const date = dayKey(dayStart(today, offsetMin) - k * DAY + 12 * 60 * MIN, offsetMin);
    const wd = WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
    out.push({ date, weekday: wd, label: k === 0 ? 'Today' : `${wd} ${date.slice(5)}`, isToday: k === 0, items: [], quiet: [] });
  }
  return out;
}

// 3. Per-unit facts -----------------------------------------------------------------------------------------------------

/**
 * The unit's Cadence step kind right now, from its lane state and its open waits (`stateOfKind` folds it to a state). The lane
 * state names the step, never that somebody works on it: that is what the stamps say (unit index `idle`, C9-G08-5).
 */
export function currentStep(unit) {
  if (unit.waiting === 'owner') return 'owner';
  const step = unit.waiting === 'review' ? 'review' : LANE_STEP[String(unit.state ?? '').toLowerCase()] ?? 'unknown';
  if (stateOfKind(step) !== 'running') return step;
  if (unit.idle) return unit.waiting === 'review' ? 'waiting on review' : unit.reviewDoneAt ? 'waiting on the gate' : 'waiting';
  return JOB_END_WORDS[unit.jobEnd?.end] ? unit.jobEnd.end : step;
}

function stampsOf(unit) {
  return [...STAMPS.map(([k, what]) => ({ what, at: ms(unit[k]) })), { what: JOB_END_WORDS[unit.jobEnd?.end], at: ms(unit.jobEnd?.at) }].filter((s) => s.at !== null).sort((a, b) => a.at - b.at);
}

/** Stamps that only exist once somebody has taken the unit up. A ready stamp and an owner wait are not among them. */
const START_STAMPS = ['dispatchedAt', 'authorDoneAt', 'reviewDoneAt', 'gateDoneAt', 'landedAt', 'deployedAt'];
/** Lane steps that name work nobody has taken up. Any other word is not read as "never started". */
const IDLE_STEPS = new Set(['queued', 'filed', 'blocked']);

/** Epoch ms of the first evidence that the unit was taken up, or null when none is recorded. */
function startedBy(unit) {
  const at = [...START_STAMPS.map((k) => ms(unit[k])), ms(unit.jobEnd?.at)].filter((t) => t !== null);
  return at.length ? Math.min(...at) : null;
}

/** No start stamp, no job end, no review asked for, and a lane that is empty or says it still waits to be taken up. */
export function neverStarted(unit) {
  const lane = String(unit.state ?? '').toLowerCase();
  return startedBy(unit) === null && !unit.jobEnd?.end && unit.waiting !== 'review' && (!lane || IDLE_STEPS.has(LANE_STEP[lane]));
}

/** The row key of blocks no project claims (COMP-DAY-PROJECTS-LIST-1). */
export const UNASSIGNED = 'Unassigned';

/**
 * Project of a unit (COMP-DAY-PROJECTS-LIST-1): `{project, projectName, module, projectState}` from the project model
 * (GET /api/projects, server/project-model.js `laneIndex`: each root's `.compose/compose.json` names its ops lanes). The
 * unit's stamp lane is the one declared source: `project` is that lane's project label, `module` the lane's module when it
 * names exactly one. A lane no project claims takes the project of the roadmap the unit is linked in (`linked`, A08 F8:
 * `projects.home`, the project of this workspace, whose records and tracker make the link); without a link it is `Unassigned`. With no readable model nothing is guessed: `project` is null
 * and `projectState` `unknown`. Default by COMP-DAY-PROJECTS-LIST-1, not owner-set (no id-prefix or lane-name table: that
 * would be a second project list).
 */
export function projectOf(unit, projects, linked = false) {
  if (projects?.status !== 'ok') return { project: null, projectName: null, module: null, projectState: 'unknown' };
  const e = projects.laneIndex?.[String(unit.lane ?? '')];
  if (!e && linked && projects.home) return { project: projects.home.label, projectName: projects.home.name, module: null, projectState: 'assigned' };
  if (!e) return { project: UNASSIGNED, projectName: null, module: null, projectState: 'unassigned' };
  const mods = Array.isArray(e.modules) ? e.modules : [];
  return { project: e.label ?? e.project, projectName: e.project, module: mods.length === 1 ? mods[0] : null, projectState: 'assigned' };
}

/**
 * The roadmap record of a unit: `{link, linkState}`. `roadmap` = `{status, units, records}` from the records lookup;
 * `codes` = Set of Vision feature codes (a Vision code is a feature the tracker can select, `vision: true`);
 * `declared` = the stamp row's own link, `{roadmapId, features}` from the unit index (fix r2).
 * Order: the declared `roadmap_id` (a record id), then each declared `feature` code, then the inferred id match, then the
 * Vision codes. The stamp row is the one declared source; inference only fills in where it declares nothing that resolves.
 * `linkState`: `linked`; `ambiguous` (the records name the id under more than one feature: never counted linked or unlinked);
 * `unlinked` (the lookup was read and nothing resolves); `unknown` (the lookup could not be read).
 */
export function resolveLink(id, roadmap, codes, declared = {}) {
  const read = roadmap?.status === 'ok';
  const fromRecord = (rec, via, key = id) => (rec.ambiguous
    ? { link: { id: key, via: via ?? rec.via, ambiguous: rec.ambiguous }, linkState: 'ambiguous' }
    : { link: { ...rec, via: via ?? rec.via, vision: codes.has(rec.feature) }, linkState: 'linked' });
  const vision = (code, via) => ({ link: { id: code, level: 'feature', via, feature: code, vision: true }, linkState: 'linked' });
  const rid = declared?.roadmapId;
  if (rid) {
    const rec = roadmap?.records?.[rid];
    if (rec) return fromRecord(rec, 'declared roadmap_id', rid);
    if (codes.has(rid)) return vision(rid, 'declared roadmap_id');
  }
  for (const code of declared?.features ?? []) {
    const rec = roadmap?.records?.[code];
    if (rec && (rec.level === 'feature' || rec.ambiguous)) return fromRecord(rec, 'declared feature', code);
    if (codes.has(code)) return vision(code, 'declared feature');
  }
  const rec = roadmap?.units?.[id] ?? null;
  if (rec) return fromRecord(rec);
  if (codes.has(id)) return vision(id, 'vision');
  const said = rid || declared?.features?.length ? { declared: { roadmapId: rid ?? null, features: declared?.features ?? [] } } : {};
  return { link: null, linkState: read ? 'unlinked' : 'unknown', ...said };
}

function itemOf(unit, day, state, since, dayStamps, resolved, allStamps, kind = null, quiet, proj, open, unstarted) {
  const { link, linkState, declared = null } = resolved;
  const linked = linkState === 'linked';
  const carried = dayStamps.length === 0 && since == null;
  return {
    key: `${unit.lane}:${unit.id}:${day.date}`, id: String(unit.id), lane: String(unit.lane ?? '?'),
    name: unit.title || String(unit.id), titleSource: unit.titleSource ?? 'none', state,
    zone: unstarted && LOOK_STATES[state].zone === 'moving' ? 'unstarted' : LOOK_STATES[state].zone, kind, quiet, laneState: unit.state ?? null, since, stamps: dayStamps,
    carried, lastStamp: carried ? (allStamps.at(-1) ?? null) : null, allStamps, folder: unit.folder ?? null,
    ownerWaitSince: ms(unit.ownerWaitSince), stepState: STEP_STATE_UNKNOWN,
    roadmap: link?.feature ?? null, link, linkState, linked, declared, ...proj, date: day.date, isToday: day.isToday, openToday: day.isToday && open,
  };
}

/** Items of one unit across the window days. */
function unitItems(unit, days, offsetMin, resolved, proj) {
  const stamps = stampsOf(unit);
  const landed = ms(unit.landedAt);
  const kind = currentStep(unit);
  const open = landed === null && !CLOSED_STATES.has(String(unit.state ?? '').toLowerCase());
  // COMP-PLAN-LOOK-DAY-1 (the rule of 62fccecc, kept visible): an open unit with no stamp today is drawn in the columns only
  // when it moved inside the window or waits on the owner; every other open unit is `quiet`, counted and drawn in one folded
  // group under the columns, never dropped.
  const recent = kind === 'owner' || (stamps.length > 0 && stamps.at(-1).at >= dayStart(days[0].date, offsetMin));
  const out = [];
  for (const day of days) {
    const own = stamps.filter((s) => dayKey(s.at, offsetMin) === day.date);
    const landedHere = landed !== null && dayKey(landed, offsetMin) === day.date;
    if (!own.length && !(day.isToday && open)) continue;
    let state = landedHere ? 'landed' : (day.isToday ? (landed === null ? stateOfKind(kind) : 'worked') : 'worked');
    if (!landedHere && landed !== null && landed < dayStart(day.date, offsetMin)) state = 'worked';
    // A past day before the first start is "not started" then, whatever happened later.
    const first = startedBy(unit);
    const unstarted = !landedHere && (day.isToday ? neverStarted(unit)
      : first !== null ? first >= dayStart(day.date, offsetMin) + DAY : neverStarted(unit));
    if (unstarted && !day.isToday) state = 'unstarted';
    const since = landedHere ? landed : (own.length ? own[own.length - 1].at : null);
    const quiet = day.isToday && !own.length && !recent;
    out.push(itemOf(unit, day, state, since, own, resolved, stamps, day.isToday ? kind : null, quiet, proj, open, unstarted));
  }
  return out;
}

// 4. The join -----------------------------------------------------------------------------------------------------------

/**
 * `projects` is the project model `{status, laneIndex, order: [label]}` (`projectsFrom`, GET /api/projects).
 * `index` is the GET /api/units/index body; `roadmap` the records lookup `{status: 'ok'|'loading'|'error', units, error}`
 * (GET /api/roadmap/map/units); `roadmapCodes` an iterable of Vision feature codes; `now` epoch ms.
 * Returns the data block. A null index returns null (still loading, never an empty picture).
 */
export function buildLookData(index, { roadmap = null, roadmapCodes = [], projects = null, now = Date.now(), offsetMin, dayCount = DAY_COUNT } = {}) {
  if (!index) return null;
  const off = offsetMin ?? localOffset(now);
  const codes = new Set([...roadmapCodes].map(String));
  const days = windowDays(now, off, dayCount);
  for (const unit of Array.isArray(index.units) ? index.units : []) {
    if (!unit || unit.id == null) continue;
    const resolved = resolveLink(String(unit.id), roadmap, codes, { roadmapId: unit.roadmapId, features: unit.features });
    for (const item of unitItems(unit, days, off, resolved, projectOf(unit, projects, resolved.linkState === 'linked'))) {
      const d = days.find((x) => x.date === item.date);
      (item.quiet ? d.quiet : d.items).push(item);
    }
  }
  const at = (i) => i.since ?? i.lastStamp?.at ?? 0;
  for (const d of days) for (const list of [d.items, d.quiet]) list.sort((a, b) => at(a) - at(b) || a.id.localeCompare(b.id));
  const all = days.flatMap((d) => [...d.items, ...d.quiet]);
  return {
    asOf: index.asOf ?? null, now, offsetMin: off, days,
    unlinked: all.filter((i) => i.linkState === 'unlinked').length,
    ambiguous: all.filter((i) => i.linkState === 'ambiguous').length,
    roadmapStatus: roadmap?.status ?? 'unknown', roadmapError: roadmap?.error ?? null, roadmapAbsent: roadmap?.absent === true,
    projectsStatus: projects?.status ?? 'unknown', projectsError: projects?.error ?? null,
    projectOrder: projects?.status === 'ok' ? (projects.order ?? []) : [],
    warnings: laneWarnings(index),
    // fix r1: the index did not read every lane (or skipped rows): counts are a lower bound, said where they are shown
    incomplete: laneWarnings(index).length > 0,
  };
}

/** Lanes that failed to read, named for the footnote (a missing lane is never drawn as an empty lane). */
export function laneWarnings(index) {
  const out = [];
  if (index?.error) out.push(String(index.error));
  for (const w of index?.warnings ?? []) out.push(String(w));
  for (const [lane, c] of Object.entries(index?.coverage ?? {})) {
    if (c?.error) out.push(String(c.error).startsWith(`${lane}:`) ? String(c.error) : `${lane}: ${c.error}`);
    for (const w of c?.warnings ?? []) out.push(`${lane}: ${w}`); // fix r1: per-lane skipped rows are named too
  }
  return out;
}

// 5. View selection -----------------------------------------------------------------------------------------------------

/** Items for the view: one day (`date`) or the whole window (`'week'`). */
export function itemsFor(data, day) {
  if (!data) return [];
  if (day === 'week') return data.days.flatMap((d) => d.items);
  return data.days.find((d) => d.date === day)?.items ?? [];
}

/** The quiet open units (open, no stamp today, not moved in the window) of the view: today's, when the view holds today. */
export function quietFor(data, day) {
  if (!data) return [];
  const t = data.days.find((d) => d.isToday);
  if (!t) return [];
  return day === 'week' || day === t.date ? t.quiet : [];
}

// 5b. Projects (COMP-DAY-PROJECTS-LIST-1) ---------------------------------------------------------------------------------

/**
 * The join's `projects` input from the `useProjectModel` snapshot `{model, error}`: `{status, laneIndex, order, error}`.
 * `order` is every project label in the model's order (projects with no block in range still get a row). A model that is
 * not configured (no `projects.roots`) or unreadable is not `ok`: no block gets a project, none is guessed. `root` is the
 * workspace the roadmap lookup was read in; `home` is the model's project it belongs to, null when it belongs to none.
 */
export function projectsFrom(snap, root = null) {
  if (snap?.error) return { status: 'error', laneIndex: {}, order: [], error: String(snap.error) };
  const m = snap?.model;
  if (!m) return { status: 'loading', laneIndex: {}, order: [], error: null };
  if (m.configured !== true || !Array.isArray(m.projects)) return { status: 'error', laneIndex: {}, order: [], error: 'No projects are set up in Compose.' };
  const home = projectOfRoot(m.projects, root);
  return { status: 'ok', home: home && { name: home.name, label: home.label ?? home.name }, laneIndex: m.laneIndex ?? {}, order: m.projects.map((p) => p.label ?? p.name), error: null };
}

/** A row key: a project label, `<label>/<module>` for a module row, or UNASSIGNED. `null` is All. */
export const moduleKey = (project, module) => `${project}/${module}`;

/** Whether `item` is in the row `key` (the one rule both the counts and the filter use, so a count equals its list). */
export function inProject(item, key) {
  if (key == null) return true;
  if (item.project == null) return false;
  if (item.project === key) return true;
  return item.module != null && moduleKey(item.project, item.module) === key;
}

/**
 * The list rows for the shown blocks (`items` drawn plus `quiet` folded): `{all, rows: [{key, label, count, open, landed,
 * modules: [row]}], unassigned: row, unknown}`. Project rows are sorted by count (model order breaks ties) and, with
 * Unassigned, sum to `all`; `unknown` counts blocks with no project because the model was not read. `selected` keeps its
 * row listed at 0.
 */
export function projectRows(items, quiet, order = [], selected = null) {
  const every = [...items, ...quiet];
  const tally = (list) => ({ count: list.length, open: list.filter((i) => i.zone !== 'landed').length, landed: list.filter((i) => i.zone === 'landed').length });
  const labels = [...new Set([...order, ...every.map((i) => i.project).filter((p) => p != null && p !== UNASSIGNED)])];
  const rows = labels.map((label) => {
    const mine = every.filter((i) => inProject(i, label));
    const mods = [...new Set(mine.map((i) => i.module).filter(Boolean))].sort();
    const modules = mods.map((m) => ({ key: moduleKey(label, m), label: m, parent: label, ...tally(mine.filter((i) => i.module === m)) }));
    return { key: label, label, ...tally(mine), modules };
  });
  rows.sort((a, b) => b.count - a.count || labels.indexOf(a.key) - labels.indexOf(b.key));
  if (selected && selected.includes('/') && !rows.some((r) => r.modules.some((m) => m.key === selected))) {
    const parent = rows.find((r) => selected.startsWith(`${r.key}/`));
    if (parent) parent.modules.push({ key: selected, label: selected.slice(parent.key.length + 1), parent: parent.key, count: 0, open: 0, landed: 0 });
  }
  return {
    all: every.length, rows,
    unassigned: { key: UNASSIGNED, label: UNASSIGNED, ...tally(every.filter((i) => i.project === UNASSIGNED)), modules: [] },
    unknown: every.filter((i) => i.project == null).length,
  };
}

/** The data block narrowed to one project row (null = All). */
export function projectView(data, key) {
  if (!data || key == null) return data;
  return { ...data, days: data.days.map((d) => ({ ...d, items: d.items.filter((i) => inProject(i, key)), quiet: d.quiet.filter((i) => inProject(i, key)) })) };
}

// 5c. One block of the roadmap (COMP-USABILITY-S6-BLOCK-PANEL) --------------------------------------------------------------

/** The roadmap block a Day item belongs to, by its roadmap link (the records lookup names the feature's block), else null. */
export const blockOfItem = (item) => (item?.linkState === 'linked' ? (item.link?.block ?? null) : null);

/**
 * Today's units of one roadmap block, from Day's own look data (no read of its own): `{status, moving, stuck, waiting, total,
 * error}`. Joined by the roadmap link only (`blockOfItem`), so the panel and Day's `block=` filter count the same units.
 * - `waiting`: units held on the owner (an open owner wait); `since` is the wait's recorded start.
 * - `stuck`: units held or refused at the land (zone stuck, not on the owner), with the reason in words.
 * - `moving`: units with a stamp today, running now, or landed today (zone moving or landed, not quiet).
 * `since` is the state's recorded start only. A state with no recorded start (a `held` unit: the stamp files record no held
 * time until COMP-STATE-SINCE-1) is `null`, shown "since: not recorded": never today's date or the last stamp of another step.
 * A roadmap lookup that was not read gives `status` 'unknown' (never an empty block). Default by COMP-USABILITY-S6, not owner-set.
 */
export function blockLook(data, blockId) {
  const empty = { status: 'loading', moving: [], stuck: [], waiting: [], total: 0, error: null };
  if (!data) return empty;
  if (data.roadmapStatus !== 'ok') return { ...empty, status: data.roadmapStatus === 'error' ? 'unknown' : data.roadmapStatus, error: data.roadmapError };
  const today = data.days.find((d) => d.isToday);
  const id = String(blockId);
  const mine = today ? [...today.items, ...today.quiet].filter((i) => blockOfItem(i) === id) : [];
  const row = (i, since, reason) => ({ id: i.id, lane: i.lane, name: i.name, state: i.state, kind: i.kind, laneState: i.laneState,
    feature: i.link?.feature ?? null, folder: i.folder, since, reason });
  const waiting = [];
  const stuck = [];
  const moving = [];
  for (const i of mine) {
    if (i.state === 'owner') waiting.push(row(i, i.ownerWaitSince ?? null, LOOK_STATES.owner.label));
    else if (i.zone === 'stuck') stuck.push(row(i, null, `${LOOK_STATES[i.state].label}${i.laneState ? ` (lane state ${i.laneState})` : ''}`));
    else if (!i.quiet && i.zone !== 'unstarted' && (i.state === 'landed' || i.state === 'running' || !i.carried)) {
      moving.push(row(i, i.since ?? null, i.state === 'landed' ? 'landed today' : LOOK_STATES[i.state].label));
    }
  }
  const byId = (a, b) => a.id.localeCompare(b.id);
  return { status: 'ok', moving: moving.sort(byId), stuck: stuck.sort(byId), waiting: waiting.sort(byId), total: mine.length, error: null };
}

/** The data block narrowed to one roadmap block (null = every block): Day's `block=` filter, the same rule as `blockLook`. */
export function blockView(data, blockId) {
  if (!data || blockId == null) return data;
  const id = String(blockId);
  const keep = (i) => blockOfItem(i) === id;
  return { ...data, days: data.days.map((d) => ({ ...d, items: d.items.filter(keep), quiet: d.quiet.filter(keep) })) };
}

/** `[[state, n]]` of a list, in LOOK_STATES order (the quiet group's title). */
export function stateBreakdown(items) {
  const n = {};
  for (const i of items) n[i.state] = (n[i.state] ?? 0) + 1;
  return Object.keys(LOOK_STATES).filter((s) => n[s]).map((s) => [s, n[s]]);
}

// Historical marks describe work on a date. Only an open row today can describe the active queue.
export function historyZone(item) {
  if (item.zone === 'landed' || item.zone === 'unstarted') return item.zone;
  return item.openToday && !item.quiet ? item.zone : 'worked';
}

// Keep daily rows for every chart. Count a lane and ID only once in each summary.
export function historyCounts(rows) {
  const units = new Set(), landed = new Set(), moving = new Set(), stuck = new Set();
  const unstarted = new Set();
  const groups = { landed, moving, stuck, unstarted };
  for (const item of rows) {
    const key = JSON.stringify([item.lane, item.id]);
    units.add(key);
    groups[historyZone(item)]?.add(key);
  }
  return { units: units.size, landed: landed.size, moving: moving.size, stuck: stuck.size, ...(unstarted.size && { unstarted: unstarted.size }) };
}

export function zoneCounts(items) {
  const z = { stuck: 0, moving: 0, landed: 0 };
  for (const i of items) z[i.zone] = (z[i.zone] ?? 0) + 1;
  return z;
}

/** Minutes a stuck item has been stuck at the view's "now" (end of a past day), or null when no start is known. */
export function stuckAge(item, data) {
  const start = item.ownerWaitSince ?? item.since ?? item.lastStamp?.at ?? null;
  if (start == null || !data) return null;
  const end = item.isToday ? data.now : dayStart(item.date, data.offsetMin) + DAY - MIN;
  return Math.max(0, Math.round((end - start) / MIN));
}

export function fmtAge(m) {
  if (m == null) return 'age unknown';
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  if (d >= 1) return `${d}d ${h % 24}h`;
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

// 6. The saved look (stored with the user's UI settings, `ui.liveWork`) -------------------------------------------------

export const LOOKS = [['flow', 'Flow'], ['sky', 'Skyline'], ['board', 'Board']];
const LOOK_KEYS = new Set(LOOKS.map(([k]) => k));

/** The saved look from GET /api/settings, `flow` when unset or not one of the three. */
export function savedLook(settings) {
  const v = settings?.ui?.liveWork?.look;
  return LOOK_KEYS.has(v) ? v : 'flow';
}
export const lookPatch = (look) => ({ ui: { liveWork: { look } } });
