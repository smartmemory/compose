// lib/live-state.js — COMP-DOGFOOD-LIVE-STATE-1
//
// A workspace's live owner orders, plus the hard-rules block read fresh from
// disk, so every runner can re-read them after its context is compacted.
// Contract: contracts/live-state.schema.json (Store, Order, View).
//
// Store: <root>/.compose/data/live-state.json. Writes take a mkdir lock and go
// tmp + rename, so a ledger hook and an MCP call adding at once never tear it.
// A corrupt store is never overwritten: writes refuse, reads warn.
//
// Readers: get_current_session (`live_state`), the MCP tool live_state_get,
// lib/live-state-cli.js (the Claude mod and any other runner), all through
// buildLiveState() and formatLiveStateSection() below, so the block is the
// same text whichever runner asks.

import {
  existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { decisionStates } from './records.js';
import { migrateLiveStateToRecords } from './state-migrations.js';

export const STORE_FILE = 'live-state.json';
export const SECTION_TITLE = 'Live orders and hard rules';
const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 3_000;
const RULE_FILE_MAX = 256 * 1024;
const TEXT_MAX = 4000;
const SOURCE_MAX = 200;
const BY_MAX = 80;
const REASON_MAX = 500;
const ID_RE = /^LO-[1-9][0-9]*$/;
const KEY_MAX = 128;
const KEY_RE = /^[A-Za-z0-9:._-]+$/;
const KEYS_MAX = 8; // extra keys on one order
// The decision-id rule, the same pattern as DECISION_RE in smart-memory-ops claude/scripts/owner_orders_feed.py (ASCII-only there too).
export const DECISION_RE = /\bD-\d{4}\b/;
// The decision an order IS, the same rule as lead_decision() in owner_orders_feed.py (FEED-CURSOR-1 (b)): `OWNER D-NNNN` wherever the
// OWNER marker sits, or a text that starts with `D-NNNN`. A bare mid-text id is a citation; `D-NNNN amendment|amended ...` is its own order.
export const FIXED_DECISION_RE = /^(D-\d{4})\b|\bOWNER\s+(D-\d{4})\b/;
const AMEND_RE = /^\s+amend\w*\b/;

/** The fixed-position decision id of an order text, or null for a citation, an amendment or no id. */
export function leadDecision(text) {
  if (typeof text !== 'string') return null;
  const m = FIXED_DECISION_RE.exec(text);
  if (!m || AMEND_RE.test(text.slice(m.index + m[0].length))) return null;
  return m[1] ?? m[2];
}
const orderKeys = (o) => [o.key, ...(Array.isArray(o.keys) ? o.keys : [])].filter((k) => typeof k === 'string');

/** Adds `add` keys to the order, keeping `key` first and at most KEYS_MAX extras. Returns the keys that did not fit. */
function unionKeys(order, add) {
  const have = orderKeys(order);
  const fresh = add.filter((k, i) => !have.includes(k) && add.indexOf(k) === i);
  const dropped = [];
  for (const k of fresh) {
    if (order.key === undefined) { order.key = k; continue; }
    if (!order.keys) order.keys = [];
    if (order.keys.length >= KEYS_MAX) { dropped.push(k); continue; }
    order.keys.push(k);
  }
  return dropped;
}

export class LiveStateError extends Error {
  constructor(message, code) { super(message); this.name = 'LiveStateError'; this.code = code; }
}

export function storePath(dataDir) { return join(dataDir, STORE_FILE); }

function emptyStore() { return { version: 1, rules_dir: null, next_seq: 1, live_orders: [] }; }

/** The store, or an empty one when the file does not exist. Throws LiveStateError('corrupt') on a bad file. */
export function readStore(dataDir) {
  const file = storePath(dataDir);
  if (!existsSync(file)) return emptyStore();
  let doc;
  try { doc = JSON.parse(readFileSync(file, 'utf8')); } catch (err) {
    throw new LiveStateError(`live-state store unreadable (${file}): ${err.message}`, 'corrupt');
  }
  if (!doc || typeof doc !== 'object' || doc.version !== 1 || !Array.isArray(doc.live_orders)
      || !Number.isInteger(doc.next_seq) || doc.next_seq < 1) {
    throw new LiveStateError(`live-state store has the wrong shape (${file})`, 'corrupt');
  }
  return { rules_dir: null, ...doc };
}

/**
 * Writes a JSON document whole: tmp file then rename, so a reader never sees half
 * of it. Shared with lib/records.js (COMP-RECORDS-STORE-1): one implementation.
 */
export function writeJsonAtomic(file, doc) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  try {
    writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
    renameSync(tmp, file);
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* tmp may not exist */ }
    throw err;
  }
}

