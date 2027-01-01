// lib/records.js — COMP-RECORDS-STORE-1
//
// One record per ask, decision, job, unit, user observation, discussion, release or learning record, each with a state (open, done, void).
// Contract: contracts/records.schema.json (Store, Record, Transition, Evidence).
//
// Store: <root>/.compose/data/records.json. The same write discipline as the
// live-state store, through its own helpers (lockedUpdate, writeJsonAtomic in
// lib/live-state.js): a mkdir lock, tmp + rename, and a corrupt store refuses
// every write.
//
// The rules this module keeps:
//   - A void record is final: checkTransition() throws RecordVoidError for any
//     move out of void, and every write path (openRecord, transitionRecord,
//     voidRecord, applyRecordOps, the migration) goes through it.
//   - History is appended: a transition is pushed, never edited or dropped.
//   - Reading a report, ledger line or job log never changes a state: evidence is
//     attached with attachEvidence(), which never touches `state`.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EVIDENCE_REF_RE, readEvidence, verifyEvidence } from './evidence.js';
import { findWorkspaceRoot, lockedUpdate } from './live-state.js';
import { enqueueRecordMirror } from './records-sm-mirror.js';

export const RECORDS_FILE = 'records.json';
export const KINDS = Object.freeze(['ask', 'decision', 'job', 'unit', 'observation', 'discussion', 'release', 'learning']);
export const STATES = Object.freeze(['open', 'done', 'void']);
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,199}$/;
const KEY_NAME_RE = /^[a-z][a-z0-9_]{0,31}$/;
const KEYS_MAX = 16;
const KEY_VALUE_MAX = 200;
const TITLE_MAX = 300;
const TEXT_MAX = 8000;
const WHY_MAX = 1000;
const BY_MAX = 80;
const NOTE_MAX = 500;
const SUCCESSOR_MAX = 200;
// Receipt kinds whose check does not age: a re-check failure refuses the attach.
// The rest (process, file, log, command, screenshot, pixel) are checked against
// "now" and fail later by design; they attach on their stored check with a WARNING.
const DURABLE_EVIDENCE = new Set(['sha']);

/** Codes a caller is refused for (CLI exit 2); every other code is an error (exit 1). */
export const REFUSED_CODES = new Set(['void_final', 'exists', 'bad_transition', 'no_change', 'unknown_evidence', 'not_found', 'denied']);

export class RecordsError extends Error {
  constructor(message, code, { id = null, state = null } = {}) {
    super(message);
    this.name = 'RecordsError';
    this.code = code;
    this.id = id;
    this.state = state;
  }
  get refused() { return REFUSED_CODES.has(this.code); }
}

/** The one error for a move out of void. */
export class RecordVoidError extends RecordsError {
  constructor(id, to) {
    super(`${id} is void and void is final: no move to ${to}`, 'void_final', { id, state: 'void' });
    this.name = 'RecordVoidError';
  }
}

// ── where the store lives ───────────────────────────────────────────────────

/**
 * The data dir holding records.json: an explicit dataDir, else an explicit root,
 * else COMPOSE_RECORDS_ROOT, else the workspace root at or above cwd (the
 * resolution live-state uses). The root must hold a .compose dir.
 */
export function recordsDataDir({ dataDir, root, env = process.env, cwd = process.cwd() } = {}) {
  if (dataDir) return resolve(dataDir);
  const r = root || env.COMPOSE_RECORDS_ROOT || findWorkspaceRoot(cwd);
  if (!r) throw new RecordsError('no records root: pass --root, set COMPOSE_RECORDS_ROOT, or run inside a Compose workspace', 'workspace');
  const abs = resolve(r);
  if (!existsSync(join(abs, '.compose'))) throw new RecordsError(`not a Compose workspace (no .compose dir): ${abs}`, 'workspace');
  return join(abs, '.compose', 'data');
}

export function recordsPath(dataDir) { return join(dataDir, RECORDS_FILE); }

function emptyStore() { return { version: 1, next_seq: 1, records: [] }; }

