// server/records-mirror-drain.js — COMP-RECORDS-SM-DRAIN-1
//
// 1. What this is
//   The API server sends the records mirror queue (lib/records-sm-mirror.js). The SmartMemory
//   key lives only in this process (server/supervisor.js API_ONLY_ENV), so a shell drain from
//   an ops script has no key and the queue would never go out; this process does it.
//
// 2. Which stores
//   The startup root (COMPOSE_TARGET, else the start cwd) and, when set, COMPOSE_RECORDS_ROOT
//   (the store the ops scripts write through lib/records-cli.js). A store drains only while its
//   own `.compose/compose.json` has `smartmemory.enabled` and `records_mirror` true; that is
//   re-read every tick, so switching it on or off needs no restart (the key still does).
//
// 3. Timing and failures
//   One drain at start, then every `smartmemory.records_mirror_interval_s` seconds of the startup
//   root's block (default 60, floor 5). One drain at a time per process (a busy tick is skipped);
//   each drain sends at most DRAIN_MAX entries. A failed send is one WARNING per failure streak
//   per store (the next WARNING only after a drain succeeds again); nothing here ever throws
//   out of the timer, and the timer never holds the process open.
//
// 4. Route
//   GET /api/records/mirror/status: per store mirrorStatus plus this process's drain state.
//   Loopback only (absent in remote mode), like /api/decisions.

import { join, resolve } from 'node:path';
import { isLoopbackRequest } from './loopback-guard.js';
import { getSmartmemoryConfig } from '../lib/smartmemory-config.js';
import { drainMirror, mirrorConfig, mirrorStatus } from '../lib/records-sm-mirror.js';

export const MIRROR_STATUS_ROUTE = '/api/records/mirror/status';
export const DEFAULT_INTERVAL_S = 60;
export const DRAIN_MAX = 200;
const LOG = '[records-mirror]';

// ── 1. roots and interval ───────────────────────────────────────────────────

/** The stores this process drains: the startup root, plus COMPOSE_RECORDS_ROOT when set (deduped). */
export function drainRoots(startupRoot, env = process.env) {
  const out = [];
  for (const r of [startupRoot, env.COMPOSE_RECORDS_ROOT]) {
    if (typeof r !== 'string' || !r.trim()) continue;
    const abs = resolve(r);
    if (!out.includes(abs)) out.push(abs);
  }
  return out;
}

/** The drain interval in ms from a smartmemory block (records_mirror_interval_s, default 60, floor 5). */
export function intervalMs(cfg) {
  const s = Number(cfg?.records_mirror_interval_s);
  return Math.round((Number.isFinite(s) && s > 0 ? Math.max(5, s) : DEFAULT_INTERVAL_S) * 1000);
}

const dataDirOf = (root) => join(root, '.compose', 'data');

// ── 2. the drainer ──────────────────────────────────────────────────────────

/**
 * Starts the drainer. Returns { tick, stop, state }. `tick()` runs one pass over every store
 * (resolves when done; a pass already running makes it resolve { busy: true }).
 * `drain`, `warn`, `info` and `setInterval` are for tests.
 */
export function startRecordsMirrorDrainer({
  roots, interval, drain = drainMirror, warn = console.warn, info = console.log,
  max = DRAIN_MAX, timers = { setInterval, clearInterval }, runAtStart = true,
} = {}) {
  const state = { running: false, ticks: 0, stores: {} };
  for (const r of roots) state.stores[r] = { last_at: null, last: null, failing: false, error: null };

  async function drainOne(root) {
    const st = state.stores[root];
    const dataDir = dataDirOf(root);
    let quiet = false;
    const streakWarn = (m) => { if (!st.failing) warn(m); else quiet = true; };
    try {
      if (!mirrorConfig(dataDir).enabled) { st.last = { enabled: false }; return; }
      const r = await drain(dataDir, { warn: streakWarn, max });
      st.last_at = new Date().toISOString();
      st.last = r;
      if (r.failed || r.locked) {
        st.failing = true;
        st.error = r.failed === 'links' ? 'supersede links failed (retried next drain)' : r.failed ? `send of ${r.failed} failed` : 'lock held by another drain';
        if (quiet) return;
      } else {
        if (st.failing) info(`${LOG} ${root}: drain ok again (${r.sent} sent, ${r.left} left)`);
        else if (r.sent) info(`${LOG} ${root}: ${r.sent} sent, ${r.left} left`);
        st.failing = false;
        st.error = null;
      }
    } catch (err) {
      if (!st.failing) warn(`${LOG} WARNING: drain of ${root} failed (${err.message}); its entries stay queued, not mirrored yet`);
      st.failing = true;
      st.error = err.message;
      st.last_at = new Date().toISOString();
    }
  }

  async function tick() {
    if (state.running) return { busy: true };
    state.running = true;
    try {
      for (const root of roots) await drainOne(root);
      state.ticks += 1;
      return { busy: false };
    } finally {
      state.running = false;
    }
  }

  const handle = timers.setInterval(() => { tick().catch(() => {}); }, interval);
  handle?.unref?.();
  if (runAtStart) tick().catch(() => {});
  return { tick, state, stop: () => timers.clearInterval(handle) };
}

// ── 3. wiring for server/index.js ───────────────────────────────────────────

/**
 * Starts the drainer for the process's stores and mounts the status route. Never throws:
 * a failure to start is one WARNING and the route still answers.
 */
export function attachRecordsMirrorDrain(app, { remote = false, startupRoot, env = process.env, deps = {} } = {}) {
  const roots = drainRoots(startupRoot, env);
  let drainer = null;
  try {
    const interval = intervalMs(getSmartmemoryConfig(startupRoot));
    drainer = startRecordsMirrorDrainer({ roots, interval, ...deps });
    const on = roots.filter((r) => mirrorConfig(dataDirOf(r)).enabled);
    (deps.info ?? console.log)(`${LOG} drainer every ${interval / 1000} s; mirror on for ${on.length ? on.join(', ') : 'no store yet'}`);
  } catch (err) {
    (deps.warn ?? console.warn)(`${LOG} WARNING: drainer did not start (${err.message}); queued records are not sent by this server`);
  }
  if (remote) return { drainer, mounted: false };
  app.get(MIRROR_STATUS_ROUTE, (req, res) => {
    if (!isLoopbackRequest(req)) return res.status(403).json({ error: 'loopback only' });
    const stores = roots.map((root) => {
      const run = drainer?.state.stores[root] ?? null;
      try { return { root, ...mirrorStatus(dataDirOf(root)), drain: run }; } catch (err) {
        return { root, error: err.message, drain: run };
      }
    });
    res.json({ drainer: drainer ? { running: drainer.state.running, ticks: drainer.state.ticks } : null, stores });
  });
  return { drainer, mounted: true };
}
