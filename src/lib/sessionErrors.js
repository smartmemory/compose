/**
 * sessionErrors: the errors of a session as words and as a count.
 *
 * A stored session keeps its errors as records ({ type, severity, tool, message, timestamp, ... },
 * server/session-manager.js recordError). A live summary carries only their number.
 */

/** One error as a sentence. Never the record itself: React cannot print an object. */
export function errorText(e) {
  if (typeof e === 'string' && e.trim()) return e;
  const said = e && typeof e === 'object' ? [e.message, e.error, e.detail].find((v) => typeof v === 'string' && v.trim()) : null;
  return said || 'The reason was not recorded.';
}

/** The stored error records of a session, or an empty list when only a number (or nothing) is there. */
export function sessionErrorList(session) {
  return Array.isArray(session?.errors) ? session.errors : [];
}

/** How many errors, or null when nobody counted them. */
export function sessionErrorCount(session) {
  if (Array.isArray(session?.errors)) return session.errors.length;
  return Number.isFinite(session?.errors) ? session.errors : null;
}
