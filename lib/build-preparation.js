/**
 * Between announcing a build and getting its run id, only the driver can stop it.
 * Record the request under the same lock as the handoff to the running build.
 * A different process must never signal the whole server to end a single start.
 */
import { changeBuildRecord, claimBuildRecord, stoppedPreparation, takeLatestPlace } from './build-record.js';
import { lookupBuildCancel } from './build-cancel.js';
import { driverState, stopRequestFor, waitForDriverEnd } from './build-stop.js';
import { startIsClaimed, stoppedStart } from './build-start-claim.js';

export function announceStart(dataDir, record, publish = write => write()) {
  return publish(() => takeLatestPlace(dataDir, record));
}

export function rejectedStart(rollback, error) {
  return rollback()?.pendingStopAt ? stoppedStart() : error;
}

const sameStart = (a, b) => a?.pid === b.pid && a?.startedAt === b.startedAt && a?.featureCode === b.featureCode
  && (!b.startupId || a.startupId === b.startupId);

/** The engine can supply the run id between showing Stop and confirming it.
 * That transition is safe only with the same unique start, process and time. */
export function matchesStopAttempt(record, attempt) {
  if (!attempt || !(attempt.flowId || (attempt.pid && attempt.startedAt))) return false;
  if (attempt.pid !== (record.pid ?? null) || attempt.startedAt !== (record.startedAt ?? null)) return false;
  if (attempt.startupId && attempt.startupId !== record.startupId) return false;
  return attempt.flowId === (record.flowId ?? null) || (attempt.flowId === null && Boolean(attempt.startupId));
}

/** Only the driver calls this, with the cancellation handle already registered. */
export function takePendingStop(dataDir, who) {
  let requested = false;
  const current = changeBuildRecord(dataDir, who, (record) => {
    if (!sameStart(record, who) || record.status !== 'running') return null;
    const { preparing, pendingStopAt, ...rest } = record;
    requested = Boolean(pendingStopAt);
    return rest;
  });
  if (!current) throw new Error('The build changed during startup. No agent was started.');
  return requested;
}

/** A stop that lost the handoff race is retried on the very same start, now with a run id. */
export async function stopPreparation(dataDir, active, cwd, waitMs) {
  const noted = changeBuildRecord(dataDir, active, (record) => {
    if (!sameStart(record, active) || !record.preparing || record.status !== 'running') return null;
    return { ...record, pendingStopAt: record.pendingStopAt ?? new Date().toISOString() };
  }, { stampPid: false });
  const current = () => {
    const claim = claimBuildRecord(dataDir, active);
    if (claim.ok && sameStart(claim.record, active)) return claim;
    const stopped = stoppedPreparation(dataDir, active.featureCode, active);
    if (stopped) return { ok: true, record: stopped, refusedStart: true };
    return claim.ok ? { ok: false, reason: 'attempt_mismatch' } : claim;
  };
  if (!noted) {
    const claim = current();
    if (!claim.refusedStart) return claim.ok ? { retry: claim.record } : claim;
  }
  const driver = await waitForDriverEnd({
    claim: current, waitMs,
    gone: () => {
      const { record, refusedStart } = current();
      if (!record || refusedStart) return true;
      if (record.pid !== process.pid) return driverState(record) === 'gone' || !startIsClaimed(cwd, record.featureCode);
      return !record.preparing && !lookupBuildCancel(record.flowId);
    },
  });
  if (!driver.ok) return driver;
  const { record, exited } = driver;
  const end = { flowId: record.flowId ?? null, driverExited: exited, status: record.status };
  if (!exited) return { ...end, reason: 'driver_still_running' };
  if (!driver.refusedStart && stopRequestFor(dataDir, record)?.agentsLeft) return { ...end, reason: 'agents_left' };
  if (record.status === 'failed') return { ...end, reason: 'already_failed' };
  if (record.status !== 'aborted') return { ...end, reason: 'driver_unconfirmed' };
  return { ...end, ok: true, flowSettled: true, acknowledged: true, terminalWriter: 'driver', localCleanup: true };
}
