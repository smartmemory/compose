// lib/records-sm-mirror.js — COMP-RECORDS-SM-MIRROR-1
//
// 1. What this is
//   Decision, ask and user observation records (lib/records.js) mirrored to SmartMemory through the SDK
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
//     An update sends the content only: SmartMemory lets a caller change nothing else on a
//     decision (fix r2, lib/smartmemory-decision-guards.js), so the record's state, why and
//     successor live in the content, and the create metadata holds only what never changes.
//     A void record's successor is plain text on its item (`compose_successor`, and the
//     content's "replaced by" line); when the successor is itself a mirrored record, the two
//     items are linked through the service's supersede-link route once both exist (section
//     4b). `superseded_by` is never sent: the service sets it only on its replace path
//     (COMP-RECORDS-SM-DRAIN-1 fix r1).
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
// 3c. Feature records (COMP-ROADMAP-SM-MIRROR-1)
//   Roadmap feature records ride the same outbox, mark, lock and drain as kind "feature" (lib/roadmap-sm-mirror.js).
//   Their mark is state.features[code] = { item_id, mark }; of several queued entries for one code only the newest
//   is sent. Queued by enqueueFeatureMirror (setNarrativeStatus, fileNarrativeEntry) and backfillFeatures
//   (`compose roadmap mirror-backfill`); one-way, git stays the authority.
//
// 4. Fallbacks
//   Every loss or delay prints one WARNING naming what was not mirrored.
//
// 4b. Replacements held for review (COMP-RECORDS-SM-APPLY-SETTING-1)
//   `smartmemory.records_mirror_replacements` "apply" (default) or "hold"; section 4c. The client
//   module is imported only inside drain, so a write never loads fetch-capable code and
//   Compose never needs the service.

import { readRecordsStore } from './records.js';
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve as presolve } from 'node:path';
import { realpathSync } from 'node:fs';
import { getSmartmemoryConfig, recordsMirrorEnabled, recordsMirrorReplacements, resolveProjectTag } from './smartmemory-config.js';
import { addViolations, CALLER_EDITABLE_DECISION_FIELDS } from './smartmemory-decision-guards.js';
import { FEATURE_KIND, featureEntryFor, featureMark, featureMetadata, readFeatureRecords, renderFeatureContent } from './roadmap-sm-mirror.js';

export const OUTBOX_FILE = 'records-sm-outbox.jsonl';
export const STATE_FILE = 'records-sm-mirror-state.json';
const LOCK_DIR = 'records-sm-drain.lock';
const LOCK_STALE_MS = 10 * 60 * 1000;
export const MIRRORED_KINDS = new Set(['decision', 'ask', 'observation']);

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

function emptyState() { return { version: 1, items: {}, links: {}, features: {} }; }

export function readMirrorState(dataDir) {
  const file = statePath(dataDir);
  if (!existsSync(file)) return emptyState();
  const doc = JSON.parse(readFileSync(file, 'utf8')); // a corrupt mark throws: resending blind could duplicate
  if (!doc || doc.version !== 1 || typeof doc.items !== 'object') throw new Error(`mirror state has the wrong shape (${file})`);
  doc.features ??= {}; // COMP-ROADMAP-SM-MIRROR-1; a mark written before it has none
  doc.links ??= {}; // fix r1; a mark written before it has none (its `replaces` map is unused now)
  return doc;
}