/** The store, or an empty one when the file does not exist. Throws RecordsError('corrupt') on a bad file. */
export function readRecordsStore(dataDir) {
  const file = recordsPath(dataDir);
  if (!existsSync(file)) return emptyStore();
  let doc;
  try { doc = JSON.parse(readFileSync(file, 'utf8')); } catch (err) {
    throw new RecordsError(`records store unreadable (${file}): ${err.message}`, 'corrupt');
  }
  if (!doc || typeof doc !== 'object' || doc.version !== 1 || !Array.isArray(doc.records)
      || !Number.isInteger(doc.next_seq) || doc.next_seq < 1) {
    throw new RecordsError(`records store has the wrong shape (${file})`, 'corrupt');
  }
  return doc;
}

/** Hold the same lock as record writers during a synchronous, read-only dependency check and commit elsewhere. */
export function withRecordsReadLock(dataDir, fn) {
  return mutate(dataDir, () => fn());
}

function mutate(dataDir, fn) {
  return lockedUpdate({
    dataDir, lockName: 'records.lock', file: recordsPath(dataDir), read: () => readRecordsStore(dataDir),
    lockedError: () => new RecordsError('records store is locked by another writer', 'locked'),
  }, fn);
}

// ── input checks ────────────────────────────────────────────────────────────

function str(v, field, max, { required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new RecordsError(`${field} is required`, 'invalid');
    return undefined;
  }
  if (typeof v !== 'string') throw new RecordsError(`${field} must be a string`, 'invalid');
  const t = v.trim();
  if (!t) {
    if (required) throw new RecordsError(`${field} is required`, 'invalid');
    return undefined;
  }
  if (t.length > max) throw new RecordsError(`${field} is over ${max} characters`, 'invalid');
  return t;
}

function iso(v, field) {
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw new RecordsError(`${field} must be an ISO date-time`, 'invalid');
  return new Date(Date.parse(v)).toISOString();
}

function checkId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new RecordsError(`not a record id: ${JSON.stringify(id)}`, 'invalid');
  return id;
}

function checkKeys(keys) {
  if (keys === undefined || keys === null) return {};
  if (typeof keys !== 'object' || Array.isArray(keys)) throw new RecordsError('keys must be a map of names to strings', 'invalid');
  const out = {};
  const names = Object.keys(keys);
  if (names.length > KEYS_MAX) throw new RecordsError(`keys holds at most ${KEYS_MAX} names`, 'invalid');
  for (const k of names) {
    if (!KEY_NAME_RE.test(k)) throw new RecordsError(`key name ${JSON.stringify(k)} must match ${KEY_NAME_RE}`, 'invalid');
    const v = keys[k];
    if (typeof v !== 'string' || v.length > KEY_VALUE_MAX) throw new RecordsError(`key ${k} must be a string of at most ${KEY_VALUE_MAX} characters`, 'invalid');
    out[k] = v;
  }
  return out;
}

// ── the state machine ───────────────────────────────────────────────────────

/**
 * Throws unless `from -> to` is allowed. Out of void: RecordVoidError, always.
 * A move to void and done -> open need a why; null -> open only; no self move.
 */
export function checkTransition(id, from, to, why) {
  if (!STATES.includes(to)) throw new RecordsError(`state must be one of ${STATES.join(', ')}: ${to}`, 'invalid', { id, state: from });
  if (from === 'void') throw new RecordVoidError(id, to);
  if (from === null || from === undefined) {
    if (to !== 'open') throw new RecordsError(`${id}: a record starts open, not ${to}`, 'bad_transition', { id, state: null });
    return;
  }
  if (from === to) throw new RecordsError(`${id} is already ${to}`, 'no_change', { id, state: from });
  if (to === 'void' && !why) throw new RecordsError(`${id}: a move to void needs a why`, 'bad_transition', { id, state: from });
  if (from === 'done' && to === 'open' && !why) throw new RecordsError(`${id}: done -> open needs a why`, 'bad_transition', { id, state: from });
}

