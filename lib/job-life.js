/** job-life.js: does a started job still run on this computer? One reading of the program list answers it, never the time that went by. */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const START_SLACK_S = 5; // ps tells the start to the second, the job record to the fraction

/** Every program of this computer as `{pid, group, started, command}`, or null when the list cannot be read. Never printed: a command line can carry a secret. */
export function readPrograms() {
  const { stdout, status, error } = spawnSync('ps', ['-axww', '-o', 'pid=,pgid=,lstart=,command='],
    { encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 * 1024, env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } });
  if (error || status !== 0) return null;
  const rows = stdout.split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s(.*)$/.exec(line))
    .filter(Boolean).map((m) => ({ pid: Number(m[1]), group: Number(m[2]), started: Date.parse(m[3] + ' UTC') / 1000, command: m[4] }));
  return rows.some((r) => r.pid === process.pid) ? rows : null; // a list without this very program is not the whole list
}

/** A job is alive while anything is left in its process group. A leader that began at another moment only took over the number. */
export function jobAlive(programs, job) {
  if (programs.some((p) => p.command.includes(`detach-job-mark ${job.mark};`))) return true;
  const group = programs.filter((p) => p.group === job.pid);
  const leader = group.find((p) => p.pid === job.pid);
  return group.length > 0 && !(leader && Math.abs(leader.started - job.started_ts) > START_SLACK_S);
}

