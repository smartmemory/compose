/**
 * AgentRegistry — persistent tracker for spawned subagents.
 *
 * agents.json is shared: a server, an evicted context and another process can each hold a registry on one directory. So a
 * save never writes the list this instance happens to hold. It takes a lock, reads the file again and applies only the
 * changes this instance made (COMP-VISION-PERSIST-1).
 *
 * A mutation whose save fails throws `AgentRegistrySaveFailed`. The change is kept in memory (it describes a process that
 * really started or ended), `saveError` says why it is not on disk, and the save is retried until it succeeds.
 *
 * Tracks parent-child relationships between the main Claude Code session
 * and spawned agents (compose-explorer, compose-architect, etc.).
 */

import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { acquireDirLockSync } from '../lib/dir-lock.js';

const MAX_RETRY_MS = 60_000;
/** A save blocks the event loop while it waits for another writer, so it gives up early and leaves the rest to the retry. */
const LOCK_TIMEOUT_MS = 2_000;

/** The records of an agents.json by id. Throws when one has no id or two share one: a map would silently drop records. */
function indexAgents(data) {
  if (!Array.isArray(data)) throw new Error('not a list');
  const agents = new Map();
  for (const record of data) {
    const id = record?.agentId;
    if (typeof id !== 'string' || !id) throw new Error('a record has no agentId');
    if (agents.has(id)) throw new Error(`agentId ${id} is repeated`);
    agents.set(id, record);
  }
  return agents;
}

export class AgentRegistry {
  #agents = new Map();
  /** Changes not on disk yet, in order. Each edits a map of records, and applying one twice gives the same result. */
  #pending = [];
  #file;
  #retryTimer = null;
  #retryMs;
  #nextRetryMs;

  /** The error of the last save when memory is ahead of agents.json, else null. */
  saveError = null;

  constructor(dataDir, { retryMs = 1000 } = {}) {
    this.#retryMs = this.#nextRetryMs = retryMs;
    this.#file = join(dataDir, 'agents.json');
    this.reload();
  }

  register(agentId, { parentSessionId, agentType, prompt, pid }) {
    const record = {
      agentId,
      parentSessionId: parentSessionId ?? null,
      agentType: agentType ?? 'unknown',
      prompt: (prompt ?? '').slice(0, 200),
      status: 'running',
      pid: pid ?? null,
      startedAt: new Date().toISOString(),
      completedAt: null,
      exitCode: null,
    };
    this.#change(agents => agents.set(agentId, record));
    return this.get(agentId);
  }

  complete(agentId, { status, exitCode }) {
    return this.#update(agentId, { status, exitCode: exitCode ?? null, completedAt: new Date().toISOString() });
  }

  getChildren(parentSessionId) {
    return [...this.#agents.values()].filter(a => a.parentSessionId === parentSessionId);
  }

  getAll() { return [...this.#agents.values()]; }
  get(agentId) { return this.#agents.get(agentId) ?? null; }

  /** COMP-AGT-1: Return all agents with status 'running'. */
  getRunning() {
    return [...this.#agents.values()].filter(a => a.status === 'running');
  }

  /** COMP-AGT-1: Update status and optional terminal reason for an agent. */
  updateStatus(agentId, status, terminalReason) {
    return this.#update(agentId, {
      status,
      ...(terminalReason && { terminalReason }),
      ...(status !== 'running' && { completedAt: new Date().toISOString() }),
    });
  }

  /** Keep the most recent agents, counted over every writer's records. */
  prune(keep = 50) {
    this.reload();
    if (this.#agents.size <= keep) return;
    this.#change(agents => {
      const byStart = [...agents.values()].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
      for (const r of byStart.slice(keep)) agents.delete(r.agentId);
    });
  }

  /** Save pending changes now. Throws when they still cannot be saved; does nothing when there are none. */
  flush() { if (this.saveError) this._save(); }

  /** Make one last attempt to save pending changes, then stop retrying. */
  close() {
    try { this.flush(); }
    catch { console.error(`[agent-registry] Closed with ${this.#pending.length} unsaved change(s) to ${this.#file}; they are lost`); }
    clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
  }

  /** Show what is on disk now, with this instance's unsaved changes on top. A file that cannot be read changes nothing. */
  reload() {
    try { this.#agents = this.#merge(this._read()); }
    catch (err) { console.error('[agent-registry] Load failed, agents saved by others are not shown:', err.message); }
  }

  /** Change fields of one agent, whoever registered it. Null when no writer knows it. */
  #update(agentId, fields) {
    if (!this.#agents.has(agentId)) this.reload();
    const known = this.#agents.get(agentId);
    if (!known) return null;
    this.#change(agents => agents.set(agentId, { ...(agents.get(agentId) ?? known), ...fields }));
    return this.get(agentId);
  }

  #change(apply) {
    apply(this.#agents);
    this.#pending.push(apply);
    this._save();
  }

  /** The list on disk (or the one in memory when there is no file) with the unsaved changes applied. */
  #merge(saved) {
    const agents = saved ?? new Map(this.#agents);
    for (const apply of this.#pending) apply(agents);
    return agents;
  }

  /** The saved records by id, or null when there is no file. Throws with `corrupt` set when the content is unusable. */
  _read() {
    let raw;
    try { raw = readFileSync(this.#file, 'utf-8'); }
    catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    try { return indexAgents(JSON.parse(raw)); }
    catch (err) { throw Object.assign(new Error(`agents.json is corrupt: ${err.message}`), { corrupt: true }); }
  }

  /** As _read, but a corrupt file is set aside with its bytes intact, so it can be replaced. */
  _readForSave() {
    try { return this._read(); }
    catch (err) {
      if (!err.corrupt) throw err;
      const aside = `${this.#file}.corrupt-${Date.now()}`;
      renameSync(this.#file, aside);
      console.warn(`[agent-registry] ${err.message}. Moved to ${aside}; agents known only from it are no longer listed`);
      return null;
    }
  }

  /** Merge into the current file under the lock, then rename: a reader never sees agents.json empty or half written. */
  #publish() {
    const tmp = `${this.#file}.${process.pid}.tmp`;
    mkdirSync(dirname(this.#file), { recursive: true });
    const release = acquireDirLockSync(`${this.#file}.lock`, { timeoutMs: LOCK_TIMEOUT_MS, heartbeat: false });
    try {
      const agents = this.#merge(this._readForSave());
      writeFileSync(tmp, JSON.stringify([...agents.values()], null, 2));
      renameSync(tmp, this.#file);
      this.#agents = agents;
      this.#pending = [];
    } catch (err) {
      try { rmSync(tmp, { force: true }); } catch { /* the save error is the one to report */ }
      throw err;
    } finally { release(); }
  }

  _save() {
    clearTimeout(this.#retryTimer);
    try {
      this.#publish();
      this.saveError = null;
      this.#nextRetryMs = this.#retryMs;
    } catch (err) {
      console.error('[agent-registry] Save failed, will retry:', err.message);
      this.saveError = Object.assign(new Error(`agents.json was not saved: ${err.message}`, { cause: err }), { code: 'AgentRegistrySaveFailed' });
      this.#retryTimer = setTimeout(() => { try { this.flush(); } catch { /* logged, and scheduled again */ } }, this.#nextRetryMs);
      this.#retryTimer.unref();
      this.#nextRetryMs = Math.min(this.#nextRetryMs * 2, MAX_RETRY_MS);
      throw this.saveError;
    }
  }
}
