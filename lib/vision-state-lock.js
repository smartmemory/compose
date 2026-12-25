/**
 * vision-state-lock.js: the one lock for everybody who changes a vision-state.json without a server.
 */
import { acquireDirLockSync } from './dir-lock.js';

/** Run `fn` (synchronous) holding the lock of the state file `file`. Not reentrant. */
export function withVisionStateLock(file, fn) {
  const release = acquireDirLockSync(`${file}.lock`);
  try { return fn(); } finally { release(); }
}
