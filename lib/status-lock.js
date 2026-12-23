/**
 * status-lock.js: one lock for every change of a feature's status.
 *
 * A status change reads the record, checks the step, writes the record and renders the roadmap from all records. Two
 * of them side by side would both check the old status, and the later write would undo the earlier one. The holder
 * therefore reads, checks, writes and renders in one go. One lock per project, because the roadmap shows every feature.
 *
 * Not reentrant. Take it after a completion, feature or idempotency lock, never around a call that takes it itself,
 * and release it before calling the server, which may change a status on its own.
 */
import { join } from 'node:path';
import { acquireDirLock, acquireDirLockSync, withDirLock } from './dir-lock.js';

const lockPath = (cwd) => join(cwd, '.compose', 'data', 'locks', 'feature-status');

/** @returns {Promise<() => void>} release */
export const lockStatus = (cwd) => acquireDirLock(lockPath(cwd));

export const withStatusLock = (cwd, fn) => withDirLock(lockPath(cwd), fn);

/** For a command that ends with process.exit(): held until the process ends. */
export function holdStatusLockUntilExit(cwd) {
  process.once('exit', acquireDirLockSync(lockPath(cwd)));
}
