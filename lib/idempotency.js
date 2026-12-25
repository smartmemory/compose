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

import { appendFileSync, readFileSync, existsSync, mkdirSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { acquireDirLock } from './dir-lock.js';
import { replaceFile } from './replace-file.js';

const MAX_ENTRIES = 1000;
const LOCK_TIMEOUT_MS = 5000; // acquisition wait

function cacheFile(cwd) {
  return join(cwd, '.compose', 'data', 'idempotency-keys.jsonl');
}

function lockFile(cwd) {
  return join(cwd, '.compose', 'data', 'idempotency-keys.lock');
}

function ensureDir(file) {
  mkdirSync(dirname(file), { recursive: true });
}

/** Waits for a live holder, however long its work takes; the lock of a dead one is taken over at once (lib/dir-lock.js). */
const acquireLock = (cwd) => acquireDirLock(lockFile(cwd), { timeoutMs: LOCK_TIMEOUT_MS });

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
  replaceFile(path, body);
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
