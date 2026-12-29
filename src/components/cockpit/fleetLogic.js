/**
 * fleetLogic.js — pure helpers for the Fleet view, Ops pills and mobile Status tab (COMP-COCKPIT-12).
 * Input is the GET /api/fleet body: `{generated, sources: {stratum, sm_status, cadence}}`, each `{value, error, ts, stale}`.
 * No React imports.
 */
import { oldReadingAt } from '../../../lib/reading-age.js';

export const CTX_YELLOW = 200_000;
export const CTX_RED = 250_000;
export const DISK_RED_GB = 100;

/** A reader is up when it answered; a down reader hides its panels and pills. */
export function readerUp(data, name) {
  const src = data?.sources?.[name];
  return Boolean(src && !src.pending && src.error == null && src.value != null);
}

export function anyReaderUp(data) {
  return ['stratum', 'sm_status', 'cadence'].some((n) => readerUp(data, n) || data?.sources?.[n]?.pending);
}

/** Nobody ever set up the fleet's status on this computer (server/fleet-routes.js): not a fault, and no screen names it. */
export const noFleetStatus = (data) => data?.sources?.sm_status?.absent === true;

const NONE = { sessions: [], jobs: [], queue: [] };

/**
 * One sm_status panel `{value, error}`, or null when the sm_status reader is down. Where nobody ever set it up, its lists are known
 * to be empty and nothing is wrong: `{value, error: null, absent: true}` (A01-X3).
 */
export function smPanel(data, name) {
  if (noFleetStatus(data)) return { value: NONE[name] ?? null, error: null, absent: true };
  // The owner queue is read separately, even while the other status panels are on their way.
  if (data?.sources?.sm_status?.pending) return data.sources.sm_status.value?.[name] ?? null;
  if (!readerUp(data, 'sm_status')) return null;
  return data.sources.sm_status.value[name] ?? { value: null, error: `no ${name} source` };
}

export function ctxLevel(ctx) {
  if (!Number.isFinite(ctx)) return null;
  if (ctx >= CTX_RED) return 'red';
  if (ctx >= CTX_YELLOW) return 'yellow';
  return null;
}

export function fmtK(ctx) {
  return Number.isFinite(ctx) ? `${Math.round(ctx / 1000)}K` : '?';
}

export function fmtAge(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '?';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86_400) return `${(seconds / 3600).toFixed(1)}h`;
  return `${(seconds / 86_400).toFixed(1)}d`;
}

/** The time (ms) of an sm_status reading too old to say who works now, else null (lib/reading-age.js). */
export const oldFleetAt = (data) => oldReadingAt(data?.sources?.sm_status);

/** `smPanel` for what is said of NOW: an old reading does not count as one, like a reader that is down. */
export const livePanel = (data, name) => (oldFleetAt(data) === null ? smPanel(data, name) : null);

/**
 * Ops strip pills: red for sessions over 250K and disk under 100 GB. COMP-UI-GATES-IN-DRAWER-1 (note N1 of
 * COMP-UI-DROP-FIRST-1): the owner-question pill is gone; that number shows in ONE place, the WHAT line ("N needs you").
 */
export function fleetPills(data) {
  const pills = [];
  const sessions = livePanel(data, 'sessions');
  if (Array.isArray(sessions?.value)) {
    const hot = sessions.value.filter((s) => ctxLevel(s?.ctx) === 'red').length;
    if (hot > 0) pills.push({ key: 'fleet:ctx', tone: 'red', label: `${hot} session${hot === 1 ? '' : 's'} >250K` });
  }
  const df = livePanel(data, 'df');
  const free = df?.value?.free_gb;
  if (Number.isFinite(free) && free < DISK_RED_GB) {
    pills.push({ key: 'fleet:disk', tone: 'red', label: `disk ${Math.floor(free)} GB free` });
  }
  return pills;
}

/**
 * Cadence's "proposed" line (cadence-main addendum 2026-10-30): ONE line, never an empty panel.
 * The proposed units (or "none"), then the top 4 blocker rules from belt readiness.byRule,
 * then the wall when the last would_launch line was held at one (at_wall empties the list).
 */
export function proposedLine(cadence) {
  const wl = cadence?.wouldLaunch?.value;
  const units = Array.isArray(wl?.units) ? wl.units : [];
  const parts = [`Cadence would start: ${units.length ? units.join(', ') : 'none'}`];
  const byRule = cadence?.readiness?.byRule ?? {};
  const top = Object.entries(byRule)
    .filter(([, n]) => Number.isFinite(n) && n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4);
  if (top.length) parts.push(`top blockers: ${top.map(([rule, n]) => `${rule} ${n}`).join(', ')}`);
  if (wl?.at_wall) parts.push(`held: ${wl.at_wall}`);
  return parts.join(' · ');
}

/** A ready unit's blocker reasons: every belt `blockers` entry, else the single `blocker`, else the verdict. */
export function blockerReasons(u) {
  if (Array.isArray(u?.blockers) && u.blockers.length) return u.blockers.join(', ');
  return u?.blocker ?? u?.decision ?? '';
}

