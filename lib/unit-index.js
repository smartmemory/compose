/**
 * unit-index.js — ONE per-unit index of the lane stamp files (COMP-COCKPIT-UNIT-INDEX-1). WHAT-LINE, RULE-PLAIN,
 * RULE-FRESH and INIT-DATA read this instead of each parsing the stamps. A stamp hole is shown as null, never filled in,
 * and never counted as zero: `coverage` says how many recent landings carry each event.
 *
 * Read-only. Paths come from the caller (server/process-routes.js resolves them); no request input reaches a path.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unitMilestones } from './unit-milestones.js';
import { queueSources, laneEvidence } from './queue-sources.js';
import { isExpectedAbsence } from './ops-setup.js';
import { holdsKeys, sayHidden } from './key-files.js';
import { jobReading, readPrograms } from './job-life.js';

const COVERAGE_WINDOW_MS = 48 * 3600 * 1000;
const EVENTS = ['ready', 'dispatched', 'authorDone', 'review', 'gate', 'landed', 'deployed', 'title'];

/**
 * States of a unit that is finished or set aside: nothing waits on its review or on the owner. ONE home; `ribbon-feed.js`
 * imports it. A unit with a `landed_at` is finished too, whatever its state says.
 */
export const DEAD_STATES = ['retired', 'superseded', 'folded', 'parked', 'held', 'closed', 'done', 'cancelled', 'killed'];

/** The two rules behind `waiting`, exported so WHAT-LINE can show them on hover. First match wins. Neither applies to a landed or dead-state unit. */
export const WAITING_RULES = [
  { waiting: 'owner', rule: 'an owner_waits entry has a start and no end, and the unit has not landed or reached a finished state (retired, superseded, folded, parked, held, closed, done, cancelled, killed)' },
  { waiting: 'review', rule: 'author_done_at is set, no review time is set, and the unit has not landed or reached a finished state (retired, superseded, folded, parked, held, closed, done, cancelled, killed)' },
];

/**
 * The unit's title from its brief: the first `# ` heading, minus a leading `<id>` + `:`, ` (`, ` -` or ` —`; 120 chars max.
 * source: cadence/ui/server/sources.mjs:118-134 (copied, not imported across repos).
 */
export function titleFromBrief(text, id) {
  for (const line of String(text).split('\n')) {
    if (!line.startsWith('# ')) continue;
    let t = line.slice(2).trim();
    if (t.startsWith(id)) {
      const rest = t.slice(id.length);
      const m = /^(:| \(| -| —)\s*/.exec(rest);
      if (m) {
        t = rest.slice(m[0].length);
        if (m[1] === ' (' && t.endsWith(')')) t = t.slice(0, -1);
      }
    }
    t = t.trim().slice(0, 120);
    return t || null;
  }
  return null;
}

const ms = (v) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : t; };
const str = (v) => (typeof v === 'string' && v.trim() ? v : null);

/**
 * A stamp row's declared roadmap link (COMP-PLAN-LOOK-1 fix r2): `roadmap_id` (a ROADMAP.md entry
 * id) and `feature` (COMP-FEATURE-LINK-1, one code as a string or several as a list, the same rule as Cadence `featureCodes`).
 * The stamp row is the one declared source of the link; the join resolves these before any id match.
 */
export function declaredLink(row) {
  const raw = Array.isArray(row.feature) ? row.feature : typeof row.feature === 'string' ? row.feature.split(',') : [];
  const features = [...new Set(raw.filter((c) => typeof c === 'string').map((c) => c.trim()).filter(Boolean))];
  const roadmapId = str(row.roadmap_id)?.trim() ?? null;
  return { ...(roadmapId ? { roadmapId } : {}), ...(features.length ? { features } : {}) };
}

/** First usable time among `keys`, else the latest `list[].<listKey>` time. Returned as the original string. */
function stampTime(row, keys, list, listKey) {
  for (const k of keys) if (ms(row[k]) !== null) return row[k];
  let best = null;
  if (Array.isArray(row[list])) for (const e of row[list]) { const t = ms(e?.[listKey]); if (t !== null && (best === null || t > ms(best))) best = e[listKey]; }
  return best;
}

/** The open owner wait (a start and no end), or undefined. The one place that decides it, for `waitingOf` and `ownerWaitSince`. */
const openOwnerWait = (row) => (Array.isArray(row.owner_waits) ? row.owner_waits.find((w) => w && ms(w.start) !== null && !w.end) : undefined);