const read = (file) => { try { return readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

/** The job's own last word: `{end: 'ended'|'stopped'|'failed', at: epoch ms}`, or null (it never wrote one). */
export function jobExit(folder, label) {
  const [, code, at] = /^(-?\d+|aborted|stopped)\s+(\d+)/.exec(read(join(folder, label + '.exit')) ?? '') ?? [];
  if (!code) return null;
  return { end: code === '0' ? 'ended' : ['aborted', 'stopped'].includes(code) ? 'stopped' : 'failed', at: Number(at) * 1000 };
}

// ---- The end of a unit's work -----------------------------------------------------------------------------------------

/** Where every launcher of this computer writes down the jobs it started. */
export const jobRegistryDir = (env = process.env) => env.COMPOSE_FLEET_JOBS_DIR || join(env.HOME || homedir(), '.claude', 'session-state', 'jobs');

const STAMP_SLACK_MS = 60_000; // a start is stamped a moment before or after the job itself begins
const epochMs = (v) => (typeof v === 'number' ? v * 1000 : typeof v === 'string' ? Date.parse(v) : NaN);
const changedAt = (file) => { try { return statSync(file).mtimeMs; } catch (e) { if (e.code === 'ENOENT') return NaN; throw e; } };

const REGISTRY = new Map(); // file -> {key, jobs}: the registry only grows, so an unchanged file is never read twice

/** The detached jobs of one registry file that name a unit's report. A line still being written is left for the next reading. */
function registryJobs(file, stat) {
  const key = stat.mtimeMs + ':' + stat.size;
  if (REGISTRY.get(file)?.key === key) return REGISTRY.get(file).jobs;
  const jobs = new Map();
  for (const line of (read(file) ?? '').split('\n')) {
    let row; try { row = JSON.parse(line); } catch { continue; }
    if (row?.op === 'done' && jobs.has(row.id)) jobs.get(row.id).exit = { end: row.outcome === 'failed' ? 'failed' : 'ended', at: epochMs(row.ts) };
    if (row?.op !== 'add' || row.kind !== 'detached' || typeof row.report !== 'string') continue;
    const [, folder, unit] = /^(\/(?:.*\/)?units\/([^/]+))\//.exec(row.report) ?? [];
    if (!folder) continue;
    jobs.set(row.id, { folder, unit, label: row.id, pid: row.pid, mark: row.mark, started_ts: row.pid_start, added: epochMs(row.ts), log: row.log, away: Boolean(row.host) });
  }
  REGISTRY.set(file, { key, jobs: [...jobs.values()] });
  return REGISTRY.get(file).jobs;
}

function registryFiles(dir) {
  let names;
  try { names = dir ? readdirSync(dir).filter((n) => n.endsWith('.jsonl')) : []; } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.map((n) => ({ file: join(dir, n), stat: statSync(join(dir, n), { throwIfNoEntry: false }) })).filter((f) => f.stat);
}

function recorded(folder) {
  let names;
  try { names = readdirSync(folder).filter((n) => n.endsWith('.job.json')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.map((n) => {
    const label = n.slice(0, -'.job.json'.length);
    return { ...JSON.parse(read(join(folder, n)) ?? '{}'), label, exit: jobExit(folder, label) };
  });
}

/** `runs(job)`: true, false, or null when this computer cannot tell. Entries without a start time are judged by the time they were written. */
function runsIn(programs, job) {
  if (job.away || !Number.isInteger(job.pid) || !(job.started_ts || job.added)) return null;
  const own = programs.find((p) => p.pid === job.pid);
  const started_ts = job.started_ts ?? (own && own.started <= job.added / 1000 + START_SLACK_S ? own.started : job.added / 1000);
  return jobAlive(programs, { pid: job.pid, mark: job.mark, started_ts }) || Boolean(own && Math.abs(own.started - started_ts) <= START_SLACK_S);
}

/**
 * One reading of every job of this computer, for one build of an index. `endOf(folder, unit, since)` says how the work on a unit
 * that was started at `since` (epoch ms) came to its end, as `{end: 'ended'|'stopped'|'failed'|'lost', at: epoch ms}`, or null: a
 * job of it still runs, none is known, or this computer cannot tell. The stamp files learn of an end only when somebody stamps
 * it; the job says it at once, and one that died without a word (`lost`) is known by its program being gone. A program list that
 * cannot be read throws `code: 'NO_PROGRAMS'`: it is never read as an end.
 */
export function jobReading({ jobsDir = null, programs = readPrograms } = {}) {
  let list; let files;
  // The registry is machine-wide. Neither a unit code nor a job label identifies its project.
  const folders = new Map();
  function location(folder) {
    if (!folders.has(folder)) {
      try { folders.set(folder, realpathSync(folder)); }
      catch (e) { if (e.code !== 'ENOENT') throw e; folders.set(folder, resolve(folder)); }
    }
    return folders.get(folder);
  }
  const registered = (folder, unit, since) => (files ??= registryFiles(jobsDir)).filter((f) => f.stat.mtimeMs >= since - STAMP_SLACK_MS)
    .flatMap((f) => registryJobs(f.file, f.stat)).filter((j) => j.unit === unit && location(j.folder) === location(folder));
  const runs = (job) => {
    if (list === undefined) list = programs();
    if (!list) throw Object.assign(new Error('the program list of this computer cannot be read'), { code: 'NO_PROGRAMS' });
    return runsIn(list, job);
  };
  /** A job that wrote no last word: null while it runs or nobody can tell, else its end, at the last thing it wrote. */
  const silent = (j) => {
    if (runs(j) !== false) return null;
    const wrote = j.log ? changedAt(j.log) : NaN;
    return { end: 'lost', at: wrote > j.start ? wrote : j.start };
  };
  /** Every known job in this unit's folder. */
  const jobsOf = (folder, unit, since) => {
    const records = recorded(folder);
    return [...records, ...registered(folder, unit, since).filter((j) => {
      const twin = records.find((r) => r.label === j.label);
      if (twin) twin.exit ??= j.exit ?? null;
      return !twin;
    })].map((j) => ({ ...j, start: j.started_ts ? j.started_ts * 1000 : j.added || 0 }));
  };
  const endOf = (folder, unit, since) => {
    const jobs = jobsOf(folder, unit, since);
    for (const j of jobs) {
      if (j.exit) continue;
      const alive = runs(j);
      if (alive || (alive === null && j.start >= since - STAMP_SLACK_MS)) return null;
      const end = silent(j);
      j.exit = !end || end.at < since - STAMP_SLACK_MS ? null : { ...end, at: Math.max(end.at, since) };
    }
    const newest = jobs.reduce((a, b) => (a && a.start >= b.start ? a : b), null);
    return newest?.exit && newest.exit.at >= Math.floor(since / 1000) * 1000 ? newest.exit : null;
  };
  /** The end of the one job of this name, from its own record in `folder`; null while it runs or nobody can tell. */
  const endOfJob = (folder, label) => {
    const said = jobExit(folder, label);
    if (said) return said;
    const job = JSON.parse(read(join(folder, label + '.job.json')) ?? '{}');
    return silent({ ...job, start: (job.started_ts ?? 0) * 1000 });
  };
  const jobOfClaim = (j, claim, since) => j.start >= since - STAMP_SLACK_MS || Boolean(claim.label && j.label === claim.label);
  /** Was the program of a claimed step's own job found now? Only `true` is proof that it runs: `endOfClaim` also says null when nobody can tell. */
  const claimRuns = (unitsDir, unit, claim) => {
    const since = Date.parse(claim.at) || 0;
    return jobsOf(join(unitsDir, unit), unit, since).some((j) => !j.exit && jobOfClaim(j, claim, since) && runs(j) === true);
  };
  /**
   * The end of the work a wave step was taken for (wave_plan.py's claim, `issued` = the step in Stratum's run): null while it runs.
   * `false` = the claim holds nothing: there is none, or it was made for an earlier hand-out of the step. `{end: 'unseen'}` = marked
   * launched, but no job is known that began then or has its label, so nothing says that work goes on.
   */
  const endOfClaim = (unitsDir, unit, claim, issued) => {
    if (!claim || (claim.token && issued?.dispatchToken && claim.token !== issued.dispatchToken)) return false;
    if (claim.status === 'done') return { end: 'ended', at: Date.parse(claim.done_at) || 0 };
    if (!['launching', 'launched'].includes(claim.status) || !unit || !/^[A-Za-z0-9._-]+$/.test(unit)) return null;
    const folder = join(unitsDir, unit), since = Date.parse(claim.at) || 0;
    const end = endOf(folder, unit, since);
    if (end || claim.status !== 'launched') return end;
    const seen = jobsOf(folder, unit, since).some((j) => jobOfClaim(j, claim, since));
    return seen ? null : { end: 'unseen', at: since };
  };
  /** Does the one job of this name run now: true only when its program is found, null when nobody can tell. */
  const runsNow = (folder, label) => {
    if (jobExit(folder, label)) return false;
    const job = JSON.parse(read(join(folder, label + '.job.json')) ?? '{}');
    return runs({ ...job, away: Boolean(job.away || job.host) });
  };
  return { endOf, endOfJob, endOfClaim, claimRuns, runsNow };
}