function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

/**
 * Read-modify-write of one JSON store under a mkdir lock (atomic on POSIX); a lock
 * older than LOCK_STALE_MS is a dead holder's. `read` throws on a corrupt store, so a
 * corrupt store is never overwritten. The store is written only when `fn` changed it.
 * Shared with lib/records.js (COMP-RECORDS-STORE-1); `lockedError` builds the error
 * thrown when the lock stays held past LOCK_WAIT_MS.
 */
export function lockedUpdate({ dataDir, lockName, file, read, lockedError }, fn) {
  mkdirSync(dataDir, { recursive: true });
  const lock = join(dataDir, lockName);
  const start = Date.now();
  for (;;) {
    try { mkdirSync(lock); break; } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) { rmSync(lock, { recursive: true, force: true }); continue; }
      } catch { continue; }
      if (Date.now() - start > LOCK_WAIT_MS) throw lockedError();
      sleepSync(20);
    }
  }
  try {
    const store = read();
    const before = JSON.stringify(store);
    const out = fn(store);
    if (JSON.stringify(store) !== before) writeJsonAtomic(file, store);
    return out;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/** Read-modify-write of the live-state store (lockedUpdate on live-state.json). */
function mutate(dataDir, fn) {
  return lockedUpdate({
    dataDir, lockName: 'live-state.lock', file: storePath(dataDir), read: () => readStore(dataDir),
    lockedError: () => new LiveStateError('live-state store is locked by another writer', 'locked'),
  }, fn);
}

function isoOrThrow(v, field) {
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw new LiveStateError(`${field} must be an ISO date-time`, 'invalid');
  return new Date(Date.parse(v)).toISOString();
}

function str(v, field, max, { required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new LiveStateError(`${field} is required`, 'invalid');
    return undefined;
  }
  if (typeof v !== 'string') throw new LiveStateError(`${field} must be a string`, 'invalid');
  const t = v.trim();
  if (!t) throw new LiveStateError(`${field} is required`, 'invalid');
  if (t.length > max) throw new LiveStateError(`${field} is over ${max} characters`, 'invalid');
  return t;
}

/** Active: not superseded and not past `expires`. */
export function isActive(order, now = new Date()) {
  if (order.superseded_by) return false;
  if (order.expires && Date.parse(order.expires) <= now.getTime()) return false;
  return true;
}

/** Active orders, newest `at` first (ties: the later-added id first). */
export function activeOrders(store, now = new Date()) {
  const seq = (o) => Number(o.id.slice(3));
  return store.live_orders.filter((o) => isActive(o, now))
    .sort((a, b) => (Date.parse(b.at) - Date.parse(a.at)) || (seq(b) - seq(a)));
}

function markSuperseded(store, id, by, reason, nowIso) {
  if (!ID_RE.test(id)) throw new LiveStateError(`not an order id: ${id}`, 'invalid');
  const o = store.live_orders.find((x) => x.id === id);
  if (!o) throw new LiveStateError(`no order ${id}`, 'not_found');
  if (o.superseded_by) throw new LiveStateError(`${id} is already superseded by ${o.superseded_by}`, 'conflict');
  if (by === id) throw new LiveStateError(`${id} cannot supersede itself`, 'invalid');
  o.superseded_by = by;
  o.superseded_at = nowIso;
  if (reason) o.supersede_reason = reason;
  return o;
}

/**
 * Adds an order. The same text from the same source while an earlier copy is
 * still active returns that copy (`created: false`), so a hook that fires twice
 * for one ledger line adds it once. `supersedes` retires older orders in the same write.
 *
 * `key` (COMP-DOGFOOD-LIVE-STATE-KEY-1) is the caller's event identity, e.g. a
 * ledger line. Under the same lock, an order with that key anywhere in the store,
 * superseded ones included, means the event was handled: nothing is written and
 * the reply is `{ order, created: false, handled: true, superseded: [] }`. So a
 * retired order never comes back from a replay, whatever file the caller lost.
 *
 * An order may carry more than one key (Q1 (a)): `key` is the first and `keys` the
 * extra ones (at most KEYS_MAX, each held to the same rule). The add is refused as
 * handled if ANY of its keys matches ANY key of ANY order. An order with only `key`
 * (written before `keys` existed) is matched the same way. When an add is handled, its
 * other keys are unioned into the order it matched (fix r1), so a later relay that shares
 * only one of them is handled too. Keys past the KEYS_MAX cap are not stored and come back
 * as `dropped_keys` in the reply.
 */
export function addOrder(dataDir, input = {}, { now = new Date() } = {}) {
  const text = str(input.text, 'text', TEXT_MAX);
  const source = str(input.source, 'source', SOURCE_MAX);
  const by = str(input.by, 'by', BY_MAX, { required: false });
  const at = input.at === undefined || input.at === null ? now.toISOString() : isoOrThrow(input.at, 'at');
  const expires = input.expires === undefined || input.expires === null ? null : isoOrThrow(input.expires, 'expires');
  if (expires && Date.parse(expires) <= Date.parse(at)) throw new LiveStateError('expires must be after at', 'invalid');
  const supersedes = input.supersedes === undefined ? [] : input.supersedes;
  if (!Array.isArray(supersedes) || !supersedes.every((s) => typeof s === 'string')) {
    throw new LiveStateError('supersedes must be a list of order ids', 'invalid');
  }
  if (input.key === '') throw new LiveStateError('key is required when given', 'invalid');
  const key = str(input.key, 'key', KEY_MAX, { required: false });
  if (key !== undefined && !KEY_RE.test(key)) throw new LiveStateError('key may hold only A-Z a-z 0-9 : . _ -', 'invalid');
  if (input.keys !== undefined && (!Array.isArray(input.keys) || input.keys.length > KEYS_MAX)) {
    throw new LiveStateError(`keys must be a list of at most ${KEYS_MAX} event keys`, 'invalid');
  }
  if (input.keys?.length && key === undefined) throw new LiveStateError('keys needs a first key', 'invalid');
  const extra = [];
  for (const k of input.keys ?? []) {
    const v = str(k, 'keys', KEY_MAX);
    if (!KEY_RE.test(v)) throw new LiveStateError('key may hold only A-Z a-z 0-9 : . _ -', 'invalid');
    if (v !== key && !extra.includes(v)) extra.push(v);
  }
  const mine = key === undefined ? [] : [key, ...extra];
  const out = mutate(dataDir, (store) => {
    if (mine.length) {
      const done = store.live_orders.find((o) => orderKeys(o).some((k) => mine.includes(k)));
      if (done) {
        // Design 1 (KEY-1 fix r1): the add's other keys become aliases of the matched order, under this lock
        const dropped = unionKeys(done, mine);
        return { order: { ...done }, created: false, handled: true, superseded: [], ...(dropped.length ? { dropped_keys: dropped } : {}) };
      }
    }
    const dup = store.live_orders.find((o) => o.text === text && o.source === source && isActive(o, now));
    if (dup) return { order: dup, created: false, superseded: [] };
    const order = {
      id: `LO-${store.next_seq}`, text, at, source, ...(by ? { by } : {}), ...(key !== undefined ? { key } : {}), ...(extra.length ? { keys: extra } : {}),
      added_at: now.toISOString(), expires, superseded_by: null, superseded_at: null,
    };
    // validate every supersede before the first change, so a bad id leaves the store as it was
    for (const id of supersedes) {
      const o = store.live_orders.find((x) => x.id === id);
      if (!o) throw new LiveStateError(`no order ${id}`, 'not_found');
      if (o.superseded_by) throw new LiveStateError(`${id} is already superseded by ${o.superseded_by}`, 'conflict');
    }
    store.next_seq += 1;
    store.live_orders.push(order);
    const superseded = supersedes.map((id) => markSuperseded(store, id, order.id, undefined, order.added_at).id);
    return { order, created: true, superseded };
  });
  return out.created ? syncRecords(dataDir, out, now) : out;
}

/**
 * COMP-RECORDS-STORE-1: once the workspace's records store holds decision records
 * (the migration ran), every live-state write brings them up to date in the same
 * call, so a new order opens its decision record and a supersede voids it. A failed
 * sync never undoes the live-state write: it is one WARNING on stderr and in the
 * reply (`records_warning`), and the read path still shows the order (it warns
 * that the order has no record).
 */
function syncRecords(dataDir, out, now) {
  try {
    if (!decisionStates(dataDir)) return out;
    const res = migrateLiveStateToRecords(dataDir, { now });
    for (const w of res.warnings) console.warn(w);
    return out;
  } catch (err) {
    const warning = `WARNING live-state: written, but its decision records were not brought up to date: ${err.message}`;
    console.warn(warning);
    return { ...out, records_warning: warning };
  }
}

/**
 * Gives every order that has no `keys` its decision key `<prefix>D-NNNN` (KEY-1 fix r1), so
 * a retired decision stays retired when its record is keyless (written before keys) or holds
 * only the old single `key`. The decision id is the text's fixed-position id (leadDecision; a mere
 * citation or an amendment gives none, FEED-CURSOR-1 review B-1), else the first DECISION_RE match
 * in the source. Orders that already have `keys`, or no decision id, are untouched. One
 * idempotent pass under the lock: a second run changes nothing and writes nothing.
 */
export function backfillKeys(dataDir, input = {}) {
  const prefix = str(input.prefix, 'prefix', KEY_MAX - 7);
  if (!KEY_RE.test(prefix)) throw new LiveStateError('prefix may hold only A-Z a-z 0-9 : . _ -', 'invalid');
  return mutate(dataDir, (store) => {
    const changed = [];
    for (const o of store.live_orders) {
      if (Array.isArray(o.keys) && o.keys.length) continue;
      const d = leadDecision(o.text) ?? DECISION_RE.exec(o.source ?? '')?.[0];
      if (!d) continue;
      const k = prefix + d;
      if (orderKeys(o).includes(k)) continue;
      unionKeys(o, [k]);
      changed.push(o.id);
    }
    return { changed };
  });
}

/** Retires an order. `by` is the replacing order's id or a source string (a ledger line id). */
export function supersedeOrder(dataDir, input = {}, { now = new Date() } = {}) {
  const id = str(input.id, 'id', 20);
  const by = str(input.superseded_by, 'superseded_by', SOURCE_MAX);
  const reason = str(input.reason, 'reason', REASON_MAX, { required: false });
  const out = mutate(dataDir, (store) => {
    if (ID_RE.test(by) && !store.live_orders.some((o) => o.id === by)) {
      throw new LiveStateError(`superseded_by names no order: ${by}`, 'not_found');
    }
    return { order: { ...markSuperseded(store, id, by, reason, now.toISOString()) } };
  });
  return syncRecords(dataDir, out, now);
}

function containedDir(root, dir) {
  const rootReal = realpathSync(root);
  const abs = isAbsolute(dir) ? dir : resolve(root, dir);
  const real = realpathSync(abs);
  const rel = relative(rootReal, real);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new LiveStateError(`rules_dir is outside the workspace: ${dir}`, 'invalid');
  if (!statSync(real).isDirectory()) throw new LiveStateError(`rules_dir is not a directory: ${dir}`, 'invalid');
  return real;
}

/** Sets where the hard-rules files live (relative to the workspace root, which must contain it). */
export function configureLiveState(dataDir, { root, rules_dir } = {}) {
  const dir = str(rules_dir, 'rules_dir', 500);
  containedDir(root, dir);
  return mutate(dataDir, (store) => { store.rules_dir = dir; return { rules_dir: dir }; });
}

/**
 * Each top-level bullet of a rules file, whole: a line starting `- ` plus the
 * indented lines under it, up to a blank line, a heading or the next bullet.
 */
export function ruleBullets(text) {
  const out = [];
  let cur = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('- ')) { if (cur) out.push(cur.join('\n')); cur = [line.trimEnd()]; continue; }
    if (cur && /^\s+\S/.test(line)) { cur.push(line.trimEnd()); continue; }
    if (cur) { out.push(cur.join('\n')); cur = null; }
  }
  if (cur) out.push(cur.join('\n'));
  return out;
}

