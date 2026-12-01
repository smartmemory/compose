/**
 * lookData.js — the pure join behind the Live work view (COMP-PLAN-LOOK-1): GET /api/units/index -> one data block that the
 * Flow, Skyline and Board looks all draw. Shape follows the accepted sketch (smart-memory-ops units/COMP-UI-FULL-AUDIT-1/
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

// 1. Constants ----------------------------------------------------------------------------------------------------------

export const DAY_COUNT = 7;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** One home for every state: label, colour, zone. Colours are mid-tones readable on the light and the dark theme. */
export const LOOK_STATES = {
  owner:   { label: 'waits on the owner', color: '#f85149', zone: 'stuck' },
  held:    { label: 'held', color: '#d29922', zone: 'stuck' },
  queued:  { label: 'queued', color: '#79c0ff', zone: 'moving' },
  author:  { label: 'author', color: '#58a6ff', zone: 'moving' },
  review:  { label: 'review', color: '#bc8cff', zone: 'moving' },
  fix:     { label: 'fix', color: '#db6d28', zone: 'moving' },
  gate:    { label: 'gate', color: '#39c5cf', zone: 'moving' },
  filed:   { label: 'filed, not started', color: '#8b949e', zone: 'moving' },
  worked:  { label: 'worked, not landed', color: '#a371f7', zone: 'moving' },
  unknown: { label: 'unknown', color: '#6e7681', zone: 'moving' },
  landed:  { label: 'landed', color: '#3fb950', zone: 'landed' },
};
export const STUCK_STEPS = ['owner', 'held'];
export const MOVE_STEPS = ['queued', 'author', 'review', 'fix', 'gate', 'filed', 'worked', 'unknown'];
/** Steps only known live (today); on a past day they read "not recorded", never zero. */
export const LIVE_ONLY_STEPS = ['queued', 'author', 'review', 'fix', 'gate', 'filed'];
export const STEP_STATE_UNKNOWN = 'unknown';

const LANE_STEP = { queue: 'queued', queued: 'queued', ready: 'queued', dispatched: 'author', author: 'author',
  authoring: 'author', review: 'review', fix: 'fix', gate: 'gate', land: 'gate', held: 'held', filed: 'filed', planned: 'filed' };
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
    out.push({ date, weekday: wd, label: k === 0 ? 'Today' : `${wd} ${date.slice(5)}`, isToday: k === 0, items: [] });
  }
  return out;
}

// 3. Per-unit facts -----------------------------------------------------------------------------------------------------

/** The unit's step right now, from its lane state and its open waits. */
export function currentStep(unit) {
  if (unit.waiting === 'owner') return 'owner';
  if (unit.waiting === 'review') return 'review';
  const s = String(unit.state ?? '').toLowerCase();
  return LANE_STEP[s] ?? 'unknown';
}

function stampsOf(unit) {
  return STAMPS.map(([k, what]) => ({ what, at: ms(unit[k]) })).filter((s) => s.at !== null).sort((a, b) => a.at - b.at);
}

