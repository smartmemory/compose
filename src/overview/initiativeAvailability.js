/**
 * initiativeAvailability.js (COMP-INITIATIVE-PATHS): the one rule for "can start together now", used by the home line and the
 * Initiatives page. Dependencies, files, people and capacity stay four separate answers; a group is confirmed only when
 * every one of them is known and good. Pure: it reads, it never launches anything.
 *
 * 1. The group: steps that are clear, with known separate files, no open hold and no shared person
 * 2. Capacity: one distinct free slot per step, on an active seat with quota left
 *    2b. How many can start at once: one upper bound and its words, for the Overview and the Roadmap
 * 3. The answer: {confirmed, group, reason, capacity, starts}
 */
import { seatRows, QUOTA_AGE_MS } from './seats.js';
import { notReadWords } from '../lib/sourceWords.js';
import { checkReason } from './initiativePick.js';

/** Default by job-13-opus, not owner-set: a capacity or graph reading older than this makes no "now" claim. */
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
  if (!t) return what + ' unavailable';
  if (t.error) return what + (notReadWords(t.error) === 'not found' ? ' not found' : ' unavailable'); // the raw text is in the console
  const at = typeof t.at === 'number' ? t.at : Date.parse(t.at ?? '');
  if (!Number.isFinite(at)) return what + ' has no time';
  return t.stale || at > now || now - at > CURRENT_MS ? what + ' is out of date' : null;
}

function allowanceIssue(row) {
  if (row.status !== 'active') return row.why;
  for (const [key, name] of [['fiveH', '5h'], ['sevenD', '7d']]) {
    const w = row[key];
    const why = w.issue || (w.left == null ? 'unavailable' : !w.observedAt ? 'unknown time' : !w.idle && !w.resetsAt ? 'reset unknown' : null);
    if (why) return [row.title, name, w.source, why, w.observedAt].filter(Boolean).join(' · ');
  }
  return null;
}
const spent = (row) => [row.fiveH,row.sevenD].some(w => !w.issue && w.left === 0);

/** Why the slot reading is not from now, or null. */
const slotGapIsAge = (data, now) => (data?.fleetStale ? 'Slot reading is out of date' : notCurrent('Slot reading', data?.times?.slots, now));

/** Why the slot count cannot be used, or null. */
function slotGapOf(data, now) {
  const gap = slotGapIsAge(data, now);
  if (gap) return gap;
  if (!Number.isInteger(data.active) || !Number.isInteger(data.max) || data.active < 0 || data.max < 1) return 'Slot count unavailable';
  return Array.isArray(data.agents) && data.agents.length === data.active ? null : 'The slot count and the job list disagree';
}

const slotShortfall = (size, { active, max }) => {
  if (active > max) return active + ' of ' + max + ' slots are in use, so no slot is free';
  if (active >= max) return 'All ' + max + ' slots are in use';
  return max - active < size ? 'Only ' + (max - active) + ' of ' + max + ' slots free' : null;
};

const hasSeat = (slot) => Boolean(slot?.id) && typeof slot.seat === 'string' && slot.seat.trim() !== '';

// A trustworthy aggregate can report occupancy even when the source does not
// associate seats with slots. Contradictory details invalidate that aggregate.
export function slotEvidence(data, now = Date.now()) {
  const gap = slotGapOf(data, now);
  if (gap) return { gap, free: null };
  const slots = Array.isArray(data.slots) ? data.slots : [];
  const bindings = new Map();
  for (const slot of slots) {
    if (!slot?.id) continue;
    const prior = bindings.get(slot.id);
    if (prior && (prior.seat !== slot.seat || prior.free !== slot.free))
      return { gap: 'Conflicting slot assignments', free: null };
    bindings.set(slot.id, slot);
  }
  const free = Math.max(0, data.max - data.active); // jobs started by hand can put more to work than there are slots
  const known = [...bindings.values()];
  if (known.length > Math.max(data.max, data.active) || known.filter(s => s.free === true).length > free ||
      known.filter(s => s.free === false).length > data.active)
    return { gap: 'Slot assignments disagree with the fleet count', free: null };
  return { free, bindings: known };
}

