/**
 * session-store.js — Session persistence: serialize, persist, and read context.
 *
 * Extracted from SessionManager. All functions are pure/stateless helpers
 * that operate on plain session objects and the sessions.json file path.
 */

import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, setAsideDamaged } from './damaged-file.js';
import { replaceFileSync } from '../lib/fenced-file.js';

/** How many report ids are kept with a session: enough to know a report that is sent again after the end. */
const MAX_REPORT_IDS = 500;
const LOCK_TIMEOUT_MS = 2_000;

/**
 * Convert session state (with Maps/Sets) to a plain serializable object.
 * @param {object} session
 * @returns {object}
 */
export function serializeSession(session) {
  const items = {};
  for (const [id, acc] of session.items) {
    items[id] = { ...acc };
  }
  return {
    id: session.id,
    startedAt: session.startedAt,
    endedAt: session.endedAt || null,
    endReason: session.endReason || null,
    source: session.source,
    toolCount: session.toolCount,
    ...(session.reads !== undefined && { reads: session.reads, writes: session.writes }),
    items,
    blocks: session.blocks,
    commits: session.commits,
    errors: session.errors || [],
    transcriptPath: session.transcriptPath || null,
    featureCode: session.featureCode || null,
    featureItemId: session.featureItemId || null,
    phaseAtBind: session.phaseAtBind || null,
    phaseAtEnd: session.phaseAtEnd || null,
    boundAt: session.boundAt || null,
    projectId: session.projectId || null,
    project: session.project || null,
    attemptId: session.attemptId || null,
    ...(session.startedFor && { startedFor: session.startedFor }),
    ...(session.agentSessionId && { agentSessionId: session.agentSessionId }),
    ...(session.reportIds?.size && { reportIds: [...session.reportIds].slice(-MAX_REPORT_IDS) }),
  };
}

/** Files read and written, once per report. A session stored before it had its own count has only those of its items. */
export function fileCounts(stored) {
  const sum = (kind) => Object.values(stored.items ?? {}).reduce((n, item) => n + (item?.[kind] || 0), 0);
  return { reads: stored.reads ?? sum('reads'), writes: stored.writes ?? sum('writes') };
}

/** The live form of a stored session, or of a new one: the counters, and what only memory holds. */
export function reviveSession(stored) {
  return {
    toolCount: 0, commits: [], featureCode: null, featureItemId: null, phaseAtBind: null, boundAt: null,
    ...stored,
    ...fileCounts(stored),
    items: new Map(Object.entries(stored.items ?? {})), // itemId → { title, summaries[], reads, writes, firstTouched, lastTouched }
    blocks: [...(stored.blocks ?? [])],                 // closed blocks: { itemIds[], startedAt, endedAt, toolCount }
    errors: [...(stored.errors ?? [])],                 // { type, severity, tool, message, itemIds, timestamp }
    reportIds: new Set(stored.reportIds ?? []),         // reports already counted
    currentBlock: null,                                 // { itemIds: Set, startedAt, toolCount } | null
    batch: [],                                          // significant events waiting for a summary
    flushing: null,                                     // the summary being written, as a promise
    lastReportAt: null,                                 // the time of the newest report
    heardAt: Date.now(),                                // when a report last came in
  };
}

/** Why a session is tied to no work of this project, or null when it is: nothing named, or a name this project does not have. */
export const unresolvedOf = (session) => (session.featureCode ? null : session.startedFor ? 'not_in_project' : 'none_recorded');

/**
 * What the start said about a session: project, work and attempt. null = nobody recorded it (every session from before these fields).
 * Contract: contracts/session.schema.json.
 */
export const originOf = (session) => ({
  projectId: session.projectId ?? null, project: session.project ?? null,
  featureCode: session.featureCode ?? null, featureItemId: session.featureItemId ?? null,
  attemptId: session.attemptId ?? null, startedFor: session.startedFor ?? null, unresolved: unresolvedOf(session),
});

/** The stored session added last that matches, or null. */
export function findStoredSession(sessionsFile, matches) {
  try { return readSessionHistory(sessionsFile).findLast(matches) ?? null; }
  catch (err) { console.warn('[session]', err.message); return null; }
}

/**
 * Write a completed session to data/sessions.json, in the place of an earlier copy of it. The file is read under its lock and
 * replaced whole, so another server's sessions stay in it.
 * @param {object} session — serialized session data
 * @param {string} sessionsFile — absolute path to sessions.json
 */
export function persistSession(session, sessionsFile) {
  try {
    let total;
    replaceFileSync(sessionsFile, () => {
      const { value, damaged } = readJsonFile(sessionsFile, Array.isArray);
      if (damaged) setAsideDamaged(sessionsFile, damaged, 'session');
      const sessions = value ?? [];
      const earlier = sessions.findIndex((s) => s?.id === session.id);
      if (earlier === -1) sessions.push(session);
      else sessions[earlier] = session;
      total = sessions.length;
      return JSON.stringify(sessions, null, 2);
    }, { timeoutMs: LOCK_TIMEOUT_MS });
    console.log(`[session] Persisted to ${sessionsFile} (${total} total sessions)`);
  } catch (err) {
    console.error('[session] Failed to persist session:', err.message);
  }
}

/** The file beside sessions.json with the sessions that have not ended. */
const openFile = (sessionsFile) => sessionsFile.replace(/(\.json)?$/, '-open.json');

/** Write down the sessions that have not ended, so that a crash of this server loses none of their reports. */
export function writeOpenSessions(sessions, sessionsFile) {
  const file = openFile(sessionsFile);
  try {
    if (!sessions.length) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(sessions), 'utf-8');
    fs.renameSync(`${file}.tmp`, file); // a crash in the middle leaves the earlier copy whole
  } catch (err) {
    console.warn('[session] The open agent sessions are not on disk, a crash would lose them:', err.message);
  }
}

/** The sessions an earlier server left open. */
export function readOpenSessions(sessionsFile) {
  try { return readSessionHistory(openFile(sessionsFile)); }
  catch (err) { console.warn('[session] The sessions left open by the last run are not read:', err.message); return []; }
}

/**
 * Read the most recent session from sessions.json.
 * @param {string} sessionsFile — absolute path to sessions.json
 * @returns {object|null}
 */
export function readLastSession(sessionsFile) {
  try {
    const raw = fs.readFileSync(sessionsFile, 'utf-8');
    const sessions = JSON.parse(raw);
    // Reports that belong to no session are no session to go on with.
    if (Array.isArray(sessions)) return sessions.findLast((s) => s?.source !== 'unassigned') ?? null;
  } catch {
    // No sessions file yet — that's fine
  }
  return null;
}

/** A missing history is normal until the workspace persists its first session. */
export function readSessionHistory(sessionsFile) {
  try {
    const sessions = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
    if (!Array.isArray(sessions)) throw new Error('expected an array');
    return sessions;
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw new Error(`Cannot read session history at ${sessionsFile}: ${err.message}`);
  }
}

/**
 * Read sessions bound to a specific feature, sorted descending by startedAt.
 * @param {string} featureCode
 * @param {number} limit — max results to return
 * @param {string} sessionsFile — absolute path to sessions.json
 * @returns {Array<object>}
 */
export function readSessionsByFeature(featureCode, limit, sessionsFile, { strict = false } = {}) {
  try {
    return readSessionHistory(sessionsFile)
      .filter(s => featureCode === null || featureCode === undefined ? true : s.featureCode === featureCode)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, limit);
  } catch (err) {
    if (strict) throw err;
    return [];
  }
}
