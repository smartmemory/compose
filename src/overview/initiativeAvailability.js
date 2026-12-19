/**
 * initiativeAvailability.js (COMP-INITIATIVE-PATHS): the one rule for "can start together now", used by the home line and the
 * Initiatives page. Dependencies, files, people and capacity stay four separate answers; a group is confirmed only when
 * every one of them is known and good. Pure: it reads, it never launches anything.
 *
 * 1. The group: steps that are clear, with known separate files, no open hold and no shared person
 * 2. Capacity: one distinct free slot per step, on an active seat with quota left
 * 3. The answer: {confirmed, group, reason, capacity}
 */
import { seatRows, QUOTA_AGE_MS } from './seats.js';

/** Default by comp-paths-build-opus, not owner-set: a capacity or graph reading older than this makes no "now" claim. */
export const CURRENT_MS = QUOTA_AGE_MS;

// ---- 1. The group -----------------------------------------------------------------------------------------------------
const pairKey = (a, b) => (a < b ? a + ' ' + b : b + ' ' + a);

function sharedPerson(a, b) {
  const named = new Set((a?.people ?? []).map((p) => p.person).filter(Boolean));
  return (b?.people ?? []).map((p) => p.person).find((p) => p && named.has(p)) ?? null;
}

/** The largest group the greedy pass finds from any start; ties keep the first in reading order. */
function largest(codes, fits) {
  let best = [];
  for (const first of codes) {
    const group = [first];
    for (const c of codes) if (c !== first && group.every((x) => fits(x, c))) group.push(c);
    if (group.length > best.length) best = group;
  }
  return codes.filter((c) => best.includes(c));
}

/** -> the codes that are clear to start beside each other on every answer but capacity ([] when fewer than two). */
export function readyGroup(reading, codes = null) {
  const verdict = new Map((reading.pairs ?? []).map((p) => [pairKey(p.a, p.b), p.verdict]));
  const fits = (a, b) => verdict.get(pairKey(a, b)) === 'independent' && !sharedPerson(reading.entries[a], reading.entries[b]);
  const open = (c) => {
    const e = reading.entries[c];
    return e?.start?.answer === 'candidate' && !e.people.some((p) => p.unavailable) && (!codes || codes.includes(c));
  };
  const groups = (reading.together?.sets ?? []).map((set) => largest(set.filter(open), fits));
  const best = groups.reduce((a, b) => (b.length > a.length ? b : a), []);
  return best.length > 1 ? best : [];
}

// ---- 2. Capacity ------------------------------------------------------------------------------------------------------
/** Why a figure cannot back a "now" claim, or null. */
function notCurrent(what, t, now) {
  if (!t || t.error) return what + ' unavailable' + (t?.error ? ': ' + t.error : '');
  const at = typeof t.at === 'number' ? t.at : Date.parse(t.at ?? '');
  if (!Number.isFinite(at)) return what + ' has no time';
  return t.stale || at > now || now - at > CURRENT_MS ? what + ' is out of date' : null;
}

const hasQuota = (row) => [row.fiveH, row.sevenD].every(w => !w.issue && w.left > 0); // an unread window is null, so it is not quota
const spent = (row) => [row.fiveH,row.sevenD].some(w => !w.issue && w.left === 0);

/** Why the slot count cannot be used, or null. */
function slotGapOf(data, now) {
  const gap = data?.fleetStale ? 'Slot reading is out of date' : notCurrent('Slot reading', data?.times?.slots, now);
  if (gap) return gap;
  if (!Number.isInteger(data.active) || !Number.isInteger(data.max) || data.active < 0 || data.max < data.active) return 'Slot count unavailable';
  return Array.isArray(data.agents) && data.agents.length === data.active ? null : 'The slot count and the job list disagree';
}

const slotShortfall = (size, { active, max }) => {
  if (active >= max) return 'All ' + max + ' slots are in use';
  return max - active < size ? 'Only ' + (max - active) + ' of ' + max + ' slots free' : null;
};

const hasSeat = (slot) => Boolean(slot?.id) && typeof slot.seat === 'string' && slot.seat.trim() !== '';

/**
 * `data` is the Overview model (model.js). `data.slots`, when a reader names them, is [{id, seat, free}].
 * -> {state: 'free' | 'none' | 'unconfirmed', text, facts}. A seat's quota and the slot count are two readings, so each
 * shortfall is its own line in `facts`. Neither says how many steps can start until free slots are matched to seats:
 * without that match (no list, an empty list, or too few free slots known while one has no seat) the state is 'unconfirmed'.
 */
