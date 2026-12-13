// lib/records-sm-mirror.js — COMP-RECORDS-SM-MIRROR-1
//
// 1. What this is
//   Decision and ask records (lib/records.js) mirrored to SmartMemory through the SDK
//   client (lib/smartmemory-client.js), queued on disk while the service is off or down.
//   Off unless the workspace's `.compose/compose.json` `smartmemory` block has both
//   `enabled: true` and `records_mirror: true` (lib/smartmemory-config.js).
//
// 2. The two halves
//   enqueue (sync, no network, never throws): after a successful record write, one line
//     per touched decision/ask record is appended to <dataDir>/records-sm-outbox.jsonl
//     with the record's id, seq (its transition count), state, title, text and successor.
//   drain (async): sends the queued entries in file order. One SmartMemory item per record
//     (`compose_record_id` metadata; created once, then updated), so the item id is stable.
//     A void record with a successor carries `superseded_by`, and the successor's item
//     carries `replaces` (sent when the successor's item exists, or when it is created).
//
// 3. Marks and restarts
//   The mark is <dataDir>/records-sm-mirror-state.json: per record its item id and the
//   highest seq sent. An entry is sent when its seq is at or under that mark, so a
//   restarted drain skips what went out. The mark is written (tmp + rename) after every
//   entry; if a process dies between the service's answer and the mark, the next drain
//   finds the item by its `compose_record_id` before creating, so no second item is made.
//   One drain at a time (mkdir lock, stale after 10 minutes). A drain may be capped (`max`) so a
//   long queue goes out over several drains, each well inside the lock's 10 minutes.
//
// 3b. Backfill (COMP-RECORDS-SM-DRAIN-1)
//   backfillMirror queues every decision and ask record in the store (open, done and void, so
//   supersede links hold) whose current transition count is neither sent (the mark) nor already
//   queued (the outbox). No network; a second run queues nothing.
//
// 4. Fallbacks
//   Every loss or delay prints one WARNING naming what was not mirrored. The client
//   module is imported only inside drain, so a write never loads fetch-capable code and
//   Compose never needs the service.

import { readRecordsStore } from './records.js';
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { getSmartmemoryConfig, recordsMirrorEnabled, resolveProjectTag } from './smartmemory-config.js';

export const OUTBOX_FILE = 'records-sm-outbox.jsonl';
export const STATE_FILE = 'records-sm-mirror-state.json';
const LOCK_DIR = 'records-sm-drain.lock';
const LOCK_STALE_MS = 10 * 60 * 1000;
export const MIRRORED_KINDS = new Set(['decision', 'ask']);

// ── 1. where things live ────────────────────────────────────────────────────

/** The workspace root of a records data dir (<root>/.compose/data), or null for any other dir. */
export function rootOfDataDir(dataDir) {
  if (basename(dataDir) !== 'data' || basename(dirname(dataDir)) !== '.compose') return null;
  return dirname(dirname(dataDir));
}

/** The mirror config for a data dir: { enabled, cfg, root }. Off for a dir outside a workspace. */
export function mirrorConfig(dataDir) {
  const root = rootOfDataDir(dataDir);
  if (!root) return { enabled: false, cfg: {}, root: null };
  const cfg = getSmartmemoryConfig(root);
  return { enabled: recordsMirrorEnabled(cfg), cfg, root };
}

const outboxPath = (dataDir) => join(dataDir, OUTBOX_FILE);
const statePath = (dataDir) => join(dataDir, STATE_FILE);

// ── 2. enqueue ──────────────────────────────────────────────────────────────

/** One outbox entry for a record as it stands after a write. */
export function entryFor(record, nowIso) {
  const last = record.transitions[record.transitions.length - 1] ?? {};
  return {
    v: 1,
    entry_id: `${record.id}@${record.transitions.length}`,
    record_id: record.id,
    kind: record.kind,
    seq: record.transitions.length,
    state: record.state,
    title: record.title,
    text: record.text ?? '',
    at: last.at ?? record.created_at,
    by: last.by ?? record.created_by,
    why: last.why ?? '',
    ...(last.successor ? { successor: last.successor } : {}),
    enqueued_at: nowIso,
  };
}

/**
 * Called by lib/records.js after a successful write. Appends one entry per decision or
 * ask record when the mirror is on; returns the number queued. Never throws: a failure
 * prints one WARNING naming the records that will not be mirrored.
 */
