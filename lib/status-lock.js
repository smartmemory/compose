/**
 * status-lock.js: one lock for every change of a feature's status.
 *
 * A status change reads the record, checks the step, writes the record and renders the roadmap from all records. Two
 * of them side by side would both check the old status, and the later write would undo the earlier one. The holder
 * therefore reads, checks, writes and renders in one go. A project can share either destination with another project.
 *
 * Not reentrant. Take it after a completion, feature or idempotency lock, never around a call that takes it itself,
 * and release it before calling the server, which may change a status on its own.
 */
import { join } from 'node:path';
import { acquireDirLocks, acquireDirLocksSync } from './dir-lock.js';
import { externalParentError, resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { documentState } from './document-state.js';

// Fixed order across CLI, API and MCP, including symlinks and paths outside the checkout.
function lockPaths(cwd) {
  const features = resolveFeaturesPath(cwd), roadmap = resolveRoadmapPath(cwd);
  const error = externalParentError(cwd, 'features', features) ?? externalParentError(cwd, 'roadmap', roadmap);
  if (error) throw Object.assign(new Error(error), { code: 'CONFIGURED_PATH_UNREACHABLE' });
  return [
    join(cwd, '.compose', 'data', 'locks', 'feature-status'),
    documentState(features, 'feature-status.lock'),
    documentState(roadmap, 'status.lock'),
  ];
}

/** @returns {Promise<() => void>} release */
export const lockStatus = (cwd) => acquireDirLocks(lockPaths(cwd));

export async function withStatusLock(cwd, fn) {
  const release = await lockStatus(cwd);
  try { return await fn(); } finally { release(); }
}

/** For a command that ends with process.exit(): held until the process ends. */
export function holdStatusLockUntilExit(cwd) {
  process.once('exit', acquireDirLocksSync(lockPaths(cwd)));
}