/** The core rule files (H1 carries the word `core`) under rules_dir, read now. Never throws: errors land in `error`. */
export function readHardRules(root, rulesDir) {
  if (!rulesDir) return { dir: null, files: [], error: 'no rules_dir configured for this workspace (live_state_configure)' };
  let dir;
  try { dir = containedDir(root, rulesDir); } catch (err) {
    return { dir: rulesDir, files: [], error: err instanceof LiveStateError ? err.message : `rules_dir unreadable: ${rulesDir} (${err.code || err.message})` };
  }
  const files = [];
  const skipped = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.md')).sort()) {
    let text;
    try {
      const p = join(dir, name);
      if (statSync(p).size > RULE_FILE_MAX) { skipped.push(`${name} (over ${RULE_FILE_MAX} B)`); continue; }
      text = readFileSync(p, 'utf8');
    } catch (err) { skipped.push(`${name} (${err.code || 'unreadable'})`); continue; }
    const h1 = (text.split('\n').find((l) => l.startsWith('# ')) || '').slice(2).trim();
    if (!/\bcore\b/i.test(h1)) continue;
    files.push({ file: basename(name), title: h1, bullets: ruleBullets(text) });
  }
  const error = files.length === 0
    ? `no core rule files in ${rulesDir}${skipped.length ? ` (skipped: ${skipped.join(', ')})` : ''}`
    : skipped.length ? `skipped: ${skipped.join(', ')}` : null;
  return { dir: rulesDir, files, error };
}

