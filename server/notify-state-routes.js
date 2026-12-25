/**
 * notify-state-routes.js — COMP-COCKPIT-NOTIFY-ACTIONS-1: Compose's own notify list, the state behind the alert and
 * inbox actions (acknowledge, snooze, dismiss, restore, release, and `answered` from the answer route).
 *
 * File: `~/.compose/notify-state.json` (env `COMPOSE_NOTIFY_STATE` overrides). Home-scoped, because the per-project data
 * dir moves on a project switch and an acknowledgement is about the fleet, not a project. Every change is made to the
 * file read under its lock and replaces it whole (lib/fenced-file.js), so the servers of two projects share it. Entries older than 30 days pruned on every write.
 * Shape: `{v: 1, entries: {<key>: {action, at, until?, title?, lane?, seat?, sinceAt?, textHash?, answer?, first?, unit?, was?, answered?}}}`.
 * `answered` is the answer a row had before it was put away; Restore and release put it back (lib/notify-entry.js).
 *
 *   GET  /api/notify/state  -> {v, entries, generated}
 *   POST /api/notify/state  {key, action, until?, meta?} -> {ok, v, entries, generated}   (requireSensitiveOrPaired)
 *
 * The same state rides on every GET /api/fleet body as `notify` (fleet-routes.js), so the cockpit reads it on the
 * fleet poll it already runs. `answered` is never accepted here: only the answer route writes it (`store.answered`).
 * `release` keeps a tombstone (`action: 'released'`, `was`) so the Day ribbon can still draw the cleared mark after its
 * source drops the row; a released key is no longer cleared, so a later row with the same key is a new alert.
 */
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { nextEntry } from '../lib/notify-entry.js';
import { requireSensitiveOrPaired } from './security.js';
import { replaceFileSync } from '../lib/fenced-file.js';
import { isRecord, readJsonFile, setAsideDamaged } from './damaged-file.js';

export const NOTIFY_STATE_ROUTE = '/api/notify/state';
export const PRUNE_MS = 30 * 86_400_000;
export const MAX_SNOOZE_MS = 8 * 86_400_000;
const PREFIXES = ['security:', 'ask:', 'queue:', 'ctx:', 'attention:', 'review:'];
/** Gate keys (gatePublishers.js) hold a project and a gate name, URI-encoded, so they may be longer. `compose-gate:` is an older build's. */
const GATE_PREFIXES = ['stratum-gate:', 'compose-gate@', 'compose-gate:'];
const LOCK_TIMEOUT_MS = 2_000;
const KEY_MAX = 200;
const GATE_KEY_MAX = 600;
const EXACT = ['disk', 'outage'];
const ACTIONS = ['ack', 'snooze', 'dismiss', 'restore', 'release'];
const SECURITY_ACTIONS = ['ack', 'restore', 'release'];
const META = {
  title: (v) => typeof v === 'string' && v.length <= 140,
  lane: (v) => typeof v === 'string' && v.length > 0 && v.length <= 100,
  seat: (v) => typeof v === 'string' && v.length > 0 && v.length <= 40,
  sinceAt: (v) => typeof v === 'string' && Number.isFinite(Date.parse(v)),
  textHash: (v) => typeof v === 'string' && /^[0-9a-f]{8}$/.test(v),
};

export function resolveNotifyStatePath(env = process.env) {
  return env.COMPOSE_NOTIFY_STATE || path.join(homedir(), '.compose', 'notify-state.json');
}

const isGateKey = (key) => typeof key === 'string' && GATE_PREFIXES.some((p) => key.startsWith(p));
const keyMax = (key) => (isGateKey(key) ? GATE_KEY_MAX : KEY_MAX);

/** A known key: at most 200 characters (600 for a gate), a known prefix with something after it, or an exact single-row key. */
export function validKey(key) {
  if (typeof key !== 'string' || key.length === 0 || key.length > keyMax(key)) return false;
  if (EXACT.includes(key)) return true;
  return [...PREFIXES, ...GATE_PREFIXES].some((p) => key.startsWith(p) && key.length > p.length);
}

/** `null` when the request is valid, else the refusal reason. */
export function validateWrite({ key, action, until, meta } = {}, nowMs = Date.now()) {
  if (!validKey(key)) return `key must be at most ${keyMax(key)} characters and start with a known prefix`;
  if (!ACTIONS.includes(action)) return `action must be one of ${ACTIONS.join('|')}`;
  if (key.startsWith('security:') && !SECURITY_ACTIONS.includes(action)) return 'a security row can only be acknowledged, restored or released';
  if (action === 'snooze') {
    const t = typeof until === 'string' ? Date.parse(until) : NaN;
    if (!Number.isFinite(t)) return 'snooze needs until (an ISO time)';
    if (t <= nowMs) return 'until must be in the future';
    if (t - nowMs > MAX_SNOOZE_MS) return 'until must be at most 8 days ahead';
  }
  if (meta != null) {
    if (typeof meta !== 'object' || Array.isArray(meta)) return 'meta must be an object';
    for (const [k, v] of Object.entries(meta)) {
      if (!Object.hasOwn(META, k)) return `meta.${String(k).slice(0, 40)} is not allowed`;
      if (!META[k](v)) return `meta.${k} is invalid`;
    }
  }
  return null;
}