export function waitingOf(row, t) {
  if (t.landedAt || DEAD_STATES.includes(str(row.state) ?? str(row.stage))) return null;
  if (openOwnerWait(row)) return 'owner';
  if (t.authorDoneAt && !t.reviewDoneAt) return 'review';
  return null;
}

async function readOptional(file) {
  if (holdsKeys(file)) { sayHidden(file); return null; }
  try { return await readFile(file, 'utf8'); } catch { return null; }
}

/** A read or parse failure in words, never a path: `not found`, `not JSON`, or the error code. */
const why = (e) => (e?.code === 'ENOENT' ? 'not found' : e instanceof SyntaxError ? 'not JSON' : e?.code ? `unreadable (${e.code})` : 'unreadable');

/**
 * `{glossary: {lane: {code: sentence}}, warnings: {lane: [text]}}` from `<statusRoot>/configs/<lane>.json` `glossary` (a
 * path relative to statusRoot, as OPS/status/build.py:29 reads it). A lane with no config, or a config with no glossary,
 * maps to {} quietly. COMP-COCKPIT-SOURCE-FAULTS-1 (UNIT-INDEX M3): a config that exists but cannot be read, or a
 * configured glossary that cannot be read or parsed, maps to {} WITH a lane warning, so a lost glossary is not a title hole.
 */
async function readGlossaries(statusRoot, lanes) {
  const glossary = {};
  const warnings = {};
  const warn = (lane, text) => { (warnings[lane] ??= []).push(text); };
  for (const lane of lanes) {
    glossary[lane] = {};
    if (!statusRoot) continue;
    let cfg;
    try { cfg = JSON.parse(await readFile(join(statusRoot, 'configs', `${lane}.json`), 'utf8')); } catch (e) {
      if (e?.code !== 'ENOENT') warn(lane, `glossary config ${why(e)}`);
      continue;
    }
    if (cfg?.glossary === undefined || cfg?.glossary === null) continue;
    if (typeof cfg.glossary !== 'string' || cfg.glossary.includes('..')) { warn(lane, 'glossary path rejected'); continue; }
    try {
      const g = JSON.parse(await readFile(join(statusRoot, cfg.glossary), 'utf8'));
      if (g === null || typeof g !== 'object' || Array.isArray(g)) { warn(lane, 'glossary is not a map'); continue; }
      for (const [k, v] of Object.entries(g)) if (typeof v === 'string') glossary[lane][k] = v;
    } catch (e) { warn(lane, `glossary ${why(e)}`); }
  }
  return { glossary, warnings };
}

/**
 * One WARNING log per fault, not one per rebuild: three caches rebuild this index every 120 s. A fault that clears and
 * comes back logs again. Keyed per `warn` function so an injected test logger starts clean.
 */
const LOGGED = new WeakMap();
function logFaults(warn, faults) {
  if (typeof warn !== 'function') return;
  const seen = LOGGED.get(warn) ?? new Set();
  const now = new Set(faults);
  for (const f of now) if (!seen.has(f) && !isExpectedAbsence(warn, f)) warn(`[unit-index] WARNING ${f}`);
  LOGGED.set(warn, now);
}

/**
 * A title a person can read (COMP-PLAN-LOOK-DAY-1 fix r1): not empty, has a letter or digit (")" was a stamp title), and
 * not a bare file word ("report", 83 stamp titles on the 2026-12-02 index). An unusable candidate is skipped and the next
 * source tried; with none left the title is null and screens show the unit id.
 */
const FILE_WORDS = new Set(['report', 'brief', 'review', 'readme', 'notes', 'note', 'filed', 'verdict', 'summary', 'todo',
  'draft', 'index', 'plan', 'spec', 'launch', 'log', 'landing note', 'ready to land']);
export function usableTitle(v) {
  const t = str(v);
  if (!t || !/[\p{L}\p{N}]/u.test(t)) return null;
  // Some headings leave only a status or file label after the ID is removed.
  const label = t.trim().toLowerCase().replace(/^[,:.\s-]+/, '').replace(/\.(md|txt|log)$/, '');
  return FILE_WORDS.has(label) ? null : t;
}

