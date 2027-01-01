/**
 * laneLogic.js — the pure half of the lane drawer and lane page (COMP-COCKPIT-RIBBON-LANE-1).
 *
 * Input is ONE lane object from the ribbon feed for the current window (`ribbon-contract.json` `lanes[]`): spans, marks,
 * current, next, eta. Nothing here fetches. Every function returns words or numbers a view can print, never an empty cell.
 */
import { livePanel, oldFleetAt, unitOfJob } from '../../cockpit/fleetLogic.js';
import { shortStamp } from '../../../overview/model.js';
import { readingMark, resetIn } from '../../cockpit/cost/costLogic.js';
import { clock, etaLabel, etaWord, fmtDur, HAS_ZONE, laneState, toMs, when } from '../ribbonLayout.js';

const MIN = 60_000;

/** Stage order on a unit row: author, review, fix, gate, then the two marks (land, deploy) drawn after the segments. */
export const JOB_ORDER = ['authoring', 'review', 'fix_rounds', 'gate'];

/** Plain words for a segment key (a work `job`, a wait `cause`, or `notRecorded`). */
export const SEGMENT_WORD = {
  authoring: 'author', review: 'review', fix_rounds: 'fix', gate: 'gate',
  waitReview: 'waiting on review', waitOwner: 'waiting on you', waitGate: 'waiting on the gate', waitQuota: 'waiting on seat quota', waitUnknown: 'waiting',
  notRecorded: 'not recorded',
};

const WAIT_KEY = { review: 'waitReview', owner: 'waitOwner', gate: 'waitGate', quota: 'waitQuota' };

/** Cause words for TIME LOST. */
export const CAUSE_WORD = { review: 'review', owner: 'you', gate: 'the gate', quota: 'seat quota', unknown: 'unknown cause' };

const segKey = (s) => (s.kind === 'notRecorded' ? 'notRecorded' : s.kind === 'wait' ? (WAIT_KEY[s.cause] || 'waitUnknown') : (s.job || 'authoring'));

const lastMark = (marks, kind, unit) => {
  const hit = (marks || []).filter((m) => m.kind === kind && m.unit === unit).sort((a, b) => toMs(b.at) - toMs(a.at))[0];
  return hit ? hit.at : null;
};

/** True when this lane stamped at least one deploy (or failed deploy) in the window. */
export const laneRecordsDeploys = (lane) => (lane?.marks || []).some((m) => m.kind === 'deploy' || m.kind === 'deployFail');

/**
 * Landed vs live, in words. `unit` carries `landedAt`, `deployedAt`, `deployFailedAt`. A lane that stamped no deploy at all
 * in the window says "no deploy stamp" (the stamp may simply not exist for that lane), otherwise a landed unit without one
 * is "landed, not deployed yet".
 */
export function liveState(unit, recordsDeploys = true) {
  if (!unit?.landedAt && !unit?.deployedAt) return 'not landed yet';
  if (unit.deployFailedAt && (!unit.deployedAt || toMs(unit.deployFailedAt) > toMs(unit.deployedAt))) return 'deploy failed';
  if (unit.deployedAt) return 'deployed';
  return recordsDeploys ? 'landed, not deployed yet' : 'no deploy stamp';
}

/**
 * One row per unit with its segments, newest first. Spans without a unit (`notRecorded` gaps) become a row of their own with
 * `unit: null` so the time is still on the page. Each segment is `{key, kind, job, cause, start, end, why}`.
 */
export function unitSegments(lane) {
  const spans = lane?.spans || [];
  const marks = lane?.marks || [];
  const rec = laneRecordsDeploys(lane);
  const byUnit = new Map();
  spans.forEach((s, i) => {
    const id = s.unit ?? `\u0000gap${i}`;
    if (!byUnit.has(id)) byUnit.set(id, { unit: s.unit ?? null, title: s.title ?? null, segments: [] });
    const row = byUnit.get(id);
    if (!row.title && s.title) row.title = s.title;
    row.segments.push({ key: segKey(s), kind: s.kind, job: s.job ?? null, cause: s.cause ?? null, start: s.start, end: s.end, why: s.why ?? null });
  });
  // A landed unit whose spans fell before the window still appears through its marks.
  for (const m of marks) {
    if (m.unit && !byUnit.has(m.unit) && (m.kind === 'land' || m.kind === 'deploy' || m.kind === 'deployFail')) {
      byUnit.set(m.unit, { unit: m.unit, title: m.title ?? null, segments: [] });
    }
  }
  const rows = [...byUnit.values()].map((r) => {
    const landedAt = r.unit ? lastMark(marks, 'land', r.unit) : null;
    const deployedAt = r.unit ? lastMark(marks, 'deploy', r.unit) : null;
    const deployFailedAt = r.unit ? lastMark(marks, 'deployFail', r.unit) : null;
    const segments = [...r.segments].sort((a, b) => toMs(a.start) - toMs(b.start));
    const out = { ...r, segments, landedAt, deployedAt, deployFailedAt };
    out.live = r.unit ? liveState(out, rec) : 'no unit recorded';
    out.last = Math.max(...segments.map((s) => toMs(s.end)), ...[landedAt, deployedAt, deployFailedAt].filter(Boolean).map(toMs));
    return out;
  });
  rows.sort((a, b) => b.last - a.last);
  return rows;
}