export function enqueueRecordMirror(dataDir, records, { now = new Date() } = {}) {
  const list = (Array.isArray(records) ? records : [records]).filter((r) => r && MIRRORED_KINDS.has(r.kind));
  if (list.length === 0) return 0;
  try {
    if (!mirrorConfig(dataDir).enabled) return 0;
    const nowIso = now.toISOString();
    const lines = list.map((r) => JSON.stringify(entryFor(r, nowIso)) + '\n').join('');
    mkdirSync(dataDir, { recursive: true });
    const fd = openSync(outboxPath(dataDir), 'a');
    try { appendFileSync(fd, lines); fsyncSync(fd); } finally { closeSync(fd); }
    return list.length;
  } catch (err) {
    console.warn(`[records-mirror] WARNING: could not queue ${list.map((r) => r.id).join(', ')} for SmartMemory (${err.message}); these writes are not mirrored`);
    return 0;
  }
}

// ── 3. outbox and mark ──────────────────────────────────────────────────────

/** Queued entries in file order. A line that does not parse is skipped with one WARNING. */
export function readOutbox(dataDir) {
  const file = outboxPath(dataDir);
  if (!existsSync(file)) return [];
  const out = [];
  let bad = 0;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && typeof e.record_id === 'string' && Number.isInteger(e.seq)) out.push(e); else bad += 1;
    } catch { bad += 1; }
  }
  if (bad) console.warn(`[records-mirror] WARNING: ${bad} unreadable outbox line(s) in ${file} skipped; those writes are not mirrored`);
  return out;
}

function emptyState() { return { version: 1, items: {}, replaces: {} }; }

export function readMirrorState(dataDir) {
  const file = statePath(dataDir);
  if (!existsSync(file)) return emptyState();
  const doc = JSON.parse(readFileSync(file, 'utf8')); // a corrupt mark throws: resending blind could duplicate
  if (!doc || doc.version !== 1 || typeof doc.items !== 'object') throw new Error(`mirror state has the wrong shape (${file})`);
  doc.replaces ??= {};
  return doc;
}

