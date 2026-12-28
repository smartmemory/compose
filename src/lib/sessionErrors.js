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

const saidBy = (e) => String(e?.message || e?.error || '').replace(/\.\.\.$/, '').slice(0, 190);
const when = (e) => Date.parse(e?.timestamp || e?.createdAt || '');

/** The same error told twice: once live, once stored with its session (there the text is cut at 200 characters). */
function sameError(a, b) {
  return (a.tool || a.toolName || '') === (b.tool || b.toolName || '') && saidBy(a) === saidBy(b) && Math.abs(when(a) - when(b)) < 5000;
}

/** Every known error of a feature, newest first: the live ones of this window and those stored with its sessions. */
export function featureErrors({ featureCode, live = [], sessions = [], items = [] }) {
  if (!featureCode) return [];
  const own = new Set(items
    .filter((i) => [i.lifecycle?.featureCode, i.featureCode, i.feature_code].includes(featureCode))
    .map((i) => i.id));
  const now = live.filter((e) => e.featureCode === featureCode || own.has(e.itemId)
    || (Array.isArray(e.items) && e.items.some((i) => own.has(i?.id))) || (e.message && e.message.includes(featureCode)));
  const stored = sessions.flatMap(sessionErrorList).map((e) => (typeof e === 'string' ? { message: e } : e)).filter(Boolean);
  const all = [...now, ...stored.filter((e) => !now.some((n) => sameError(n, e)))];
  return all.sort((a, b) => (when(b) || 0) - (when(a) || 0));
}

/** How many errors, or null when nobody counted them. */
export function sessionErrorCount(session) {
  if (Array.isArray(session?.errors)) return session.errors.length;
  return Number.isFinite(session?.errors) ? session.errors : null;
}