export function capacityFor(size, data, now = Date.now()) {
  const seats = seatRows(data?.seats, now)?.active ?? [];
  const seatGap = notCurrent('Seat reading', data?.times?.seats, now) ?? (seats.length ? null : 'No active seat in the reading');
  const slotGap = slotGapOf(data, now);
  const facts = [!seatGap && seats.every(spent) ? 'No seat has quota left' : null, slotGap ? null : slotShortfall(size, data)].filter(Boolean);
  const answer = (state, text) => ({ state, text, facts: facts.filter((f) => f !== text) });
  if (seatGap || slotGap) return answer('unconfirmed', seatGap ?? slotGap);
  const slots = Array.isArray(data.slots) ? data.slots : [];
  const usable = new Set(seats.filter((s) => s.status === 'active' && hasQuota(s)).map((s) => s.title));
  const ambiguous = new Set();
  const names = new Set();
  const bindings = new Map();
  for (const seat of seats) {
    if (names.has(seat.title)) usable.delete(seat.title);
    names.add(seat.title);
  }
  for (const slot of slots) {
    if (!hasSeat(slot)) continue;
    const prior = bindings.get(slot.id);
    if (prior && (prior.seat !== slot.seat || prior.free !== slot.free)) ambiguous.add(slot.id);
    bindings.set(slot.id, slot);
  }
  if (ambiguous.size) return answer('unconfirmed','Conflicting slot assignments');
  const free = new Set(slots.filter((s) => hasSeat(s) && s.free === true && usable.has(s.seat)).map((s) => s.id));
  if (!facts.length && new Set(slots.filter(s => s?.free === true).map(s => s.id)).size > data.max - data.active) return answer('unconfirmed','Free slot readings disagree');
  if (!facts.length && free.size >= size) return answer('free', free.size + ' free slots on seats with quota');
  if (!slots.length || !slots.every(hasSeat)) return answer('unconfirmed', 'The reading does not say which seat each free slot is on');
  return answer('none', facts[0] ?? 'Only ' + free.size + ' free slots on seats with quota');
}

/** The capacity answer in one line: unconfirmed is said first, then each known shortfall by itself. */
export const capacityLine = ({ state, text, facts }) => [state === 'unconfirmed' ? 'Unconfirmed' : null, text, ...facts].filter(Boolean).join('. ') + '.';

// ---- 3. The answer ----------------------------------------------------------------------------------------------------
/** A start reason in a few words, for a row or the home line. The full text stays in the drawer. */
export function shortReason(reason, entry) {
  if (reason.kind === 'dependency') return 'Waits on earlier steps';
  if (reason.kind === 'people') return 'Decision or hold open';
  if (reason.kind === 'record') return 'Record needs checking';
  if (entry?.scope && !entry.scope.files) return 'File scope unknown';
  return entry?.overlaps?.length ? 'Shares files with running work' : 'Running work has unknown files';
}

const ORDER = ['Decision or hold open', 'Record needs checking', 'Shares files with running work', 'File scope unknown', 'Running work has unknown files'];

/** Why no group is ready: the reason most of the clear steps share, the weightier one on a tie. */
function groupReason(reading, codes) {
  const clear = Object.values(reading.entries).filter((e) => e.kind === 'open' && !e.waits.length && (!codes || codes.includes(e.code)));
  if (!clear.length) return 'No step is clear of dependencies';
  const counts = new Map();
  for (const e of clear) for (const text of new Set(e.start.reasons.map((r) => shortReason(r, e)))) counts.set(text, (counts.get(text) ?? 0) + 1);
  const ready = clear.filter((e) => e.start.answer === 'candidate');
  const isReady = (c) => ready.some((e) => e.code === c);
  if ((reading.together?.unconfirmed ?? []).some((p) => isReady(p.a) && isReady(p.b))) return 'Ready steps have links that are not confirmed';
  if (ready.length > 1) return ready.some((e) => e.people.some((p) => p.unavailable || p.person)) ? 'The same people are needed' : 'Ready steps overlap or have no recorded link';
  const top = [...counts].sort((a, b) => b[1] - a[1] || ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]))[0];
  return top?.[0] ?? 'Only one step is ready';
}

function readingGap(reading, { error, now }) {
  if (error) return 'Reading out of date';
  if (!(now - Date.parse(reading.observedAt) <= CURRENT_MS)) return 'Reading out of date';
  return reading.complete ? null : 'Some sources could not be read';
}

/**
 * Can a group start together now? `codes` narrows which steps may be in the group; the checks against running work are
 * already in each step's own start answer and are never narrowed.
 */
export function availability(reading, data, { codes = null, error = null, now = Date.now() } = {}) {
  const group = readyGroup(reading, codes);
  const capacity = capacityFor(Math.max(2, group.length), data, now);
  const gap = readingGap(reading, { error, now });
  if (gap) return { confirmed: false, group: [], reason: gap, capacity };
  if (!group.length) return { confirmed: false, group, reason: groupReason(reading, codes), capacity };
  if (capacity.state === 'free') return { confirmed: true, group, reason: null, capacity };
  return { confirmed: false, group, reason: capacity.state === 'none' ? capacity.text : ['Capacity unconfirmed', ...capacity.facts].join('. '), capacity };
}