/**
 * The read view (contract View): the workspace's active orders and its hard
 * rules. An unbound session gets the same orders, with `bound: false`.
 */
export function buildLiveState({ root, dataDir, workspaceId = null, boundFeature = null, now = new Date() } = {}) {
  const view = {
    workspace: root ? { id: workspaceId, root } : null,
    bound: Boolean(boundFeature),
    bound_feature: boundFeature || null,
    orders: [],
    hard_rules: { dir: null, files: [], error: 'no workspace' },
    read_at: now.toISOString(),
    warnings: [],
  };
  if (!root) { view.warnings.push('workspace unknown: no live orders'); return view; }
  const dir = dataDir || join(root, '.compose', 'data');
  let store;
  try { store = readStore(dir); } catch (err) {
    view.warnings.push(`WARNING ${err.message}: no live orders read`);
    store = emptyStore();
  }
  view.orders = throughRecords(dir, activeOrders(store, now), view.warnings);
  view.hard_rules = readHardRules(root, store.rules_dir);
  if (view.hard_rules.error) view.warnings.push(`hard rules: ${view.hard_rules.error}`);
  return view;
}

/**
 * COMP-RECORDS-STORE-1: when the records store holds decision records, an order is
 * active only while its decision record is open as well (a void or done record
 * keeps it out, whatever live-state says; void is final). Order objects still come
 * from live-state, so the view is the same text. No decision records: live-state
 * decides alone, as before. An order with no record yet is shown, with one WARNING.
 */
