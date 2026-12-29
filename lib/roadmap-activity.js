// Reconcile event identity with two independent receipts. A lane name, a similar title
// or a matching directory alone cannot associate activity with a roadmap item.
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { checkUnitId } from './unit-record.js';
import { validateLaunchEvent, LAUNCH_TOOLS } from './launch-events.js';
import { opsRootOf } from './ops-settings.js';
import { signals, opsEvidence } from './roadmap-signals.js';
import { hash } from './roadmap-journal.js';
import { attemptPlacement } from './attempt-placement.js';
import { jobAlive } from './job-life.js';
import { launchReceipts } from './roadmap-launch-receipts.js';

export const FRESH_MS = 120000;
const HISTORY = ['.compose', 'data', 'feature-events.jsonl'];

/**
 * True only when the history of started jobs was never written: the project folder is there, each folder on the way is a plain one,
 * the file (or a folder above it) does not exist, and no start was recorded here (one proven never to have run does not count). Everything else, a link, a denied folder or a
 * start whose history is gone, is not "never started".
 */
export function nothingStarted(root, settled = new Set()) {
  try {
    let path = realpathSync(root);
    for (const part of HISTORY) {
      if (!lstatSync(path).isDirectory()) return false;
      path = join(path, part);
      if (!lstatSync(path, { throwIfNoEntry: false })) {
        return launchReceipts(root).every((r) => r.state === 'refused' || (r.state === 'pending' && settled.has(r.request)));
      }
    }
  } catch { /* A folder that cannot be read proves nothing. */ }
  return false;
}

function read(root, parts, max = 4 * 1024 * 1024) {
  const file = join(root, ...parts);
  if (realpathSync(file) !== file) throw Object.assign(Error('Unsafe source'), { code: 'EACCES' });
  const st = statSync(file);
  if (!st.isFile() || st.size > max) throw Error('Invalid source');
  const text = readFileSync(file, 'utf8');
  if (statSync(file).mtimeMs !== st.mtimeMs) throw Error('Source changed');
  return text;
}

/** The folder with the units: pinned for this host, else under `ops_root` of the project's settings, else `ops/units` in the project. */
function unitsOf(root, cache, sources) {
  if (sources?.units) return sources.units;
  if (!cache.has(unitsOf)) {
    const opsRoot = opsRootOf(root);
    // A folder that is not there stays as it is named: the read then fails and the start is shown as not verified.
    cache.set(unitsOf, opsRoot ? join(existsSync(opsRoot) ? realpathSync(opsRoot) : opsRoot, 'units') : join(root, 'ops', 'units'));
  }
  return cache.get(unitsOf);
}

function evidence(root, e, cache, sources, record) {
  const { scope: s, unit, mark, label } = e;
  if (!checkUnitId(unit).ok || !checkUnitId(label).ok) return null;

  const get = (base, parts) => {
    if (!isAbsolute(base) || realpathSync(base) !== base) throw Error('Invalid activity source');
    const key = JSON.stringify([base, parts]);
    if (!cache.has(key)) cache.set(key, JSON.parse(read(base, parts)));
    return cache.get(key);
  };
  const units = unitsOf(root, cache, sources);
  const job = get(units, [unit, label + '.job.json']);
  if (s.origin) {
    if (
      job.mark !== mark ||
      job.label !== label ||
      job.session !== e.session ||
      (e.recovered ? job.scope != null : job.unit !== unit || !job.scope || hash(job.scope) !== hash(s))
    )
      return null;
    const flow =
      s.origin === 'wave' ? get(sources?.flows ?? join(root, '.stratum', 'ts', 'flows'), [s.run + '.json']) : null;
    const proof = opsEvidence(
      e,
      job,
      {
        ...sources,
        units,
        aliases: record?.aliases?.map((id) => id.split(':').at(-1)),
      },
      get,
      flow,
    );
    return proof && { ...proof, job };
  }
  const flow = get(sources?.flows ?? join(root, '.stratum', 'ts', 'flows'), [s.run + '.json']);
  if (
    job.mark !== mark ||
    job.label !== label ||
    job.session !== e.session ||
    job.unit !== unit ||
    hash(job.scope) !== hash(s) ||
    flow.id !== s.run ||
    !Object.hasOwn(flow.steps, s.step)
  )
    return null;
  const step = flow.steps[s.step];
  const attempts = (step.attempts ?? []).filter((a) => a.attempt === s.attempt);
  if (attempts.length > 1) return null;
  const binding = flow.input?.roadmap;
  if (
    !attempts.length &&
    (flow.status !== 'running' || step.status !== 'ready' || step.attempts.length + 1 !== s.attempt)
  )
    return null;
  const receipt = attempts[0]?.result?.roadmap ?? binding;
  if (
    !receipt ||
    receipt.unit !== unit ||
    receipt.jobMark !== mark ||
    receipt.workspace !== s.workspace ||
    receipt.project !== s.project ||
    receipt.code !== s.code ||
    receipt.step !== s.step ||
    receipt.wave !== s.wave
  )
    return null;
  return { ended: !!attempts.length, at: attempts[0]?.at, job };
}

