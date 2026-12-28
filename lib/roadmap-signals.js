// Explicit host paths only. Never publish raw account rows, job command lines or wave credentials.
import { readHostBinding } from './roadmap-host.js';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';

function read(file, cap) {
  if (!isAbsolute(file) || realpathSync(file) !== file || !statSync(file).isFile() || statSync(file).size > cap)
    throw Error('Invalid signal');
  return JSON.parse(readFileSync(file, 'utf8'));
}
export function signals(root, data, now) {
  const pinned = process.env.COMPOSE_ACTIVITY_SOURCES
    ? JSON.parse(process.env.COMPOSE_ACTIVITY_SOURCES)
    : readHostBinding(root)?.activity;
  const sources = pinned?.root === root ? pinned : null;
  const result = { sources };
  if (!sources) return result;
  if (sources.replay && data.enrollment) {
    try {
      const old = read(sources.replay, 16 * 1024 * 1024);
      if (old.workspace !== data.workspace || old.digest !== data.enrollment.digest)
        throw Error('Replay belongs to another enrollment');
      result.bindings = new Map(Object.entries(old.bindings));
    } catch {
      result.replayError = true;
    }
  }
  if (sources.cadence) {
    try {
      const snap = read(sources.cadence, 1024 * 1024);
      const watch = snap.readings.usage_watch,
        walls = snap.readings.monitors;
      if (
        snap.v !== 1 ||
        watch.ok !== true ||
        walls.ok !== true ||
        !Number.isFinite(watch.as_of) ||
        !Number.isFinite(walls.as_of)
      )
        throw Error('Unavailable');
      const at = Math.min(watch.as_of, walls.as_of) * 1000;
      if (Math.max(watch.as_of, walls.as_of) * 1000 > now) throw Error('Future reading');
      const counts = { closed: 0, open: 0, unknown: 0 };
      const accounts = watch.data.accounts;
      if (!accounts || Array.isArray(accounts) || typeof accounts !== 'object' || !Object.keys(accounts).length)
        throw Error('Missing accounts');
      for (const r of Object.values(accounts)) counts[['open', 'closed'].includes(r.state) ? r.state : 'unknown']++;
      result.cadence = {
        status: now - at > 15 * 60 * 1000 ? 'stale' : 'ok',
        at: new Date(at).toISOString(),
        ...counts,
      };
    } catch {
      result.cadence = { status: 'unavailable' };
    }
  }
  return result;
}

export function opsEvidence({ scope: s, unit, label, mark }, job, source, get, flow) {
  const road = job.roadmap;
  if (
    !road ||
    !['flag', 'row', 'roadmap-id-line'].includes(road.source) ||
    road.unit !== unit ||
    job.roadmap_id !== road.roadmap_id ||
    ![s.code, ...(source.aliases ?? [])].includes(road.roadmap_id) ||
    s.responsible !== job.session
  )
    return null;
  const cadence = job.cadence_list;
  const listed = cadence?.unit === unit && typeof cadence.listed === 'boolean' ? cadence.listed : null;
  if (s.origin === 'ops') {
    if (
      job.wave?.proof ||
      s.wave ||
      s.step !== 'launch' ||
      s.attempt !== 1 ||
      createHash('sha256').update(mark).digest('hex') !== s.run
    )
      return null;
    const exit = join(source.units, unit, label + '.exit');
    let ended = false,
      at,
      terminal,
      durationMs;
    if (job.exit_file === exit) {
      try {
        const stat = statSync(exit);
        if (realpathSync(exit) !== exit || !stat.isFile() || stat.size > 4096 || stat.mtimeMs < job.started_ts * 1000)
          return null;
        const [code, stamp] = readFileSync(exit, 'utf8').trim().split(/\s+/);
        if (
          !/^(?:-?\d+|aborted|stopped)$/.test(code) ||
          !/^\d+$/.test(stamp) ||
          !Number.isFinite(job.started_ts) ||
          Number(stamp) < Math.floor(job.started_ts)
        )
          return null;
        terminal =
          code === '0'
            ? 'ended'
            : code === '77'
              ? 'refused'
              : ['stopped', 'aborted'].includes(code)
                ? 'ended'
                : 'failed';
        if (code === '0') durationMs = (Number(stamp) - job.started_ts) * 1000;
        ended = true;
        at = new Date(Number(stamp) * 1000).toISOString();
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    return { ended, at, terminal, listed, source: 'ops job + launch',
      ...(durationMs > 0 ? { durationMs } : {}) };
  }
  if (
    !source.claims ||
    !s.wave ||
    !/^[-A-Za-z0-9_.]+$/.test(s.wave) ||
    job.wave?.decision !== 'pass' ||
    job.wave.why !== 'wave proof ' + s.run + ':' + s.step ||
    flow.id !== s.run
  )
    return null;
  const wave = get(source.claims, [s.wave + '.json']);
  const claim = wave.claims?.[s.step],
    step = flow.steps?.[s.step];
  if (
    wave.run_id !== s.run ||
    wave.wave !== s.wave ||
    !step ||
    !claim ||
    claim.unit !== unit ||
    claim.label !== label ||
    claim.brief !== job.brief
  )
    return null;
  const matches = step.attempts.filter((a) => a.attempt === s.attempt);
  if (matches.length > 1) return null;
  const attempt = matches[0];
  if (
    !attempt &&
    (flow.status !== 'running' ||
      !['ready', 'running'].includes(step.status) ||
      step.attempts.length + 1 !== s.attempt)
  )
    return null;
  if (attempt?.result?.unit && attempt.result.unit !== unit) return null;
  return { ended: !!attempt, at: attempt?.at, listed, source: 'unit + Stratum wave' };
}
