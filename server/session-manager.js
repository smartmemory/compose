/**
 * SessionManager — session lifecycle, per-item accumulator, batched Haiku summaries.
 *
 * Sessions are NOT tracker entities — they're execution context that accumulates
 * tool-use events, groups them into work blocks by resolved tracker item, and
 * periodically summarises batches via Haiku.
 */

import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile } from 'node:fs/promises';
import { buildSummaryPrompt, summarize } from './summarizer.js';
import { updateBlock, closeCurrentBlock, insertPastBlock } from './block-tracker.js';
import { serializeSession, reviveSession, persistSession, readLastSession, readSessionsByFeature, findStoredSession, writeOpenSessions, readOpenSessions, fileCounts, originOf } from './session-store.js';
import { readProject } from './project-model.js';
import { deriveId } from '../lib/discover-workspaces.js';

import { getTargetRoot, getDataDir } from './project-root.js';
import { replaceFile } from '../lib/replace-file.js';


/** Tools whose events count toward the Haiku summary batch threshold */
const SIGNIFICANT_TOOLS = new Set(['Write', 'Edit', 'Bash', 'NotebookEdit']);

/** Number of significant events before triggering a Haiku summary call */
const BATCH_SIZE = 4;

/** A session whose end was never reported is closed after this long without a report. A later report opens it again. */
const QUIET_MS = 2 * 60 * 60_000;

/** Ends this server wrote itself, without word from the agent: a later report shows that the session still runs. */
const ENDED_UNHEARD = new Set(['quiet', 'compose_stopped']);

/** Reports without a session of their own go into one row, until this long after its last report. */
const UNASSIGNED_ROW_MS = 30 * 60_000;

/** A sender's clock may be this much ahead of ours. */
const CLOCK_SLACK_MS = 60_000;

/** When it happened as the report says, else now: no time given, not a time, or one that has not come yet. */
function reportTime(timestamp) {
  const at = Date.parse(timestamp ?? '');
  return new Date(Number.isFinite(at) && at <= Date.now() + CLOCK_SLACK_MS ? at : Date.now()).toISOString();
}

/** The project a session of this folder belongs to, as the project model names it. Unreadable: null, and the log says so. */
function projectOf(root) {
  try { return { projectId: deriveId({ root }).id, project: readProject(root).label }; }
  catch (err) { console.warn('[session] WARNING the project of a new session is not recorded:', err.message); return { projectId: null, project: null }; }
}

