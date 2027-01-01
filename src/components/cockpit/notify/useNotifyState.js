/**
 * useNotifyState.js — COMP-COCKPIT-NOTIFY-ACTIONS-1: ONE shared client view of Compose's notify list for every component
 * (chip, tray, banner, inbox drawer, WHAT line, NOW drawer, ops strip, Day ribbon).
 *
 * The read rides on the shared fleet poll: every GET /api/fleet body carries `notify: {v, entries}` (fleet-routes.js),
 * so there is no second loop and it already pauses while the document is hidden (`fleetPoller.js`). Each own write
 * POSTs /api/notify/state, which answers with the whole new list; that reply is used at once (the "refetch after a
 * write"), until a fleet body generated later arrives. Writes are optimistic: the row moves at once and moves back with
 * the reason shown when the POST fails. The one exception is acknowledging a security row: it moves only once the server
 * has it (`saving` holds its key until then). A phone and the desktop agree within one fleet poll.
 *
 * When the state cannot be read (`notify` missing or `{error}`), the state is `null`: nothing is hidden, the full count
 * stands, and `unavailable` is true so the tray can say so. Never hide anything on an unknown state.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { useFleet } from '../../../lib/fleetPoller.js';
import { wsFetch } from '../../../lib/wsFetch.js';
import { requestKey } from '../../../../lib/decision-place.js';
import { nextEntry } from '../../../../lib/notify-entry.js';
import { withComposeToken } from '../../../lib/compose-api.js';
import { getPageProject } from '../../../lib/pageProject.js';

export const NOTIFY_STATE_URL = '/api/notify/state';
export const OWNER_ANSWER_URL = '/api/fleet/owner-answer';

const subscribers = new Set();
let version = 0;
let latest = null; // {state, generated} from the newest POST reply
const overlay = new Map(); // key -> an `answered` entry not yet on a fleet body, or `{write, at, over}`: a write in flight over it
const errors = new Map(); // key -> reason of the last failed write
const answers = new Map(); // owner-queue id -> {phase, reason?, winning?, channel?, answer?, at?}
const released = new Set(); // keys with a `release` sent for the current ack/dismiss (cleared by the next ack/dismiss or a failed POST)
const failedAt = new Map(); // key -> the poll stamp whose release POST failed
let seats = null; // the seat rows the cost meter polls (published by DayView; never a second poll)
let warnedUnavailable = false;

// A security warning is not hidden on the page's word alone: its acknowledgement shows only once the server has it.
const waitsForServer = (key, write) => write?.action === 'ack' && key.startsWith('security:');

const emit = () => { version += 1; for (const fn of subscribers) fn(); };
const subscribe = (fn) => { subscribers.add(fn); return () => subscribers.delete(fn); };
const snapshot = () => version;

/** Test seam: forget everything the module holds. */
export function resetNotifyState() {
  latest = null;
  overlay.clear();
  errors.clear();
  answers.clear();
  released.clear();
  failedAt.clear();
  seats = null;
  warnedUnavailable = false;
  emit();
}

/** DayView hands over the seat rows `useCostMeterProps` already polls, so "Until reset" needs no second read. */
export function publishSeats(rows) {
  const next = Array.isArray(rows) ? rows : null;
  if (next === seats) return;
  seats = next;
  emit();
}

const t = (iso) => { const v = Date.parse(iso ?? ''); return Number.isFinite(v) ? v : -Infinity; };

/** The base state from the fleet body and the newest POST reply, whichever the server generated later. */
function baseState(fleet) {
  const n = fleet?.notify;
  const fromFleet = n && typeof n.entries === 'object' && n.entries !== null && !n.error ? { v: 1, entries: n.entries } : null;
  if (latest && (!fromFleet || t(latest.generated) >= t(n?.generated ?? fleet?.generated))) return latest.state;
  return fromFleet;
}

/** Drop answered overlays once the fleet body carries the server's own answered entry. */
function settleOverlay(fleet) {
  const entries = fleet?.notify?.entries;
  if (!entries) return;
  for (const [key, e] of overlay) {
    if (e.action === 'answered' && entries[key]?.action === 'answered') overlay.delete(key);
  }
}