async function pickTitle(row, lane, glossary, unitsDir) {
  const own = usableTitle(row.title);
  if (own) return { title: own, titleSource: 'stamp' };
  const goal = usableTitle(row.goal);
  if (goal) return { title: goal, titleSource: 'goal' };
  const gl = usableTitle(glossary[lane]?.[row.id]);
  if (gl) return { title: gl, titleSource: 'glossary' };
  if (unitsDir && /^[A-Za-z0-9._-]+$/.test(String(row.id))) {
    const text = await readOptional(join(unitsDir, String(row.id), 'brief.md'));
    const t = usableTitle(text === null ? null : titleFromBrief(text, String(row.id)));
    if (t) return { title: t, titleSource: 'brief' };
  }
  return { title: null, titleSource: 'none' };
}

function coverageOf(units, now) {
  // UNIT-INDEX L1: both bounds, so a future-dated landed_at (typo, clock skew) is not a recent landing.
  const recent = units.filter((u) => { const t = ms(u.landedAt); return t !== null && t <= now && now - t <= COVERAGE_WINDOW_MS; });
  const has = {
    ready: (u) => u.readyAt, dispatched: (u) => u.dispatchedAt, authorDone: (u) => u.authorDoneAt, review: (u) => u.reviewDoneAt,
    gate: (u) => u.gateDoneAt, landed: (u) => u.landedAt, deployed: (u) => u.deployedAt, title: (u) => u.title,
  };
  const c = { n: recent.length, pct: {} };
  for (const e of EVENTS) {
    c[e] = recent.filter((u) => has[e](u)).length;
    c.pct[e] = recent.length ? Math.round((100 * c[e]) / recent.length) : null;
  }
  return c;
}

/**
 * The raw interval lists and stamps the Day ribbon draws (COMP-COCKPIT-RIBBON-FEED-1), shallow copies and nothing interpreted.
 * `fixes` is passed because rule U-c reads it, `account` because it names the lane's seat.
 */
function eventsOf(row) {
  const list = (v) => (Array.isArray(v) ? v.map((e) => (e && typeof e === 'object' ? { ...e } : e)) : []);
  return {
    owner_waits: list(row.owner_waits), reviews: list(row.reviews), fix_runs: list(row.fix_runs), gates: list(row.gates),
    deploys: list(row.deploys), fixes: list(row.fixes),
    ready_at: row.ready_at ?? null, dispatched_at: row.dispatched_at ?? null, author_done_at: row.author_done_at ?? null,
    landed_at: row.landed_at ?? null, account: str(row.account),
  };
}

/** When the work that is open now was started, by the stamps: the author's start, or a later round, review or gate with no end yet. Null: nothing is open. */
function openStart(row, t) {
  if (t.landedAt) return null;
  const open = (list, from, to) => (Array.isArray(list) ? list : []).filter((e) => e && !e[to]).map((e) => ms(e[from]));
  const starts = [t.authorDoneAt ? null : ms(t.dispatchedAt), ...open(row.reviews, 'dispatched_at', 'at'),
    ...open(row.fix_runs, 'dispatched_at', 'done_at'), ...open(row.gates, 'started_at', 'done_at')].filter((s) => s !== null);
  return starts.length ? Math.max(...starts) : null;
}

/** The end of an open unit's running job, which no stamp tells yet (A08-Nb, C9-G08-1). What cannot be read is said in `faults`, never read as an end. */
function openJobEnd(row, since, unitsDir, jobs, faults) {
  if (since === null || !unitsDir || !/^[A-Za-z0-9._-]+$/.test(String(row.id))) return null;
  try { return jobs.endOf(join(unitsDir, String(row.id)), String(row.id), since); } catch (e) {
    faults.push(e?.code === 'NO_PROGRAMS' ? `${e.message}, so a job that died is not seen` : `${row.id}: a job record is ${why(e)}, so its end is not known`);
    return null;
  }
}

/**
 * Builds the index. `extra` is `[[lane, file], ...]` as in `resolveProcessSources`. Never throws on one bad lane.
 * `jobsDir` is the job registry (lib/job-life.js `jobRegistryDir`); without it only the job records in `unitsDir` tell of an end.
 * `withMilestones` sends dated occurrences for the shared Monitor.
 * `withEvents` (default false) adds `events` (see `eventsOf`) to every unit.
 *
 * COMP-COCKPIT-SOURCE-FAULTS-1, what a fault leaves in the result (each also logs one WARNING through `warn`):
 * - `error`: the queue directory exists but cannot be listed (UNIT-INDEX M1). The extra files still read, so the index
 *   is partial, and a consumer must say so rather than show the missing lanes as empty.
 * - `warnings`: index-wide notes, e.g. `queues dir not found` (no lane files beyond the extras). Not said when
 *   `queuesExpected()` is false: nobody ever had that folder here, so nothing is missing.
 * - `coverage[lane].error`: that lane's stamp file is missing, not JSON or has no units list (as before).
 * - `coverage[lane].warnings`: rows dropped as not objects (UNIT-INDEX M2) and a configured glossary that failed (M3).
 */