/** Minutes lost per wait cause in the window, plus the minutes nobody recorded. `total` adds both. */
export function timeLost(lane) {
  const byCause = {};
  let notRecorded = 0;
  for (const s of lane?.spans || []) {
    const mins = Math.max(0, (toMs(s.end) - toMs(s.start)) / MIN);
    if (s.kind === 'wait') byCause[s.cause || 'unknown'] = (byCause[s.cause || 'unknown'] || 0) + mins;
    else if (s.kind === 'notRecorded') notRecorded += mins;
  }
  const waited = Object.values(byCause).reduce((a, b) => a + b, 0);
  return { byCause, notRecorded, waited, total: waited + notRecorded };
}

/** The `n` newest landings with their live state in words. */
export function lastLanded(lane, n = 3) {
  const rec = laneRecordsDeploys(lane);
  const rows = new Map(unitSegments(lane).filter((r) => r.unit).map((r) => [r.unit, r]));
  return (lane?.marks || [])
    .filter((m) => m.kind === 'land')
    .sort((a, b) => toMs(b.at) - toMs(a.at))
    .slice(0, n)
    .map((m) => {
      const row = rows.get(m.unit);
      const u = row || { landedAt: m.at, deployedAt: lastMark(lane.marks, 'deploy', m.unit), deployFailedAt: lastMark(lane.marks, 'deployFail', m.unit) };
      return { unit: m.unit, title: m.title || m.unit || '(untitled)', at: m.at, live: liveState(u, rec) };
    });
}

/** "as of 20:14" for a stamp the estimator wrote without a zone (its own local clock), "as of today 16:40" for one with a zone. */
export function asOfWord(asOf, now) {
  if (!asOf) return null;
  return `as of ${HAS_ZONE.test(String(asOf)) ? when(asOf, now) : clock(asOf)}`;
}

/** Why there is no estimate, in a few words, or null when only the source's own line can say it (shown beside the words). */
export function noEstimateWhy(eta) {
  if (eta?.error) return 'unreadable';
  const raw = eta?.noData ? String(eta.raw ?? '') : '';
  if (raw.startsWith('no estimate profile for ')) return 'no profile';
  return /\bn\s*(?:=\s*\d\b|<\s*10\b)/.test(raw) ? 'n<10' : null; // the estimator's floor is 10 records
}

/** EXPECTED LANDING as one line: the estimate with its `as of`, "on answer", or why there is none. */
export function expectedLanding(lane, now, asOf = now) {
  // FU-1: the ribbon's own at-now answer (`laneState`), not a second selection rule; cause owner means "on answer".
  if (laneState(lane, now, asOf)?.cause === 'owner') return { text: 'on answer', sub: 'waiting on you' };
  const eta = lane?.eta;
  if (!eta) return { text: 'no estimate', sub: null };
  if (eta.noData || eta.error) {
    const why = noEstimateWhy(eta);
    return { text: why ? `no estimate (${why})` : 'no estimate', sub: eta.raw || eta.error || null };
  }
  return { text: `p50 ${etaWord(eta.p50, now)} · p80 ${etaWord(eta.p80, now)}`, sub: asOfWord(eta.asOf, now) };
}

/** Said instead of "nothing": the units of this lane could not be read, so nobody knows (`withUnread`). */
export const UNREAD = 'not known, the units of this lane could not be read';

/** The lane, marked `unread` when the feed says that its units, or those of every lane, could not be read. */
export function withUnread(lane, sourceErrors) {
  return lane && (sourceErrors?.stamps || sourceErrors?.[`stamps.${lane.lane}`]) ? { ...lane, unread: true } : lane;
}

