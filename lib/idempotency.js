/**
 * idempotency.js — caller-provided idempotency keys with persistent cache.
 *
 * Used by the feature-management writers (COMP-MCP-FEATURE-MGMT) so that the
 * same logical operation invoked twice with the same key returns the first
 * result without re-mutating state.
 *
 * Cache file: <cwd>/.compose/data/idempotency-keys.jsonl
 * Lock file:  <cwd>/.compose/data/idempotency-keys.lock  (advisory mkdir lock)
 *
 * Each cache row is JSON: { key, result, ts }.
 * Cap at MAX_ENTRIES (default 1000). When the cap is exceeded, the oldest
 * entries are dropped on the next write. No background sweep — drop happens
 * inline so we never block on large rewrites unnecessarily.
 */

import { appendFileSync, readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'fs';
import { join, dirname } from 'path';

const MAX_ENTRIES = 1000;
const LOCK_TIMEOUT_MS = 5000; // acquisition wait
// Steal threshold — deliberately larger than the wait: the heartbeat (1s,
// event-loop-scheduled) can be silenced by a SYNCHRONOUS computeFn, so a
// live lock is only stealable after a sync block longer than this. 20s of
// contiguous sync blocking is the documented bound; a fresh crash costs
// waiters up to 20s of retryable lock-timeout errors before recovery.
const LOCK_STALE_MS = 20000;
const LOCK_RETRY_MS = 25;

function cacheFile(cwd) {
  return join(cwd, '.compose', 'data', 'idempotency-keys.jsonl');
}

function lockFile(cwd) {
  return join(cwd, '.compose', 'data', 'idempotency-keys.lock');
}

function ensureDir(file) {
  mkdirSync(dirname(file), { recursive: true });
}

/**
 * Acquire an advisory lock by creating a directory (atomic on POSIX). Caller
 * is responsible for releasing via the returned function.
 *
 * The lock is HEARTBEATED (COMP-JUDGMENT-WRITER hardening): the holder
 * refreshes the dir mtime every second, so only a lock whose holder has died
 * (heartbeat silent for LOCK_TIMEOUT_MS) is ever stealable — a live compute
 * that legitimately outlasts the stale threshold (e.g. a judgment transition
 * spanning a 10s Stratum guard call) keeps its lock. An owner token makes
 * release safe after a post-crash steal: a holder never removes a lock it no
 * longer owns. (A steal requires LOCK_TIMEOUT_MS of MISSED heartbeats, which
 * a live holder cannot produce — so token-check-then-remove races only exist
 * against already-dead holders, where there is no releaser to race.)
 */
async function acquireLock(cwd) {
  const path = lockFile(cwd);
  ensureDir(path);
  const { statSync, utimesSync } = await import('fs');
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const ownerFile = join(path, 'owner');

  const start = Date.now();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      mkdirSync(path);
      writeFileSync(ownerFile, token);
      const heartbeat = setInterval(() => {
        try { utimesSync(path, new Date(), new Date()); } catch { /* lock gone — release will no-op */ }
      }, 1000);
      heartbeat.unref?.();
      return () => {
        clearInterval(heartbeat);
        try {
          if (readFileSync(ownerFile, 'utf-8') === token) rmSync(path, { recursive: true, force: true });
        } catch { /* not ours anymore — leave it */ }
      };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      // Stale lock recovery: heartbeat silent longer than the stale bound → holder died.
      try {
        const { mtimeMs } = statSync(path);
        if (Date.now() - mtimeMs > LOCK_STALE_MS) {
          rmSync(path, { recursive: true, force: true });
          continue;
        }
      } catch { /* stat raced; loop and retry */ }

      if (Date.now() - start > LOCK_TIMEOUT_MS) {
        throw new Error(`idempotency lock timeout after ${LOCK_TIMEOUT_MS}ms: ${path}`);
      }
      await new Promise(r => setTimeout(r, LOCK_RETRY_MS));
    }
  }
}

function readEntries(cwd) {
  const path = cacheFile(cwd);
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf-8');
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip malformed */ }
  }
  return out;
}

function writeEntries(cwd, entries) {
  const path = cacheFile(cwd);
  ensureDir(path);
  const trimmed = entries.length > MAX_ENTRIES
    ? entries.slice(entries.length - MAX_ENTRIES)
    : entries;
  const body = trimmed.map(e => JSON.stringify(e)).join('\n') + (trimmed.length ? '\n' : '');
  writeFileSync(path, body);
}

/**
 * Validate the caller-provided key without reading or writing the cache.
 * Callers that perform other irreversible work before checkOrInsert can use
 * this same rule during preflight.
 */
export function validateIdempotencyKey(key) {
  if (typeof key !== 'string' || key.length === 0) {
    throw new Error('idempotency: key must be a non-empty string');
  }
}

/**
 * Run computeFn() at most once for a given key. If the key has been seen
 * before, return the cached result without invoking computeFn. Caller must
 * supply a stable key derived from the operation's intent.
 *
 * Intentionally async because the lock acquisition is async; computeFn may
 * be sync or async.
 *
 * @param {string} cwd
 * @param {string} key
 * @param {(begun: { last: any, note: (value: any) => void }) => any | Promise<any>} computeFn
 *   A result is remembered only after computeFn is done, so a process that dies in between leaves the work without a trace here.
 *   A computeFn that can recognise its own half-done work calls `begun.note(value)` before it writes anything; `begun.last` is
 *   the last value a run with this key noted and never finished, else undefined.
 * @returns {Promise<{ result: any, cached: boolean }>}
 */
export async function checkOrInsert(cwd, key, computeFn) {
  validateIdempotencyKey(key);

  const release = await acquireLock(cwd);
  try {
    const entries = readEntries(cwd);
    const hit = entries.find(e => e.key === key);
    if (hit) {
      return { result: hit.result, cached: true };
    }

    const begunKey = `${key}:begun`;
    const result = await computeFn({
      last: entries.findLast(e => e.key === begunKey)?.result,
      note: (value) => {
        ensureDir(cacheFile(cwd));
        appendFileSync(cacheFile(cwd), `${JSON.stringify({ key: begunKey, result: value, ts: new Date().toISOString() })}\n`);
      },
    });
    // Finished: what was begun is dropped with this write.
    for (let i = entries.length - 1; i >= 0; i--) if (entries[i].key === begunKey) entries.splice(i, 1);
    entries.push({ key, result, ts: new Date().toISOString() });
    writeEntries(cwd, entries);
    return { result, cached: false };
  } finally {
    release();
  }
}

/**
 * Test/diagnostic helper: clear the cache. Not exposed via MCP.
 */
export function _resetIdempotency(cwd) {
  const path = cacheFile(cwd);
  if (existsSync(path)) rmSync(path);
  const lock = lockFile(cwd);
  if (existsSync(lock)) rmSync(lock, { recursive: true, force: true });
}
