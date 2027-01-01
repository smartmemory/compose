/**
 * whatRules.js — COMP-COCKPIT-WHAT-LINE-1: the rule table behind Home's status line. Pure, no React, no network.
 *
 * Raw inputs: `{fleet, agent, index, now, lastVisitAt}`: `fleet` the GET /api/fleet body, `agent` the
 * `compose:agent-status` event detail, `index` the GET /api/units/index body, `now` epoch ms, `lastVisitAt` epoch ms
 * from `readLastVisit(project)` (or null), `notifyState` Compose's notify list (`useNotifyState`, or null). The state word comes from the first row of `WHAT_RULES` that
 * matches. It is never produced by a model; the table is shown on hover so the sentence can be checked by reading it.
 * A count whose source is unknown is `null` (rendered "?"), never 0. The rule inputs `landedInWindow`, `waitingAny` and
 * `isRunning` are tri-state (true, false, null = unknown) for the same reason (COMP-COCKPIT-UNKNOWN-FU-1): a positive known
 * signal still wins, but "Idle" is only said when every input is known false.
 */
import { readerUp, smPanel, runningNow } from '../fleetLogic.js';
import { ownerAsks } from '../notify/notifyLogic.js';

export const MOVING_WINDOW_H = 2;
const LAST_VISIT_KEY = 'compose:lastVisitAt';

const ms = (v) => { const t = Date.parse(v ?? ''); return Number.isFinite(t) ? t : null; };

/** Everything the rules and counts read, derived once from the raw inputs. null = that source is unknown. */
export function whatInputs({ fleet, agent, index, now = Date.now(), lastVisitAt = null, notifyState = null, approvals = undefined, decisions } = {}) {
  const running = runningNow(fleet, agent);
  const units = Array.isArray(index?.units) ? index.units : null;
  const owner = ownerAsks(smPanel(fleet, 'queue')?.value, notifyState, now); // COUNT-ONE-1: the chip's own count; NOTIFY-ACTIONS-1: same state as the chip
  // A08-F4: `approvals` is `waitingApprovals` of the chip's rows: null = not read yet, undefined = the caller has no such source.
  const approvalRows = approvals?.rows?.length ?? 0;
  const approvalsUnread = approvals === null || Boolean(approvals?.unread?.length);
  const reviews = approvals?.followUps?.length ?? 0;
  const reviewsUnread = Boolean(approvals?.followUpsUnread?.length);
  const decisionsUnread = Boolean(decisions?.partial || decisions?.loading);
  const landed = units ? units.map((u) => ms(u?.landedAt)).filter((t) => t !== null) : null;
  const windowStart = now - MOVING_WINDOW_H * 3_600_000;
  const waitingIndex = units ? units.filter((u) => u?.waiting === 'review' || u?.waiting === 'owner').length : null;
  return {
    smUp: readerUp(fleet, 'sm_status'),
    units,
    running,
    isRunning: running.composeWorking || (running.busy ?? 0) > 0 || (running.jobs ?? 0) > 0 ? true : running.fleetKnown ? false : null,
    landedInWindow: landed ? landed.some((t) => t >= windowStart) : null,
    waitingAny: decisions?.count || (waitingIndex ?? 0) + (owner?.n ?? 0) + approvalRows + reviews > 0
      ? true : waitingIndex === null || owner === null || approvalsUnread || reviewsUnread || decisionsUnread ? null : false,
    decisionsUnread, reviewsUnread, otherApprovals: approvals?.other?.length ?? 0,
    landed,
    ownerCount: owner ? owner.n : null,
    approvalRows,
    approvalsUnread,
    lastVisitAt: Number.isFinite(lastVisitAt) ? lastVisitAt : null,
  };
}

const LANDINGS_UNKNOWN = 'the unit index is incomplete or not loaded';
const RUNNING_UNKNOWN = 'the fleet is unreadable';

/** What the inputs cannot say, in words ("the unit index is incomplete"), or null when every rule input is known. */
export function unknownWhat(i) {
  const parts = [];
  if (i.landedInWindow === null) parts.push(LANDINGS_UNKNOWN);
  if (i.waitingAny === null && i.reviewsUnread) parts.push('Cadence reviews could not be read');
  if (i.waitingAny === null && i.decisionsUnread) parts.push('decisions are not all readable');
  if (i.waitingAny === null && (!i.units || i.ownerCount === null || i.approvalsUnread)) parts.push(i.units && i.ownerCount !== null ? 'the approvals are not all readable' : i.units ? 'the owner queue is unreadable' : 'the unit index or the owner queue is unreadable');
  if (i.isRunning === null) parts.push(RUNNING_UNKNOWN);
  return parts.length ? [...new Set(parts)].join('; ') : null;
}

// A positive known signal decides its state whatever else is unknown; only a verdict that needs an unknown input is Unknown.
// Something that waits is "Stalled" only when nothing runs, so without a reading of what runs it decides nothing (C9-G05-4).
const positive = (i) => i.landedInWindow === true || i.isRunning === true || (i.waitingAny === true && i.isRunning === false);

/**
 * Ordered, first match wins. `id` is the stable key (React key, current-row marker); `state` and `when` are the display
 * words for known inputs. `words(i)`, when present, returns `{state, when}` replacing them while an input the words speak
 * about is unknown (COMP-COCKPIT-UNKNOWN-FU-2): a clause about landings appears only when that input is known.
 */