function makeTransition(id, from, input) {
  const to = input.to;
  const why = str(input.why, 'why', WHY_MAX, { required: false }) ?? '';
  checkTransition(id, from, to, why);
  const successor = str(input.successor, 'successor', SUCCESSOR_MAX, { required: false });
  if (successor !== undefined && to !== 'void') throw new RecordsError(`${id}: a successor is named only on a move to void`, 'invalid', { id, state: from });
  if (successor === id) throw new RecordsError(`${id} cannot succeed itself`, 'invalid', { id, state: from });
  return {
    from: from ?? null, to, at: iso(input.at, 'at'), by: str(input.by, 'by', BY_MAX), why,
    ...(successor !== undefined ? { successor } : {}),
  };
}

/** A new record from its first fields plus any later transitions (each checked in order). */
function buildRecord(store, input, nowIso) {
  const kind = input.kind;
  if (!KINDS.includes(kind)) throw new RecordsError(`kind must be one of ${KINDS.join(', ')}: ${kind}`, 'invalid');
  const id = input.id === undefined || input.id === null ? null : checkId(input.id);
  const by = str(input.by, 'by', BY_MAX);
  const createdAt = input.created_at ? iso(input.created_at, 'created_at') : nowIso;
  const rec = {
    id, kind, state: 'open',
    title: str(input.title, 'title', TITLE_MAX),
    text: str(input.text, 'text', TEXT_MAX, { required: false }) ?? '',
    keys: checkKeys(input.keys),
    transitions: [],
    evidence: [],
    created_at: createdAt,
    created_by: by,
  };
  if (input.data !== undefined) {
    if (!input.data || typeof input.data !== 'object' || Array.isArray(input.data)) throw new RecordsError('data must be an object', 'invalid');
    rec.data = JSON.parse(JSON.stringify(input.data));
  }
  const steps = [{ to: 'open', at: createdAt, by, why: input.why ?? 'opened' }, ...(input.later ?? [])];
  let state = null;
  for (const s of steps) {
    const t = makeTransition(id ?? '(new)', state, s);
    rec.transitions.push(t);
    state = t.to;
  }
  rec.state = state;
  if (id !== null && store.records.some((r) => r.id === id)) {
    const have = store.records.find((r) => r.id === id);
    throw new RecordsError(`${id} already exists (${have.kind}, ${have.state}, opened ${have.created_at} by ${have.created_by}): a new question needs a new id`, 'exists', { id, state: have.state });
  }
  if (id === null) {
    // R-<n>, skipping any id a caller already took by hand
    do { rec.id = `R-${store.next_seq}`; store.next_seq += 1; } while (store.records.some((r) => r.id === rec.id));
  }
  return rec;
}

function find(store, id) {
  const rec = store.records.find((r) => r.id === id);
  if (!rec) throw new RecordsError(`no record ${id}`, 'not_found', { id, state: null });
  return rec;
}

function appendTransition(rec, input) {
  const t = makeTransition(rec.id, rec.state, input);
  rec.transitions.push(t);
  rec.state = t.to;
  return t;
}

const copy = (r) => JSON.parse(JSON.stringify(r));

// ── writers ─────────────────────────────────────────────────────────────────

/**
 * Opens a record. `id` is optional (R-<n> when absent); an id already in the store
 * is refused (`exists`), whatever its state, so a closed or void ask cannot come
 * back under the same id.
 */
export function openRecord(dataDir, input = {}, { now = new Date() } = {}) {
  const { later: _ignored, ...plain } = input; // a caller opens; later moves are transitions
  const res = mutate(dataDir, (store) => {
    const rec = buildRecord(store, plain, now.toISOString());
    store.records.push(rec);
    return { record: copy(rec) };
  });
  mirrorAfterWrite(dataDir, [res.record], now);
  return res;
}

/** Moves a record to `to` (open, done, void) with who and why; appended to its history. */
export function transitionRecord(dataDir, input = {}, { now = new Date() } = {}) {
  const id = checkId(input.id);
  const at = input.at ? input.at : now.toISOString();
  const res = mutate(dataDir, (store) => {
    const rec = find(store, id);
    const t = appendTransition(rec, { to: input.to, at, by: input.by, why: input.why, successor: input.successor });
    return { record: copy(rec), transition: t };
  });
  mirrorAfterWrite(dataDir, [res.record], now);
  return res;
}

