/**
 * session-routes.js — Session lifecycle REST routes.
 *
 * Routes:
 *   POST /api/session/start
 *   POST /api/session/end
 *   POST /api/session/bind
 *   GET  /api/session/history
 *   GET  /api/session/current
 */

import path from 'node:path';
import { originOf } from './session-store.js';
import { nameOf } from './activity-routes.js';
import { findTranscript, transcriptsRoot } from './agent-transcript.js';
import { getTargetRoot, getDataDir, resolveProjectPath } from './project-root.js';
import { sendWriteError } from './vision-store.js';
import { appendPhaseHistory } from './lifecycle-phase-history.js';
import { refusedQuery } from './known-query.js';
import { workVersion } from './work-version.js';
import { reconcile } from '../lib/checkpoint/reconciler.js';
import { checkpointConfig } from '../lib/checkpoint/checkpoint-writer.js';
import { isKnownFeature } from '../lib/known-feature.js';
import { createCheckpointStore } from '../lib/checkpoint/store/index.js';

const CODE = /^[A-Za-z0-9_-]+$/;
const HISTORY_MAX = 500;

/**
 * Attach session lifecycle routes to an Express app.
 *
 * @param {object} app — Express app
 * @param {{
 *   sessionManager: object,
 *   scheduleBroadcast: function,
 *   broadcastMessage: function,
 *   spawnJournalAgent: function,
 *   projectRoot: string,
 *   store: object
 * }} deps
 */