// The alert list and the owner queue are one for the whole computer. A write names the project that sent it, so its own
// reply still counts after a switch (wsFetch would otherwise call it not taken). A task's answer belongs to its project.
async function post(url, body) {
  const project = body.task ? null : getPageProject();
  const res = await wsFetch(url, {
    method: 'POST',
    headers: withComposeToken({ 'Content-Type': 'application/json', ...(project ? { 'X-Compose-Workspace-Id': project } : {}) }),
    body: JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  return { res, data };
}

/**
 * One state write. `action` is `ack | snooze | dismiss | restore | release`; `until` (ISO) for a snooze; `meta`
 * `{title, lane, seat, sinceAt, textHash}`. Resolves `{ok, reason?}`; never throws.
 */
export async function writeState(key, action, { until, meta, onFail } = {}) {
  const at = new Date().toISOString();
  const under = overlay.get(key);
  if (waitsForServer(key, { action }) && waitsForServer(key, under?.write)) return { ok: false, reason: 'already being saved' };
  const over = under?.write ? under.over : under ?? null; // an answer the fleet body does not carry yet
  overlay.set(key, { write: { action, until, meta }, at, over });
  errors.delete(key);
  // A new ack/dismiss starts a new alert life: the next release for this key is a new release, not a repeat.
  if (action === 'ack' || action === 'dismiss') released.delete(key);
  emit();
  try {
    const { res, data } = await post(NOTIFY_STATE_URL, { key, action, ...(until ? { until } : {}), ...(meta ? { meta } : {}) });
    if (!res.ok || !data?.ok) throw new Error(data?.error || `the state was not saved (HTTP ${res.status})`);
    latest = { state: { v: 1, entries: data.entries ?? {} }, generated: data.generated };
    overlay.delete(key);
    emit();
    return { ok: true };
  } catch (err) {
    const reason = String(err?.message ?? err);
    if (over) overlay.set(key, over); else overlay.delete(key);
    errors.set(key, reason);
    onFail?.();
    console.warn(`[notify] ${action} ${key} failed: ${reason}`);
    emit();
    return { ok: false, reason };
  }
}

// A person can return to Monitor before the local writer replies. Only the
// exact workspace and posting may delay the receipt read for that task.
const posting = task => task?.workspace ? JSON.stringify([task.workspace, requestKey(task)]) : null;

export function useSendingAnswer(task) {
  const key = posting(task);
  const sending = () => key !== null && answers.get(task.id)?.sendingFor === key;
  return useSyncExternalStore(subscribe, sending, sending);
}

/**
 * Answer an ask (`{choice}` or `{text}`) or resolve a security row (`{resolve: true, text}`) through the owner-queue
 * answer route. The phase per id (`sending | accepted | conflict | rejected | error`) is shared by the tray and the drawer.
 */
export async function answerOwner(id, payload, { answerText } = {}) {
  answers.set(id, { phase: 'sending', sendingFor: posting(payload.task) });
  emit();
  try {
    const { res, data } = await post(OWNER_ANSWER_URL, { id, ...payload });
    if (!res.ok || !data?.reply) throw Object.assign(new Error(data?.error || `the answer route failed (HTTP ${res.status})`), { status: res.status });
    if (data.reply === 'accepted') {
      if (payload.version && (data.version !== payload.version || data.id !== id)) {
        throw new Error('Answer receipt did not match the displayed question. Refresh before retrying.');
      }
      const at = new Date().toISOString();
      const receipt = { at, answer: data.answer ?? answerText ?? '', ...(data.version ? { version: data.version } : {}) };
      const key = `${payload.resolve ? 'security' : 'ask'}:${id}`;
      overlay.set(key, { action: 'answered', ...receipt });
      answers.set(id, { phase: 'accepted', ...receipt });
    } else if (data.reply === 'conflict') {
      answers.set(id, { phase: 'conflict', winning: data.winning_value ?? '', channel: data.channel ?? null });
    } else {
      answers.set(id, { phase: 'rejected', reason: data.reason ?? 'rejected' });
    }
  } catch (err) {
    // COMP-OVERVIEW-4: the HTTP status rides along so a 401 can offer sign-in; only a 401 or 403 proves nothing was
    // recorded (a lost response or an unreadable reply after a write carries no such proof).
    answers.set(id, { phase: 'error', reason: String(err?.message ?? err), ...(err?.status ? { status: err.status } : {}) });
  }
  emit();
  return answers.get(id);
}

/** Send `release` once per ack/dismiss of a key (the source answered and no longer carries the row). */
export function releaseOnce(keys, stamp) {
  for (const key of keys) {
    if (released.has(key) || (stamp !== undefined && failedAt.get(key) === stamp)) continue;
    released.add(key);
    // A failed POST frees the key, but only a LATER poll (a new `stamp`) retries: the failure's own re-render must not loop.
    writeState(key, 'release', { onFail: () => { released.delete(key); failedAt.set(key, stamp); } });
  }
}

/** `{state, unavailable, errors, answers, seats}`; `state` is null while unknown (nothing hidden). */
export function useNotifyState() {
  const { data: fleet } = useFleet();
  const v = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => {
    settleOverlay(fleet);
    const base = baseState(fleet);
    const loaded = fleet != null;
    const unavailable = loaded && !base;
    if (unavailable && !warnedUnavailable) {
      warnedUnavailable = true;
      console.warn('[notify] the notify state is unavailable (no `notify` on /api/fleet): showing everything');
    }
    if (!unavailable) warnedUnavailable = false;
    let state = base;
    if (base && overlay.size) {
      const entries = { ...base.entries };
      for (const [key, e] of overlay) {
        if (waitsForServer(key, e.write)) { if (e.over) entries[key] = e.over; continue; }
        const next = e.write ? nextEntry(e.over ?? entries[key], e.write, e.at) : e;
        if (next) entries[key] = next; else delete entries[key];
      }
      state = { v: 1, entries };
    }
    const saving = new Set([...overlay].filter(([key, e]) => waitsForServer(key, e.write)).map(([key]) => key));
    return { state, unavailable, saving, errors: new Map(errors), answers: new Map(answers), seats };
  // `v` is the module store's version: every write, answer and published seat list re-derives the view.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fleet, v]);
}
