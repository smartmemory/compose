/** A saved build that has to wait. The sentence names the reason and the next step, the fields survive a restart. */
import { maskSecrets } from '../mask-secrets.js';
import { checkpoint } from './record.js';

export class WorkHeld extends Error {
  constructor(message, { hold = null, conflict = null, inputsChanged = null, cause } = {}) {
    super(message, cause && { cause });
    this.name = 'WorkHeld';
    this.code = 'BUILD_WORK_HELD';
    this.conflict = conflict;
    this.inputsChanged = inputsChanged;
    this.hold = hold && { ...hold, reason: message, at: new Date().toISOString() };
  }
}

// Disk space is the one system error with an obvious next step. The rest keep their own words.
export function reasonOf(error) {
  const text = String(error?.message ?? error);
  if (error?.code === 'ENOSPC' || /No space left on device/i.test(text)) {
    return 'The disk is full, so this step did not finish. The saved work stays where it is. Free some space and retry.';
  }
  return maskSecrets(text);
}

/** The run ended well and only the save is refused. The person removes the cause and merges again, or a new run goes on in this copy. */
export function holdSave(work, error) {
  const reason = reasonOf(error);
  checkpoint(work, work.phase, { reason, hold: error.hold ?? { kind: 'checks', reason, at: new Date().toISOString() } });
}

/** Keep an attempt whose merge did not happen. Work that was merged is never turned back into kept work. */
export function keepAttempt(work, error) {
  if (!work || work.delivery || ['removing', 'removed'].includes(work.phase)) return;
  checkpoint(work, 'retained', { reason: reasonOf(error), hold: error?.hold ?? (work.ready && !work.seal ? work.hold : null) ?? null, conflict: error?.conflict ?? null, inputsChanged: error?.inputsChanged ?? null,
    ...(work.ready && { status: 'complete' }) });
}
