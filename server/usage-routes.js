/**
 * usage-routes.js — GET /api/usage/stats (COMP-OBS-STATS-1).
 *
 * Read-only aggregates for the cockpit Usage view over the current workspace's
 * dispatch ledger, joined to build-history.jsonl by build id. The numbers come
 * from collectDispatchMetrics (lib/dispatch-metrics.js) so the page and
 * `compose metrics` share one aggregator. Not an extension of GET /api/builds,
 * which is limit-bounded and returns raw records (design D4).
 *
 * Query: from=<iso> (optional, inclusive), to=<iso> (optional, exclusive,
 * default now), compare=1 (needs from: adds the preceding window of equal
 * length). Mounted under /api, so it sits behind the same remote auth gate as
 * the other /api routes; no secret or env value is read or returned.
 *
 * GET /api/usage/seats (COMP-COCKPIT-PROCESS-DATA-1): the per-seat quota rows behind the Usage view's
 * "Seats and fleet" scope, from `usage_watch.py status --json` (argv, never a shell; path from
 * COMPOSE_USAGE_WATCH, default ~/.claude/scripts/usage_watch.py). One run takes ~7.5 s (measured
 * 2026-10-31), so it is cached for SEATS_TTL_MS and served stale while one refresh runs. Neither this
 * source nor spend_attr carries per-seat dollars; the day's fleet $ is the sm_status ceiling line the
 * view reads from /api/fleet. A down reader answers 200 with `seats.error`, never a 5xx. Email
 * addresses are cut from account labels.
 *
 * GET /api/usage/credit and GET /api/usage/hourly (COMP-COCKPIT-RIBBON-METER-1): the two readers the Day page's money card
 * needs. `credit` runs `api_credit.py status --json` (COMPOSE_API_CREDIT), `hourly` runs `spend_attr.py series --bucket 1h
 * --json` (COMPOSE_SPEND_ATTR) over today's CLOSED hours only (a warm closed hour is cheap, a window that runs to now takes
 * 8-17 s). Every hour of today is listed with its end and state (contracts/usage-hourly.schema.json), and `GET /api/usage/hourly/calls
 * ?start=<start of a listed hour>` splits one hour's calls by session and by model from the same reading. Both are cached and answer 200 with an `error`, like seats. No balance and no hold flag is ever turned into $0.
 */
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { existsSync } from 'node:fs';
import { collectDispatchMetrics } from '../lib/dispatch-metrics.js';
import { createSourceCache, runReader } from './fleet-routes.js';
import { neverHad } from '../lib/ops-setup.js';
import { getDataDir as defaultGetDataDir, getTargetRoot as defaultGetTargetRoot } from './project-root.js';

export const CREDIT_TTL_MS = 60_000;
export const HOURLY_TTL_MS = 300_000;
export const HOURLY_TIMEOUT_MS = 90_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T/;
export const SEATS_TTL_MS = 60_000;
export const SEATS_TIMEOUT_MS = 30_000;
const EMAIL_RE = /\s*\(?[^\s()@]+@[^\s()]+\)?/g;

const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const iso = (sec) => (pct(sec) !== null && Math.abs(sec) <= 8.64e12 ? new Date(sec * 1000).toISOString() : null);

// Some stream sources are absolute paths to private job logs. Only a source
// category belongs in the public reading.
const sourceKind = (name, fallback) => ['poll','usage','job-stream','stream','usage-api'].includes(name) ? name : fallback;