/** Project of a unit (slice 2 reads it; kept here so the join is one place). Default by this unit, not owner-set. */
export function projectOf(unit) {
  const id = String(unit.id ?? '');
  const lane = String(unit.lane ?? '');
  const byPrefix = [[/^COMP-/, 'Compose'], [/^STRAT/, 'Stratum'], [/^CADENCE-/, 'Cadence'], [/^WIKI-/, 'Wiki'],
    [/^MAYA-/, 'Maya'], [/^(OPS|SEC-CONTROL|TEARDOWN)-/, 'ops tooling'], [/^GTM-/, 'go-to-market']];
  for (const [re, p] of byPrefix) if (re.test(id)) return p;
  const byLane = { ops: 'ops tooling', trader: 'trader', maya: 'Maya', cadence: 'Cadence', wiki: 'Wiki', forge: 'forge (shared)' };
  return byLane[lane] ?? (lane ? 'SmartMemory product' : 'unknown');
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

function itemOf(unit, day, state, since, dayStamps, resolved, allStamps) {
  const { link, linkState, declared = null } = resolved;
  const linked = linkState === 'linked';
  const carried = dayStamps.length === 0 && since == null;
  return {
    key: `${unit.lane}:${unit.id}:${day.date}`, id: String(unit.id), lane: String(unit.lane ?? '?'),
    name: unit.title || String(unit.id), titleSource: unit.titleSource ?? 'none', state,
    zone: LOOK_STATES[state].zone, laneState: unit.state ?? null, since, stamps: dayStamps,
    carried, lastStamp: carried ? (allStamps.at(-1) ?? null) : null, allStamps, folder: unit.folder ?? null,
    ownerWaitSince: ms(unit.ownerWaitSince), stepState: STEP_STATE_UNKNOWN,
    roadmap: link?.feature ?? null, link, linkState, linked, declared, project: projectOf(unit), date: day.date, isToday: day.isToday,
  };
}

/** Items of one unit across the window days. */
function unitItems(unit, days, offsetMin, resolved) {
  const stamps = stampsOf(unit);
  const landed = ms(unit.landedAt);
  const step = currentStep(unit);
  const open = landed === null && !CLOSED_STATES.has(String(unit.state ?? '').toLowerCase());
  const out = [];
  for (const day of days) {
    const own = stamps.filter((s) => dayKey(s.at, offsetMin) === day.date);
    const landedHere = landed !== null && dayKey(landed, offsetMin) === day.date;
    if (!own.length && !(day.isToday && open)) continue;
    let state = landedHere ? 'landed' : (day.isToday ? (landed === null ? step : 'worked') : 'worked');
    if (!landedHere && landed !== null && landed < dayStart(day.date, offsetMin)) state = 'worked';
    const since = landedHere ? landed : (own.length ? own[own.length - 1].at : null);
    out.push(itemOf(unit, day, state, since, own, resolved, stamps));
  }
  return out;
}

// 4. The join -----------------------------------------------------------------------------------------------------------

/**
 * `index` is the GET /api/units/index body; `roadmap` the records lookup `{status: 'ok'|'loading'|'error', units, error}`
 * (GET /api/roadmap/map/units); `roadmapCodes` an iterable of Vision feature codes; `now` epoch ms.
 * Returns the data block. A null index returns null (still loading, never an empty picture).
 */
export function buildLookData(index, { roadmap = null, roadmapCodes = [], now = Date.now(), offsetMin, dayCount = DAY_COUNT } = {}) {
  if (!index) return null;
  const off = offsetMin ?? localOffset(now);
  const codes = new Set([...roadmapCodes].map(String));
  const days = windowDays(now, off, dayCount);
  for (const unit of Array.isArray(index.units) ? index.units : []) {
    if (!unit || unit.id == null) continue;
    for (const item of unitItems(unit, days, off, resolveLink(String(unit.id), roadmap, codes, { roadmapId: unit.roadmapId, features: unit.features }))) days.find((d) => d.date === item.date).items.push(item);
  }
  const at = (i) => i.since ?? i.lastStamp?.at ?? 0;
  for (const d of days) d.items.sort((a, b) => at(a) - at(b) || a.id.localeCompare(b.id));
  const all = days.flatMap((d) => d.items);
  return {
    asOf: index.asOf ?? null, now, offsetMin: off, days,
    unlinked: all.filter((i) => i.linkState === 'unlinked').length,
    ambiguous: all.filter((i) => i.linkState === 'ambiguous').length,
    roadmapStatus: roadmap?.status ?? 'unknown', roadmapError: roadmap?.error ?? null,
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

export function zoneCounts(items) {
  const z = { stuck: 0, moving: 0, landed: 0 };
  for (const i of items) z[i.zone] += 1;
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