function throughRecords(dataDir, orders, warnings) {
  let states;
  try { states = decisionStates(dataDir); } catch (err) {
    warnings.push(`WARNING records store: ${err.message}: decision states not applied, live-state alone decides`);
    return orders;
  }
  if (!states) return orders;
  const missing = [];
  const kept = orders.filter((o) => {
    const st = states.get(o.id);
    if (st === undefined) { missing.push(o.id); return true; }
    return st === 'open';
  });
  if (missing.length) {
    warnings.push(`WARNING records: ${missing.length} active order(s) have no decision record (${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', ...' : ''}): shown from live-state alone; run records-cli.js migrate`);
  }
  return kept;
}

function localStamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * The markdown section a runner injects after a compaction. The newest
 * `maxOrders` orders are printed whole (F6: 20 is five times the 4 the store
 * held at FU-2, and 20 orders of a typical ~300 chars stay near 6 KB of the
 * 48 KB cap); older ones are left out with one WARNING line naming how many.
 * Rule bullets are dropped from the end past `maxBytes`, and the section says
 * how many. `cachedNote` (a WARNING line) leads the body when the view came
 * from a cache.
 */
export const MAX_SECTION_ORDERS = 20;
export function formatLiveStateSection(view, { maxBytes = 48_000, cachedNote = null, maxOrders = MAX_SECTION_ORDERS } = {}) {
  const readAt = new Date(view.read_at);
  const head = [`## ${SECTION_TITLE} (Compose, ${localStamp(readAt)})`, ''];
  if (cachedNote) head.push(cachedNote, '');
  const ws = view.workspace ? `${view.workspace.id ?? 'workspace'} (${view.workspace.root})` : 'unknown';
  head.push(`Re-read from Compose for workspace ${ws}${view.bound ? `, session bound to ${view.bound_feature}` : ', session unbound'}. ` +
    'Where the compaction summary disagrees with these, these win.', '');
  for (const w of view.warnings) head.push(`WARNING ${w.replace(/^WARNING /, '')}`);
  if (view.warnings.length) head.push('');
  head.push(`### Live owner orders (${view.orders.length} active, newest first)`, '');
  if (view.orders.length === 0) head.push('- (none active)');
  for (const o of view.orders.slice(0, maxOrders)) {
    const when = localStamp(new Date(o.at));
    const meta = [o.source, o.by, o.expires ? `expires ${o.expires}` : null].filter(Boolean).join(', ');
    head.push(`- [${o.id}] ${when} (${meta}): ${o.text}`);
  }
  const left = view.orders.length - Math.min(view.orders.length, maxOrders);
  if (left > 0) head.push(`WARNING live-state: ${left} older active orders not shown`);
  head.push('');
  const hr = view.hard_rules;
  head.push(`### Hard rules (${hr.dir ?? 'no rules dir'}, ${hr.files.length} core files, read from disk)`, '');
  if (hr.files.length === 0) head.push(`HARD RULES UNAVAILABLE: ${hr.error}`);
  const enc = (s) => Buffer.byteLength(s, 'utf8');
  let text = head.join('\n') + '\n';
  let cut = 0;
  for (const f of hr.files) {
    const fileHead = `#### ${f.file}: ${f.title}\n`;
    if (cut || enc(text) + enc(fileHead) > maxBytes) { cut += f.bullets.length; continue; }
    text += fileHead;
    for (const b of f.bullets) {
      if (cut || enc(text) + enc(b) + 1 > maxBytes) { cut += 1; continue; }
      text += b + '\n';
    }
  }
  if (cut) text += `\nWARNING ${cut} hard-rule bullets cut at the ${maxBytes} B cap; read the rest from ${hr.dir}\n`;
  return text;
}

/** The workspace root that holds `.compose/` at or above `start`, or null. */
export function findWorkspaceRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.compose', 'compose.json'))) return dir;
    const up = resolve(dir, '..');
    if (up === dir || !up.startsWith(sep)) return null;
    dir = up;
  }
}