/** void(id, why, successor?): final. */
export function voidRecord(dataDir, { id, why, by, successor } = {}, opts = {}) {
  return transitionRecord(dataDir, { id, to: 'void', why, by, successor }, opts);
}

/**
 * Adds one entry at the end of `data.entries`; what is there stays as it is. An entry carries the `mark` its writer made,
 * and a second one with the same mark is refused (`exists`), so a resend never stands twice. `check(record)` runs under
 * the store's lock and throws to refuse. `last` marks an entry that ends the record: a full one still takes it.
 */
const ENTRIES_MAX = 1000;
function appendEntry(rec, { entry, check, last = false }) {
  if (!entry || typeof entry !== 'object' || typeof entry.mark !== 'string' || !entry.mark) throw new RecordsError(`${rec.id}: an entry needs a mark`, 'invalid', { id: rec.id, state: rec.state });
  const entries = rec.data?.entries ?? [];
  if (entries.some((e) => e.mark === entry.mark)) throw new RecordsError(`${rec.id} already has this entry`, 'exists', { id: rec.id, state: rec.state });
  check?.(copy(rec));
  if (!last && entries.length >= ENTRIES_MAX) throw new RecordsError(`${rec.id} holds at most ${ENTRIES_MAX} entries`, 'invalid', { id: rec.id, state: rec.state });
  rec.data = { ...rec.data, entries: [...entries, copy(entry)] };
}

/**
 * Appends one entry to `data.entries` of a record, and opens the record first when it is new. An entry is never edited or
 * dropped. `entry.mark` names it: the same mark again changes nothing, so a repeated call is safe. Used by release-record.js.
 */
export function appendRecordEntry(dataDir, { record, entry } = {}, { now = new Date() } = {}) {
  const mark = str(entry?.mark, 'mark', KEY_VALUE_MAX);
  return mutate(dataDir, (store) => {
    let rec = store.records.find((r) => r.id === record.id);
    if (rec && rec.kind !== record.kind) throw new RecordsError(`${rec.id} is a ${rec.kind}, not a ${record.kind}`, 'invalid');
    if (rec?.state === 'void') throw new RecordVoidError(rec.id, 'a new entry');
    if (!rec) store.records.push(rec = buildRecord(store, record, now.toISOString()));
    rec.data = { ...rec.data, entries: rec.data?.entries ?? [] };
    if (rec.data.entries.some((e) => e.mark === mark)) return { record: copy(rec), added: false };
    rec.data.entries.push(copy(entry));
    return { record: copy(rec), added: true };
  });
}

/**
 * Several inserts and transitions in one locked write, all checked before any is
 * kept (a refusal leaves the store as it was). Used by the live-state migration.
 * ops: { op: 'insert', record: <openRecord input plus created_at, data, later[]> }
 *    | { op: 'transition', id, to, at, by, why, successor }
 *    | { op: 'append', id, entry: { mark, ... }, check?, last? }   (one more entry in the record's data.entries)
 */
export function applyRecordOps(dataDir, ops, { now = new Date() } = {}) {
  if (!Array.isArray(ops)) throw new RecordsError('ops must be a list', 'invalid');
  if (ops.length === 0) return { applied: 0 };
  let touched = [];
  const res = mutate(dataDir, (store) => {
    const work = copy(store);
    const hit = new Set();
    for (const op of ops) {
      if (op.op === 'insert') { const r = buildRecord(work, op.record, now.toISOString()); work.records.push(r); hit.add(r); }
      else if (op.op === 'transition') { const r = find(work, checkId(op.id)); appendTransition(r, { ...op, at: op.at ?? now.toISOString() }); hit.add(r); }
      else if (op.op === 'append') { const r = find(work, checkId(op.id)); appendEntry(r, op); hit.add(r); }
      else throw new RecordsError(`unknown op ${op.op}`, 'invalid');
    }
    store.next_seq = work.next_seq;
    store.records = work.records;
    touched = [...hit].map(copy);
    return { applied: ops.length };
  });
  mirrorAfterWrite(dataDir, touched, now);
  return res;
}