export class SessionManager {
  constructor({ getFeaturePhase, featureRoot, sessionsFile, projectRoot = getTargetRoot() } = {}) {
    this._projectRoot = projectRoot;
    /** @type {Map<string, object>} Sessions that have not ended, by our id, in the order they opened. Two agents can work at once. */
    this._open = new Map();

    /** @type {function} Callback to get current phase for a featureCode */
    this._getFeaturePhase = getFeaturePhase || (() => null);

    /** @type {string} Root directory for feature folders */
    this._featureRoot = featureRoot || 'docs/features';

    /** @type {string} Path to sessions.json — injectable for tests */
    this._sessionsFile = sessionsFile || path.join(getDataDir(), 'sessions.json');

    /** @type {Array<function>} Callbacks for when summaries arrive */
    this._summaryListeners = [];
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /** The sessions that run, the one started last at the end. One known only from reports is never "the" session. */
  _running() {
    return [...this._open.values()].filter((s) => s.source !== 'report').sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  /** The session started last that has not ended, or null. */
  get currentSession() { return this._running().at(-1) ?? null; }

  /** The session that runs for this feature, the one started last when there are several, or null. */
  currentSessionFor(featureCode) { return this._running().findLast((s) => s.featureCode === featureCode) ?? null; }

  /** Whose end it is when the end names nobody: the session opened without a name, else the only one that runs. Else nobody can tell: null. */
  _sessionToEnd(agentSessionId) {
    if (agentSessionId) return this._findOpen(agentSessionId);
    const running = this._running();
    return running.find((s) => !s.agentSessionId) ?? (running.length === 1 ? running[0] : null);
  }

  /** The agent's own id of the session such an end is for. */
  agentSessionToEnd(agentSessionId = null) { return this._sessionToEnd(agentSessionId)?.agentSessionId ?? null; }

  /** The session a binding is for: the one named, else the one that runs for the feature already, else one without work, else the current one. */
  sessionToBind(featureCode, agentSessionId = null) {
    if (agentSessionId) return this._findOpen(agentSessionId);
    return this.currentSessionFor(featureCode) ?? this._running().findLast((s) => !s.featureCode) ?? this.currentSession;
  }

  /** True while memory holds the only copy of a session. */
  get hasOpenSessions() { return this._open.size > 0; }

  /**
   * Start a session, or go on with it when the agent's id is that of an open one.
   * @param {'startup'|'resume'|'clear'|'compact'} source: what triggered the session
   * @param {string|null} [agentSessionId]: the agent's own id for it, which its reports carry
   * @param {{attemptId?: string|null, work?: {featureCode: string, itemId?: string, phase?: string}|null}} [origin] what the start says it is
   *   for. `work.itemId` missing = no such work in this project, null = known, but without an item yet. A later start fills what is open and replaces nothing.
   */
  startSession(source = 'startup', agentSessionId = null, origin = {}) {
    const session = this._start(source, agentSessionId);
    const { attemptId = null, work = null } = origin;
    if (attemptId && !session.attemptId) session.attemptId = attemptId;
    if (work && !session.featureCode) {
      if (work.itemId !== undefined) this._bind(session, work.featureCode, work.itemId, work.phase ?? null);
      else session.startedFor ??= work.featureCode;
    }
    if (attemptId || work) this._noteOpen();
    return session;
  }

  _start(source, agentSessionId) {
    this._closeQuiet();
    const known = agentSessionId && (this._findOpen(agentSessionId) ?? this._reopen(agentSessionId));
    if (known && !known.endedAt) {
      if (known.source === 'report') known.source = source; // its reports came before its start
      return known;
    }
    // Nobody can tell two sessions without an id apart, so the new one takes the place of the old one.
    const unnamed = agentSessionId ? null : [...this._open.values()].find((s) => !s.agentSessionId);
    if (unnamed) this._close(unnamed, 'replaced');

    const session = this._openSession(source, agentSessionId, new Date().toISOString());
    console.log(`[session] Started ${session.id} (source: ${source})`);
    return session;
  }

  /**
   * End a session, persist it, return session data.
   * @param {string} reason: why the session ended
   * @param {string|null} [transcriptPath]: the record of the conversation as findTranscript found it, never a path from a request
   * @param {string|null} [agentSessionId]: which one; without it see _sessionToEnd
   * @returns {object|null} The completed session data, or null if there is no such open session
   */
  async endSession(reason = 'manual', transcriptPath = null, agentSessionId = null) {
    const session = this._sessionToEnd(agentSessionId);
    if (!session) return null;

    await this._flushSession(session);
    if (!this._open.has(session.id)) return null; // ended meanwhile

    if (transcriptPath) session.transcriptPath = transcriptPath;

    // Capture phaseAtEnd for bound sessions
    if (session.featureCode) {
      session.phaseAtEnd = this._getFeaturePhase(session.featureCode);
    }

    // Auto-file transcript to feature folder, awaited to ensure copy completes before process exit
    if (session.featureCode && transcriptPath) {
      try {
        await this._fileTranscript(session.featureCode, session.id, transcriptPath);
      } catch (err) {
        console.error(`[session] Failed to file transcript to ${session.featureCode}:`, err.message);
      }
    }
    return this._close(session, reason);
  }

  /** Put the open sessions in the history: this server stops. */
  keepOpenSessions() {
    for (const session of [...this._open.values()]) this._close(session, 'compose_stopped');
  }

  /** Put the sessions of a server that stopped without a word (a crash, Ctrl-C) in the history. Their next report opens them again. */
  takeUpOpenSessions() {
    const left = readOpenSessions(this._sessionsFile).filter((s) => !this._open.has(s.id));
    for (const session of left) {
      const stored = findStoredSession(this._sessionsFile, (s) => s.id === session.id);
      if (!stored || ENDED_UNHEARD.has(stored.endReason)) this._persist(session);
    }
    if (left.length) this._noteOpen();
  }

  /** The open sessions as they would stand in the history if this server stopped now. */
  _noteOpen() {
    writeOpenSessions([...this._open.values()].map((session) => {
      const endedAt = session.lastReportAt || session.startedAt;
      const copy = { ...session, blocks: [...session.blocks], endedAt, endReason: 'compose_stopped' };
      closeCurrentBlock(copy, endedAt);
      return this._serialize(copy);
    }), this._sessionsFile);
  }

  /**
   * Record a tool-use event. Accumulates per-item stats, detects block boundaries,
   * and buffers significant events for Haiku summarization.
   * @param {{sessionId?: string, agentId?: string, attemptId?: string, eventId?: string, timestamp?: string}} [report] whose it is
   * @returns {{sessionId: string, duplicate: boolean, isNew?: boolean}} where it was counted, and whether it was the first there
   */
  recordActivity(tool, category, filePath, input, resolvedItems = [], report = {}) {
    return this._receive('activity', report, (session, at, late) => {
      this._countActivity(session, { tool, category, filePath, input, resolvedItems, at, late });
    });
  }

  _countActivity(session, { tool, category, filePath, input, resolvedItems, at, late }) {
    session.toolCount++;

    const isWrite = ['Write', 'Edit', 'NotebookEdit'].includes(tool);
    const isRead = tool === 'Read';
    if (isRead) session.reads++;
    if (isWrite) session.writes++;

    for (const item of resolvedItems) {
      let acc = session.items.get(item.id);
      if (!acc) {
        acc = { title: item.title, summaries: [], reads: 0, writes: 0, firstTouched: at, lastTouched: at };
        session.items.set(item.id, acc);
      }
      if (at < acc.firstTouched) acc.firstTouched = at;
      if (at > acc.lastTouched) acc.lastTouched = at;
      if (isRead) acc.reads++;
      if (isWrite) acc.writes++;
    }

    const itemIds = resolvedItems.map(i => i.id);
    if (itemIds.length > 0) {
      if (late) insertPastBlock(session, itemIds, at, category);
      else updateBlock(session, itemIds, at, category);
    }

    if (SIGNIFICANT_TOOLS.has(tool) && !session.endedAt) {
      session.batch.push({
        tool,
        category,
        filePath,
        input: this._truncateInput(input),
        itemIds,
        itemTitles: resolvedItems.map(i => i.title),
        timestamp: at,
      });

      if (session.batch.length >= BATCH_SIZE && !session.flushing) {
        session.flushing = this._flushSummary(session).catch(err => {
          console.error('[session] Background flush failed:', err.message);
        });
      }
    }
  }

  /** Record a detected error, at the time it happened. Stored for persistence + Haiku batch context. Returns as recordActivity. */
  recordError(tool, filePath, errorType, severity, message, resolvedItems = [], report = {}) {
    return this._receive('error', report, (session, at) => {
      session.errors.push({
        type: errorType,
        severity,
        tool,
        filePath: filePath || null,
        message: message.length > 200 ? message.slice(0, 197) + '...' : message,
        itemIds: resolvedItems.map(i => i.id),
        timestamp: at,
      });
      session.errors.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    });
  }

  /** Force-flush any pending events to Haiku. Awaitable. */
  async flush() {
    for (const session of [...this._open.values()]) await this._flushSession(session);
  }

  async _flushSession(session) {
    if (session.flushing) await session.flushing;
    if (session.batch.length > 0) await this._flushSummary(session);
  }

  /** Register a callback for when Haiku summaries arrive. */
  onSummary(fn) {
    this._summaryListeners.push(fn);
  }

  /** Return the most recent session summary for the SessionStart hook. */
  getContext(featureCode) {
    if (featureCode) {
      return readSessionsByFeature(featureCode, 1, this._sessionsFile)[0] || null;
    }
    return readLastSession(this._sessionsFile);
  }

  /** Bind a session (see sessionToBind) to a lifecycle feature. One-shot — re-bind returns already_bound. */
  bindToFeature(featureCode, itemId, phase, agentSessionId = null) {
    const session = this.sessionToBind(featureCode, agentSessionId);
    if (!session) throw new Error('No active session');
    if (session.featureCode) {
      return { already_bound: true, featureCode: session.featureCode };
    }
    this._bind(session, featureCode, itemId, phase);
    this._noteOpen();
    return { bound: true, featureCode, itemId, phase };
  }

  _bind(session, featureCode, itemId, phase) {
    Object.assign(session, { featureCode, featureItemId: itemId, phaseAtBind: phase, boundAt: new Date().toISOString() });
    delete session.startedFor;
  }

  /** Every session of this project, open and ended, the newest start first. Throws when the saved ones cannot be read. */
  allSessions(limit) {
    const open = [...this._open.values()].map((s) => this._serialize(s));
    const ids = new Set(open.map((s) => s.id));
    const stored = readSessionsByFeature(null, Infinity, this._sessionsFile, { strict: true }).filter((s) => !ids.has(s.id));
    return [...open, ...stored].sort((a, b) => String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? ''))).slice(0, limit);
  }