/** Is every active seat of a current reading spent? Seats of other providers may be missing from it, so it is never a zero. */
const allSpent = (data, seats, now) => !notCurrent('Seat reading', data?.times?.seats, now) && seats.length > 0 && seats.every(spent);

// The slots reported by the scripts backend cover a specific pool. Its bound
// does not limit other providers, and their seats cannot fill those slots.
const inPool = (seat, data) => data?.slotScope !== 'detached-claude' || seat.vendor === 'claude';
const poolSeats = (data, now) => seatRows(data?.seats, now)?.active.filter(s => inPool(s, data));
const pool = data => data?.slotScope === 'detached-claude' ? { scope: 'Detached Claude jobs' } : {};
/** What "no seat" is a statement about. A pool of Claude seats only says nothing about another provider, so it names itself. */
const claudeOnly = (seats, data) => data?.slotScope === 'detached-claude' || (seats.length > 0 && seats.every((s) => s.vendor === 'claude'));
const seatNoun = (claude) => (claude ? 'Claude seat' : 'seat');

// ---- 2b. How many can start at once -------------------------------------------------------------------------------------
/** Why the seats of a reading say nothing about room, or null when at least one seat has a current number. */
function seatGapOf(data, now) {
  const seats = poolSeats(data, now);
  if (!seats) return 'Seat reading unavailable';
  const gap = notCurrent('Seat reading', data?.times?.seats, now);
  if (gap) return gap;
  const noun = seatNoun(claudeOnly(seats, data));
  if (!seats.length) return 'No active ' + noun + ' in the reading';
  return seats.some((s) => !allowanceIssue(s) || spent(s)) ? null : 'No ' + noun + ' has a current allowance reading';
}

/** The slots of one reading, as startBound needs them. */
export function slotFacts(data, now = Date.now()) {
  const { free, gap = null } = slotEvidence(data, now);
  return { ...pool(data), ...(claudeOnly(poolSeats(data, now) ?? [], data) && { claude: true }), free, gap, max: data?.max ?? null, seatGap: seatGapOf(data, now), full: free === 0 ? slotShortfall(1, data) : null, spent: allSpent(data, poolSeats(data, now) ?? [], now) };
}

/**
 * The one upper bound for "how many can start now" (A04-N4). It uses only what is known, so it is never too low, and names
 * beside the number what is not known. `work` = undefined (slots only), null (its holds were not read) or {total, clear, waveSteps}:
 * the pieces clear of holds, and how many of those only start as a step of a wave. The wave limit holds for those alone.
 * -> {most: number|null, why, beside: [sentence]}
 */
export function startBound(facts, work, waveLimit) {
  const result = bound(facts, work, waveLimit);
  return facts.scope ? { ...result, scope: facts.scope } : result;
}

function bound({ free, gap, max, full, seatGap, spent: noQuota, claude }, work, waveLimit) {
  const quota = noQuota ? 'No ' + seatNoun(claude) + ' has quota left' : null;
  const say = (...parts) => parts.filter(Boolean).join('. ');
  if (free === 0) return { most: 0, why: say(full ?? 'No slot is free', quota), beside: [] };
  if (work === null) return { most: null, why: 'The holds could not be read', beside: [] };
  const { max: limit, running } = waveLimit ?? {};
  const places = !work?.waveSteps || !Number.isSafeInteger(limit) ? Infinity : Math.max(0, limit - (Number.isSafeInteger(running) ? running : 0));
  const ready = work ? work.clear - work.waveSteps + Math.min(work.waveSteps, places) : Infinity;
  const clear = work && work.clear + ' of ' + work.total + ' clear of holds';
  const taken = work && places < work.waveSteps ? (places ? 'Only ' + places + ' wave ' + (places === 1 ? 'place' : 'places') : 'No wave place') + ' left' : null;
  if (ready === 0) return { most: 0, why: say(clear, taken), beside: [] };
  if (free == null) return { most: null, why: gap ?? 'Slot count unavailable', beside: [] };
  return {
    most: Math.min(free, ready),
    why: say([free + ' of ' + max + ' slots free', clear].filter(Boolean).join(', '), taken, quota, seatGap && seatGap + ', so it is not known whether any ' + seatNoun(claude) + ' has room'),
    beside: [
      work?.waveSteps > 0 && !Number.isSafeInteger(running) && 'It could not be read how many wave places are taken',
      'It is not known which seat each free slot is on',
      'Seats, reservations and the day budget are checked when a job starts',
    ].filter(Boolean),
  };
}

