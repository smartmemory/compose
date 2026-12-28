/**
 * lib/dir-lock.js — the one advisory lock, extracted.
 *
 * COMP-PLAN-IDEA-UNIFY S3b-1 (D17).
 *
 * Renaming a prepared directory to the lock's name is the primitive: it is
 * atomic, and it fails while the lock holds the file of another holder.
 * Everything below exists to make that primitive survive the cases a bare
 * rename does not.
 *
 * There were six independent copy-pasted versions of this in `lib/` when this
 * module was written, and they did NOT agree — the weakest set its stale
 * threshold equal to its acquire timeout, which makes ordinary contention
 * indistinguishable from a crashed holder, so a busy lock gets stolen from a
 * live owner. This is the hardened shape (from `lib/judgment-writer.js`),
 * lifted so there is one implementation to reason about instead of six.
 *
 * The four things that are not obvious:
 *
 *  1. **The holder's file has a name of its own.** It carries the token, and no
 *     two locks ever share its name. A lock is given back or taken over by
 *     deleting the file of exactly that holder and then the directory, which
 *     goes only when it is empty. So whoever comes late, a second taker of the
 *     same dead lock or a slow holder on the way out, finds that name missing
 *     and cannot touch the lock that replaced it. No check before a delete does
 *     this: the lock can change hands between the check and the delete.
 *
 *  2. **An empty lock is free.** The file is in the prepared directory before
 *     it becomes the lock, so an empty one is what a holder or a taker that
 *     died half way left behind. The next rename simply replaces it.
 *
 *  3. **A heartbeat, and why the threshold is high.** The holder touches the
 *     dir's mtime on a timer so a long-but-live operation is not mistaken for a
 *     dead one. The timer runs on the event loop, so a SYNCHRONOUS block longer
 *     than the stale threshold defeats it. 20s is set well above any sync
 *     section this codebase produces (small-file fs I/O; long work is async).
 *
 *  4. **A lock is taken over only when its holder is proven gone.** The token
 *     names the holder's host and process. On this host the holder is gone when
 *     its process is; a paused live one (suspended machine, debugger, long
 *     stall) keeps the lock however old it is. A process on another host cannot
 *     be asked, so for that token, and for one that names no process, the age
 *     of the heartbeat decides.
 *
 * The lock is advisory: it coordinates writers that agree to use it. Nothing
 * stops a writer that does not, which is why tool-owned canon also has the
 * guard layer.
 */

import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';

/** A holder whose process cannot be asked is presumed dead once its mtime is this old. See notes 3 and 4. */
const LOCK_STALE_MS = 20000;
/** How long to keep trying before giving up on a live holder. */
const LOCK_ACQUIRE_TIMEOUT_MS = 30000;
/** Keeps a live holder from being declared stale. */
const LOCK_HEARTBEAT_MS = 1000;
/** Poll interval while waiting on a holder. */
const LOCK_RETRY_MS = 25;

/** What renaming onto a lock that is held fails with; Windows answers EPERM. */
const HELD = new Set(['ENOTEMPTY', 'EEXIST', ...(process.platform === 'win32' ? ['EPERM'] : [])]);

function filesIn(path) {
  try { return readdirSync(path); } catch { return []; }
}

/** The holder's token, or null if the lock at `path` is free or cannot be read. */
export function readLockOwner(path) {
  const name = filesIn(path).find((file) => !file.startsWith('.'));
  try { return name ? readFileSync(join(path, name), 'utf8') : null; } catch { return null; }
}

/** Note 1: delete these files of one holder, then the directory unless somebody else holds it by now. */
function remove(path, names) {
  for (const name of names) rmSync(join(path, name), { force: true });
  try { rmdirSync(path); } catch { /* gone, or the lock of another holder */ }
}

/** Take the lock with a file `name` that holds `token`. False while another holder has it. */
function take(path, name, token) {
  if (filesIn(path).length) return false;
  const prepared = `${path}.${name}`;
  mkdirSync(prepared);
  try {
    writeFileSync(join(prepared, name), token);
    renameSync(prepared, path);
    return true;
  } catch (err) {
    rmSync(prepared, { recursive: true, force: true });
    if (HELD.has(err.code)) return false;
    throw err;
  }
}

