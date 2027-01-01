/**
 * Vision Store — JSON-file-backed storage for vision surface items and connections.
 * Loads from disk on startup, saves after every mutation. A mutation that cannot be saved is undone and throws
 * `VisionStateNotSaved`, so memory never holds a change that a restart would lose (COMP-VISION-PERSIST-1). The exception is
 * what `derived` covers: it can be worked out again, so it stays in memory, marked by `saveError` until a save works.
 * A command may change the file too: every save first takes in what the file holds that the store has not read (`_takeIn`).
 */

import { REPLACED_REVIEW, supersession } from '../lib/gate-supersession.js';
import { designCode } from '../lib/design-gate.js';
import { soleFeatureItem } from '../lib/vision-writer.js';
import { itemCode, itemTitle, refuseDescription } from '../lib/item-record.js';
import { randomUUID } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const VALID_TYPES = ['feature', 'bug', 'track', 'idea', 'decision', 'question', 'thread', 'artifact', 'task', 'spec', 'evaluation'];
export const VALID_STATUSES = ['planned', 'ready', 'in_progress', 'review', 'complete', 'blocked', 'parked', 'killed', 'superseded'];
export const VALID_CONNECTION_TYPES = ['informs', 'blocks', 'supports', 'contradicts', 'implements'];
export const VALID_PHASES = ['vision', 'specification', 'planning', 'implementation', 'verification', 'release'];

import { replaceFile } from '../lib/replace-file.js';
import { itemRevision } from '../lib/item-record.js';
import { getDataDir as getDefaultDataDir } from './project-root.js';
import { keepText, noteAnswered } from './gate-change.js';
import { deriveGroup } from '../lib/item-group.js';
import { migrateVisionItemFeatureCode, normalizeGateOutcome } from '../lib/state-migrations.js';
import { assertUniqueIds, visionStateChanged, visionStateNotSaved, visionStateUnreadable } from '../lib/vision-state-guard.js';
import { withVisionStateLock } from '../lib/vision-state-lock.js';

const DATA_FILE = path.join(getDefaultDataDir(), 'vision-state.json');
const KINDS = ['items', 'connections', 'gates'];
/** A command holds the file for a moment only. The server answers nobody while it waits, so it gives up early and says so. */
const LOCK_WAIT_MS = 5000;

/** Answer a failed request: `error` is for the person, `detail` the raw text for the browser console.
 *  A change that did not reach the disk is a 500 with its code, whatever `status` the route uses for bad input; one that met a change made elsewhere is a 409. */
export function sendWriteError(res, err, status) {
  if (err.changedElsewhere) return res.status(409).json({ error: err.message, code: 'VisionStateChanged' });
  const unsaved = err.code === 'VisionStateNotSaved' || err.code === 'VisionStateUnreadable';
  return res.status(unsaved ? 500 : status).json({ error: err.plain ?? err.message, ...(unsaved ? { code: err.code, detail: err.message } : {}), ...(err.keyUsed && { code: 'RequestKeyUsed' }), ...(err.code === 'DescriptionNotText' && { code: err.code }) });
}

/** Why a new title cannot be taken, or null. An item without a title cannot be found or named again. */
export function titleFault(title) {
  if (title === undefined || (typeof title === 'string' && title.trim())) return null;
  return typeof title === 'string' || title === null ? 'An item needs a title, so the old one was kept. Type a title, then save again.' : 'title must be a string';
}