export function attachSessionRoutes(app, { sessionManager, scheduleBroadcast, broadcastMessage, spawnJournalAgent, projectRoot, store }) {
  /** The work of this project a code names, or null. A feature on the roadmap may have no item yet: `itemId` is null then. */
  const workOf = (code) => {
    const item = store.getItemByFeatureCode(code);
    return item || (projectRoot && isKnownFeature(projectRoot, code)) ? { itemId: item?.id ?? null, phase: item?.lifecycle?.currentPhase || null } : null;
  };

  // POST /api/session/start — hook calls this on SessionStart. `featureCode` and `attemptId` are optional: what the session was started
  // for. A code this project does not have binds nothing and is kept as `startedFor`; a session starts whatever it says.
  app.post('/api/session/start', (req, res) => {
    const { source, sessionId, featureCode, attemptId } = req.body || {};
    if (!sessionManager) return res.status(503).json({ error: 'No session manager' });
    const code = CODE.test(nameOf(featureCode) ?? '') ? featureCode : null;
    const work = code ? { featureCode: code, ...workOf(code) } : null;
    const session = sessionManager.startSession(source || 'startup', nameOf(sessionId), { attemptId: nameOf(attemptId), work });
    const context = sessionManager.getContext();

    broadcastMessage({
      type: 'sessionStart',
      sessionId: session.id,
      source: source || 'startup',
      timestamp: new Date().toISOString(),
    });
    scheduleBroadcast(); // COMP-UX-2b: refresh sessions list in visionState

    res.json({ sessionId: session.id, context });
  });

  // POST /api/session/end — hook calls this on SessionEnd. It names the session, never a file: see agent-transcript.js.
  app.post('/api/session/end', async (req, res) => {
    const { reason, sessionId } = req.body || {};
    if (!sessionManager) return res.status(503).json({ error: 'No session manager' });
    const meetsThreshold = sessionManager.meetsJournalThreshold(nameOf(sessionId));
    const transcriptPath = findTranscript(sessionManager.agentSessionToEnd(nameOf(sessionId)));
    const session = await sessionManager.endSession(reason, transcriptPath, nameOf(sessionId));
    if (!session) return res.json({ sessionId: null, persisted: false });
    const lost = [meetsThreshold && 'a journal entry', session.featureCode && 'a copy of its record in the folder of ' + session.featureCode].filter(Boolean);
    if (!transcriptPath && lost.length) {
      console.warn(`[session] WARNING no record of session ${session.agentSessionId ?? session.id} in ${transcriptsRoot()}, so it gets no ${lost.join(' and no ')}. ` +
        'If Claude keeps its records elsewhere, set CC_PROJECTS_ROOT to that folder and restart Compose.');
    }
    let journalSpawned = false;
    if (meetsThreshold && transcriptPath) {
      spawnJournalAgent(session, transcriptPath);
      journalSpawned = true;
    }

    broadcastMessage({
      type: 'sessionEnd',
      sessionId: session.id,
      reason,
      toolCount: session.toolCount,
      duration: Math.round((new Date(session.endedAt) - new Date(session.startedAt)) / 1000),
      journalSpawned,
      featureCode: session.featureCode || null,
      phaseAtEnd: session.phaseAtEnd || null,
      timestamp: new Date().toISOString(),
    });
    scheduleBroadcast(); // COMP-UX-2b: refresh sessions list in visionState

    res.json({ sessionId: session.id, persisted: true, journalSpawned });
  });

  // POST /api/session/bind — bind a session to a lifecycle feature: the one `sessionId` names, else see SessionManager.sessionToBind
  app.post('/api/session/bind', (req, res) => {
    try {
      const { featureCode, sessionId } = req.body;
      if (!featureCode) return res.status(400).json({ error: 'featureCode required' });
      if (!/^[A-Za-z0-9_-]+$/.test(featureCode)) return res.status(400).json({ error: 'Invalid featureCode' });

      const session = sessionManager.sessionToBind(featureCode, nameOf(sessionId));
      if (!session) return res.status(409).json({ error: 'No active session' });

      // If already bound, return early without validating the new feature code
      if (session.featureCode) {
        return res.json({ already_bound: true, featureCode: session.featureCode });
      }

      // Look up the vision item for this feature — reject if not found
      const work = workOf(featureCode);
      if (!work) return res.status(404).json({ error: `No lifecycle item for feature code: ${featureCode}` });
      const { itemId, phase } = work;

      const result = sessionManager.bindToFeature(featureCode, itemId, phase, session.id);

      if (!result.already_bound) {
        broadcastMessage({
          type: 'sessionBound',
          sessionId: session.id,
          featureCode,
          itemId,
          phase,
          timestamp: new Date().toISOString(),
        });
        scheduleBroadcast(); // the list of sessions says what each is for
      }

      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/session/bind/reconcile — COMP-RESUME: reconcile a build against
  // ground-truth environment state and return the resume decision. reconcile()
  // is deterministic and computes lifecycleMutations; THIS ROUTE persists them
  // (store.updateLifecycle) and broadcasts — the persistence boundary (Codex #2).
  app.post('/api/session/bind/reconcile', (req, res) => {
    try {
      const { featureCode } = req.body || {};
      if (!featureCode) return res.status(400).json({ error: 'featureCode required' });
      if (!/^[A-Za-z0-9_-]+$/.test(featureCode)) return res.status(400).json({ error: 'Invalid featureCode' });

      const item = store.getItemByFeatureCode(featureCode);
      if (!item) return res.status(404).json({ error: `No lifecycle item for feature code: ${featureCode}` });

      const targetRoot = getTargetRoot();
      const dataDir = getDataDir();
      const cfg = checkpointConfig(targetRoot);
      const cpStore = createCheckpointStore(cfg.backend, { dataDir });

      const result = reconcile({
        featureCode,
        item,
        cwd: targetRoot,
        featureDir: path.join(resolveProjectPath('features'), featureCode),
        composeDir: path.join(targetRoot, '.compose'),
        dataDir,
        store: cpStore,
        confidenceThreshold: cfg.confidenceThreshold,
      });

      // Apply the mutations reconcile computed (it does not persist itself).
      // v1 reconcile only emits 'phaseHistory.append'; other mutation types
      // (e.g. a future 'currentPhase.set' derived from active-build.json) would
      // be added here together with the reconciler that emits them.
      let mutated = false;
      for (const m of result.lifecycleMutations ?? []) {
        if (m.type === 'phaseHistory.append' && m.entry) {
          appendPhaseHistory(item, { ...m.entry, version: workVersion(targetRoot, featureCode) });
          mutated = true;
        }
      }
      if (mutated) {
        store.updateLifecycle(item.id, item.lifecycle);
        broadcastMessage({
          type: 'lifecycleReconciled',
          itemId: item.id,
          featureCode,
          action: result.action,
          drift: result.drift,
          timestamp: new Date().toISOString(),
        });
        scheduleBroadcast();
      }

      res.json(result);
    } catch (err) {
      sendWriteError(res, err, 500);
    }
  });

  // GET /api/session/history — sessions bound to a feature; without a code every session of this project, open and ended, those tied
  // to no work included (`unresolved` says why). The list of all leaves out where the transcripts lie.
  app.get('/api/session/history', (req, res) => {
    if (refusedQuery(req, res, ['featureCode', 'limit'], 'The list of sessions')) return;
    try {
      const { featureCode, limit } = req.query;
      if (featureCode !== undefined && typeof featureCode !== 'string') return res.status(400).json({ error: 'featureCode must be one code' });
      const max = Math.min(Math.max(parseInt(limit) || 10, 1), HISTORY_MAX);
      const sessions = featureCode
        ? sessionManager.endedSessionsOf(featureCode, max)
        : sessionManager.allSessions(max).map(({ transcriptPath: _, ...s }) => s);
      res.json({ sessions: sessions.map((s) => ({ ...s, ...originOf(s) })) });
    } catch (err) {
      console.warn('[session] history unreadable:', err.message);
      res.status(500).json({ error: 'the saved sessions of this project cannot be read, the file is damaged or closed to Compose' });
    }
  });

  // GET /api/session/current — the session that runs, or null. With a featureCode the one that runs for that feature, with its
  // lifecycle; `lastSession` is the feature's last ended one, to go on from.
  app.get('/api/session/current', (_req, res) => {
    const { featureCode } = _req.query;

    if (featureCode && !sessionManager) {
      return res.status(503).json({ error: 'Missing session manager' });
    }
    const s = featureCode ? sessionManager.currentSessionFor(featureCode) : sessionManager?.currentSession;
    if (!s) {
      if (featureCode) return sendFeatureContext(res, featureCode, null);
      return res.json({ session: null });
    }

    const items = {};
    const allSummaries = [];
    for (const [id, acc] of s.items) {
      items[id] = { title: acc.title, reads: acc.reads, writes: acc.writes, summaries: acc.summaries };
      for (const summary of (acc.summaries || [])) {
        if (!summary) continue;
        allSummaries.push(typeof summary === 'string' ? { summary } : summary);
      }
    }
    const sessionData = {
      id: s.id, startedAt: s.startedAt, source: s.source, toolCount: s.toolCount,
      blockCount: s.blocks.length, errorCount: (s.errors || []).length, items,
      summaries: allSummaries,
      ...originOf(s),
      phaseAtBind: s.phaseAtBind || null,
      boundAt: s.boundAt || null,
    };

    if (featureCode) return sendFeatureContext(res, featureCode, sessionData);
    res.json({ session: sessionData });
  });

  function sendFeatureContext(res, featureCode, sessionData) {
    const item = store.getItemByFeatureCode(featureCode);
    let recentSessions;
    try {
      recentSessions = sessionManager.endedSessionsOf(featureCode, 3);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
    const recentSummaries = recentSessions
      .flatMap(rs => Object.values(rs.items || {}).flatMap(i => i.summaries || []))
      .slice(0, 10);
    return res.json({
      session: sessionData,
      lastSession: recentSessions[0] ? { ...recentSessions[0], ...originOf(recentSessions[0]) } : null,
      lifecycle: item?.lifecycle ? {
        currentPhase: item.lifecycle.currentPhase,
        phaseHistory: (item.lifecycle.phaseHistory || []).map(h => ({
          phase: h.phase, enteredAt: h.enteredAt, exitedAt: h.exitedAt, origin: h.origin, version: h.version,
        })),
        artifacts: item.lifecycle.artifacts || {},
        pendingGate: item.lifecycle.pendingGate || null,
      } : null,
      recentSummaries,
    });
  }
}