/** Remove the lock when its holder is gone. The files are listed before the holder is judged, so only that holder's go. */
function takeAwayStale(path, isStale) {
  try {
    const names = filesIn(path);
    const { mtimeMs } = statSync(path);
    const owner = readLockOwner(path);
    // A custom test only judges a token it can read; without one the age decides, so a lock never strands forever.
    if (!(isStale && owner != null ? isStale(owner) : holderGone(owner, mtimeMs))) return false;
    remove(path, names);
    return true;
  } catch { return false; /* it changed hands while we looked */ }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code !== 'ESRCH'; }
}

/** Note 4: whether the holder `owner` of a lock last touched at `mtimeMs` is gone. */
function holderGone(owner, mtimeMs) {
  let holder = null;
  try { holder = JSON.parse(owner); } catch { /* a token that names no process */ }
  if (holder?.host === hostname() && Number.isInteger(holder.pid) && holder.pid > 0) return !alive(holder.pid);
  return Date.now() - mtimeMs > LOCK_STALE_MS;
}

export class DirLockTimeout extends Error {
  constructor(path, ms) {
    super(`dir-lock: timed out after ${ms}ms waiting for ${path}`);
    this.name = 'DirLockTimeout';
    this.code = 'DIR_LOCK_TIMEOUT';
    this.path = path;
  }
}

function* acquisition(path, {
  timeoutMs = LOCK_ACQUIRE_TIMEOUT_MS,
  // COMP-SETUP-PREFLIGHT-1: a lock whose holder is a short CLI wrapping a long child
  // (the verification run lock) cannot heartbeat for the whole run, so it supplies
  // its own staleness test (pid liveness) and its own owner token (who holds it).
  // Omitted, both keep the behaviour described in notes 3 and 4.
  owner = null,
  isStale = null,
  heartbeat = true,
} = {}) {
  mkdirSync(dirname(path), { recursive: true });
  const id = randomUUID(), name = `${process.pid}-${id}`;
  const token = owner ?? JSON.stringify({ host: hostname(), pid: process.pid, id });
  const start = Date.now();

  while (!take(path, name, token)) {
    if (takeAwayStale(path, isStale)) continue;
    if (Date.now() - start > timeoutMs) throw new DirLockTimeout(path, timeoutMs);
    yield;
  }
  const beat = heartbeat ? setInterval(() => {
    try {
      utimesSync(path, new Date(), new Date());
    } catch { /* taken over or gone: release will no-op */ }
  }, LOCK_HEARTBEAT_MS) : null;
  beat?.unref?.();

  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (beat) clearInterval(beat);
    try { remove(path, [name]); } catch { /* it goes stale and is taken over */ }
  };
}

/**
 * Acquire the lock at `path`, returning a release function.
 *
 * @param {string} path directory to create as the lock
 * @returns {Promise<() => void>} release — idempotent, and a no-op if the lock
 *   is no longer provably ours
 */
export async function acquireDirLock(path, options) {
  const attempts = acquisition(path, options);
  for (let step = attempts.next(); ; step = attempts.next()) {
    if (step.done) return step.value;
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
  }
}

/** Synchronous file writers use the same lock protocol as async callers. */
export function acquireDirLockSync(path, options) {
  const attempts = acquisition(path, options);
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let step = attempts.next(); ; step = attempts.next()) {
    if (step.done) return step.value;
    Atomics.wait(wait, 0, 0, LOCK_RETRY_MS);
  }
}

// Callers order locks consistently, from project to shared destinations. Release
// everything we took even when a later folder is unavailable or times out.
function releaseStack() {
  const stack = [];
  return {
    add: unlock => stack.push(unlock),
    release: () => { while (stack.length) stack.pop()(); },
  };
}

export async function acquireDirLocks(paths, options) {
  const locks = releaseStack();
  try {
    for (const path of new Set(paths)) locks.add(await acquireDirLock(path, options));
    return locks.release;
  } catch (error) {
    locks.release();
    throw error;
  }
}

export function acquireDirLocksSync(paths, options) {
  const locks = releaseStack();
  try {
    for (const path of new Set(paths)) locks.add(acquireDirLockSync(path, options));
    return locks.release;
  } catch (error) {
    locks.release();
    throw error;
  }
}

/**
 * Run `fn` holding the lock at `path`. The lock is always released, including
 * when `fn` throws.
 *
 * Not reentrant: calling this for the same path from inside `fn` deadlocks
 * until the acquire timeout. Callers compose by locking once at the outermost
 * mutating boundary.
 *
 * @template T
 * @param {string} path
 * @param {() => Promise<T>|T} fn
 * @returns {Promise<T>}
 */
export async function withDirLock(path, fn) {
  const release = await acquireDirLock(path);
  try {
    return await fn();
  } finally {
    release();
  }
}
