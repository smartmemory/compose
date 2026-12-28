/**
 * reading-age.js — COMP-V2-ACCEPTANCE-FIXES-1 (C9-G01-2): the one rule for the age of a reading, for the server and the pages.
 *
 * A source cell is {value, error, ts, stale}. `ts` is when Compose read it, `value.generated` when the reading itself was made.
 * A file that lies there for days is read "now" every minute, so only its own time says how old its facts are.
 */

/** Default by comp-v2-fixes-t, not owner-set: a decision or a reading older than this says nothing about now. */
export const OLD_READING_MS = 10 * 60_000;
/**
 * The page asks every 15 s and the server hands out its last value while the next read runs, and keeps
 * it for up to a minute, so a value of the last 90 s is the normal case, not an old one. Default by comp-v2-fixes-t, not owner-set.
 */
const KEPT_MS = 90_000;

/** The fleet route stamps its sources in epoch ms; sm_status stamps itself in epoch seconds (a float). */
export function toMs(ts) {
  return typeof ts === 'number' && ts > 0 && ts < 1e12 ? Math.round(ts * 1000) : (ts ?? null);
}

/** Is this source cell a kept value (served while its next read runs) that is really old? A cell with no time is. */
export function isKept(source, now = Date.now()) {
  const at = toMs(source?.ts);
  return Boolean(source?.stale) && !(typeof at === 'number' && now - at < KEPT_MS);
}

/** When the reading itself was made (ms), or null when it does not say. */
export function readingTime(source) {
  const at = toMs(source?.value?.generated);
  const ms = typeof at === 'string' ? Date.parse(at) : at;
  return Number.isFinite(ms) ? ms : null;
}

/** The time of a reading that is too old to say who works now, or null when it is not old. */
export function oldReadingAt(source, now = Date.now()) {
  if (source?.value == null) return null;
  const made = readingTime(source);
  if (made !== null && now - made > OLD_READING_MS) return made;
  return typeof source.ts === 'number' && isKept(source, now) ? made ?? toMs(source.ts) : null;
}