function writeMirrorState(dataDir, state) {
  const file = statePath(dataDir);
  const tmp = `${file}.tmp.${process.pid}`;
  const fd = openSync(tmp, 'w');
  try { writeFileSync(fd, JSON.stringify(state, null, 2) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
}

const isSent = (state, e) => (state.items[e.record_id]?.seq ?? 0) >= e.seq;

/** What is queued and what went out: { enabled, queued, pending, sent_records, pending_ids }. */
export function mirrorStatus(dataDir) {
  const { enabled } = mirrorConfig(dataDir);
  const entries = readOutbox(dataDir);
  const state = readMirrorState(dataDir);
  const pending = entries.filter((e) => !isSent(state, e));
  return {
    enabled, queued: entries.length, pending: pending.length,
    sent_records: Object.keys(state.items).length, pending_ids: pending.map((e) => e.entry_id),
  };
}

// ── 4. drain ────────────────────────────────────────────────────────────────

function takeLock(dataDir) {
  const lock = join(dataDir, LOCK_DIR);
  try { mkdirSync(lock); return lock; } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  let age = 0;
  try { age = Date.now() - statSync(lock).mtimeMs; } catch { /* gone meanwhile */ }
  if (age > LOCK_STALE_MS) {
    console.warn(`[records-mirror] WARNING: removing a drain lock ${Math.round(age / 1000)} s old (its drain died)`);
    rmSync(lock, { recursive: true, force: true });
    try { mkdirSync(lock); return lock; } catch { return null; }
  }
  return null;
}

async function findItemId(client, recordId) {
  const page = await client.listItems({ metadataKey: 'compose_record_id', metadataValue: recordId, limit: 5 });
  const hit = page.items.find((it) => it?.metadata?.compose_record_id === recordId);
  return hit ? (hit.item_id ?? hit.id ?? null) : null;
}

/** Sends one entry: creates or updates the record's item, then maps a supersede. */
async function sendEntry(client, ingest, tag, state, e) {
  const content = ingest.renderRecordDecisionContent(e, tag);
  const replaces = state.replaces[e.record_id];
  const metadata = ingest.buildRecordDecisionMetadata(tag, e, replaces ? { replaces } : {});
  let itemId = state.items[e.record_id]?.item_id ?? await findItemId(client, e.record_id);
  if (itemId) await client.updateItem(itemId, { content, metadata });
  else itemId = (await client.createItem({ content, memoryType: 'decision', metadata })).id;
  state.items[e.record_id] = { item_id: itemId, seq: e.seq };
  if (e.state === 'void' && e.successor) {
    const list = state.replaces[e.successor] ?? [];
    if (!list.includes(e.record_id)) list.push(e.record_id);
    state.replaces[e.successor] = list;
    const succ = state.items[e.successor];
    if (succ) await client.updateItem(succ.item_id, { metadata: { replaces: list } });
  }
}

/**
 * Sends queued entries in order. Stops at the first failure (later entries stay queued,
 * so order holds) with one WARNING. Returns { enabled, sent, skipped, left, failed?, locked? }.
 * `max` caps the entries handled by this drain (the rest stay queued for the next one).
 * `client` and `ingest` are for tests; by default they are imported here, never at load.
 */
export async function drainMirror(dataDir, { client, ingest, warn = console.warn, max = Infinity } = {}) {
  const { enabled, cfg, root } = mirrorConfig(dataDir);
  if (!enabled) return { enabled: false, sent: 0, skipped: 0, left: readOutbox(dataDir).length };
  if (!existsSync(outboxPath(dataDir))) return { enabled, sent: 0, skipped: 0, left: 0 };
  const lock = takeLock(dataDir);
  if (!lock) {
    warn('[records-mirror] WARNING: another drain holds the lock; nothing sent this time, entries stay queued');
    return { enabled, sent: 0, skipped: 0, left: null, locked: true };
  }
  try {
    const state = readMirrorState(dataDir);
    const allPending = readOutbox(dataDir).filter((e) => !isSent(state, e));
    if (allPending.length === 0) return { enabled, sent: 0, skipped: 0, left: 0 };
    const pending = allPending.slice(0, Math.max(1, max));
    const beyond = allPending.length - pending.length;
    ingest ??= await import('./smartmemory-ingest.js');
    const tag = resolveProjectTag(root);
    let sent = 0;
    let skipped = 0;
    for (let i = 0; i < pending.length; i++) {
      const e = pending[i];
      if (isSent(state, e)) { skipped += 1; continue; } // an older line for a record already sent newer
      try {
        client ??= (await import('./smartmemory-client.js')).createSmartmemoryClient(cfg);
        await sendEntry(client, ingest, tag, state, e);
      } catch (err) {
        const left = pending.length - i + beyond;
        warn(`[records-mirror] WARNING: SmartMemory send of ${e.entry_id} failed (${err.message}); ${left} ${left === 1 ? 'entry stays' : 'entries stay'} queued, not mirrored yet`);
        return { enabled, sent, skipped, left, failed: e.entry_id };
      }
      writeMirrorState(dataDir, state);
      sent += 1;
    }
    return { enabled, sent, skipped, left: beyond };
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

// ── 5. backfill (COMP-RECORDS-SM-DRAIN-1) ───────────────────────────────────

/**
 * Queues every decision and ask record not yet mirrored at its current transition count:
 * not sent (the mark) and not already queued (the outbox). Open, done and void records
 * alike, so a void record's supersede link reaches SmartMemory. No network; idempotent.
 * Returns { enabled, queued, already_sent, already_queued, records }. Off: queues nothing.
 */
export function backfillMirror(dataDir, { now = new Date() } = {}) {
  const { enabled } = mirrorConfig(dataDir);
  const records = readRecordsStore(dataDir).records.filter((r) => MIRRORED_KINDS.has(r.kind));
  if (!enabled) return { enabled: false, queued: 0, already_sent: 0, already_queued: 0, records: records.length };
  const state = readMirrorState(dataDir);
  const queuedSeq = {};
  for (const e of readOutbox(dataDir)) queuedSeq[e.record_id] = Math.max(queuedSeq[e.record_id] ?? 0, e.seq);
  let alreadySent = 0;
  let alreadyQueued = 0;
  const todo = [];
  for (const r of records) {
    const seq = r.transitions.length;
    if ((state.items[r.id]?.seq ?? 0) >= seq) { alreadySent += 1; continue; }
    if ((queuedSeq[r.id] ?? 0) >= seq) { alreadyQueued += 1; continue; }
    todo.push(r);
  }
  if (todo.length) {
    const nowIso = now.toISOString();
    const fd = openSync(outboxPath(dataDir), 'a');
    try { appendFileSync(fd, todo.map((r) => JSON.stringify(entryFor(r, nowIso)) + '\n').join('')); fsyncSync(fd); } finally { closeSync(fd); }
  }
  return { enabled: true, queued: todo.length, already_sent: alreadySent, already_queued: alreadyQueued, records: records.length };
}