/** Use the same current interval as the timeline, including a wait on a different unit. */
export function laneReading(lane, live, now) {
  const state = live && !lane?.unread ? laneState(lane, now) : null;
  const title = state?.kind === 'wait' ? 'WAITING' : 'NOW';
  return { title, line: nowLine(lane, live, now, state) };
}

/** Show waits, quiet work and old readings explicitly even when a current item is present. */
export function nowLine(lane, live, now, state = laneState(lane, now)) {
  if (!live) return 'past window';
  if (lane?.unread) return UNREAD;
  const c = lane?.current;
  const e = lane?.lastEnd;
  if (state?.kind === 'wait') {
    const { unit, title } = state.span;
    const item = title || (unit === c?.id && c?.title) || unit;
    return item ? `${item} · ${state.phrase}` : state.phrase;
  }
  if (!c) return e ? `nothing running. ${e.title || e.id} ${e.how} at ${when(e.at, now)}` : 'nothing running';
  const status = state?.kind === 'working' ? null : state?.phrase;
  const since = Number.isFinite(toMs(c.since)) ? `since ${when(c.since, now)}` : null;
  return [c.title || c.id, status, since].filter(Boolean).join(' · ');
}

/** NEXT (up to 2 titles, then how many more wait); "past window" when the window does not contain now, "nothing queued" when empty. */
export function nextLines(lane, live, n = 2) {
  if (!live) return ['past window'];
  if (lane?.unread) return [UNREAD];
  const next = (lane?.next || []).slice(0, n).map((x) => x.title || x.id);
  const more = (lane?.nextTotal ?? 0) - next.length;
  return next.length ? [...next, ...(more > 0 ? [`and ${more} more`] : [])] : ['nothing queued'];
}

/** "1h 30m" for minutes. */
export const minutesWord = (mins) => fmtDur(mins * MIN);

/** Every unit id the lane has touched in the window (current, next, spans, marks): the key that ties a chain to the lane. */
export function laneUnitIds(lane) {
  const ids = new Set();
  if (lane?.current?.id) ids.add(lane.current.id);
  (lane?.next || []).forEach((x) => x?.id && ids.add(x.id));
  (lane?.spans || []).forEach((s) => s?.unit && ids.add(s.unit));
  (lane?.marks || []).forEach((m) => m?.unit && ids.add(m.unit));
  return ids;
}

/**
 * Plan (3): a chain has no lane field. It belongs to a lane when one of its step names is a unit id the lane touched. The
 * frontier chain is the linked chain with a step that is not done, else the newest linked chain (the list is newest first).
 */
export function chainForLane(lane, chains) {
  const ids = laneUnitIds(lane);
  const linked = (Array.isArray(chains) ? chains : []).filter((c) => (c.steps || []).some((s) => ids.has(s.name)));
  return linked.find((c) => c.steps.some((s) => s.stateKind !== 'done')) || linked[0] || null;
}

/** Lanes whose session is not named after the lane: lane `2.0`'s session is `sm20-main` (the feed also has its own lane `sm20`). */
export const LANE_SESSION_ALIASES = { '2.0': ['sm20'] };

/**
 * Plan (2): sm_status `sessions[]` have `{name, busy, ctx, session_id}` and no lane field. A session belongs to a lane when its
 * name is the lane's own, `<lane>-main` or starts with `<lane>-`. No match means the drawer shows the seat only.
 */
export function sessionsForLane(sessions, laneName) {
  if (!laneName || !Array.isArray(sessions)) return [];
  const bases = [laneName, ...(LANE_SESSION_ALIASES[laneName] || [])];
  return sessions.filter((s) => s && typeof s.name === 'string' && bases.some((b) => s.name === b || s.name === `${b}-main` || s.name.startsWith(`${b}-`)));
}

/**
 * Where the drawer's sessions come from, with the source's own state kept (a failed or still-loading read is never an empty
 * list). `fleet` is `useFleet()`'s `{data, error, loading}`. Returns `{status: 'loading'|'unavailable'|'ok', sessions, reason}`.
 */
export function sessionsSource(fleet, laneName) {
  const sm = fleet?.data?.sources?.sm_status;
  const panel = livePanel(fleet?.data, 'sessions');
  if (panel && Array.isArray(panel.value)) return { status: 'ok', sessions: sessionsForLane(panel.value, laneName), reason: null };
  if (sm?.pending || (!fleet?.data && fleet?.loading)) return { status: 'loading', sessions: [], reason: null };
  const old = oldFleetAt(fleet?.data);
  if (old) return { status: 'unavailable', sessions: [], reason: `the fleet reading is old (${shortStamp(old)})` };
  const reason = panel ? panel.error : (sm?.error ?? fleet?.error ?? (fleet?.data ? 'sm_status reader is down' : 'no fleet data'));
  return { status: 'unavailable', sessions: [], reason: String(reason ?? 'no sessions source') };
}

