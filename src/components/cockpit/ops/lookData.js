/**
 * lookData.js — the pure join behind the Live work view (COMP-PLAN-LOOK-1): GET /api/units/index -> one data block that the
 * Flow, Skyline and Board looks all draw. Shape follows the accepted sketch (smart-memory-ops units/COMP-UI-FULL-AUDIT-1/
 * sketches/real-compare.html): `{asOf, days: [{date, label, isToday, items}], unlinked, warnings}`.
 *
 * Rules (default by this unit, not owner-set):
 * - An item is one unit on one day: a stamp of the unit is dated that day, or (today only) the unit is still open and
 *   either moved inside the window or waits on the owner.
 * - Its state is the unit's lane step for today, `landed` on the day it landed, and `worked` (moved, did not land) on past
 *   days, because past steps are not recorded in the stamp files. Nothing is guessed: an unknown lane state is `unknown`.
 * - `stepState` is the seam for COMP-PLAN-STEP-STATE-1 (live step states). It is always `unknown` here.
 * - `linked` says whether a roadmap entry carries the unit id. An unlinked item is drawn and counted, never dropped.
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
  review: 'review', fix: 'fix', gate: 'gate', held: 'held', filed: 'filed', planned: 'filed' };
const OPEN_STEPS = new Set(['queued', 'author', 'review', 'fix', 'gate', 'owner']);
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

function itemOf(unit, day, state, since, dayStamps, roadmap) {
  const linked = roadmap.has(String(unit.id));
  return {
    key: `${unit.lane}:${unit.id}:${day.date}`, id: String(unit.id), lane: String(unit.lane ?? '?'),
    name: unit.title || String(unit.id), titleSource: unit.titleSource ?? 'none', state,
    zone: LOOK_STATES[state].zone, laneState: unit.state ?? null, since, stamps: dayStamps,
    ownerWaitSince: ms(unit.ownerWaitSince), stepState: STEP_STATE_UNKNOWN,
    roadmap: linked ? String(unit.id) : null, linked, project: projectOf(unit), date: day.date, isToday: day.isToday,
  };
}

/** Items of one unit across the window days. */
function unitItems(unit, days, offsetMin, roadmap) {
  const stamps = stampsOf(unit);
  const landed = ms(unit.landedAt);
  const step = currentStep(unit);
  // Open with no stamp today: drawn on today only when it moved inside the window or waits on the owner, so a months-old
  // queue or review backlog row does not flood the live picture (measured 2026-12-01: 496 such rows on the real index).
  const recent = step === 'owner' || (stamps.length > 0 && stamps.at(-1).at >= dayStart(days[0].date, offsetMin));
  const out = [];
  for (const day of days) {
    const own = stamps.filter((s) => dayKey(s.at, offsetMin) === day.date);
    const landedHere = landed !== null && dayKey(landed, offsetMin) === day.date;
    const openToday = day.isToday && landed === null && OPEN_STEPS.has(step) && recent;
    if (!own.length && !openToday) continue;
    let state = landedHere ? 'landed' : (day.isToday ? (landed === null ? step : 'worked') : 'worked');
    if (!landedHere && landed !== null && landed < dayStart(day.date, offsetMin)) state = 'worked';
    const since = landedHere ? landed : (own.length ? own[own.length - 1].at : (stamps.at(-1)?.at ?? null));
    out.push(itemOf(unit, day, state, since, own, roadmap));
  }
  return out;
}

// 4. The join -----------------------------------------------------------------------------------------------------------

/**
 * `index` is the GET /api/units/index body; `roadmapCodes` an iterable of roadmap feature codes; `now` epoch ms.
 * Returns the data block. A null index returns null (still loading, never an empty picture).
 */
export function buildLookData(index, { roadmapCodes = [], now = Date.now(), offsetMin, dayCount = DAY_COUNT } = {}) {
  if (!index) return null;
  const off = offsetMin ?? localOffset(now);
  const roadmap = new Set([...roadmapCodes].map(String));
  const days = windowDays(now, off, dayCount);
  for (const unit of Array.isArray(index.units) ? index.units : []) {
    if (!unit || unit.id == null) continue;
    for (const item of unitItems(unit, days, off, roadmap)) days.find((d) => d.date === item.date).items.push(item);
  }
  for (const d of days) d.items.sort((a, b) => (a.since ?? 0) - (b.since ?? 0) || a.id.localeCompare(b.id));
  const all = days.flatMap((d) => d.items);
  return {
    asOf: index.asOf ?? null, now, offsetMin: off, days,
    unlinked: all.filter((i) => !i.linked).length,
    warnings: laneWarnings(index),
  };
}

/** Lanes that failed to read, named for the footnote (a missing lane is never drawn as an empty lane). */
export function laneWarnings(index) {
  const out = [];
  if (index?.error) out.push(String(index.error));
  for (const w of index?.warnings ?? []) out.push(String(w));
  for (const [lane, c] of Object.entries(index?.coverage ?? {})) if (c?.error) out.push(`${lane}: ${c.error}`);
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
  const start = item.ownerWaitSince ?? item.since;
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