const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };

/** Ready units, launchable first, then by priority, then id. */
export function sortReady(units) {
  return [...(units ?? [])].sort((a, b) => (
    (a.decision === 'launchable' ? 0 : 1) - (b.decision === 'launchable' ? 0 : 1)
    || (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
    || String(a.id).localeCompare(String(b.id))
  ));
}

/** Open jobs, youngest first (running time ascending). */
export function sortJobs(jobs) {
  return [...(jobs ?? [])].sort((a, b) => (a?.age ?? Infinity) - (b?.age ?? Infinity));
}

export const CATEGORY_LABELS = {
  reading: 'Reading', writing: 'Writing', executing: 'Running',
  searching: 'Searching', fetching: 'Fetching', delegating: 'Delegating',
  thinking: 'Thinking',
};

/**
 * Who works right now, each once (A06 F3): `{sessions, jobs}`, rows of the two lists. A session that handed its work to a job
 * it launched is that job, so a busy session with a live job of its own is not a second worker. A list that was not read is [].
 */
export function liveWorkers(sessions, jobs) {
  const alive = (Array.isArray(jobs) ? jobs : []).filter((j) => j?.alive === true);
  const launched = new Set(alive.map((j) => j.session).filter(Boolean));
  return { sessions: (Array.isArray(sessions) ? sessions : []).filter((s) => s?.busy === true && !launched.has(s.name)), jobs: alive };
}

/** Prefer the assignment published by fleet-job-facts. A report may be absent or for an older job. */
export function unitOfJob(job) {
  for (const id of [job?.unit, job?.scope?.unit]) {
    if (typeof id === 'string' && id.trim() && id.trim() !== 'not recorded') return id.trim();
  }
  return /\/units\/([^/]+)\//.exec(String(job?.report ?? ''))?.[1] ?? null;
}

/** A running job whose log got nothing for this long is "quiet" (A08 F6): the 30 minutes after which the Fleet page says stalled. */
export const JOB_QUIET_S = 30 * 60;

/** Seconds since a live job last wrote to its log when that is over the limit; null when it writes, or when nobody knows. */
export const quietFor = (job) => (job?.alive === true && Number.isFinite(job.logAge) && job.logAge >= JOB_QUIET_S ? job.logAge : null);

/**
 * COMP-COCKPIT-WHAT-LINE-1: the one source for "is anything running". Compose's own agent (`agentState`, the
 * `compose:agent-status` event detail) plus the fleet's busy sessions (sm_status `sessions[].busy === true`) and live
 * jobs (`jobs[].alive === true`). `busy` and `jobs` are each null when their own panel is not a list, and `fleetKnown`
 * needs BOTH lists (COMP-COCKPIT-SOURCE-FAULTS-1, WHAT-LINE M3): an unreadable jobs list cannot show that nothing runs, so
 * a partial read is an unknown total, never 0. `text` is the fleet part of the header line; on a partial read it keeps
 * the known part and names the missing one ("1 session busy · jobs unknown"). A reading that is old counts as not read;
 * `oldAt` is then its time (C9-G01-2).
 */
export function runningNow(fleetData, agentState) {
  const oldAt = oldFleetAt(fleetData);
  const sessions = livePanel(fleetData, 'sessions');
  const jobs = livePanel(fleetData, 'jobs');
  const okS = Array.isArray(sessions?.value);
  const okJ = Array.isArray(jobs?.value);
  const fleetKnown = okS && okJ;
  const composeWorking = agentState?.status === 'working';
  const composeLabel = composeWorking ? (CATEGORY_LABELS[agentState.category] || 'Working') : 'Idle';
  if (!okS && !okJ) return { composeWorking, composeLabel, busy: null, jobs: null, working: null, fleetKnown, text: '', oldAt };
  const workers = liveWorkers(sessions?.value, jobs?.value);
  const working = fleetKnown ? workers.sessions.length + workers.jobs.length + (composeWorking ? 1 : 0) : null;
  const busy = okS ? sessions.value.filter((s) => s?.busy === true).length : null;
  const alive = okJ ? jobs.value.filter((j) => j?.alive === true).length : null;
  const parts = [];
  if (busy > 0) parts.push(`${busy} session${busy === 1 ? '' : 's'} busy`);
  if (alive > 0) parts.push(`${alive} job${alive === 1 ? '' : 's'}`);
  if (busy === null) parts.push('sessions unknown');
  if (alive === null) parts.push('jobs unknown');
  return { composeWorking, composeLabel, busy, jobs: alive, working, fleetKnown, text: parts.join(' · ') };
}

/**
 * COMP-COCKPIT-PROCESS-DATA-1: the header pill's fleet line, now a thin wrapper over `runningNow`; null unless both
 * panels are lists (SOURCE-FAULTS-1), so a partial read is never a count.
 */
export function fleetActivity(data) {
  const r = runningNow(data, null);
  return r.fleetKnown ? { busy: r.busy, jobs: r.jobs, text: r.text } : null;
}