/**
 * Who works on this lane's work, from the job list (`fleet`): the waiting unit's newest job first, running or ended, then a
 * running job of the current unit, of any other unit of the lane, of the session named like the lane, then the current unit's
 * last job. `{seat, session, running, work}`, `work` being the title of the unit the job is for; null when no job is known.
 * Another unit's job is always named with its work, never passed off as the waiting one's.
 */
export function laneWorker(lane, fleet, now, asOf = now) {
  const jobs = livePanel(fleet?.data, 'jobs')?.value;
  if (!lane || !Array.isArray(jobs)) return null;
  const unitOf = (j) => unitOfJob(j) ?? j.id;
  const age = (j) => (Number.isFinite(j.age) ? j.age : Infinity);
  const newest = (match) => jobs.filter((j) => j && match(j)).sort((a, b) => (b.alive === true) - (a.alive === true) || age(a) - age(b))[0] ?? null;
  const state = laneState(lane, now, asOf);
  const waiting = state?.kind === 'wait' ? state.span?.unit : null;
  const current = lane.current?.id ?? null;
  const ids = laneUnitIds(lane);
  const alive = (j) => j.alive === true;
  const job = (waiting && newest((j) => unitOf(j) === waiting))
    || (current && newest((j) => alive(j) && unitOf(j) === current))
    || newest((j) => alive(j) && ids.has(unitOf(j)))
    || newest((j) => alive(j) && String(j.session ?? '').replace(/-main$/, '') === lane.lane)
    || (current && newest((j) => unitOf(j) === current));
  if (!job) return null;
  const unit = unitOf(job);
  const named = [lane.current, ...(lane.next || []), ...(lane.spans || []).map((s) => ({ id: s.unit, title: s.title }))].find((x) => x?.id === unit && x.title);
  const work = named?.title ?? unitOfJob(job) ?? (ids.has(unit) ? unit : 'an unidentified item');
  return { seat: job.seat ?? null, session: job.session || null, running: alive(job), work };
}

/** "Seat 1" for `seat1`; any other account by its label. */
export const seatWord = (id, row) => (/^seat\s*\d+$/i.test(id) ? `Seat ${id.replace(/\D+/g, '')}` : row?.label || id);

/** What is left of one allowance window, in words; "unknown" when nobody read it or it began anew since the reading. */
export function leftWords(w, now) {
  if (typeof w?.used_pct !== 'number' || !Number.isFinite(w.used_pct)) return 'unknown';
  const at = toMs(now);
  if (toMs(w.resets_at) <= at) return 'unknown, it began anew since the last reading';
  const reset = resetIn(w.resets_at, at);
  const old = readingMark(w, at);
  return `${Math.max(0, 100 - Math.round(w.used_pct))}% left${reset === '—' ? ', reset time unknown' : `, resets in ${reset}`}${old ? ` (${old})` : ''}`;
}

/**
 * The seat lines of the drawer (022): `{seat, note, five, seven}`, each "unknown" when no record has it. The seat is the
 * worker's; without one, the last seat a unit of this lane named (`lane.seat`), said as that. `meter` is `useCostMeterProps()`.
 */
export function seatLines({ lane, worker, meter, live = true, loading = false, now }) {
  if (loading && !worker) return { seat: 'reading…', note: null, five: 'reading…', seven: 'reading…' };
  const id = worker?.seat ?? lane?.seat ?? null;
  const row = id ? (meter?.seats || []).find((s) => s.id === id) : null;
  const note = worker?.seat ? `${worker.running ? 'working on' : 'last used for'} ${worker.work}` : lane?.seat ? 'the last seat noted for this lane' : null;
  if (!id) return { seat: 'unknown', note, five: 'unknown', seven: 'unknown' };
  const seat = seatWord(id, row);
  if (!live) return { seat, note, five: 'past window', seven: 'past window' };
  if (!row && meter?.loading) return { seat, note, five: 'reading…', seven: 'reading…' };
  return { seat, note, five: leftWords(row?.five_h, now), seven: leftWords(row?.seven_d, now) };
}

export { clock, etaWord };
