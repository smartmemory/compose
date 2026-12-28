/**
 * lib/fenced-file.js — change a shared file so that a writer which lost its lock cannot overwrite the one that took it over.
 *
 * `lib/dir-lock.js` takes a lock away from a holder that looks dead. A holder that was only paused (a suspended machine, a
 * debugger, a long stall) goes on afterwards and writes what it read before, over whatever was saved meanwhile. No age or
 * pid check closes that gap, because the pause can fall between the check and the write (COMP-VISION-PERSIST-1 H1).
 *
 * Here the new content is written INSIDE the lock directory and the write is the rename out of it. Taking the lock away
 * deletes that file, so the old holder's rename fails and it starts over from the current file. Three steps make it hold:
 *
 *  1. The lock is taken by renaming a prepared directory, which already contains this writer's uniquely named file, to
 *     `<file>.lock`. That rename fails while the lock has another writer's file in it, so at most one such file exists.
 *  2. The content is written with `r+`, which never creates the file: a lost lock is an ENOENT, not a new file in
 *     somebody else's lock.
 *  3. `build` runs after the lock is taken, so it reads everything that was saved before.
 */

import {
  chmodSync, mkdirSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { DirLockTimeout } from './dir-lock.js';
import { realTarget } from './replace-file.js';

/** A lock this old may be taken over. Too low only costs its holder another attempt. */
const STALE_MS = 20_000;
const RETRY_MS = 25;
/** How often a writer that keeps losing its lock starts over before it reports failure. */
const MAX_ATTEMPTS = 5;
/** What renaming onto a non-empty directory fails with; Windows answers EPERM. */
const HELD = new Set(['ENOTEMPTY', 'EEXIST', ...(process.platform === 'win32' ? ['EPERM'] : [])]);

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Remove a lock whose holder has not finished for `STALE_MS`. Only files listed before its age was read are deleted. */
function takeAwayStale(lock) {
  try {
    const claims = readdirSync(lock);
    if (Date.now() - statSync(lock).mtimeMs <= STALE_MS) return;
    for (const claim of claims) rmSync(join(lock, claim), { recursive: true, force: true });
    rmdirSync(lock);
  } catch { /* it changed hands while we looked; the next attempt sees the new state */ }
}

/** Take the lock and return the path of this writer's file in it. */
function acquire(lock, timeoutMs) {
  const name = `${process.pid}-${randomUUID()}`;
  const prepared = `${lock}.${name}`;
  mkdirSync(prepared, { recursive: true });
  try {
    writeFileSync(join(prepared, name), '');
    for (const start = Date.now(); ; pause(RETRY_MS)) {
      try { renameSync(prepared, lock); return join(lock, name); }
      catch (err) { if (!HELD.has(err.code)) throw err; }
      takeAwayStale(lock);
      if (Date.now() - start > timeoutMs) throw new DirLockTimeout(lock, timeoutMs);
    }
  } catch (err) {
    rmSync(prepared, { recursive: true, force: true });
    throw err;
  }
}

/** Put `content` in place. False when the lock was taken away before that, in which case `file` was not touched. */
function publish(claim, file, content) {
  try {
    const old = statSync(file, { throwIfNoEntry: false });
    if (old) chmodSync(claim, (old.mode & 0o7777) | 0o200); // before the text: a private file is private from the start
    writeFileSync(claim, content, { flag: 'r+' });
    renameSync(claim, file);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

/**
 * Replace `file` with what `build()` returns. Synchronous; a reader sees the old or the new content, never a part of it.
 *
 * @param {string} path
 * @param {() => string} build reads the current file and returns the new content. Runs under the lock, and again from the
 *   start when the lock was lost, so it must not have effects that count twice. When it throws, nothing is written.
 * @param {{timeoutMs: number}} options how long to wait for another writer
 */
export function replaceFileSync(path, build, { timeoutMs }) {
  const file = realTarget(path); // a link stays a link: the file it points to is replaced
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const claim = acquire(lock, timeoutMs);
    try {
      if (publish(claim, file, build())) return;
    } finally {
      try { rmSync(claim, { force: true }); } catch { /* as below */ }
      // Removes only an empty directory, so never a lock that another writer holds by now.
      try { rmdirSync(lock); } catch { /* not ours any more, or it goes stale and is taken over */ }
    }
  }
  throw new Error(`the lock on ${file} was lost ${MAX_ATTEMPTS} times in a row`);
}