function writeMirrorState(dataDir, state) {
  const file = statePath(dataDir);
  const tmp = `${file}.tmp.${process.pid}`;
  const fd = openSync(tmp, 'w');
  try { writeFileSync(fd, JSON.stringify(state, null, 2) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
}

const isSent = (state, e) => (e.kind === FEATURE_KIND
  ? state.features[e.code]?.mark === e.mark
  : (state.items[e.record_id]?.seq ?? 0) >= e.seq);

/** Unsent entries in file order; of several feature entries for one code only the newest counts. */
function unsentEntries(entries, state) {
  const newest = new Map();
  entries.forEach((e, i) => { if (e.kind === FEATURE_KIND) newest.set(e.code, i); });
  return entries.filter((e, i) => (e.kind === FEATURE_KIND ? newest.get(e.code) === i : true) && !isSent(state, e));
}

/** What is queued and what went out: { enabled, queued, pending, sent_records, pending_ids }. */
export function mirrorStatus(dataDir) {
  const { enabled, cfg } = mirrorConfig(dataDir);
  const entries = readOutbox(dataDir);
  const state = readMirrorState(dataDir);
  const pending = unsentEntries(entries, state);
  const links = Object.values(state.links);
  return {
    enabled, queued: entries.length, pending: pending.length,
    sent_records: Object.keys(state.items).length, features_sent: Object.keys(state.features).length, pending_ids: pending.map((e) => e.entry_id),
    links_made: links.filter((l) => l.status === 'linked').length,
    links_refused: links.filter((l) => l.status === 'refused').length,
    // COMP-RECORDS-SM-APPLY-SETTING-1: the setting, and refused links still owed their one retry.
    replacements: recordsMirrorReplacements(cfg).mode,
    links_retryable: links.filter(retryableLink).length,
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

/** Sends one entry: creates or updates the record's item. Links are made apart (runLinks). */
// COMP-RECORDS-SM-DRAIN-1 fix r2: an update of a decision item may change only the fields
// SmartMemory lets a caller edit (lib/smartmemory-decision-guards.js); the mirror sends the
// content alone, which carries the record's state, why and successor. Metadata goes out once,
// on create, and holds only what never changes for a record (its id, kind and origin).
export function updateBodyFor(content) {
  const body = { content };
  const bad = Object.keys(body).filter((k) => !CALLER_EDITABLE_DECISION_FIELDS.includes(k));
  if (bad.length) throw new Error(`mirror update would send SmartMemory-guarded decision field(s) ${bad.join(', ')}`);
  return body;
}

/** The create body, checked against the add guard before it is sent. */
export function createBodyFor(content, metadata, kind) {
  const bad = addViolations({ metadata });
  if (bad.length) throw new Error(`mirror create would send SmartMemory-guarded decision field(s) ${bad.join(', ')}`);
  // What a user saw is an event. It must never be recalled as something that was decided.
  return { content, memoryType: kind === 'observation' ? 'episodic' : 'decision', metadata };
}

/** Sends one entry: creates or updates the record's item. Links are made apart (runLinks). */
async function sendEntry(client, ingest, tag, state, e, warn) {
  if (e.kind === FEATURE_KIND) return sendFeature(client, state, e, warn);
  const content = ingest.renderRecordDecisionContent(e, tag);
  let itemId = state.items[e.record_id]?.item_id ?? await findItemId(client, e.record_id);
  const mark = { item_id: itemId, seq: e.seq };
  if (itemId) {
    const answer = await client.updateItem(itemId, updateBodyFor(content));
    if (answer && typeof answer === 'object' && answer.review_id) {
      // WS-NOTE-EDIT-REVIEW-1: the workspace holds edits for review; nothing was written yet.
      // Marked sent anyway, so the next drain does not file a second review for the same change.
      mark.held_review = String(answer.review_id);
      warn(`[records-mirror] WARNING: SmartMemory held the update of ${e.entry_id} for review (review ${answer.review_id}); the item shows the earlier state until a workspace admin accepts it`);
    }
  } else {
    mark.item_id = (await client.createItem(createBodyFor(content, ingest.buildRecordDecisionMetadata(tag, e), e.kind))).id;
  }
  state.items[e.record_id] = mark;
}

// ── 4a. feature items (COMP-ROADMAP-SM-MIRROR-1) ────────────────────────────

async function findFeatureItemId(client, code) {
  const page = await client.listItems({ metadataKey: 'compose_feature_code', metadataValue: code, limit: 5 });
  const hit = page.items.find((it) => it?.metadata?.compose_feature_code === code);
  return hit ? (hit.item_id ?? hit.id ?? null) : null;
}

/** Sends one feature entry: one plain item per code, created once, then updated (content and metadata). */
async function sendFeature(client, state, e, warn) {
  const content = renderFeatureContent(e);
  const metadata = featureMetadata(e);
  const itemId = state.features[e.code]?.item_id ?? await findFeatureItemId(client, e.code);
  const mark = { item_id: itemId, mark: e.mark };
  if (itemId) {
    const answer = await client.updateItem(itemId, { content, metadata });
    if (answer && typeof answer === 'object' && answer.review_id) {
      mark.held_review = String(answer.review_id);
      warn(`[records-mirror] WARNING: SmartMemory held the update of ${e.entry_id} for review (review ${answer.review_id}); the item shows the earlier state until a workspace admin accepts it`);
    }
  } else {
    mark.item_id = (await client.createItem({ content, memoryType: 'semantic', metadata })).id;
  }
  state.features[e.code] = mark;
}

// ── 4b. supersede links (COMP-RECORDS-SM-DRAIN-1 fix r1) ────────────────────
//
// The service sets a replacement only through POST /memory/{old}/supersede-link
// (smartmemory-client supersedeLink); `superseded_by` in add metadata is refused whole
// (ReplacedStateRefused) and dropped from an update. After a link the old item is hidden
// from default reads, so:
//   - a link runs only once the old record is sent at its current count (no update after it)
//     and the successor has an item;
//   - a link X -> Y waits while some link Z -> X is still to be made (D-1 -> D-2 -> D-3:
//     D-1 -> D-2 first, or D-2 is hidden and D-1's link 404s forever);
//   - a successor that is not a mirrored record (free text, a job id) is never linked; its
//     text stays in the item's `compose_successor` metadata and its content.
// Link states in the mark (state.links[old record]): `attempted` (written before the call),
// `linked`, `refused` (409 held or declined, 400, or 404 before any attempt). A 404 on a
// link already `attempted` is read as made on that attempt (the old item hides once linked),
// with one WARNING. A refused link never blocks the queue: one WARNING names it, the item
// keeps its successor text. A network or 5xx failure stops this drain; the next drain retries.

const DONE_LINK = new Set(['linked', 'refused']);

/** Every supersede link the records store implies: { oldRecordId: { to, seq } }. */
export function wantedLinks(dataDir) {
  const records = readRecordsStore(dataDir).records.filter((r) => MIRRORED_KINDS.has(r.kind));
  const ids = new Set(records.map((r) => r.id));
  const out = {};
  for (const r of records) {
    const last = r.transitions[r.transitions.length - 1] ?? {};
    if (r.state === 'void' && last.successor && ids.has(last.successor) && last.successor !== r.id) {
      out[r.id] = { to: last.successor, seq: r.transitions.length, why: last.why ?? '' };
    }
  }
  return out;
}

function linkReady(state, wanted, from) {
  const w = wanted[from];
  if (DONE_LINK.has(state.links[from]?.status)) return false;
  if ((state.items[from]?.seq ?? 0) < w.seq || !state.items[w.to]) return false;
  // Inbound links to `from` first: once `from` is linked it is hidden.
  return !Object.entries(wanted).some(([z, wz]) => wz.to === from && z !== from && !DONE_LINK.has(state.links[z]?.status));
}

/**
 * Makes every ready link, in dependency order. Returns { linked, refused, waiting }.
 * Throws on a transient failure (network, 5xx) after persisting what was made.
 */
async function runLinks(client, state, wanted, persist, warn) {
  let linked = 0;
  let refused = 0;
  for (let progress = true; progress;) {
    progress = false;
    for (const from of Object.keys(wanted)) {
      if (!linkReady(state, wanted, from)) continue;
      const { to, why } = wanted[from];
      const prior = state.links[from];
      const keep = prior?.retried ? { retried: true } : {};
      state.links[from] = { to, status: 'attempted', ...keep };
      persist();
      try {
        await client.supersedeLink(state.items[from].item_id, state.items[to].item_id, why || `replaced by ${to}`);
        state.links[from] = { to, status: 'linked', ...keep };
        linked += 1;
      } catch (err) {
        const status = err?.status;
        if (status === 404 && prior?.status === 'attempted' && prior.to === to) {
          warn(`[records-mirror] WARNING: supersede link ${from} -> ${to} answered 404 after an earlier attempt; read as made then (the replaced item is hidden once linked)`);
          state.links[from] = { to, status: 'linked', ...keep };
          linked += 1;
        } else if (status === 400 || status === 404 || status === 409) {
          warn(`[records-mirror] WARNING: SmartMemory refused the supersede link ${from} -> ${to} (${err.message}); ${from}'s item keeps "${to}" as text only, not linked`);
          state.links[from] = { to, status: 'refused', why: String(err.message).slice(0, 200), ...keep };
          refused += 1;
        } else {
          persist();
          throw err;
        }
      }
      persist();
      progress = true;
    }
  }
  const waiting = Object.keys(wanted).filter((f) => !DONE_LINK.has(state.links[f]?.status)).length;
  return { linked, refused, waiting };
}

// ── 4c. replacements held for review (COMP-RECORDS-SM-APPLY-SETTING-1) ─────
//
// A workspace that holds replacements for review (SmartMemory `review.supersession` =
// `propose`, the default for a team workspace) refuses every supersede link naming a decision
// with 409. `smartmemory.records_mirror_replacements`:
//   "hold":  as before; nothing on the workspace is read or changed, a refused link stays refused.
//   "apply" (default, owner 2026-12-13 "make an apply automatically setting"): before making
//     links, the drainer reads the workspace's settings and, unless `review.supersession` is
//     already `retire`, sets the workspace's own override to `retire` through the supported
//     route (PATCH /memory/workspaces/{id}/settings; never the tenant route). Once the workspace
//     is confirmed to apply, every link refused with 409 and not yet retried is retried once, all
//     reset together so predecessors still go first (section 4b). A link refused again stays
//     refused for good (`retried: true`). 400 and 404 refusals are not policy and never retried.
//   When the setting cannot be read or set (a key without the `teams` scopes or without
//     `admin:settings`, the service down): one WARNING per store per process naming why, no
//     crash, and the once-retry is NOT spent. A process also probes one chain-head refused link
//     once, so a person setting the workspace by hand is picked up without a settings read.
//   The answer is kept POLICY_RECHECK_MS per store (default by apply-setting-opus, not owner-set),
//     so a 60 s drainer does not read the settings every tick. "hold" never sets `propose` back.

const POLICY_RECHECK_MS = 10 * 60 * 1000;
const policyMemo = new Map(); // dataDir -> { ok, at, warned, probed }
const configWarned = new Set();

/** Tests only: forget what this process learnt about each store's workspace. */
export function resetReplacementsMemo() { policyMemo.clear(); configWarned.clear(); }

/** A link refused because the workspace held it (409) and not yet retried. */
export const retryableLink = (l) => l?.status === 'refused' && !l.retried && /HTTP 409\b/.test(String(l.why ?? ''));

const effectiveSupersession = (view) => view?.effective?.review?.supersession;

/** Makes sure the target workspace applies replacements. Returns { ok, why }. Never throws. */
async function ensureWorkspaceApplies(client, cfg) {
  const ws = typeof cfg.workspaceId === 'string' ? cfg.workspaceId.trim() : '';
  if (!ws) return { ok: false, why: 'the smartmemory block names no workspaceId' };
  let readWhy = '';
  try {
    if (effectiveSupersession(await client.getWorkspaceSettings(ws)) === 'retire') return { ok: true, why: 'already retire' };
  } catch (err) {
    readWhy = `settings read: ${err.message}; `;
  }
  try {
    const view = await client.patchWorkspaceSettings(ws, { review: { supersession: 'retire' } });
    if (effectiveSupersession(view) === 'retire') return { ok: true, why: 'set to retire' };
    return { ok: false, why: `${readWhy}the settings write answered with review.supersession=${effectiveSupersession(view)}` };
  } catch (err) {
    return { ok: false, why: `${readWhy}settings write: ${err.message}` };
  }
}

/** A retryable link whose old item has no inbound link still to make (safe to try first). */
function chainHead(state, wanted) {
  return Object.keys(wanted).find((from) => retryableLink(state.links[from])
    && state.links[from].to === wanted[from].to
    && state.items[from] && state.items[wanted[from].to]
    && !Object.entries(wanted).some(([z, wz]) => wz.to === from && z !== from && state.links[z]?.status !== 'linked'));
}

/**
 * "apply" mode, before links run: confirms the workspace applies (or a probe link goes through),
 * then resets every retryable refused link for one more try. Returns { ok, retried, why }.
 */
async function applyReplacements(dataDir, getClient, cfg, state, wanted, persist, warn, now) {
  let memo = policyMemo.get(dataDir);
  if (!memo || (now - memo.at >= POLICY_RECHECK_MS)) {
    const r = await ensureWorkspaceApplies(await getClient(), cfg);
    memo = { ok: r.ok, at: now, why: r.why, warned: r.ok ? false : Boolean(memo?.warned), probed: Boolean(memo?.probed) };
    policyMemo.set(dataDir, memo);
  }
  if (!memo.ok && !memo.probed) {
    const from = chainHead(state, wanted);
    if (from) {
      memo.probed = true;
      const to = wanted[from].to;
      try {
        await (await getClient()).supersedeLink(state.items[from].item_id, state.items[to].item_id, wanted[from].why || `replaced by ${to}`);
        state.links[from] = { to, status: 'linked', retried: true };
        persist();
        memo.ok = true;
        memo.why = `probe link ${from} -> ${to} applied`;
      } catch { /* still held (or not reachable): nothing spent, the WARNING below says why */ }
    }
  }
  if (!memo.ok) {
    if (!memo.warned) {
      memo.warned = true;
      warn(`[records-mirror] WARNING: records_mirror_replacements is "apply" but the SmartMemory workspace could not be set to apply replacements automatically (review.supersession=retire): ${memo.why}. Replaced decisions stay held for review and their links stay refused, not retried yet; once a workspace admin sets it (README "Records mirror"), the next check retries them`);
    }
    return { ok: false, retried: 0, why: memo.why };
  }
  let retried = 0;
  for (const from of Object.keys(wanted)) {
    const l = state.links[from];
    if (retryableLink(l) && l.to === wanted[from].to) {
      state.links[from] = { to: l.to, status: 'retry', retried: true };
      retried += 1;
    }
  }
  if (retried) persist();
  return { ok: true, retried, why: memo.why };
}

/**
 * Sends queued entries in order, then makes the supersede links that are ready. Stops at
 * the first entry failure (later entries stay queued, so order holds) with one WARNING.
 * Returns { enabled, sent, skipped, left, links?, failed?, locked? }.
 * `max` caps the entries handled by this drain (the rest stay queued for the next one).
 * `client` and `ingest` are for tests; by default they are imported here, never at load.
 */
export async function drainMirror(dataDir, { client, ingest, warn = console.warn, max = Infinity, now = Date.now() } = {}) {
  const { enabled, cfg, root } = mirrorConfig(dataDir);
  const replacements = recordsMirrorReplacements(cfg);
  if (enabled && replacements.warning && !configWarned.has(dataDir)) {
    configWarned.add(dataDir);
    warn(`[records-mirror] WARNING: ${replacements.warning}`);
  }
  const applyMode = replacements.mode === 'apply';
  if (!enabled) return { enabled: false, sent: 0, skipped: 0, left: readOutbox(dataDir).length };
  if (!existsSync(outboxPath(dataDir))) return { enabled, sent: 0, skipped: 0, left: 0 };
  const lock = takeLock(dataDir);
  if (!lock) {
    warn('[records-mirror] WARNING: another drain holds the lock; nothing sent this time, entries stay queued');
    return { enabled, sent: 0, skipped: 0, left: null, locked: true };
  }
  try {
    const state = readMirrorState(dataDir);
    const persist = () => writeMirrorState(dataDir, state);
    const wanted = wantedLinks(dataDir);
    const linksOpen = () => Object.keys(wanted).some((f) => !DONE_LINK.has(state.links[f]?.status));
    const anyRetryable = () => applyMode && Object.keys(wanted).some((f) => retryableLink(state.links[f]));
    const allPending = unsentEntries(readOutbox(dataDir), state);
    if (allPending.length === 0 && !linksOpen() && !anyRetryable()) return { enabled, sent: 0, skipped: 0, left: 0 };
    const pending = allPending.slice(0, Math.max(1, max));
    const beyond = allPending.length - pending.length;
    ingest ??= await import('./smartmemory-ingest.js');
    const tag = resolveProjectTag(root);
    const getClient = async () => (client ??= (await import('./smartmemory-client.js')).createSmartmemoryClient(cfg));
    let sent = 0;
    let skipped = 0;
    for (let i = 0; i < pending.length; i++) {
      const e = pending[i];
      if (isSent(state, e)) { skipped += 1; continue; } // an older line for a record already sent newer
      try {
        await sendEntry(await getClient(), ingest, tag, state, e, warn);
      } catch (err) {
        const left = pending.length - i + beyond;
        warn(`[records-mirror] WARNING: SmartMemory send of ${e.entry_id} failed (${err.message}); ${left} ${left === 1 ? 'entry stays' : 'entries stay'} queued, not mirrored yet`);
        return { enabled, sent, skipped, left, failed: e.entry_id };
      }
      persist();
      sent += 1;
    }
    let links = { linked: 0, refused: 0, waiting: 0 };
    let applied = null;
    if (applyMode && (linksOpen() || anyRetryable())) {
      applied = await applyReplacements(dataDir, getClient, cfg, state, wanted, persist, warn, now);
    }
    if (linksOpen()) {
      try {
        links = await runLinks(await getClient(), state, wanted, persist, warn);
      } catch (err) {
        warn(`[records-mirror] WARNING: SmartMemory supersede link failed (${err.message}); the open links are retried on the next drain`);
        return { enabled, sent, skipped, left: beyond, failed: 'links' };
      }
    }
    return { enabled, sent, skipped, left: beyond, links, replacements: { mode: replacements.mode, ...(applied ? { applies: applied.ok, retried: applied.retried } : {}) } };
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

// ── 4d. enqueue and backfill of feature records (COMP-ROADMAP-SM-MIRROR-1) ──

function appendEntries(dataDir, entries) {
  mkdirSync(dataDir, { recursive: true });
  const fd = openSync(outboxPath(dataDir), 'a');
  try { appendFileSync(fd, entries.map((x) => JSON.stringify(x) + '\n').join('')); fsyncSync(fd); } finally { closeSync(fd); }
}

/**
 * Called by the narrative writers after a feature.json write: queues the records of `codes` (read from
 * `featuresDir`) for the workspace at `root` when its mirror is on. Never throws; returns the number queued.
 */
export function enqueueFeatureMirror(root, featuresDir, codes, { now = new Date() } = {}) {
  try {
    if (!root) return 0;
    const dataDir = join(root, '.compose', 'data');
    if (!mirrorConfig(dataDir).enabled) return 0;
    const want = new Set(codes);
    const entries = readFeatureRecords(featuresDir).filter((f) => want.has(f.code)).map((f) => featureEntryFor(f, now.toISOString()));
    if (entries.length) appendEntries(dataDir, entries);
    return entries.length;
  } catch (err) {
    console.warn(`[records-mirror] WARNING: could not queue feature record(s) ${[...codes].join(', ')} for SmartMemory (${err.message}); not mirrored`);
    return 0;
  }
}

/**
 * COMP-ROADMAP-SM-MIRROR-FU-1: the workspace a roadmap file belongs to, for mirroring. Walks up from the
 * roadmap's own path (never the cwd) to the nearest directory whose `.compose/compose.json` has
 * `smartmemory.records_mirror` on. Returns that root, or null (one INFO line: nothing is mirrored).
 */
export function mirrorRootForRoadmap(roadmapPath, { log = console.info } = {}) {
  let dir;
  try { dir = dirname(realpathSync(presolve(roadmapPath))); } catch { dir = dirname(presolve(roadmapPath)); }
  for (;;) {
    try {
      const cfg = JSON.parse(readFileSync(join(dir, '.compose', 'compose.json'), 'utf-8'));
      if (recordsMirrorEnabled(cfg?.smartmemory ?? {})) return dir;
    } catch { /* no config here, keep walking */ }
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  log(`[records-mirror] INFO: no mirrored workspace above ${roadmapPath}; nothing queued for SmartMemory`);
  return null;
}

/**
 * Queues every feature record under `featuresDir` whose mark is neither sent nor already the newest queued.
 * No network; a second run queues nothing. Off: queues nothing.
 */
export function backfillFeatures(root, featuresDir, { now = new Date() } = {}) {
  const dataDir = join(root, '.compose', 'data');
  const features = readFeatureRecords(featuresDir);
  if (!mirrorConfig(dataDir).enabled) return { enabled: false, queued: 0, already_sent: 0, already_queued: 0, records: features.length };
  const state = readMirrorState(dataDir);
  const queued = {};
  for (const e of readOutbox(dataDir)) if (e.kind === FEATURE_KIND) queued[e.code] = e.mark;
  let alreadySent = 0;
  let alreadyQueued = 0;
  const todo = [];
  for (const f of features) {
    const mark = featureMark(f);
    if (state.features[f.code]?.mark === mark && queued[f.code] === undefined) { alreadySent += 1; continue; }
    if (queued[f.code] === mark) { if (state.features[f.code]?.mark === mark) alreadySent += 1; else alreadyQueued += 1; continue; }
    todo.push(f);
  }
  if (todo.length) appendEntries(dataDir, todo.map((f) => featureEntryFor(f, now.toISOString())));
  return { enabled: true, queued: todo.length, already_sent: alreadySent, already_queued: alreadyQueued, records: features.length };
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