  /** COMP-UX-2b: Return recent sessions for visionState broadcast. */
  getRecentSessions(limit = 20) {
    const sessions = [];
    // Open sessions, the newest first
    for (const s of [...this._open.values()].reverse()) {
      let lastSummary = null;
      for (const v of s.items.values()) {
        if (v.summaries?.length) {
          const s_ = v.summaries[v.summaries.length - 1];
          lastSummary = typeof s_ === 'string' ? s_ : s_?.summary || null;
        }
      }
      sessions.push({
        id: s.id,
        status: 'active',
        agent: 'claude',
        ...originOf(s),
        summary: lastSummary,
        startedAt: s.startedAt,
        reads: s.reads, writes: s.writes,
        errors: s.errors?.length || 0,
        workType: s.phaseAtBind || 'general',
        toolCount: s.toolCount || 0,
      });
    }
    // Persisted sessions (most recent first)
    try {
      const persisted = readSessionsByFeature(null, limit, this._sessionsFile);
      for (const s of persisted) {
        if (sessions.length >= limit) break;
        if (sessions.some(x => x.id === s.id)) continue;
        const { reads, writes } = fileCounts(s);
        let lastSummary = null;
        if (s.items && typeof s.items === 'object') {
          for (const v of Object.values(s.items)) {
            if (v.summaries?.length) {
            const s_ = v.summaries[v.summaries.length - 1];
            lastSummary = typeof s_ === 'string' ? s_ : s_?.summary || null;
          }
          }
        }
        sessions.push({
          id: s.id,
          status: 'completed',
          agent: 'claude',
          ...originOf(s),
          summary: lastSummary,
          startedAt: s.startedAt,
          reads, writes,
          errors: s.errors?.length || 0,
          workType: s.source === 'unassigned' ? 'no session named' : s.phaseAtBind || 'general',
          toolCount: s.toolCount || 0,
        });
      }
    } catch { /* sessions file may not exist yet */ }
    return sessions;
  }