export async function buildUnitIndex({ queuesDir, queuesExpected = () => true, extra = [], unitsDir = null, jobsDir = null, programs = readPrograms, statusRoot = null, now = Date.now(), withEvents = false, withMilestones = false, warn = console.warn }) {
  let names = [];
  let error = null;
  const warnings = [];
  if (queuesDir) {
    const expected = queuesExpected();
    try { names = (await readdir(queuesDir)).filter((n) => n.endsWith('-units.json')).sort(); } catch (e) {
      // The extra files may still read either way; only a missing directory is an expected configuration.
      if (e?.code === 'ENOENT') { if (expected) warnings.push('queues dir not found'); } else error = `queues dir ${why(e)}`;
    }
  }
  const lanes = await laneEvidence(queueSources(queuesDir, names, extra));
  const { glossary, warnings: glossaryWarnings } = await readGlossaries(statusRoot, [...lanes.keys()]);
  const units = [];
  const byLane = Object.create(null);
  const coverage = {};
  const jobFaults = [];
  const jobs = jobReading({ jobsDir, programs });
  for (const [lane, { rows, skipped, error: problem, warnings: sourceWarnings }] of lanes) {
    if (problem) { coverage[lane] = { error: problem }; continue; }
    byLane[lane] = [];
    for (const row of rows) {
      const t = {
        readyAt: stampTime(row, ['ready_at'], '', ''),
        dispatchedAt: stampTime(row, ['dispatched_at'], '', ''),
        authorDoneAt: stampTime(row, ['author_done_at'], '', ''),
        reviewDoneAt: stampTime(row, ['review_done_at', 'review_r1_done_at'], 'reviews', 'at'),
        gateDoneAt: stampTime(row, ['gate_done_at'], 'gates', 'done_at'),
        landedAt: stampTime(row, ['landed_at'], '', ''),
        deployedAt: stampTime(row, ['deployed_at'], 'deploys', 'at'),
      };
      const waiting = waitingOf(row, t);
      const since = openStart(row, t);
      const jobEnd = openJobEnd(row, since, unitsDir, jobs, jobFaults);
      const u = {
        id: String(row.id), lane, ...(await pickTitle(row, lane, glossary, unitsDir)),
        state: str(row.state) ?? str(row.stage), ...t, waiting, ...declaredLink(row),
        ownerWaitSince: waiting === 'owner' ? openOwnerWait(row).start : null,
        // No stamp says that anybody works on it now, whatever its lane state is called (C9-G08-5).
        ...(since === null && !t.landedAt ? { idle: true } : {}),
        ...(jobEnd ? { jobEnd: { end: jobEnd.end, at: new Date(jobEnd.at).toISOString() } } : {}),
        ...(withMilestones ? unitMilestones(row, t) : {}),
        ...(withEvents ? { events: eventsOf(row) } : {}),
      };
      units.push(u);
      byLane[lane].push(u);
    }
    coverage[lane] = coverageOf(byLane[lane], now);
    const laneWarnings = [...sourceWarnings, ...(skipped > 0 ? [`${skipped} row${skipped === 1 ? '' : 's'} skipped (not an object)`] : []), ...(glossaryWarnings[lane] ?? [])];
    if (laneWarnings.length) coverage[lane].warnings = laneWarnings;
  }
  logFaults(warn, [
    ...(error ? [`${error}: lanes in it are missing from the index`] : []),
    ...jobFaults,
    ...warnings.map((w) => `${w}: only the extra stamp files were read`),
    ...Object.entries(coverage).flatMap(([lane, c]) => [
      ...(c.error ? [`${c.error}: its units are missing from the index`] : []),
      ...(c.warnings ?? []).map((w) => `${lane}: ${w}`),
    ]),
  ]);
  return { units, coverage, glossary, error, warnings, asOf: new Date(now).toISOString() };
}