function slugify(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Bring an item read from disk up to date in place. Returns whether that is worth saving. Throws on a title or feature code that is not text. */
function upgradeItem(item) {
  // Migration: legacy featureCode → lifecycle.featureCode (shared impl)
  let { changed } = migrateVisionItemFeatureCode(item);
  if (!item.slug && item.title) item.slug = slugify(item.title);
  if (!item.files) item.files = [];
  // A stored group stays, also one a person took away (null): only an item that never had one gets the derived one. A group
  // in the feature's own feature.json is put over it later, in seedFeatures().
  const derived = deriveGroup(item.title, item.featureCode || item.lifecycle?.featureCode); // throws on a code that is not text
  if (derived && item.group === undefined) {
    item.group = derived;
    changed = true;
  }
  return changed;
}

/** Refuse an item that the next load could not read: one such item makes the whole saved state unreadable. Run it before touching a live item. */
function assertLoadable(item) {
  try { upgradeItem(JSON.parse(JSON.stringify(item))); }
  catch (err) { throw new Error(`Invalid item ${item?.id}: title and featureCode must be strings (${err.message})`); }
}

/** Make `live` the same as `record` and return it: callers hold on to a record. */
function overwrite(live, record) {
  for (const key of Object.keys(live)) delete live[key];
  return Object.assign(live, record);
}

export class VisionStore {
  /** `readOnly`: loading never writes a migrated file back; the owner clears it and reloads before the first write. */
  constructor(dataDir, { readOnly = false } = {}) {
    this.readOnly = readOnly;
    this._dataDir = dataDir || getDefaultDataDir();
    this._dataFile = dataDir ? path.join(dataDir, 'vision-state.json') : DATA_FILE;
    this.items = new Map();
    this.connections = new Map();
    this.gates = new Map();
    /** Why the state file could not be read, or null. While set the maps are NOT the saved state: do not seed or save them. */
    this.loadError = null;
    /** Why derived changes in memory are not on disk yet, or null. The next save that works writes them. */
    this.saveError = null;
    this._saveFailure = null;
    /** The text of the state file as last read or written, or null when there was none. */
    this._fileText = null;
    /** Set while a refused save waits to be undone: the state a command saved. */
    this._elsewhere = null;
    /** Called after the store took in what a command saved, so the screens can be told. */
    this.onTakenIn = null;
    this._news = false;
    this._depth = 0;
    this._changed = false;
    this._run = randomUUID();
    this._number = 0;
    this._base = JSON.stringify(this.getState());
    try { this._load(this._dataDir, this._dataFile); }
    catch (err) {
      this.loadError = err;
      // Not the whole message: the owner of the store reports that one, and nothing is saved over the file.
      console.error(`[vision] The saved state was not loaded (${err.cause?.message ?? err.message})`);
    }
  }

  /**
   * Re-target the store at a different data directory, all or nothing: a state file that cannot be read or parsed throws
   * and leaves the store on its previous directory with its previous state. A missing file is an empty state.
   */
  reloadFrom(dataDir) {
    this._load(dataDir, path.join(dataDir, 'vision-state.json'));
  }

  /** Load state from disk, replacing the maps only once the whole file has been read. */
  _load(dataDir, dataFile) {
    const { items, connections, gates, migrated, missing, text } = this._read(dataFile);
    this._dataDir = dataDir;
    this._dataFile = dataFile;
    this._fileText = text;
    this.loadError = null;
    this.saveError = null;
    for (const [current, loaded] of [[this.items, items], [this.connections, connections], [this.gates, gates]]) {
      current.clear();
      for (const [id, value] of loaded) current.set(id, value);
    }
    this._base = JSON.stringify(this.getState());
    this._number++;
    if (migrated && !this.readOnly) this._commitDerived();
    console.log(missing
      ? '[vision] No saved state found, starting fresh'
      : `[vision] Loaded ${this.items.size} items, ${this.connections.size} connections from ${this._dataFile}`);
  }

  /** Read a state file into new maps. Touches neither the store nor the file. Throws `VisionStateUnreadable`. */
  _read(dataFile) {
    let text;
    try { text = fs.readFileSync(dataFile, 'utf-8'); }
    catch (err) {
      if (err.code === 'ENOENT') return { ...this._parse('{}', dataFile), missing: true, text: null };
      throw visionStateUnreadable(dataFile, err);
    }
    return { ...this._parse(text, dataFile), missing: false, text };
  }

  /** The records in the text of a state file, brought up to date. */
  _parse(text, dataFile) {
    const items = new Map(), connections = new Map(), gates = new Map();
    let migrated = false;
    try {
      const data = JSON.parse(text);
      assertUniqueIds(data);
      if (Array.isArray(data.items)) {
        for (const item of data.items) {
          if (upgradeItem(item)) migrated = true;
          items.set(item.id, item);
        }
      }
      if (Array.isArray(data.connections)) {
        for (const conn of data.connections) connections.set(conn.id, conn);
      }
      if (Array.isArray(data.gates)) {
        const seenGateIds = new Set();
        for (const gate of data.gates) {
          if (seenGateIds.has(gate.id)) { migrated = true; continue; }
          seenGateIds.add(gate.id);
          // Every waiting gate stays: two runs of one step each wait for their own answer (findPendingGate).
          // Migration: normalize legacy gate outcomes (shared impl)
          if (gate.outcome) {
            const normalized = normalizeGateOutcome(gate.outcome);
            if (normalized !== gate.outcome) { gate.outcome = normalized; migrated = true; }
          }
          gates.set(gate.id, gate);
        }
      }
    } catch (err) {
      throw visionStateUnreadable(dataFile, err);
    }
    return { items, connections, gates, migrated };
  }

  /**
   * Take in what `file` holds and the store has not read. Per record: who changed it since `_fileText` counts. False, with
   * memory as it was, when both did and `yielding` is not set; with it the record in the file counts.
   */
  _takeIn(file, yielding) {
    const read = this._parse(this._fileText ?? '{}', this._dataFile);
    // Memory is read the same way as the two texts: what loading alone changes in a record is nobody's change.
    const mine = this._parse(JSON.stringify(this.getState()), this._dataFile);
    const news = [];
    for (const kind of KINDS) {
      for (const id of new Set([...read[kind].keys(), ...file[kind].keys()])) {
        const before = read[kind].get(id), theirs = file[kind].get(id), live = this[kind].get(id);
        if (isDeepStrictEqual(theirs, before)) continue;
        const ours = mine[kind].get(id);
        if (isDeepStrictEqual(theirs, ours)) continue;
        if (!isDeepStrictEqual(ours, before)) {
          if (!yielding) return false;
          console.warn(`[vision] WARNING a command changed ${id} too; what it saved counts, the server's own change is dropped`);
        }
        news.push([kind, id, theirs, live]);
      }
    }
    for (const [kind, id, theirs, live] of news) {
      if (theirs) this[kind].set(id, overwrite(live ?? {}, theirs));
      else this[kind].delete(id);
    }
    this._news ||= news.length > 0;
    return true;
  }

  /** Save state to disk atomically (temp file + rename).
   *  Returns true when the state reached disk, false when it did not. Only
   *  `_write` calls it: a mutation goes through `_commit` or `_commitDerived`,
   *  which decide what a failed save means. The lock keeps a command from
   *  saving between the look at the file and the write. */
  _save(yielding) {
    const refusal = this.loadError ? 'the state file could not be read' : this.readOnly ? 'the store is read-only' : null;
    if (refusal) {
      this._saveFailure = refusal;
      this._saveFailureCode = null;
      console.error(`[vision] Not saved: ${refusal}, so what is in memory must not replace ${this._dataFile}`);
      return false;
    }
    try {
      fs.mkdirSync(this._dataDir, { recursive: true });
      return withVisionStateLock(this._dataFile, () => {
        const file = this._read(this._dataFile);
        // A file that is gone holds no news: the state is written again.
        if (!file.missing && file.text !== this._fileText && !this._takeIn(file, yielding)) {
          this._elsewhere = file;
          return false;
        }
        const data = JSON.stringify(this.getState(), null, 2) + '\n';
        replaceFile(this._dataFile, data);
        this._fileText = data;
        this._base = data;
        return true;
      }, { timeoutMs: LOCK_WAIT_MS });
    } catch (err) {
      this._saveFailure = err.message;
      this._saveFailureCode = err.code;
      console.error('[vision] Failed to save state:', err.message);
      return false;
    }
  }

  /** Save, and on success remember the state as the one a failed change goes back to. */
  _write(yielding = false) {
    const base = this._base;
    this._base = null;
    if (!this._save(yielding)) { this._base = base; return false; }
    this._base ??= JSON.stringify(this.getState());
    this.saveError = null;
    this._number++;
    return true;
  }

  /** Put the change just made in memory on disk, or undo it and throw. Inside a group only the group's end saves. */
  _commit(what = 'the change') {
    if (this._depth > 0) { this._changed = true; return; }
    if (this._write()) return this._tellNews();
    this._rollback();
    if (this._elsewhere) {
      // The person gets the refusal and the state that counts, so the change can be made again on top of it.
      const file = this._elsewhere;
      this._elsewhere = null;
      this._takeIn(file, true);
      this._fileText = file.text;
      this._base = JSON.stringify(this.getState());
      this._number++;
      this._tellNews();
      throw visionStateChanged();
    }
    this._news = false;
    throw this.loadError ?? visionStateNotSaved(this._dataFile, what, this._saveFailure, this._saveFailureCode);
  }

  /** As `_commit` for changes that can be derived again: a failed save keeps them in memory and marks them unsaved. */
  _commitDerived() {
    if (this._depth > 0) { this._changed = true; return; }
    if (this._write(true)) return this._tellNews();
    if (this.loadError) { this._rollback(); throw this.loadError; }
    this._base = JSON.stringify(this.getState());
    this._number++;
    this.saveError = this._saveFailure;
    console.error(`[vision] Derived changes are only in memory until the next save of ${this._dataFile} works`);
  }

  _tellNews() {
    if (!this._news) return;
    this._news = false;
    this.onTakenIn?.();
  }

  /** Take memory back to `_base`. Records keep their identity: callers hold on to an item across a failed change. */
  _rollback() {
    const saved = JSON.parse(this._base);
    for (const kind of KINDS) {
      const previous = new Map(this[kind]);
      this[kind].clear();
      for (const record of saved[kind]) {
        this[kind].set(record.id, overwrite(previous.get(record.id) ?? {}, record));
      }
    }
  }

  /** Run several changes (synchronously) as one save: all of them reach the disk, or none is kept and this throws. */
  batch(fn) { return this._group(fn, () => this._commit()); }

  /** Run changes (synchronously) that can be derived again, such as seeding from feature files, as one save that never throws. */
  derived(fn) { return this._group(fn, () => this._commitDerived()); }

  _group(fn, commit) {
    if (this._depth > 0) return fn();
    this._depth++;
    this._changed = false;
    let result;
    try { result = fn(); }
    catch (err) { this._rollback(); throw err; }
    finally { this._depth--; }
    if (this._changed) commit();
    return result;
  }

  /** Replace the whole state. Throws, with the store as it was, when the file on disk or `state` cannot be used or the save fails. */
  replaceState(state) {
    if (this.loadError) throw this.loadError;
    assertUniqueIds(state);
    for (const item of state.items ?? []) assertLoadable(item);
    for (const kind of KINDS) {
      this[kind].clear();
      for (const record of state[kind] ?? []) this[kind].set(record.id, record);
    }
    this._commit('the replaced state');
  }

  /**
   * How new the state is: `number` grows with every change of this store, also over a change of project. `run` names the
   * store it counts in, so numbers of two runs of the server are never compared. Neither is saved.
   */
  get revision() { return { run: this._run, number: this._number }; }

  /** In plain words why memory is not the saved state now, or null. */
  staleReason() {
    if (this.loadError) return 'The saved state could not be read, so this may be old or incomplete.';
    if (this.saveError) return 'The last changes are not saved yet.';
    try {
      if (this._fileText === null || fs.readFileSync(this._dataFile, 'utf-8') === this._fileText) return null;
      return 'The saved state was changed by a command after this was read.';
    } catch (err) {
      console.warn(`[vision] The saved state could not be compared with ${this._dataFile}: ${err.message}`);
      return 'The saved state could not be read, so this may be old or incomplete.';
    }
  }

  /** Get full state snapshot */
  getState() {
    return {
      items: Array.from(this.items.values()),
      connections: Array.from(this.connections.values()),
      gates: Array.from(this.gates.values()),
    };
  }

  /** Create a new vision item. `request`: the key it was asked for with (server/request-key.js), kept so a repeat finds it. */
  createItem({ type, title, description = '', ownDescription, confidence = 0, status = 'planned', phase, position, parentId, files, priority, assignedTo, governance, featureCode, group }, request = null) {
    if (!VALID_TYPES.includes(type)) throw new Error(`Invalid type: ${type}`);
    refuseDescription(description); if (!title) throw new Error('title required');
    if (typeof title !== 'string') throw new Error('title must be a string');
    if (featureCode && typeof featureCode !== 'string') throw new Error('featureCode must be a string');
    if (!VALID_STATUSES.includes(status)) throw new Error(`Invalid status: ${status}`);
    if (confidence < 0 || confidence > 4) throw new Error('confidence must be 0-4');
    if (phase && !VALID_PHASES.includes(phase)) throw new Error(`Invalid phase: ${phase}`);
    if (parentId && !this.items.has(parentId)) throw new Error(`Parent not found: ${parentId}`);

    const now = new Date().toISOString();
    const item = {
      id: uuidv4(),
      type,
      title,
      description,
      ...(ownDescription && { ownDescription: true }),
      confidence,
      status,
      phase: phase || null,
      parentId: parentId || null,
      files: Array.isArray(files) ? files : [],
      priority: priority || null,
      assignedTo: assignedTo || null,
      governance: governance || null,
      featureCode: featureCode || null,
      group: group || deriveGroup(title, featureCode),
      slug: slugify(title),
      position: position || { x: 100 + Math.random() * 400, y: 100 + Math.random() * 300 },
      ...(request && { request }),
      createdAt: now,
      updatedAt: now,
    };

    this.items.set(item.id, item);
    this._commit(`the new item ${item.id}`);
    return item;
  }

  /** Update an existing item (partial) */
  updateItem(id, updates) {
    const item = this.items.get(id);
    if (!item) throw new Error(`Item not found: ${id}`);

    refuseDescription(updates.description); const fault = titleFault(updates.title);
    if (fault) throw new Error(fault);
    if (updates.type !== undefined && !VALID_TYPES.includes(updates.type)) {
      throw new Error(`Invalid type: ${updates.type}`);
    }
    if (updates.status !== undefined && !VALID_STATUSES.includes(updates.status)) {
      throw new Error(`Invalid status: ${updates.status}`);
    }
    if (updates.confidence !== undefined && (updates.confidence < 0 || updates.confidence > 4)) {
      throw new Error('confidence must be 0-4');
    }
    if (updates.phase !== undefined && updates.phase !== null && !VALID_PHASES.includes(updates.phase)) {
      throw new Error(`Invalid phase: ${updates.phase}`);
    }

    const allowed = ['type', 'title', 'description', 'confidence', 'status', 'phase', 'position', 'parentId', 'summary', 'files', 'featureCode', 'stratumFlowId', 'evidence', 'group', 'priority', 'completion_projection', 'ownDescription'];
    // Everything that can fail runs on a copy, so a refused update leaves nothing behind for the next save
    const next = { ...item };
    for (const key of allowed) {
      if (updates[key] !== undefined) {
        next[key] = updates[key];
      }
    }
    // Regenerate slug when title changes
    if (updates.title !== undefined) {
      next.slug = slugify(updates.title);
    }
    // Re-derive the group when title or featureCode changes, but never one that a person or a feature.json chose
    if ((updates.title !== undefined || updates.featureCode !== undefined) && updates.group === undefined
      && (item.group ?? null) === deriveGroup(item.title, item.featureCode || item.lifecycle?.featureCode)) {
      next.group = deriveGroup(next.title, next.featureCode || next.lifecycle?.featureCode);
    }
    // Ensure files is always an array
    if (updates.files !== undefined) {
      next.files = Array.isArray(updates.files) ? updates.files : [];
    }
    next.updatedAt = new Date().toISOString();

    assertLoadable(next);
    Object.assign(item, next);
    this._commit(`the update of item ${id}`);
    return item;
  }

  /**
   * What the feature's own feature.json says about the item: `{ title, priority }`, or null for no record. Written by the
   * scan only, so the ordinary update above does not know the field. Saves only when something changed.
   */
  setItemRecord(id, record, scannedStatus, fields = null) {
    const item = this.items.get(id);
    if (!item) throw new Error(`Item not found: ${id}`);
    if (isDeepStrictEqual(item.record ?? null, record) && isDeepStrictEqual(item.recordFields ?? null, fields) &&
        (scannedStatus ?? item.scannedStatus) === item.scannedStatus) return item;
    if (record) item.record = record;
    else delete item.record;
    if (fields) item.recordFields = fields;
    else delete item.recordFields;
    // What the record said last, or the documents of a folder without one: only a new word of theirs replaces what was set here.
    if (scannedStatus) item.scannedStatus = scannedStatus;
    this._commit(`the record of item ${id}`);
    return item;
  }

  /** Update the lifecycle field on an item — bypasses the generic allowlist.
   *  Only callable by LifecycleManager. */
  updateLifecycle(id, lifecycle) {
    const item = this.items.get(id);
    if (!item) throw new Error(`Item not found: ${id}`);
    assertLoadable({ ...item, lifecycle });
    const priorExt = item.lifecycle?.lifecycle_ext;
    item.lifecycle = lifecycle;
    // Preserve lifecycle_ext across partial-update callers (Wave 6 additive slot).
    // A caller that truly wants to clear it passes `lifecycle_ext: {}` or `null` explicitly.
    if (priorExt && lifecycle && !('lifecycle_ext' in lifecycle)) {
      item.lifecycle.lifecycle_ext = priorExt;
    }
    // Re-derive group when lifecycle gains a featureCode
    if (lifecycle?.featureCode && !item.group) {
      item.group = deriveGroup(item.title, lifecycle.featureCode);
    }
    item.updatedAt = new Date().toISOString();
    this.items.set(id, item);
    this._commit(`the lifecycle of item ${id}`);
    return item;
  }

  /** Merge a single lifecycle_ext.<key> = value slot without touching other extension keys.
   *  Wave 6 callers (BRANCH, OPEN-LOOPS, DRIFT, STATUS) use this rather than reaching into
   *  item.lifecycle.lifecycle_ext directly. */
  updateLifecycleExt(id, key, value) {
    const item = this.items.get(id);
    if (!item) throw new Error(`Item not found: ${id}`);
    if (!item.lifecycle) item.lifecycle = {};
    if (!item.lifecycle.lifecycle_ext) item.lifecycle.lifecycle_ext = {};
    item.lifecycle.lifecycle_ext[key] = value;
    item.updatedAt = new Date().toISOString();
    this.items.set(id, item);
    this._commit(`${key} of item ${id}`);
    return item;
  }

  /** Set the additive `fluid_ext` namespace on an item — bypasses the generic
   *  updateItem allowlist, exactly as updateLifecycle/updateLifecycleExt do for
   *  the lifecycle namespace.
   *
   *  The fluid-store provider seam (lib/fluid/, PROVIDER-SEAM ruling) is the only
   *  caller. It exists because a fluid record carries fields the vision store has
   *  no generic slot for (handle, cluster, tags, source, links) and the ruling
   *  forbids a second store — so the record rides in one additive namespace on
   *  the item rather than leaking record-specific fields into the allowlist.
   *
   *  `touch: false` preserves updatedAt, which the provider uses when writing the
   *  namespace as part of record CREATION so created_at and updated_at agree. */
  setFluidExt(id, ext, { touch = true } = {}) {
    const item = this.items.get(id);
    if (!item) throw new Error(`Item not found: ${id}`);
    item.fluid_ext = ext;
    if (touch) item.updatedAt = new Date().toISOString();
    this.items.set(id, item);
    // Throws on a failed save. Reporting success here would let the provider append a lifecycle event asserting a change
    // that vanishes on restart: a log that disagrees with the store is worse than a write that visibly failed.
    this._commit(`fluid_ext for item ${id}`);
    return item;
  }

  /** Delete an item and all its connections. Its gates stay, marked with the item that was deleted.
   *  Throws when the deletion does not reach disk — reporting success on a
   *  failed save would let a caller believe a record is gone while it is still
   *  on disk to reappear at the next load. */
  deleteItem(id) {
    const item = this.items.get(id);
    if (!item) throw new Error(`Item not found: ${id}`);
    // A design review opened before its item existed is this item's while it alone records the code.
    const all = [...this.items.values()];
    const early = gate => !gate.itemId && !gate.deletedItem && designCode(gate) && soleFeatureItem(all, designCode(gate)) === item;
    const own = [...this.gates.values()].filter(gate => gate.itemId === id || early(gate));
    this.items.delete(id);

    // Remove connections referencing this item
    for (const [connId, conn] of this.connections) {
      if (conn.fromId === id || conn.toId === id) this.connections.delete(connId);
    }

    // Approvals, waiting or decided, are history: they keep their itemId and say what the deleted item was.
    const deletedItem = { title: itemTitle(item), type: item.type, featureCode: itemCode(item), deletedAt: new Date().toISOString() };
    for (const gate of own) gate.deletedItem = deletedItem;

    this._commit(`deletion of item ${id}`);
    return { ok: true };
  }

  /** Create a connection between two items. `source` says who made it: 'drawn' (a person), 'deps.yaml' or 'scan'.
   *  The same link twice stays one link, and one a person drew counts as drawn from then on. */
  createConnection({ fromId, toId, type, source = 'drawn', revision }) {
    if (!this.items.has(fromId)) throw new Error(`Item not found: ${fromId}`);
    if (!this.items.has(toId)) throw new Error(`Item not found: ${toId}`);
    if (!VALID_CONNECTION_TYPES.includes(type)) throw new Error(`Invalid connection type: ${type}`);

    const same = Array.from(this.connections.values())
      .find(c => c.fromId === fromId && c.toId === toId && c.type === type);
    if (same) {
      if (source === 'drawn' && same.source !== 'drawn') {
        same.source = 'drawn';
        this._commit(`the connection ${same.id}`);
      }
      return same;
    }
    if (source === 'drawn') this._refuseCircle(fromId, toId, type);

    const conn = {
      id: uuidv4(),
      fromId,
      toId,
      type,
      source,
      ...(type === 'contradicts' && { revision: this._testedRevision(fromId, toId, revision) }),
      createdAt: new Date().toISOString(),
    };

    this.connections.set(conn.id, conn);
    this._commit(`the new connection ${conn.id}`);
    return conn;
  }

  /** Refuse a link a person draws from an item to itself, and a `blocks` link that closes a circle, naming its items (F-02).
   *  Links the scan reads from files are not judged here: the file is what holds them. */
  _refuseCircle(fromId, toId, type) {
    const name = (id) => `"${itemTitle(this.items.get(id)) || 'an item without a title'}"`;
    if (fromId === toId) throw new Error(`${name(fromId)} cannot be linked to itself. Choose another item.`);
    if (type !== 'blocks') return;
    const cameFrom = new Map([[toId, null]]);
    for (const id of cameFrom.keys()) { // a Map also hands out the keys added while it is walked
      for (const c of this.connections.values()) {
        if (c.type === 'blocks' && c.fromId === id && !cameFrom.has(c.toId)) cameFrom.set(c.toId, id);
      }
    }
    if (!cameFrom.has(fromId)) return;
    const circle = [];
    for (let id = fromId; id !== null; id = cameFrom.get(id)) circle.unshift(name(id));
    throw new Error(`This link would close a circle in which every item waits for another: ${[name(fromId), ...circle].join(' blocks ')}. ` +
      'Nothing was added. Remove one of these links first, or choose another kind of link.');
  }

  /** The wording of the item a counter-question was made for: what the test was started with, else the item as it is now. */
  _testedRevision(fromId, toId, given) {
    if (/^[0-9a-f]{16}$/.test(given ?? '')) return given;
    const [from, to] = [this.items.get(fromId), this.items.get(toId)];
    return itemRevision(to.type === 'question' && from.type !== 'question' ? from : to);
  }

  /** Save connections whose `source` was filled in. */
  saveConnectionSources() {
    this._commit('where the connections came from');
  }

  /** Delete a connection */
  deleteConnection(id) {
    if (!this.connections.has(id)) throw new Error(`Connection not found: ${id}`);
    this.connections.delete(id);
    this._commit(`deletion of connection ${id}`);
    return { ok: true };
  }

  // ── Gate methods ──────────────────────────────────────────────────────

  /** Create a gate record */
  createGate(gate) {
    gate.policyMode = gate.policyMode ?? 'gate';
    gate.artifactSnapshot = gate.artifactSnapshot ?? null;
    this.gates.set(gate.id, gate);
    this._commit(`the new gate ${gate.id}`);
    return gate;
  }

  /** Note that the review of a deleted item was verified for an item filed later. What was asked and answered stays. */
  reuseGate(gateId, itemId) {
    const gate = this.gates.get(gateId);
    if (!gate) throw new Error(`Gate not found: ${gateId}`);
    if (gate.reusedFor?.includes(itemId)) return gate;
    gate.reusedFor = [...(gate.reusedFor ?? []), itemId];
    this._commit(`the reuse of gate ${gateId}`);
    return gate;
  }

  /** Resolve a pending gate */
  resolveGate(gateId, { outcome, comment, resolvedBy, reviewedVersion, root, file, closeReason } = {}) {
    const gate = this.gates.get(gateId);
    if (!gate) throw new Error(`Gate not found: ${gateId}`);
    if (gate.status === 'pending' && supersession(this.gates.values())(gate)) throw new Error(REPLACED_REVIEW);
    if (gate.status !== 'pending') throw new Error(`Gate ${gateId} is not pending (status: ${gate.status})`);
    if (reviewedVersion) gate.reviewedVersion = reviewedVersion;
    noteAnswered(root, gate, file);
    gate.status = 'resolved';
    gate.outcome = outcome;
    gate.resolvedAt = new Date().toISOString();
    gate.resolvedBy = resolvedBy ?? 'human';
    if (closeReason) gate.closeReason = closeReason;
    gate.comment = comment || null;
    this.gates.set(gateId, gate);
    this._commit(`the decision on gate ${gateId}`);
    return gate;
  }

  /**
   * Keep the text of a gate's file that was just shown, so its address answers it later. False when it cannot be kept: the
   * reader then gets the text without an address.
   */
  keepGateText(root, gate, file) {
    if (this.readOnly) return false;
    try {
      const kept = keepText(root, gate, file);
      if (kept) this._commit(`the shown text of gate ${gate.id}`);
      return kept;
    } catch (error) {
      console.warn(`[vision] WARNING the shown text of gate ${gate.id} is not kept, so it has no address: ${error.message}`);
      return false;
    }
  }

  /** Mark pending gates whose time has passed. A store opened for reading only shows them as expired and saves nothing. */
  expireGates(gates) {
    if (gates.length === 0) return;
    for (const gate of gates) gate.status = 'expired';
    if (!this.readOnly) this._commitDerived();
  }

  /** Get a gate by flow/step/round composite key */
  getGateByFlowStep(flowId, stepId, round) {
    const id = `${flowId}:${stepId}:${round}`;
    return this.gates.get(id) || null;
  }

  /** Get a gate by its ID */
  getGateById(gateId) {
    return this.gates.get(gateId) || null;
  }

  /**
   * Find an existing pending gate for the same item+step within the same flow.
   *
   * The flowId guard prevents a fresh run (new flowId) from reusing a stale
   * pending gate left by a prior crashed/aborted run for the same feature — that
   * gate is never resolved, so reusing it would poll until the server TTL
   * expires it and then error. A null flowId falls back to the legacy
   * item+step match (callers that don't track a flow).
   */
  findPendingGate(itemId, stepId, flowId = null) {
    return this.getPendingGates(itemId).find(gate =>
      gate.itemId === itemId && gate.stepId === stepId && (flowId == null || gate.flowId === flowId)
    ) ?? null;
  }

  /** Get all gates (any status) as an array */
  getAllGates() {
    return Array.from(this.gates.values());
  }

  /** Get pending gates, optionally filtered by item */
  getPendingGates(itemId) {
    const pending = [];
    for (const gate of this.gates.values()) {
      if (gate.status !== 'pending') continue;
      if (itemId && gate.itemId !== itemId) continue;
      pending.push(gate);
    }
    if (!pending.length) return pending;
    const replaced = supersession(this.gates.values());
    return pending.filter(gate => !replaced(gate));
  }

  /** Get all gates for an item (any status) */
  getGatesForItem(itemId) {
    const result = [];
    for (const gate of this.gates.values()) {
      if (gate.itemId === itemId) result.push(gate);
    }
    return result;
  }

  /** Find an item by its lifecycle featureCode */
  getItemByFeatureCode(featureCode) {
    for (const item of this.items.values()) {
      if (item.lifecycle?.featureCode === featureCode) return item;
    }
    return null;
  }
}
