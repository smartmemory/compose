/**
 * seats.js — COMP-OVERVIEW-1 (plan section 4, seat windows): the seat rows Capacity draws, from the efforts payload's
 * `seats.bars` (lib/efforts.js seatsOf over lib/efforts-sources.js seatOf over server/usage-routes.js seatRows).
 * - Both windows stay separate: `fiveH` and `sevenD` remaining. A window with no reading is unavailable, never a guess
 *   from the other window or from `room` (a bar with no windows at all, from an older reader, shows both unavailable).
 * - A row is named by its seat id with the reader's label beside it, so two rows with one plan label ("Claude Max 20x")
 *   stay two seats.
 * - Only the reader's own retired flag removes a seat from active capacity; a label never does. A bar with no status, or
 *   an uncertain one, stays listed and flagged with the reader's reason.
 */

const pct = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null);
export const QUOTA_AGE_MS = 10 * 60_000;
function windowOf(w, now) {
  const window = { left: pct(w?.left), resetsAt: w?.resetsAt ?? null };
  if (!w) return window;
  const observed = Date.parse(w.observedAt);
  const reset = Date.parse(w.resetsAt);
  if (Number.isFinite(observed)) window.observedAt = w.observedAt;
  if (w.idle) window.idle = true;
  if (w.source) window.source = w.source;
  if (w.stream) window.stream = w.stream;
  if (w.stream?.disagrees) window.issue = 'conflicting readings';
  else if (w.issue) window.issue = w.issue;
  else if (w.old || (Number.isFinite(observed) && now - observed > QUOTA_AGE_MS)) window.issue = 'stale';
  else if (Object.hasOwn(w, 'observedAt') && (!Number.isFinite(observed) || observed > now))
    window.issue = 'unknown time';
  else if (Number.isFinite(reset) && reset <= now) window.issue = 'expired';
  else if (!w.idle && !Number.isFinite(reset) && Number.isFinite(observed)) window.issue = 'reset unknown';
  return window;
}

/** -> {active, retired} | null (the seat reader is down). */
export function seatRows(bars, now = Date.now()) {
  if (!Array.isArray(bars)) return null;
  const rows = bars.map((b, i) => {
    const id = typeof b.id === 'string' && b.id ? b.id : null;
    const status = ['active', 'retired', 'uncertain'].includes(b.status) ? b.status : 'uncertain';
    const why = b.statusWhy ?? (b.status ? null : 'the usage reader gave no status');
    return {
      key: id ?? 'row-' + i + '-' + b.name,
      title: id ?? b.name,
      ...(b.vendor && { vendor: b.vendor }),
      label: id && b.name && b.name !== id ? b.name : null,
      fiveH: windowOf(b.fiveH, now),
      sevenD: windowOf(b.sevenD, now),
      status,
      why: status === 'uncertain' ? (why ?? 'status uncertain') : null,
    };
  });
  return { active: rows.filter((r) => r.status !== 'retired'), retired: rows.filter((r) => r.status === 'retired') };
}
