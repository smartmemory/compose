// COMP-OVERVIEW-1 fix r1 (plan, Release evidence: Capacity recovery): each capacity figure carries its own source time and
// state, so quota, occupied slots, queue eligibility and open jobs are read apart, and a stale or missing source says so.
//
// 1. figureTimes: one {at, stale, error} per figure from the efforts payload and the fleet body
// 2. figureLine: the words a figure's time shows

// ---- 1. Figure times --------------------------------------------------------------------------------------------------
const NO_FLEET = 'no fleet reading';

/** One source cell ({value, error, ts, stale} as server/fleet-routes.js serves it) as a figure state. */
function cell(source, missing) {
  if (!source) return { at: null, stale: false, error: missing };
  return { at: toMs(source.ts), stale: Boolean(source.stale), error: source.error ?? null };
}

/** The fleet route stamps its sources in epoch ms; sm_status stamps its inner sources in epoch seconds (a float). */
function toMs(ts) {
  return typeof ts === 'number' && ts > 0 && ts < 1e12 ? Math.round(ts * 1000) : (ts ?? null);
}

/**
 * `a` is GET /api/efforts, `f` the fleet body or null. Seats come with the efforts reading, so their time is its asOf
 * (default by comp-overview-fix-r1-opus, not owner-set: the seat reader's own cache time is not served).
 */
export function figureTimes(a, f) {
  const src = f?.sources ?? null;
  const seatsDown = a?.sources?.seats?.ok === false;
  const status = src?.sm_status;
  const inner = status && !status.error ? status.value : null;
  const fromStatus = (key) => (inner ? { ...cell(inner[key], 'sm_status has no ' + key + ' source'), stale: Boolean(status.stale) || Boolean(inner[key]?.stale) } : cell(status, src ? 'no sm_status reading' : NO_FLEET));
  return {
    seats: { at: a?.asOf ?? null, stale: false, error: seatsDown ? a.sources.seats.why || 'the seat reading failed' : null },
    slots: cell(src?.stratum, src ? 'no stratum reading' : NO_FLEET),
    busy: fromStatus('sessions'),
    queue: cell(src?.cadence, src ? 'no cadence reading' : NO_FLEET),
    jobs: fromStatus('jobs'),
  };
}

// ---- 2. Words ---------------------------------------------------------------------------------------------------------
/** "read 15 Dec, 16:20", "last known 15 Dec, 16:19 (refreshing)", "unavailable: <why>" or "time unknown". */
export function figureLine(t, stamp) {
  if (!t) return 'time unknown';
  if (t.error) return 'unavailable: ' + t.error;
  if (!t.at) return 'time unknown';
  return (t.stale ? 'last known ' : 'read ') + stamp(t.at);
}
