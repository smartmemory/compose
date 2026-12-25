/**
 * vision-state-lock.js: the one lock for everybody who changes a vision-state.json, a server or a command.
 */
import { acquireDirLockSync } from './dir-lock.js';

/** Run `fn` (synchronous) holding the lock of the state file `file`. Not reentrant. `options`: see dir-lock.js. */
export function withVisionStateLock(file, fn, options) {
  const release = acquireDirLockSync(`${file}.lock`, options);
  try { return fn(); } finally { release(); }
}
