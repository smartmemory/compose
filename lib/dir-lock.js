/**
 * lib/dir-lock.js — the one advisory lock, extracted.
 *
 * COMP-PLAN-IDEA-UNIFY S3b-1 (D17).
 *
 * `mkdir` is the primitive: it is atomic on every filesystem this runs on, and
 * it fails with EEXIST rather than clobbering. Everything below exists to make
 * that primitive survive the cases a bare `mkdirSync` does not.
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
 *  1. **An owner token inside the dir.** Without it, release cannot tell "my
 *     lock" from "the lock that replaced mine after it was declared stale", so
 *     a slow holder deletes the new owner's lock on the way out. This is the
 *     ABA case and it is the reason release reads before it removes.
 *
 *  2. **A partial acquisition is undone.** If the dir is created but the token
 *     write fails, every later release declines to remove a lock it cannot
 *     prove is its own — stranding it until the stale window expires. So that
 *     window is closed by hand rather than waited out.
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
  rmSync,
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

/** The holder's token, or null if it cannot be read (racing, or never written). */
function readOwner(ownerFile) {
  try { return readFileSync(ownerFile, 'utf8'); } catch { return null; }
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
  const ownerFile = join(path, 'owner');
  mkdirSync(dirname(path), { recursive: true });
  const token = owner ?? JSON.stringify({ host: hostname(), pid: process.pid, id: randomUUID() });
  const start = Date.now();

  for (;;) {
    try {
      mkdirSync(path);
      try {
        writeFileSync(ownerFile, token);
      } catch (err) {
        // Note 2: undo our own partial acquisition rather than strand the lock.
        rmSync(path, { recursive: true, force: true });
        throw err;
      }
      const beat = heartbeat ? setInterval(() => {
        try {
          utimesSync(path, new Date(), new Date());
        } catch { /* stolen or gone — release will no-op */ }
      }, LOCK_HEARTBEAT_MS) : null;
      beat?.unref?.();

      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (beat) clearInterval(beat);
        try {
          // Note 1: only remove a lock still provably ours.
          if (readFileSync(ownerFile, 'utf8') === token) {
            rmSync(path, { recursive: true, force: true });
          }
        } catch { /* not ours anymore — leave it */ }
      };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        const { mtimeMs } = statSync(path);
        const seenOwner = readOwner(ownerFile);
        // A custom test only judges a lock whose token it can read; a dir with no
        // token yet (a holder between mkdir and write, or one that died there)
        // falls back to the mtime rule so it can never strand forever.
        const stale = isStale && seenOwner != null
          ? isStale(seenOwner)
          : holderGone(seenOwner, mtimeMs);
        if (stale) {
          // Reclaim is compare-and-delete, not blind delete. Two contenders can
          // both stat the same stale lock and both decide to remove it; if the
          // first then acquires a fresh one, a blind `rmSync` from the second
          // deletes the NEW owner's lock and both proceed into the critical
          // section. That is the ABA case on the acquire side — the release side
          // already guarded against it, and this side did not.
          //
          // Re-reading the owner token and removing only if it still matches
          // what we saw when we judged it stale closes the window: the winner
          // rewrote the token, so the loser's compare fails and it retries.
          const staleOwner = readOwner(ownerFile);
          const { mtimeMs: recheck } = statSync(path);
          if (recheck === mtimeMs && readOwner(ownerFile) === staleOwner) {
            rmSync(path, { recursive: true, force: true });
          }
          continue;
        }
      } catch { /* stat raced the holder's release; loop and retry */ }
      if (Date.now() - start > timeoutMs) {
        throw new DirLockTimeout(path, timeoutMs);
      }
      yield;
    }
  }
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