  /** The ended sessions of a feature, newest first. A session that goes on after its end was written down is not one. Throws when the file is unreadable. */
  endedSessionsOf(featureCode, limit) {
    return readSessionsByFeature(featureCode, Infinity, this._sessionsFile, { strict: true }).filter((s) => !this._open.has(s.id)).slice(0, limit);
  }

  /** Expose sessions file path for use by routes. */
  get sessionsFile() { return this._sessionsFile; }

  /** True if the session that ends (see _sessionToEnd) crosses the journal-worthiness threshold. */
  meetsJournalThreshold(agentSessionId = null) {
    const session = this._sessionToEnd(agentSessionId);
    if (!session) return false;
    if (session.toolCount > 20) return true;
    const elapsed = Date.now() - new Date(session.startedAt).getTime();
    return elapsed > 10 * 60 * 1000;
  }

  // ── Internal: which session a report belongs to ──────────────────────────

  _openSession(source, agentSessionId, startedAt) {
    const session = reviveSession({
      id: `session-${Date.now()}-${randomBytes(3).toString('hex')}`,
      ...(agentSessionId && { agentSessionId }),
      startedAt,
      source,
      ...projectOf(this._projectRoot),
    });
    this._open.set(session.id, session);
    if (source !== 'unassigned') this._noteOpen();
    return session;
  }

  /** Accepts the agent's id for a session and ours. */
  _findOpen(id) {
    return this._open.get(id) ?? [...this._open.values()].find((s) => s.agentSessionId === id) ?? null;
  }

  /** End an open session and write it down. */
  _close(session, reason) {
    // Nobody saw when a quiet one ended, only when it last reported.
    session.endedAt = (reason === 'quiet' && session.lastReportAt) || new Date().toISOString();
    closeCurrentBlock(session, session.endedAt);
    session.endReason = reason;
    const stored = this._serialize(session);
    this._persist(stored);
    this._open.delete(session.id);
    this._noteOpen();
    console.log(`[session] Ended ${session.id} (reason: ${reason}, tools: ${session.toolCount})`);
    return stored;
  }

  _closeQuiet() {
    const limit = Date.now() - QUIET_MS;
    for (const session of [...this._open.values()]) {
      if (session.agentSessionId && session.heardAt < limit) this._close(session, 'quiet');
    }
  }