/** The bound in words, never a promise. `what` = 'of the first wave', or [one, many] such as ['more job', 'more jobs']. */
export function startWords(starts, what) {
  return (starts.scope ? starts.scope + ' · ' : '') + boundWords(starts, what);
}

/** For the detail directly beneath the named pool. Standalone estimates use startWords. */
export function boundWords({ most, why }, what) {
  const [one, many] = Array.isArray(what) ? what : [what, what];
  if (most == null) return 'How many ' + many + ' can start now is not known. ' + why + '.';
  if (most === 0) return '0 ' + many + ' can start now. ' + why + '.';
  return 'At most ' + most + ' ' + (most === 1 ? one : many) + ' can start now, maybe fewer. ' + why + '.';
}
export const MORE_JOBS = ['more job', 'more jobs'];
export const besideWords = ({ beside }) => beside.map((text) => text + '.').join(' ');

// Quota and occupancy are necessary but only a current launcher admission
// can establish that the named seats may take this many jobs together.
export function capacityFor(size, data, now = Date.now()) {
  const seats = poolSeats(data, now) ?? [];
  const seatGap = notCurrent('Seat reading', data?.times?.seats, now) ?? (seats.length ? null : 'No active ' + seatNoun(claudeOnly(seats, data)) + ' in the reading');
  const slots = Array.isArray(data?.slots) ? data.slots : [];
  const aggregate = slotGapOf(data, now);
  const shortfall = aggregate ? null : slotShortfall(size, data);
  const facts = [allSpent(data, seats, now) ? 'No ' + seatNoun(claudeOnly(seats, data)) + ' has quota left' : null, shortfall].filter(Boolean);
  const answer = (state, text) => ({ ...pool(data), state, text, facts: facts.filter((f) => f !== text) });
  // No free slot is a no by itself: the seats cannot change it.
  if (slotEvidence(data, now).free === 0) return answer('none', shortfall);
  if (seatGap || aggregate) return answer('unconfirmed', seatGap ?? aggregate);
  if (!slots.length || !slots.every(hasSeat)) return answer('unconfirmed', 'The reading does not say which seat each free slot is on');
  const {gap, bindings} = slotEvidence(data, now);
  if (gap) return answer('unconfirmed',gap);
  if (facts.length) return answer('none',facts[0]);
  const accounts = new Map();
  for (const seat of seats) {
    if (accounts.has(seat.title)) return answer('unconfirmed','Duplicate seat identity');
    accounts.set(seat.title, seat);
  }
  const free = new Set();
  for (const slot of bindings) {
    if (typeof slot.free !== 'boolean') return answer('unconfirmed', 'Slot occupancy unavailable');
    if (!slot.free) continue;
    const seat = accounts.get(slot.seat);
    if (!seat) return answer('unconfirmed', 'No reading for seat ' + slot.seat);
    if (spent(seat)) continue;
    const issue = allowanceIssue(seat);
    if (issue) return answer('unconfirmed',issue);
    if (free.has(slot.seat)) return answer('unconfirmed','Several slots share a seat');
    free.add(slot.seat);
  }
  if (free.size < size) return answer('none', 'Only ' + free.size + ' free slots on seats with quota');
  const admission = data.admission;
  const allowed = Array.isArray(admission?.seats) ? admission.seats.filter(id=>free.has(id)) : [];
  if (notCurrent('Admission',admission,now) || !Number.isSafeInteger(admission.maxStarts) ||
      admission.maxStarts < size || new Set(allowed).size < size)
    return answer('unconfirmed', 'Launcher has not confirmed the day budget, reservations and seat limits');
  return answer('free', Math.min(admission.maxStarts, new Set(allowed).size) + ' free slots on seats with quota');
}