export const WHAT_RULES = [
  { id: 'unknown', state: 'Unknown', when: 'no landing or running agent is known, and a source the answer needs is unknown (the fleet is unreadable, or the unit index is incomplete or not loaded)', test: (i) => !positive(i) && unknownWhat(i) !== null },
  { id: 'moving', state: 'Moving', when: `a unit landed in the last ${MOVING_WINDOW_H} hours`, test: (i) => i.landedInWindow === true },
  {
    id: 'working',
    state: 'Working, nothing landed',
    when: `something is running (Compose's agent, a busy session or a live job) and nothing landed in the last ${MOVING_WINDOW_H} hours`,
    words: (i) => (i.landedInWindow === null
      ? { state: 'Working', when: `something is running (Compose's agent, a busy session or a live job); whether a unit landed in the last ${MOVING_WINDOW_H} hours is unknown because ${LANDINGS_UNKNOWN}` }
      : null),
    test: (i) => i.isRunning === true,
  },
  {
    id: 'stalled',
    state: 'Stalled',
    when: 'nothing is running and at least one unit waits on a review or on you',
    test: (i) => i.waitingAny === true,
  },
  { id: 'idle', state: 'Idle', words: i => i.otherApprovals
    ? { state: 'Other approvals waiting', when: 'no active local work is recorded, but some approvals are outside this project’s count' }
    : null, when: `nothing is running, nothing waits and nothing landed in the last ${MOVING_WINDOW_H} hours, all three known`, test: () => true },
];

/** The matching row of `WHAT_RULES` for raw inputs, with `state`/`when` worded from what is known; the Unknown row also carries `reason`. */
export function whatRule(raw) {
  const i = whatInputs(raw);
  const row = WHAT_RULES.find((r) => r.test(i));
  const out = { ...row, ...(row.words?.(i) ?? {}) };
  return row.id === 'unknown' ? { ...out, reason: unknownWhat(i) } : out;
}

export function whatState(raw) {
  return whatRule(raw).state;
}

/** `{working, waitingReview, waitingYou, landedSinceVisit}`, each a number or null when its source is unknown. */
export function whatCounts(raw) {
  const i = whatInputs(raw);
  const { running } = i;
  return {
    working: running.working, // each worker once, the rows of the Day page's list (A06 F3)
    waitingReview: i.units ? i.units.filter((u) => u?.waiting === 'review').length : null,
    // Everything known to wait on the owner; null when nothing is known to wait and a source was not read (never a false zero).
    waitingYou: (i.ownerCount ?? 0) + i.approvalRows || (i.ownerCount === null || i.approvalsUnread ? null : 0),
    landedSinceVisit: i.landed && i.lastVisitAt !== null ? i.landed.filter((t) => t > newsAfter(i.lastVisitAt)).length : null,
  };
}

/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (A02-N1): the last visit is kept per project, by the project's folder (two folders can share
 * an id). Its value is the time the last answer shown there covers (the index's `asOf`), never the time of leaving: a
 * landing after that answer has not been seen. `project` null = not known yet: no mark is read or written.
 */
export const lastVisitKey = (project) => `${LAST_VISIT_KEY}:${project}`;

// Day counts all lanes. Projects only counts the lanes owned by this folder.
// Scope both the timestamp and same-second receipts, retaining Day's original key.
export const projectVisit = root => root ? 'projects:' + root : null;
// Monitor shows its own changes: opening it must not use up what Day has not shown yet.
export const monitorVisit = root => root ? 'monitor:' + root : null;

/** The stored mark of one project; null when absent or storage throws. One far ahead of the clock is no mark: it would hide every landing until then. */
export function readLastVisit(project, storage) {
  if (!project) return null;
  try {
    const n = Number((storage ?? globalThis.localStorage)?.getItem(lastVisitKey(project)));
    return Number.isFinite(n) && n > 0 && n < Date.now() + 3_600_000 ? n : null;
  } catch { return null; }
}

/** `coversTo`: epoch ms the answer shown last covers; anything else (nothing was shown) leaves the mark where it is. */
export function saveLastVisit(project, coversTo, storage, boundary) {
  if (!project || !Number.isFinite(coversTo)) return;
  try {
    const store = storage ?? globalThis.localStorage;
    if (readLastVisit(project, store) >= coversTo) return; // an older tab left later
    store?.setItem(lastVisitKey(project), String(coversTo));
    if (boundary?.length) store?.setItem(boundaryKey(project), JSON.stringify({ coversTo, boundary }));
    else store?.removeItem?.(boundaryKey(project));
  } catch { /* storage denied */ }
}

// Only remember exact lane, ID and timestamp triples in the final second.
// The timestamp and its boundary always use the same visit identity.
const boundaryKey = project => 'compose:seenLandings:' + project;
export function readBoundary(project, after, storage) {
  if (project && Number.isFinite(after)) {
    try {
      const value = JSON.parse((storage ?? globalThis.localStorage)?.getItem(boundaryKey(project)) ?? 'null');
      if (value?.coversTo === after && Array.isArray(value.boundary)) return new Set(value.boundary);
    } catch { /* A missing or damaged receipt must never hide news. */ }
  }
  return new Set();
}

/** Stamps have whole seconds, answers do not: what is later than this may not have been in the answer the mark stands for. */
export const newsAfter = (mark) => Math.floor(mark / 1000) * 1000 - 1;