  /**
   * Whose report it is (COMP-V2-ACCEPTANCE-FIXES-1, A08-F1). One that names a session belongs to that session, open, ended or
   * not heard of before. One that names none belongs to the session that was opened without a name, and to nobody when there is none.
   */
  _sessionFor(sessionId, at) {
    if (!sessionId) {
      const unnamed = [...this._open.values()].find((s) => !s.agentSessionId);
      if (unnamed) return unnamed;
      const row = findStoredSession(this._sessionsFile, (s) => s.source === 'unassigned');
      if (row && Date.now() - Date.parse(row.endedAt) < UNASSIGNED_ROW_MS) return reviveSession(row);
      const loose = this._openSession('unassigned', null, at);
      this._open.delete(loose.id);
      return Object.assign(loose, { endedAt: at, endReason: 'unassigned' });
    }
    return this._findOpen(sessionId) ?? this._reopen(sessionId) ?? this._openSession('report', sessionId, at);
  }

  /** The stored session with this id, or null. It is open again when only this server had written its end, else `endedAt` stands. */
  _reopen(sessionId) {
    const stored = findStoredSession(this._sessionsFile, (s) => s.id === sessionId || s.agentSessionId === sessionId);
    if (!stored) return null;
    const session = reviveSession(stored);
    if (ENDED_UNHEARD.has(session.endReason)) {
      Object.assign(session, { endedAt: null, endReason: null });
      this._open.set(session.id, session);
      this._noteOpen();
    }
    return session;
  }

  /** Count one report once, at its own time. A session that has ended is written down again at once. */
  _receive(kind, { sessionId = null, agentId = null, attemptId = null, eventId = null, timestamp } = {}, count) {
    const at = reportTime(timestamp);
    const session = this._sessionFor(sessionId, at);
    const isNew = !session.toolCount && !session.errors.length;
    const key = eventId ? JSON.stringify([kind, agentId, attemptId, eventId]) : null;
    if (key && session.reportIds.has(key)) return { sessionId: session.id, duplicate: true };
    if (key) session.reportIds.add(key);
    session.heardAt = Date.now();
    count(session, at, Boolean(session.endedAt) || at < (session.lastReportAt ?? ''));
    if (!(at < session.lastReportAt)) session.lastReportAt = at;
    if (session.endedAt) {
      if (session.source === 'unassigned') session.endedAt = new Date().toISOString();
      this._persist(this._serialize(session));
    } else this._noteOpen();
    return { sessionId: session.id, duplicate: false, isNew };
  }

  // ── Internal: Haiku pipeline ─────────────────────────────────────────────

  async _flushSummary(session) {
    if (session.batch.length === 0) return;

    const batch = session.batch.splice(0);

    try {
      const prompt = buildSummaryPrompt(batch, this._projectRoot);
      const result = await summarize(prompt, { projectRoot: this._projectRoot });
      if (result) {
        this._distributeSummary(session, result, batch);
        for (const fn of this._summaryListeners) {
          try { fn(result, batch, session.id); } catch { /* listener errors don't propagate */ }
        }
      }
    } catch (err) {
      console.error('[session] Haiku summary failed, raw data preserved:', err.message);
    } finally {
      session.flushing = null;
    }
  }

  _distributeSummary(session, result, batch) {
    const itemIds = new Set();
    for (const evt of batch) {
      for (const id of evt.itemIds) {
        itemIds.add(id);
      }
    }

    const summary = {
      ...result,
      batchSize: batch.length,
      timestamp: new Date().toISOString(),
    };

    for (const id of itemIds) {
      const acc = session.items.get(id);
      if (acc) {
        acc.summaries.push(summary);
      }
    }
    if (this._open.has(session.id)) this._noteOpen();

    console.log(`[session] Haiku summary distributed to ${itemIds.size} items: "${result.summary}"`);
  }

  // ── Internal: Utilities ──────────────────────────────────────────────────

  _truncateInput(input) {
    if (!input) return '(no input)';
    const raw = input.content
      || input.new_string
      || input.command
      || input.new_source
      || input.old_string
      || input.pattern
      || input.query
      || (typeof input === 'string' ? input : JSON.stringify(input));
    const str = typeof raw === 'string' ? raw : JSON.stringify(raw);
    return str.length > 200 ? str.slice(0, 197) + '...' : str;
  }

  async _fileTranscript(featureCode, sessionId, transcriptPath) {
    const ext = path.extname(transcriptPath) || '.transcript';
    const sessionsDir = path.join(this._featureRoot, featureCode, 'sessions');
    await mkdir(sessionsDir, { recursive: true });
    const dest = path.join(sessionsDir, `${sessionId}${ext}`);
    replaceFile(dest, await readFile(transcriptPath), { flush: true });
  }

  _serialize(session) { return serializeSession(session); }
  _persist(session)   { persistSession(session, this._sessionsFile); }
}