const atWork = (programs, job) =>
  Boolean(programs && Number.isSafeInteger(job.pid) && job.pid > 1 && Number.isFinite(job.started_ts) && jobAlive(programs, job));
const instant = (e) => Date.parse(e.at ?? e.launched_at ?? e.ts);
const identity = (e) => [
  e.scope?.workspace,
  e.scope?.project,
  e.scope?.code,
  e.unit,
  e.mark,
  e.scope?.wave,
  e.scope?.run,
  e.scope?.step,
  e.scope?.attempt,
];
const position = (e) => JSON.stringify([e.scope.project, e.scope.run, e.scope.step, e.scope.attempt]);
const key = (e) => JSON.stringify([e.scope.project, e.scope.run, e.scope.step]);
const complete = new Set(['failed', 'refused']);
/** `programs` = the program list of this computer (job-life.js). With it a job that is seen at work reads "running" however old its last event is. */
export function readActivity(root, data, now = Date.now(), onUnverified, programs = null, onVerified) {
  const result = {
    version: 1,
    workspace: data.workspace,
    cut: data.cut,
    revision: data.revision,
    readAt: new Date(now).toISOString(),
    status: 'ok',
    coverage: 'complete',
    rows: [],
    unverified: [],
    invalid: 0,
  };
  const buckets = new Map();
  function hold(reason, e) {
    const at = Number.isFinite(instant(e)) ? new Date(instant(e)).toISOString() : null;
    const bucket = buckets.get(reason) ?? { reason, count: 0, at, byEvent: {}, recent: [] };
    const kind = e.tool.slice(7);
    onUnverified?.(e.unit, kind, at);
    bucket.byEvent[kind] = (bucket.byEvent[kind] ?? 0) + 1;
    if (
      at &&
      typeof e.unit === 'string' &&
      checkUnitId(e.unit).ok &&
      (!e.scope || e.scope.workspace === data.workspace)
    ) {
      if (bucket.recent.length < 10 || at > bucket.recent.at(-1).at) {
        bucket.recent.push({ at, unit: e.unit, kind });
        bucket.recent.sort((a, b) => b.at.localeCompare(a.at));
        if (bucket.recent.length > 10) bucket.recent.pop();
      }
    }
    if (at && (!bucket.at || at > bucket.at)) bucket.at = at;
    bucket.count++;
    buckets.set(reason, bucket);
    result.coverage = 'partial';
  }
  const records = new Map(data.features.map((f) => [f.id, f]));
  let text;
  try {
    root = realpathSync(root);
    text = read(root, HISTORY, 64 * 1024 * 1024);
  } catch (err) {
    // Never started anything: there is no history to read, which is no fault.
    if (err.code === 'ENOENT' && nothingStarted(root)) {
      result.status = 'empty';
      return result;
    }
    result.status =
      err.code === 'ENOENT' ? 'unavailable' : ['EACCES', 'EPERM'].includes(err.code) ? 'denied' : 'failed';
    result.coverage = 'unknown';
    return result;
  }
  const signal = signals(root, data, now);
  if (signal.cadence) result.cadence = signal.cadence;
  if (signal.replayError) {
    result.replayError = true;
    result.coverage = 'partial';
  }
  const entries = new Map(),
    collisions = new Set(),
    byMark = new Map(),
    byAttempt = new Map();
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      result.invalid++;
      continue;
    }
    if (!LAUNCH_TOOLS.includes(e?.tool)) continue;
    delete e.recovered;
    if (!e.scope) {
      const old = signal.bindings?.get(e.mark);
      if (
        old &&
        old.unit === e.unit &&
        old.label === e.label &&
        (e.attempt !== undefined || (e.tool === 'launch.requested' && !e.idempotency_key?.includes(':auth:')))
      ) {
        e = { ...e, scope: old.scope, attempt: e.attempt ?? 0, recovered: true };
      }
    }
    if (!e.scope) {
      hold('Missing project or attempt identity', e);
      continue;
    }
    if (!validateLaunchEvent(e).ok || e.scope.workspace !== data.workspace || instant(e) > now) {
      hold('Invalid or mismatched observation', e);
      continue;
    }
    const fp = hash(identity(e));
    const names = [
      ['mark', byMark, e.mark],
      ['attempt', byAttempt, position(e)],
      ['event', entries, e.idempotency_key],
    ];
    for (const [kind, store, name] of names) {
      const digest = kind === 'event' ? hash([fp, e.attempt, e.tool, instant(e), e.evidence_id]) : fp;
      if (store.has(name) && store.get(name) !== digest) collisions.add(kind + ':' + name);
      store.set(name, digest);
    }
    events.push(e);
  }
  const cache = new Map(),
    groups = new Map(),
    seen = new Set(),
    latest = new Map();
  for (const e of events) {
    const s = e.scope;
    const rank = [s.attempt, e.attempt];
    const old = latest.get(key(e));
    if (!old || rank[0] > old[0] || (rank[0] === old[0] && rank[1] > old[1])) latest.set(key(e), rank);
    if (
      collisions.has('event:' + e.idempotency_key) ||
      collisions.has('mark:' + e.mark) ||
      collisions.has('attempt:' + position(e))
    ) {
      hold('Conflicting attempt identities', e);
      continue;
    }
    if (seen.has(e.idempotency_key)) continue;
    seen.add(e.idempotency_key);
    const id = data.portfolio ? s.project + ':' + s.code : s.code;
    const f = records.get(id);
    if (!f || f.ambiguous || f.invalidRecord || (f.project ?? data.project) !== s.project) {
      hold('Unresolved project or feature', e);
      continue;
    }
    const assignments = data.execution?.assignments?.filter((a) => a.work === e.unit) ?? [];
    if (assignments.some((a) => a.code !== s.code || a.project !== s.project)) {
      hold('Shared or disputed work', e);
      continue;
    }
    const group = JSON.stringify([position(e), e.attempt]);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(e);
  }
  for (const observations of groups.values()) {
    observations.sort((a, b) => instant(b) - instant(a) || a.tool.localeCompare(b.tool));
    // Ops stamps launches to the second. A refusal or failure conclusively follows
    // the request for that same attempt. Two different outcomes still conflict.
    const latestAt = instant(observations[0]);
    const tied = observations.filter((other) => instant(other) === latestAt);
    const terminal = tied.find((other) => complete.has(other.tool.slice(7)));
    // A queued retry is emitted alongside the exact gate refusal that caused it.
    const queued = tied.find(other => other.tool==='launch.queued' && terminal?.tool==='launch.refused' && other.gate_line===terminal.gate_line);
    const e = queued ?? terminal ?? observations[0], s = e.scope;
    if (tied.some((other) => other.tool !== e.tool && other!==terminal && !(terminal && other.tool === 'launch.requested'))) {
      hold('Conflicting event times', e);
      continue;
    }
    let proof;
    try {
      proof = evidence(
        root,
        e,
        cache,
        signal.sources,
        records.get(data.portfolio ? s.project + ':' + s.code : s.code),
      );
    } catch {
      /* The files can be incomplete or inaccessible. */
    }
    if (!proof) {
      hold('Unit and Stratum receipts do not reconcile', e);
      continue;
    }
    let state = e.tool.slice(7);
    if (
      state === 'running' &&
      (!e.evidence_id || e.evidence_refused || observations.some((r) => complete.has(r.tool.slice(7))))
    ) {
      hold('Running state unverified', e);
      continue;
    }
    let timestamp = instant(e);
    if (proof.ended) {
      if (!Number.isFinite(Date.parse(proof.at)) || Date.parse(proof.at) > now) {
        hold('Invalid result time', e);
        continue;
      }
      if (!complete.has(state) && state!=='queued') state = proof.terminal ?? 'ended';
      timestamp = Math.max(timestamp, Date.parse(proof.at));
    }
    const last = latest.get(key(e));
    const current = last[0] === s.attempt && last[1] === e.attempt;
    const alive = current && !proof.ended && ['requested', 'running'].includes(state) && atWork(programs, proof.job);
    if (alive) state = 'running';
    onVerified?.(observations, proof);
    result.rows.push({
      project: s.project,
      feature: data.portfolio ? s.project + ':' + s.code : s.code,
      unit: e.unit,
      job: e.mark,
      run: s.run,
      step: s.step,
      wave: s.wave ?? null,
      attempt: s.attempt,
      retry: e.attempt,
      at: new Date(timestamp).toISOString(),
      current,
      fresh: alive || now - timestamp <= FRESH_MS,
      ...(alive && { alive }),
      state,
      ...(state === 'ended' && proof.durationMs > 0 ? { durationMs: proof.durationMs } : {}),
      placement: attemptPlacement(proof, observations, timestamp),
      responsible: s.responsible,
      checkAt: s.checkAt,
      evidence: proof.source ?? 'unit + Stratum',
      ...(proof.listed != null ? { cadenceListed: proof.listed } : {}),
      ...(e.recovered ? { recovered: true } : {}),
    });
  }
  result.rows.sort(
    (a, b) => Number(b.current) - Number(a.current) || b.at.localeCompare(a.at) || a.job.localeCompare(b.job),
  );
  result.unverified = [...buckets.values()];
  if (result.invalid) result.coverage = 'partial';
  if (!result.rows.length && result.coverage === 'complete') result.status = 'empty';
  else if (!result.rows.length) result.status = 'unverified';
  else if (!result.rows.some((row) => row.current && row.fresh)) result.status = 'stale';
  return result;
}