/** Pure: usage_watch `status --json` -> one row per account, quota windows only (no per-seat $ exists). */
export function seatRows(doc) {
  if (!doc || !Array.isArray(doc.accounts)) throw new Error('usage_watch printed no accounts list');
  return doc.accounts.filter((a) => a && typeof a.id === 'string').map((a) => {
    const w = (key) => {
      const raw = a.windows?.[key];
      const q = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      const row = { used_pct: pct(q.used_pct), resets_at: iso(q.resets_at) };
      if (typeof q.status === 'string') row.status = q.status;
      if ('source_age_s' in q || q.old === true) {
        const time = typeof doc.generated_at === 'number' ? doc.generated_at : Date.parse(doc.generated_at) / 1000;
        // Keep clock skew visible even after the local clock catches up.
        const age = pct(q.source_age_s);
        row.observed_at = age === null ? null : iso(time - age);
        if (age !== null && age < 0) row.clock_skew = true;
        row.old = q.old === true;
      }
      if (typeof q.source === 'string') row.source = sourceKind(q.source, 'usage');
      if (q.stream && typeof q.stream === 'object') {
        row.stream = {
          used_pct: pct(q.stream.used_pct), resets_at: iso(q.stream.resets_at),
          observed_at: iso(q.stream.reading_ts),
          source: sourceKind(q.stream.source, 'job-stream'),
        };
      }
      if (q.wall === true) row.wall = true;
      if (q.idle === true) row.idle = true;
      return row;
    };
    const f = a.fable && typeof a.fable === 'object' ? a.fable : null;
    const cd = a.codex_daily && typeof a.codex_daily === 'object' ? a.codex_daily : null;
    const si = a.seat_idle && typeof a.seat_idle === 'object' ? a.seat_idle : null;
    return {
      id: a.id,
      ...(a.reserved === true ? { reserved: true } : {}),
      label: typeof a.label === 'string' ? a.label.replace(EMAIL_RE, '').trim() : a.id,
      vendor: typeof a.vendor === 'string' ? a.vendor : null,
      status: typeof a.status === 'string' ? a.status : null,
      five_h: w('5h'),
      seven_d: w('7d'),
      today_pts: pct(a.today_pts),
      // COMP-COCKPIT-COST-METER-1: the blocks the cost meter needs, each present only when usage_watch printed it.
      ...(typeof a.retired === 'boolean' ? { retired: a.retired } : {}),
      ...(typeof a.retire_state === 'string' ? { retire_state: a.retire_state } : {}),
      ...(f ? { fable: { used_pct: pct(f.reading?.used_pct), resets_at: iso(f.reading?.resets_at), cap_pct: pct(f.cap_pct), pace_pct: pct(f.pace_pct), over_cap: f.over_cap === true } } : {}),
      ...(cd ? { codex_daily: { cap_pct: pct(cd.cap_pct), state: typeof cd.state === 'string' ? cd.state : null, off: cd.off === true } } : {}),
      ...(si ? { seat_idle: { used_pct: pct(si.used_pct), hours_left: pct(si.hours_left), ready_units: pct(si.ready_units) } } : {}),
    };
  });
}

/** Pure: api_credit `status --json` -> `{balance_usd, hold, reserve_usd, as_of}`; a null balance stays null. */
export function creditRow(doc) {
  if (!doc || typeof doc !== 'object' || !('hold' in doc || 'balance_usd' in doc)) throw new Error('api_credit printed no status');
  // api_credit prints `error` (with balance null, hold true) when its state cannot load: a fault, not an unset balance.
  if (doc.error != null && doc.error !== '') throw new Error(`api_credit reported: ${String(doc.error).slice(0, 200)}`);
  return { balance_usd: pct(doc.balance_usd), hold: doc.hold === true, reserve_usd: pct(doc.reserve_usd), as_of: typeof doc.as_of === 'string' ? doc.as_of : null };
}

const HOUR_MS = 3_600_000;
/** spend_attr counts an hour as closed this long after it ended (its SETTLE): late records still arrive before that. */
const SETTLE_MS = 600_000;
/** `{name: dollars}` -> `[{name, usd}]`, the largest first; null when the source did not say. */
const split = (by) => (by && typeof by === 'object' && !Array.isArray(by)
  ? Object.entries(by).map(([name, usd]) => ({ name, usd: pct(usd) })).sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1)) : null);

/** Pure: spend_attr `series --json` -> `[{start, usd, calls, sessions, models}]`. What it did not state is null. */
export function hourlyRows(doc) {
  if (!doc || !Array.isArray(doc.buckets)) throw new Error('spend_attr printed no buckets');
  return doc.buckets.filter((b) => b && typeof b.start === 'string').map((b) => ({
    start: b.start, usd: pct(b.usd), calls: pct(b.calls), sessions: split(b.by_session), models: split(b.by_engine),
  }));
}

/**
 * Pure: every hour of today up to the one still running, each with `end` and `state`: `complete`, `running` (not over, or over for less
 * than SETTLE_MS) or `not_recorded` (the source has nothing for it, which is not $0).
 */
export function dayHours(doc, nowMs) {
  const known = new Map(hourlyRows(doc).map((row) => [Date.parse(row.start), row]));
  const day = new Date(nowMs); day.setHours(0, 0, 0, 0);
  const rows = [];
  for (let t = Math.floor(day.getTime() / HOUR_MS) * HOUR_MS; t <= nowMs; t += HOUR_MS) {
    const { usd = null, calls = null, sessions = null, models = null } = known.get(t) ?? {};
    const state = t + HOUR_MS + SETTLE_MS > nowMs ? 'running' : usd === null ? 'not_recorded' : 'complete';
    rows.push({ start: localIso(new Date(t)), end: localIso(new Date(t + HOUR_MS)), state, usd, calls, sessions, models });
  }
  return rows;
}

