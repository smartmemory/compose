// Run in the existing read worker. The regular activity reader checks project,
// job and workflow receipts before yielding a launch group to this projection.
import { activityCatalog } from './roadmap-reader/snapshot.js';
import { openLocalWork } from './work-control-host.js';
import { nothingStarted, readActivity } from './roadmap-activity.js';
import { projectWindow } from './activity-replay.js';

const mapped = { 'launch.running': 'started', 'launch.requested': 'requested', 'launch.refused': 'held',
  'launch.queued': 'queued', 'launch.dequeued': 'dequeued', 'launch.failed': 'failed' };

// Consume only independently corroborated groups. A request does not show a
// session running, and a process exit does not prove a merge.
export function launchActivity(observations, proof) {
  const e = observations[0], s = e.scope;
  const base = {
    source: 'launch', work: { workspace: s.workspace, project: s.project, work: e.unit },
    attempt: { assignment: s.run, revision: s.attempt, attempt: e.mark },
    step: s.step, job: e.mark, retry: e.attempt, feature: s.code,
    ...(s.wave && { lane: s.wave }), ...(e.session && { session: e.session }),
    actor: s.responsible,
  };
  const rows = [];
  for (const item of observations) {
    const kind = mapped[item.tool];
    if (!kind || item.session !== proof.job.session || item.label !== proof.job.label) continue;
    if (kind === 'started' && (!item.evidence_id || item.evidence_refused)) continue;
    const at = item.at ?? item.launched_at ?? item.ts;
    rows.push({ ...base, kind, at: new Date(at).toISOString(), id: item.idempotency_key, evidence: item.evidence_id || item.idempotency_key });
  }
  if (proof.ended && !rows.some(r => ['failed', 'held', 'queued', 'dequeued'].includes(r.kind))) {
    const kind = proof.terminal === 'failed' ? 'failed' : proof.terminal === 'refused' ? 'held' : 'ended';
    rows.push({ ...base, kind, at: new Date(proof.at).toISOString(), id: 'result:' + e.idempotency_key, evidence: e.mark });
  }
  return rows;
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
      stale = report.status === 'stale';
    }
  } catch (error) {
    if (['EACCES', 'EPERM'].includes(error.code)) return unread('denied');
    coverage = 'partial';
  }
  if (!assignments && !launches && coverage === 'partial') return unread('unavailable');
  return projectWindow({ workspace, readAt, events, coverage, unverified, stale }, from, until);
}