/** The capacity answer in one line: unconfirmed is said first, then each known shortfall by itself. */
export const capacityReason = ({ state, text, facts }) => [state === 'unconfirmed' ? 'Unconfirmed' : null, text, ...facts].filter(Boolean).join('. ') + '.';
export const capacityLine = (fit) => (fit.scope ? fit.scope + ' · ' : '') + capacityReason(fit);

/**
 * What the reading does say about one more job when no "yes" can be given: how many slots are free, which seats have room
 * in both windows, when the next window resets, and what only a start confirms. null when the reading itself is not current.
 */
export function roomFacts(data, now = Date.now()) {
  if (notCurrent('Seat reading', data?.times?.seats, now)) return null;
  const seats = poolSeats(data, now) ?? [];
  const { free } = slotEvidence(data, now);
  if (!seats.length || free == null) return null;
  const open = seats.filter((s) => !allowanceIssue(s) && !spent(s));
  const resets = seats.flatMap((s) => [s.fiveH, s.sevenD].filter((w) => !w.issue && !w.idle && Date.parse(w.resetsAt) > now)
    .map((w) => ({ seat: s.title, at: w.resetsAt }))).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { noun: seatNoun(claudeOnly(seats, data)), free, max: data.max, open: open.map((s) => s.title), nextReset: resets[0] ?? null };
}

const WINDOWS = [['fiveH', '5 hour'], ['sevenD', '7 day']];
const issueOf = (w) => (w.left == null && w.issue !== 'rate limited' ? 'no reading' : w.issue || (!w.observedAt ? 'the time of the reading is unknown' : !w.idle && !w.resetsAt ? 'reset unknown' : null));

/**
 * COMP-ROOM-FLEET (A06): would the recorded allowance of one seat, once it is released, carry a job that needs these shares of
 * its 5 hour and 7 day windows, before either resets? `needs` = {fiveH, sevenD} in percent of the whole allowance.
 * -> null (no such active seat) or {answer: 'yes'|'no'|'unknown', reasons, left: {fiveH, sevenD}|null, resets: [{name, at}], slots}.
 * A known shortfall is "no" even when the other window is not known. Slots are a second question: a release frees at most
 * the one slot its job held, a reset frees none. It reads only: nothing is started, reserved or asked of the launcher.
 */
export function afterRelease(seatKey, needs, data, now = Date.now()) {
  const seat = seatRows(data?.seats, now)?.active.find((s) => s.key === seatKey);
  if (!seat) return null;
  const slot = inPool(seat, data) ? slotEvidence(data, now)
    : { free: null, gap: 'the slot reading covers detached Claude jobs only' };
  const slots = slot.free == null ? { free: null, max: null, why: slot.gap } : { free: slot.free, max: data.max };
  const resets = WINDOWS.map(([k, name]) => ({ name, at: seat[k].resetsAt })).filter((r) => Date.parse(r.at) > now);
  const answer = (a, reasons, left = null) => ({ answer: a, reasons, left, resets, slots });
  const old = notCurrent('Seat reading', data?.times?.seats, now);
  if (old) return answer('unknown', [old]);
  if (seat.status !== 'active') return answer('unknown', ['Seat status uncertain: ' + seat.why]);
  const short = WINDOWS.filter(([k]) => !issueOf(seat[k]) && seat[k].left < needs[k])
    .map(([k, name]) => {
      const n = Math.ceil(needs[k] - seat[k].left);
      return name + ' allowance is short by ' + n + (n === 1 ? ' point (' : ' points (') + Math.floor(seat[k].left) + '% left)';
    });
  // Active may exceed the limit (5 of 4): then one release still leaves none.
  if (inPool(seat, data) && Number.isInteger(data?.active) && Number.isInteger(data.max) && !slotGapIsAge(data, now) && data.active > data.max)
    short.push(data.active + ' of ' + data.max + ' slots are in use, so one release still leaves none free');
  if (short.length) return answer('no', short);
  const gaps = WINDOWS.filter(([k]) => issueOf(seat[k])).map(([k, name]) => name + ' allowance: ' + issueOf(seat[k]));
  if (gaps.length) return answer('unknown', gaps);
  return answer('yes', [], { fiveH: Math.floor(seat.fiveH.left - needs.fiveH), sevenD: Math.floor(seat.sevenD.left - needs.sevenD) });
}

