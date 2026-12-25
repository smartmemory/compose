// COMP-OVERVIEW-1 fix r1 (plan, Release evidence: Capacity recovery): each capacity figure carries its own source time and
// state, so quota, occupied slots, queue eligibility and open jobs are read apart, and a stale or missing source says so.
//
// 1. figureTimes: one {at, stale, error} per figure from the efforts payload and the fleet body
// 2. figureLine: the words a figure's time shows

import { notReadWords } from '../lib/sourceWords.js';

// ---- 1. Figure times --------------------------------------------------------------------------------------------------
const NO_FLEET = 'no fleet reading';
/**
 * The page asks every 15 s and the server hands out its last value while the next read runs, and keeps
 * it for up to a minute, so a value of the last 90 s is the normal case, not an old one. Default by comp-v2-fixes-t, not owner-set.
 */
const KEPT_MS = 90_000;
/** Default as in seats.js: a decision of Cadence older than this is old. */
export const DECISION_AGE_MS = 10 * 60_000;

/** Is this source cell a kept value (served while its next read runs) that is really old? A cell with no time is. */
export function isKept(source, now = Date.now()) {
  const at = toMs(source?.ts);
  return Boolean(source?.stale) && !(typeof at === 'number' && now - at < KEPT_MS);
}

/** Cadence's queue: the time of its decision, not of our reading. An older server names no decision time. */
function queueCell(source, now) {
  const read = cell(source, 'no cadence reading', now);
  if (read.error || !Object.hasOwn(source?.value ?? {}, 'decidedAt')) return read;
  const at = source.value.decidedAt;
  return { ...read, at, stale: read.stale || now - Date.parse(at ?? '') > DECISION_AGE_MS, decided: true };
}

/** One source cell ({value, error, ts, stale} as server/fleet-routes.js serves it) as a figure state. */
function cell(source, missing, now = Date.now()) {
  if (!source) return { at: null, stale: false, error: missing };
  return { at: toMs(source.ts), stale: isKept(source, now), error: source.error ?? null };
}

/** The fleet route stamps its sources in epoch ms; sm_status stamps its inner sources in epoch seconds (a float). */
function toMs(ts) {
  return typeof ts === 'number' && ts > 0 && ts < 1e12 ? Math.round(ts * 1000) : (ts ?? null);
}

/**
 * `a` is GET /api/efforts, `f` the fleet body or null. Seats come with the efforts reading, so their time is its asOf
 * (default by comp-overview-fix-r1-opus, not owner-set: the seat reader's own cache time is not served).
 */
export function figureTimes(a, f, now = Date.now()) {
  const src = f?.sources ?? null;
  const seatsDown = a?.sources?.seats?.ok === false;
  const status = src?.sm_status;
  const inner = status && !status.error ? status.value : null;
  const fromStatus = (key) => (inner ? { ...cell(inner[key], 'sm_status has no ' + key + ' source'), stale: Boolean(status.stale) || Boolean(inner[key]?.stale) } : cell(status, src ? 'no sm_status reading' : NO_FLEET));
  return {
    seats: { at: a?.asOf ?? null, stale: false, error: seatsDown ? a.sources.seats.why || 'the seat reading failed' : null },
    slots: cell(src?.stratum, src ? 'no stratum reading' : NO_FLEET, now),
    busy: fromStatus('sessions'),
    queue: src?.cadence ? queueCell(src.cadence, now) : cell(null, src ? 'no cadence reading' : NO_FLEET),
    jobs: fromStatus('jobs'),
  };
}

// ---- 2. Words ---------------------------------------------------------------------------------------------------------
/** "decided 15 Dec, 16:20" for a decision of Cadence, "read 15 Dec, 16:20", "last known 15 Dec, 16:19 (refreshing)", "not found", "not read" or "time unknown". */
export function figureLine(t, stamp) {
  if (!t) return 'time unknown';
  if (t.error) return notReadWords(t.error) + (t.note ? ': ' + t.note : ''); // the reader's own text is in the console
  if (!t.at) return t.decided ? 'time of the decision unknown' : 'time unknown';
  if (t.decided) return (t.stale ? 'last decided ' : 'decided ') + stamp(t.at);
  return (t.stale ? 'last known ' : 'read ') + stamp(t.at);
}