export function createNotifyStateStore({ file = resolveNotifyStatePath(), now = Date.now, warn = console.warn } = {}) {
  let warnedRead = false;

  function read() {
    try {
      const doc = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (doc && typeof doc.entries === 'object' && doc.entries !== null && !Array.isArray(doc.entries)) {
        warnedRead = false;
        return { v: 1, entries: doc.entries };
      }
      throw new Error('no entries object');
    } catch (err) {
      if (err.code !== 'ENOENT' && !warnedRead) {
        warnedRead = true;
        warn(`[notify-state] unreadable ${file}: ${String(err.message).slice(0, 200)}; treating it as empty`);
      }
      return { v: 1, entries: {} };
    }
  }

  /** `change(entries)` alters the entries as they are on disk. */
  function save(change) {
    const cutoff = now() - PRUNE_MS;
    let kept;
    try {
      replaceFileSync(file, () => {
        const { entries } = read();
        const { damaged } = readJsonFile(file, (doc) => isRecord(doc) && isRecord(doc.entries));
        if (damaged) setAsideDamaged(file, damaged, 'notify-state');
        change(entries);
        kept = Object.fromEntries(Object.entries(entries).filter(([, e]) => Date.parse(e?.at ?? '') >= cutoff));
        return JSON.stringify({ v: 1, entries: kept }, null, 2);
      }, { timeoutMs: LOCK_TIMEOUT_MS });
    } catch (err) {
      throw new Error(`Failed to persist notify state: ${err.message}`);
    }
    return { v: 1, entries: kept };
  }

  const stamp = () => new Date(now()).toISOString();

  return {
    file,
    get: () => read(),
    /** `{ok: true, state}` or `{ok: false, status, reason}`. */
    apply(body) {
      const reason = validateWrite(body, now());
      if (reason) return { ok: false, status: 400, reason };
      const { key, action, until, meta } = body;
      const state = save((entries) => {
        const next = nextEntry(entries[key], { action, until: action === 'snooze' ? new Date(Date.parse(until)).toISOString() : null, meta }, stamp());
        if (next) entries[key] = next;
        else delete entries[key];
      });
      return { ok: true, state };
    },
    /** The answer route's write: `{action: 'answered', at, answer, first?, unit?, ts?}` (`unit` = the work the question held; `ts` = the answered queue record's, so a re-ask is not hidden); keeps a prior `sinceAt` for the ribbon. */
    answered(key, { answer, first, unit, ts } = {}) {
      return save((entries) => {
        const prev = entries[key] ?? null;
        entries[key] = {
          action: 'answered',
          at: stamp(),
          answer: String(answer ?? '').slice(0, 1200),
          ...(first ? { first: String(first).slice(0, 140) } : {}),
          ...(typeof unit === 'string' && unit ? { unit: unit.slice(0, 200) } : {}),
          ...(Number.isFinite(ts) ? { ts } : {}),
          ...(prev?.sinceAt ? { sinceAt: prev.sinceAt } : {}),
        };
      });
    },
  };
}

/** Mount GET/POST /api/notify/state; returns the store (fleet-routes.js puts it on /api/fleet and the answer route writes `answered`). */
export function attachNotifyStateRoutes(app, { env = process.env, store, now = Date.now, warn = console.warn } = {}) {
  const st = store ?? createNotifyStateStore({ file: resolveNotifyStatePath(env), now, warn });
  app.get(NOTIFY_STATE_ROUTE, (_req, res) => {
    res.set('cache-control', 'no-store');
    res.json({ ...st.get(), generated: new Date(now()).toISOString() });
  });
  app.post(NOTIFY_STATE_ROUTE, requireSensitiveOrPaired, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const keyLog = JSON.stringify(String(body.key ?? '')).slice(0, 220);
    let out;
    try {
      out = st.apply(body);
    } catch (err) {
      warn(`[notify-state] write failed for ${keyLog}: ${String(err.message).slice(0, 200)}`);
      return res.status(500).json({ ok: false, error: 'the notify state could not be written' });
    }
    if (!out.ok) {
      warn(`[notify-state] refused ${keyLog}: ${out.reason}`);
      return res.status(out.status).json({ ok: false, error: out.reason });
    }
    res.set('cache-control', 'no-store');
    return res.json({ ok: true, ...out.state, generated: new Date(now()).toISOString() });
  });
  return st;
}
