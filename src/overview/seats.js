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
const windowOf = (w) => (w && typeof w === 'object' ? { left: pct(w.left), resetsAt: w.resetsAt ?? null } : { left: null, resetsAt: null });

/** -> {active, retired} | null (the seat reader is down). */
export function seatRows(bars) {
  if (!Array.isArray(bars)) return null;
  const rows = bars.map((b, i) => {
    const id = typeof b.id === 'string' && b.id ? b.id : null;
    const status = ['active', 'retired', 'uncertain'].includes(b.status) ? b.status : 'uncertain';
    const why = b.statusWhy ?? (b.status ? null : 'the usage reader gave no status');
    return {
      key: id ?? 'row-' + i + '-' + b.name,
      title: id ?? b.name,
      label: id && b.name && b.name !== id ? b.name : null,
      fiveH: windowOf(b.fiveH),
      sevenD: windowOf(b.sevenD),
      status,
      why: status === 'uncertain' ? why ?? 'status uncertain' : null,
    };
  });
  return { active: rows.filter((r) => r.status !== 'retired'), retired: rows.filter((r) => r.status === 'retired') };
}