/**
 * COMP-RECORDS-SM-MIRROR-1: after the store write has landed, queue the touched decision
 * and ask records for SmartMemory (lib/records-sm-mirror.js; off unless the workspace turns
 * it on). The queue never throws into a write: enqueue warns and returns on any failure,
 * and this guard catches anything it missed.
 */
function mirrorAfterWrite(dataDir, records, now) {
  try { enqueueRecordMirror(dataDir, records, { now }); } catch (err) {
    console.warn(`[records-mirror] WARNING: queueing ${records.map((r) => r.id).join(', ')} failed (${err.message}); not mirrored`);
  }
}

/**
 * The default receipt check for attach: the id must be in the evidence store
 * (unknown = refused); the receipt is re-checked with verifyEvidence. A durable
 * kind (sha) that no longer checks is refused; a time-bound kind attaches on its
 * stored check, and the WARNING says what was not re-proved.
 */
export function checkEvidenceRef(ev, { store, verify = verifyEvidence } = {}) {
  if (typeof ev !== 'string' || !EVIDENCE_REF_RE.test(ev)) return { ok: false, why: `not an evidence id: ${ev} (ev:<16 hex>)` };
  const rec = readEvidence(ev, store ? { store } : undefined);
  if (!rec) return { ok: false, why: `${ev} is not in the evidence store` };
  const kind = rec.evidence?.kind;
  let v;
  try { v = verify(rec.evidence); } catch (err) { v = { ok: false, reasons: [err.message] }; }
  if (v.ok) return { ok: true, check: `rechecked ${kind}: ${(v.checks ?? []).join('; ') || 'ok'}` };
  const first = (v.reasons ?? ['no reason given'])[0];
  if (DURABLE_EVIDENCE.has(kind)) return { ok: false, why: `${ev} (${kind}) no longer checks: ${first}` };
  return { ok: true, check: `WARNING ${ev}: the ${kind} receipt no longer re-checks (${first}); attached on its stored check of ${rec.checked_at}` };
}

/**
 * Attaches a receipt to a record. Never changes `state` (a report or log is
 * evidence, not a transition). An unknown `ev:` is refused; the same ev twice
 * on one record is a no-op.
 */
export function attachEvidence(dataDir, { id, ev, note, by } = {}, { now = new Date(), check = checkEvidenceRef, evidenceStore } = {}) {
  checkId(id);
  const who = str(by, 'by', BY_MAX);
  const n = str(note, 'note', NOTE_MAX, { required: false }) ?? '';
  const res = check(ev, { store: evidenceStore });
  return mutate(dataDir, (store) => {
    const rec = find(store, id);
    if (!res.ok) throw new RecordsError(`${id}: ${res.why}`, 'unknown_evidence', { id, state: rec.state });
    const had = rec.evidence.find((e) => e.ev === ev);
    if (had) return { record: copy(rec), attached: false };
    rec.evidence.push({ ev, note: n, at: now.toISOString(), by: who, check: String(res.check ?? '').slice(0, 1000) });
    return { record: copy(rec), attached: true, ...(String(res.check).startsWith('WARNING') ? { warning: res.check } : {}) };
  });
}

// ── readers ─────────────────────────────────────────────────────────────────

/** Records matching every filter given (kind, state, keys {name: value}), in store order. */
export function listRecords(dataDir, { kind, state, keys } = {}) {
  const want = checkKeys(keys);
  return readRecordsStore(dataDir).records.filter((r) => (!kind || r.kind === kind) && (!state || r.state === state)
    && Object.entries(want).every(([k, v]) => r.keys?.[k] === v)).map(copy);
}

export function readRecord(dataDir, id) {
  return copy(find(readRecordsStore(dataDir), checkId(id)));
}

/**
 * Map of decision id -> state, or null when the store is absent or holds no
 * decision record (the live-state read then decides alone). Throws on a corrupt store.
 */
export function decisionStates(dataDir) {
  if (!existsSync(recordsPath(dataDir))) return null;
  const map = new Map();
  for (const r of readRecordsStore(dataDir).records) if (r.kind === 'decision') map.set(r.id, r.state);
  return map.size ? map : null;
}
