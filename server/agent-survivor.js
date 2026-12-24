/**
 * agent-survivor.js: end an agent that an earlier Compose started and that still runs.
 *
 * This server holds no handle on it, only the saved record. It is signalled only when the number AND the moment the process
 * began match that record, looked at again before every signal: the number alone can belong to another program by now.
 */
import { askDriverToEnd, driverGoneProbe, driverState } from '../lib/build-stop.js';
import { GRACEFUL_KILL_MS } from './agent-health.js';

const POLL_MS = 200;

export const SURVIVOR_REFUSALS = {
  unproven: 'This agent was not stopped. Its record does not say when it started, so its process number could belong to another program now. '
    + 'If it still runs, end it on the computer it runs on.',
  unknown: 'This agent was not stopped. The computer did not say whether it still runs. Try again in a moment.',
  own: 'This agent was not stopped. The computer did not allow Compose to end it.',
};

/**
 * Ask it to end, and end it for good when it has not after `graceMs`.
 * @returns {'asked'|'gone'|'unproven'|'unknown'|'own'} 'asked': `onEnd(true)` follows once it is gone, `onEnd(false)` when it
 *   stays. Every other answer means that no signal was sent.
 */
export function stopSurvivor(record, { identify, onEnd, graceMs = GRACEFUL_KILL_MS }) {
  if (!askDriverToEnd(record, identify)) return driverState(record, identify);
  const gone = driverGoneProbe(record, identify);
  let deadline = Date.now() + graceMs;
  let forced = false;
  const timer = setInterval(() => {
    const ended = gone();
    if (!ended && Date.now() < deadline) return;
    if (!ended && !forced) {
      forced = true;
      deadline = Date.now() + graceMs;
      if (driverState(record, identify) === 'own') try { process.kill(record.pid, 'SIGKILL'); } catch { /* ended just now, the next look says so */ }
      return;
    }
    clearInterval(timer);
    onEnd(ended);
  }, POLL_MS);
  return 'asked';
}
