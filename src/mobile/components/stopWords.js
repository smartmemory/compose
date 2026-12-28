import { isTerminalBuildStatus } from '../../lib/pipeline-steps.js';
import { isNotPaired, NOT_PAIRED_TO_STOP } from '../../lib/stopBuild.js';

const attemptOf = (build) => JSON.stringify([build?.flowId ?? null, build?.pid ?? null, build?.startedAt ?? null]);
const ABOUT_THE_PROGRAM = new Set(['driver_still_running', 'driver_finishing', 'driver_unconfirmed', 'driver_unproven', 'agents_left']);
export const TOO_LATE = new Set(['already_complete', 'already_completed', 'already_failed', 'already_aborted', 'already_killed', 'no_active_build']);

/** What a stop that failed said, with the run it was said about. */
export function stopFailure(error, build, message = error?.message) {
  const notPaired = isNotPaired(error?.status);
  return { message: notPaired ? NOT_PAIRED_TO_STOP : message || 'Failed to abort', attempt: attemptOf(build), reason: error?.data?.reason ?? null, notPaired };
}

/**
 * "Its program is still running" is true until the build has ended. After that, or when another run is shown, it is not repeated.
 * An answer that names the other run ("This page showed an older run") stays, and so does one that the build was over already.
 */
export function stopFailureText(failure, build) {
  if (failure && TOO_LATE.has(failure.reason)) return failure.message;
  if (!failure || !build || isTerminalBuildStatus(build.status)) return null;
  if (ABOUT_THE_PROGRAM.has(failure.reason) && failure.attempt !== attemptOf(build)) return null;
  return failure.message;
}

/** One wording for "being stopped" on the build card and the build page. `agentsLeft`: the end of its agents was not seen. */
export function stopWords(status, asking, agentsLeft = false) {
  if (asking) return { status: 'stopping', button: 'Stopping…', note: 'Asked to stop. Waiting for its program to end.' };
  if (status === 'stopping') {
    return { status, button: 'Stop again', note: agentsLeft
      ? 'Asked to stop. One of its agents may still be working.' : 'Asked to stop. Its program is still running.' };
  }
  return { status, button: 'Abort', note: null };
}
