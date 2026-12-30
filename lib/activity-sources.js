// Run in the existing read worker. The regular activity reader checks project,
// job and workflow receipts before yielding a launch group to this projection.
import { activityCatalog } from './roadmap-reader/snapshot.js';
import { openLocalWork } from './work-control-host.js';
import { queueDeadline } from './launch-events.js';
import { FRESH_MS, nothingStarted, readActivity } from './roadmap-activity.js';
import { compareActivity, projectWindow } from './activity-replay.js';

const mapped = { 'launch.running': 'started', 'launch.requested': 'requested', 'launch.refused': 'held',
  'launch.queued': 'queued', 'launch.dequeued': 'dequeued', 'launch.failed': 'failed' };

// A job file is a later snapshot. Its lane only applies once the job has
// a dated start. Walk the receipts in playhead order, not file order, so a
// start (even at the same instant) never assigns its lane to an earlier row.
function placeRows(rows, job) {
  const start = Number.isFinite(job.started_ts) ? job.started_ts * 1000 : Date.parse(job.started ?? '');
  const lanes = new Set();
  for (const row of rows.sort(compareActivity)) {
    const time = Date.parse(row.at);
    if (job.lane && start > 0 && (start < time || (start === time && row.kind === 'started'))) lanes.add(job.lane);
    if (row.lane) lanes.add(row.lane);
    delete row.lane;
    const [lane] = lanes;
    if (lanes.size === 1 && typeof lane === 'string' && /^[a-z0-9][a-z0-9_.:@+-]{0,199}$/i.test(lane)) row.lane = lane;
  }
  return rows;
}

// Consume only independently corroborated groups. A request does not show a
// session running, and a process exit does not prove a merge.
export function launchActivity(observations, proof) {
  const { job } = proof;
  const matches = observations.filter(item => item.mark === job.mark && item.session === job.session && item.label === job.label);
  if (!matches.length) return [];
  const e = matches[0], s = e.scope;
  const base = {
    source: 'launch', work: { workspace: s.workspace, project: s.project, work: e.unit },
    attempt: { assignment: s.run, revision: s.attempt, attempt: e.mark },
    step: s.step, job: e.mark, retry: e.attempt, feature: s.code,
    ...(s.wave?.trim() && { wave: s.wave }), ...(e.session && { session: e.session }),
    actor: s.responsible,
  };
  const rows = [];
  for (const item of matches) {
    const kind = mapped[item.tool];
    if (!kind) continue;
    if (kind === 'started' && (!item.evidence_id || item.evidence_refused)) continue;
    const at = item.at ?? item.launched_at ?? item.ts;
    rows.push({ ...base, kind, lane: item.lane, at: new Date(at).toISOString(),
      ...(kind === 'queued' && { queueUntil: new Date(queueDeadline(item)).toISOString() }),
      id: item.idempotency_key, evidence: item.evidence_id || item.idempotency_key });
  }
  if (proof.ended && !rows.some(r => ['failed', 'held', 'queued', 'dequeued'].includes(r.kind))) {
    const kind = proof.terminal === 'failed' ? 'failed' : proof.terminal === 'refused' ? 'held' : 'ended';
    rows.push({ ...base, kind, at: new Date(proof.at).toISOString(), id: 'result:' + e.idempotency_key, evidence: e.mark });
  }
  return placeRows(rows, job);
}

export function observedActivity(root, { workspace, from, until, catalog }, now = Date.now()) {
  const events = [], readAt = new Date(now).toISOString();
  let coverage = 'complete', unverified = 0, assignments = false, launches = false, stale = false;
  const unread = status => ({ version: 1, workspace, from, until, readAt, coverage: 'unknown', revision: 'none',
    unverified: 0, next: null, events: [], status });
  try {
    const controller = openLocalWork(root, { system: true });
    if (controller) {
      if (controller.workspace !== workspace) return unread('denied');
      const result = controller.replayActivity();
      unverified += result.unverified;
      for (const event of result.events) events.push(event);
      assignments = true;
    }
  } catch (error) {
    if (['EACCES', 'EPERM'].includes(error.code)) return unread('denied');
    coverage = 'partial';
  }
  try {
    if (!nothingStarted(root)) {
      const data = catalog ?? activityCatalog(root);
      if (data.workspace !== workspace) return unread('denied');
      const start = Date.parse(from), end = Date.parse(until);
      const excluded = (_unit, _kind, stamp) => {
        const ms = Date.parse(stamp);
        if (!Number.isFinite(ms) || (ms >= start && ms < end)) unverified++;
      };
      const report = readActivity(root, data, now, excluded, null, (group, proof) => {
        for (const event of launchActivity(group, proof)) events.push(event);
      });
      if (report.status === 'denied') return unread('denied');
      unverified += report.invalid;
      if (report.coverage !== 'complete') coverage = 'partial';
      launches = report.coverage !== 'unknown';
      // A finished job or a historical window needs no fresh process reading.
      stale = now - end <= FRESH_MS && report.rows.some(row => row.current && !row.fresh &&
        ['requested', 'running'].includes(row.state) && Date.parse(row.at) >= start && Date.parse(row.at) < end);
    }
  } catch (error) {
    if (['EACCES', 'EPERM'].includes(error.code)) return unread('denied');
    coverage = 'partial';
  }
  if (!assignments && !launches && coverage === 'partial') return unread('unavailable');
  return projectWindow({ workspace, readAt, events, coverage, unverified, stale }, from, until);
}
