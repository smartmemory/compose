/**
 * AgentRegistry — persistent tracker for spawned subagents.
 *
 * A mutation whose save fails throws `AgentRegistrySaveFailed`. The change is kept in memory (it describes a process that
 * really started or ended), `saveError` says why it is not on disk, and the save is retried until it succeeds.
 *
 * Tracks parent-child relationships between the main Claude Code session
 * and spawned agents (compose-explorer, compose-architect, etc.).
 * JSON file-backed, same pattern as SettingsStore.
 */

import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';

const MAX_RETRY_MS = 60_000;

export class AgentRegistry {
  #agents;
  #file;
  #loadError = null;
  #retryTimer = null;
  #retryMs;
  #nextRetryMs;

  /** The error of the last save when memory is ahead of agents.json, else null. */
  saveError = null;

  constructor(dataDir, { retryMs = 1000 } = {}) {
    this.#retryMs = this.#nextRetryMs = retryMs;
    this.#file = join(dataDir, 'agents.json');
    this.#agents = new Map();
    this._load();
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
    this.#agents.set(agentId, record);
    this._save();
    return record;
  }

  complete(agentId, { status, exitCode }) {
    const record = this.#agents.get(agentId);
    if (!record) return null;
    record.status = status;
    record.exitCode = exitCode ?? null;
    record.completedAt = new Date().toISOString();
    this._save();
    return record;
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
    const record = this.#agents.get(agentId);
    if (!record) return null;
    record.status = status;
    if (terminalReason) record.terminalReason = terminalReason;
    if (status !== 'running') record.completedAt = new Date().toISOString();
    this._save();
    return record;
  }

  prune(keep = 50) {
    const all = [...this.#agents.values()]
      .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
    const pruned = all.slice(keep);
    for (const r of pruned) this.#agents.delete(r.agentId);
    if (pruned.length > 0) this._save();
  }

  /** Save pending changes now. Throws when they still cannot be saved; does nothing when there are none. */
  flush() { if (this.saveError) this._save(); }

  /** Make one last attempt to save pending changes, then stop retrying. */
  close() {
    try { this.flush(); } catch { /* _save logged it */ }
    clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
  }

  _load() {
    try {
      for (const r of this._read()) this.#agents.set(r.agentId, r);
    } catch (err) {
      this.#loadError = err;
      console.error('[agent-registry] Load failed, earlier agents are not shown:', err.message);
    }
  }

  _read() {
    let raw;
    try { raw = readFileSync(this.#file, 'utf-8'); }
    catch (err) { if (err.code === 'ENOENT') return []; throw err; }
    try {
      const data = JSON.parse(raw);
      if (!Array.isArray(data)) throw new Error('not a list');
      return data;
    } catch (err) { throw Object.assign(new Error(`agents.json is corrupt: ${err.message}`), { corrupt: true }); }
  }

  /** The records on disk were never loaded: add them to memory, or set a corrupt file aside, before replacing the file. */
  _recoverUnloaded() {
    try {
      const saved = new Map(this._read().map(r => [r.agentId, r]));
      this.#agents = new Map([...saved, ...this.#agents]);
    } catch (err) {
      if (!err.corrupt) throw err;
      const aside = `${this.#file}.corrupt-${Date.now()}`;
      renameSync(this.#file, aside);
      console.warn(`[agent-registry] Corrupt agents.json moved to ${aside}; its earlier agents are no longer listed`);
    }
    this.#loadError = null;
  }

  /** Write beside the file, then rename: another process reading agents.json never sees it empty or half written. */
  _save() {
    const tmp = `${this.#file}.${process.pid}.tmp`;
    clearTimeout(this.#retryTimer);
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      if (this.#loadError) this._recoverUnloaded();
      writeFileSync(tmp, JSON.stringify([...this.#agents.values()], null, 2));
      renameSync(tmp, this.#file);
      this.saveError = null;
      this.#nextRetryMs = this.#retryMs;
    } catch (err) {
      try { rmSync(tmp, { force: true }); } catch { /* the save error below is the one to report */ }
      console.error('[agent-registry] Save failed, will retry:', err.message);
      this.saveError = Object.assign(new Error(`agents.json was not saved: ${err.message}`, { cause: err }), { code: 'AgentRegistrySaveFailed' });
      this.#retryTimer = setTimeout(() => { try { this.flush(); } catch { /* logged, and scheduled again */ } }, this.#nextRetryMs);
      this.#retryTimer.unref();
      this.#nextRetryMs = Math.min(this.#nextRetryMs * 2, MAX_RETRY_MS);
      throw this.saveError;
    }
  }
}