// ---- 3. The answer ----------------------------------------------------------------------------------------------------
/** A start reason in a few words, for a row or the home line. The full text stays in the drawer. */
export function shortReason(reason, entry) {
  if (reason.kind === 'dependency') return 'Waits on earlier steps';
  if (reason.kind === 'people') return 'Decision or hold open';
  if (reason.kind === 'record') return 'Record needs checking';
  if (entry?.scope && !entry.scope.files) return 'File scope unknown';
  return entry?.overlaps?.length ? 'Shares files with work in progress' : 'Work in progress has unknown files';
}

const ORDER = ['Decision or hold open', 'Record needs checking', 'Shares files with work in progress', 'File scope unknown', 'Work in progress has unknown files'];

/** Why no group is ready: the reason most of the clear steps share, the weightier one on a tie. */
function groupReason(reading, codes) {
  const clear = Object.values(reading.entries).filter((e) => e.kind === 'open' && !e.waits.length && (!codes || codes.includes(e.code)));
  if (!clear.length) {
    const all = Object.values(reading.entries); const here = (e) => !codes || codes.includes(e.code);
    const check = all.find((e) => e.kind === 'conflict' && (here(e) || all.some((x) => here(x) && x.waits.includes(e.code))));
    const why = check && checkReason(check);
    return 'No step is clear of dependencies' + (why ? '. ' + (check.title ?? check.code) + ': ' + why.slice(0, -1) : '');
  }
  const counts = new Map();
  for (const e of clear) for (const text of new Set(e.start.reasons.map((r) => shortReason(r, e)))) counts.set(text, (counts.get(text) ?? 0) + 1);
  const ready = clear.filter((e) => e.start.answer === 'candidate');
  const isReady = (c) => ready.some((e) => e.code === c);
  if ((reading.together?.unconfirmed ?? []).some((p) => isReady(p.a) && isReady(p.b))) return 'Ready steps have links that are not confirmed';
  if (ready.length > 1) return ready.some((e) => e.people.some((p) => p.unavailable || p.person)) ? 'The same people are needed' : 'Ready steps overlap or have no recorded link';
  const top = [...counts].sort((a, b) => b[1] - a[1] || ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]))[0];
  return top?.[0] ?? 'Only one step is ready';
}

/** Why the group is not confirmed: the bound when there is one, otherwise the reason. It ends with a full stop. */
export const unconfirmedWords = ({ starts, reason }) => (starts?.most == null ? reason + '.' : startWords(starts, 'of these steps'));

function readingGap(reading, { error, now }) {
  if (error) return 'Reading out of date';
  if (Date.parse(reading.observedAt) > now || !(now - Date.parse(reading.observedAt) <= CURRENT_MS)) return 'Reading out of date';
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
  const starts = startBound(slotFacts(data, now), { total: group.length, clear: group.length, waveSteps: 0 });
  return { confirmed: false, group, reason: capacity.state === 'none' ? capacity.text : ['Capacity unconfirmed', ...capacity.facts].join('. '), capacity, starts };
}