const pad = (n) => String(n).padStart(2, '0');
/** A Date as local ISO with its UTC offset ("2026-10-31T17:00:00+08:00"), the form spend_attr prints and takes. */
export function localIso(d) {
  const off = -d.getTimezoneOffset();
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${off < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/** Today's window: local midnight to the top of the current hour. `null` before the first hour has closed. */
export function closedHoursWindow(nowMs) {
  const to = new Date(nowMs); to.setMinutes(0, 0, 0);
  const from = new Date(to); from.setHours(0);
  return from.getTime() < to.getTime() ? { from: localIso(from), to: localIso(to) } : null;
}

export async function readCredit({ python = 'python3', script, env = process.env, timeoutMs = SEATS_TIMEOUT_MS, run = runReader } = {}) {
  if (!existsSync(script)) throw new Error(`reader missing: ${basename(script)}`);
  const { stdout } = await run([python, script, 'status', '--json'], { timeoutMs, env });
  let doc;
  try { doc = JSON.parse(stdout); } catch { throw new Error('api_credit printed no JSON document'); }
  return creditRow(doc);
}

export async function readHourly({ python = 'python3', script, env = process.env, timeoutMs = HOURLY_TIMEOUT_MS, run = runReader, now = Date.now } = {}) {
  if (!existsSync(script)) throw new Error(`reader missing: ${basename(script)}`);
  const at = now();
  const zone = { time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  const win = closedHoursWindow(at);
  if (!win) return { ...zone, buckets: dayHours({ buckets: [] }, at) };
  const { stdout } = await run([python, script, 'series', '--from', win.from, '--to', win.to, '--bucket', '1h', '--json'], { timeoutMs, env });
  let doc;
  try { doc = JSON.parse(stdout); } catch { throw new Error('spend_attr printed no JSON document'); }
  return { ...zone, buckets: dayHours(doc, at) };
}

export async function readSeats({ python = 'python3', script, env = process.env, timeoutMs = SEATS_TIMEOUT_MS, run = runReader } = {}) {
  if (!existsSync(script)) throw new Error(`reader missing: ${basename(script)}`);
  const { stdout } = await run([python, script, 'status', '--json'], { timeoutMs, env });
  let doc;
  try { doc = JSON.parse(stdout); } catch { throw new Error('usage_watch printed no JSON document'); }
  // usage_watch prints `generated_at` as epoch seconds; older fixtures print an ISO string.
  const generated = typeof doc.generated_at === 'string' ? doc.generated_at : iso(doc.generated_at);
  return { generated_at: generated, seats: seatRows(doc) };
}

/** The reading without the split of each hour, which `/api/usage/hourly/calls` answers. */
function listOnly(reading) {
  if (!Array.isArray(reading.value?.buckets)) return reading;
  return { ...reading, value: { ...reading.value, buckets: reading.value.buckets.map(({ sessions: _s, models: _m, ...row }) => row) } };
}

function parseIso(value, name) {
  if (value === undefined || value === '') return { ms: null };
  if (typeof value !== 'string' || !ISO_RE.test(value) || Number.isNaN(Date.parse(value))) {
    return { error: `${name} must be an ISO 8601 timestamp` };
  }
  return { ms: Date.parse(value) };
}

function usageFor(root, dataDir, fromMs, toMs) {
  const report = collectDispatchMetrics(root, {
    since: fromMs ?? undefined, to: toMs, buckets: 'day', historyDir: dataDir,
  });
  return report.usage;
}

export function attachUsageRoutes(app, deps = {}) {
  const getTargetRoot = deps.getTargetRoot || defaultGetTargetRoot;
  const getDataDir = deps.getDataDir || defaultGetDataDir;
  const now = deps.now || (() => Date.now());
  const env = deps.env || process.env;
  const home = homedir();
  const tool = (key, file) => env[key] || join(home, '.claude', 'scripts', file);
  const neverSetUp = (key, file) => () => neverHad(tool(key, file), [key], env);
  const seatsLoad = deps.readSeats || (() => readSeats({
    python: env.COMPOSE_FLEET_PYTHON || 'python3',
    script: tool('COMPOSE_USAGE_WATCH', 'usage_watch.py'),
    env,
  }));
  const seatsCache = createSourceCache('usage_watch', seatsLoad, { ttlMs: deps.seatsTtlMs ?? SEATS_TTL_MS, now, logPrefix: '[usage]', neverSetUp: neverSetUp('COMPOSE_USAGE_WATCH', 'usage_watch.py') });

  const creditCache = createSourceCache('api_credit', deps.readCredit || (() => readCredit({
    python: env.COMPOSE_FLEET_PYTHON || 'python3',
    script: tool('COMPOSE_API_CREDIT', 'api_credit.py'),
    env,
  })), { ttlMs: deps.creditTtlMs ?? CREDIT_TTL_MS, now, logPrefix: '[usage]', neverSetUp: neverSetUp('COMPOSE_API_CREDIT', 'api_credit.py') });
  const hourlyCache = createSourceCache('spend_attr', deps.readHourly || (() => readHourly({
    python: env.COMPOSE_FLEET_PYTHON || 'python3',
    script: tool('COMPOSE_SPEND_ATTR', 'spend_attr.py'),
    env,
    now,
  })), { ttlMs: deps.hourlyTtlMs ?? HOURLY_TTL_MS, now, logPrefix: '[usage]', neverSetUp: neverSetUp('COMPOSE_SPEND_ATTR', 'spend_attr.py') });

  // Boot warm: the first read of this source takes ~29 s. Never run at attach (every VisionServer/workspace attaches, tests included).
  // The real server calls the active workspace's visionServer.warmUsage() once from the index.js listen callback; every later read
  // is served from the cache. Exposed as `warm` on the return value (a workspace Router has no `locals`).
  const warm = () => hourlyCache.get().catch(() => {});

  app.get('/api/usage/credit', async (_req, res) => {
    res.json({ v: 1, generated_at: new Date(now()).toISOString(), credit: await creditCache.get() });
  });

  app.get('/api/usage/hourly', async (_req, res) => {
    res.json({ v: 1, generated_at: new Date(now()).toISOString(), hourly: listOnly(await hourlyCache.get()) });
  });

  // The calls behind one listed hour, from the reading the list came from, so the parts belong to the number beside them.
  app.get('/api/usage/hourly/calls', async (req, res) => {
    const start = parseIso(req.query.start, 'start');
    if (start.error || start.ms === null) return res.status(400).json({ error: start.error || 'start must name an hour of the list' });
    const { value, error } = await hourlyCache.get();
    if (!value) return res.status(503).json({ error: `spend by hour could not be read: ${error}` });
    const hour = (value.buckets ?? []).find((b) => Date.parse(b.start) === start.ms);
    if (!hour) return res.status(404).json({ error: 'that hour is not in the list of today' });
    res.json({ v: 1, time_zone: value.time_zone ?? null, hour });
  });

  app.get('/api/usage/seats', async (_req, res) => {
    const seats = await seatsCache.get();
    res.json({ v: 1, generated_at: new Date(now()).toISOString(), seats });
  });

  app.get('/api/usage/stats', (req, res) => {
    const from = parseIso(req.query.from, 'from');
    const to = parseIso(req.query.to, 'to');
    const bad = from.error || to.error;
    if (bad) return res.status(400).json({ error: bad });
    const toMs = to.ms ?? now();
    if (from.ms !== null && from.ms >= toMs) {
      return res.status(400).json({ error: 'from must be before to' });
    }
    const compare = req.query.compare === '1' || req.query.compare === 'true';
    if (compare && from.ms === null) {
      return res.status(400).json({ error: 'compare needs a bounded range (from)' });
    }
    try {
      const root = getTargetRoot();
      const dataDir = getDataDir();
      const current = usageFor(root, dataDir, from.ms, toMs);
      let previous = null;
      let previousRange = null;
      if (compare) {
        const span = toMs - from.ms;
        previousRange = { from: new Date(from.ms - span).toISOString(), to: new Date(from.ms).toISOString() };
        previous = usageFor(root, dataDir, from.ms - span, from.ms);
      }
      res.json({
        v: 1,
        generated_at: new Date(now()).toISOString(),
        // Q1/Q2 (design.md): current workspace only; the ledger holds only
        // dispatches Compose made, never hand-driven sessions.
        scope: { workspace: 'current', spend: 'compose-dispatched' },
        range: { from: from.ms === null ? null : new Date(from.ms).toISOString(), to: new Date(toMs).toISOString() },
        previous_range: previousRange,
        current,
        previous,
      });
    } catch (err) {
      if (err instanceof RangeError) return res.status(400).json({ error: err.message || String(err) });
      // Stable text: an fs error message carries the absolute path of the ledger.
      console.warn(`[usage-routes] stats source unreadable: ${err?.code || err?.name || 'error'}`);
      res.status(500).json({ error: `${err?.code || 'EIO'}: stats source unreadable` });
    }
  });
  return { warm };
}
