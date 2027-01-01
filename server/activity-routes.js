/**
 * activity-routes.js — POST /api/agent/activity and POST /api/agent/error route handlers.
 *
 * These stay separate from vision-routes because they depend on resolveItems,
 * which lives on VisionServer. Both deps are injected.
 */

import { detectError } from './vision-utils.js';

// NOTE: Duplicated in vision-server.js and src/components/Terminal.jsx — keep in sync
const TOOL_CATEGORIES = {
  Read: 'reading', Glob: 'searching', Grep: 'searching',
  Write: 'writing', Edit: 'writing', NotebookEdit: 'writing',
  Bash: 'executing', Task: 'delegating', Skill: 'delegating',
  WebFetch: 'fetching', WebSearch: 'searching',
  TodoRead: 'reading', TodoWrite: 'writing',
};

/** Whose report it is, in the sender's words. Anything but a text that can be a name is left out. */
export const nameOf = (value) => (typeof value === 'string' && value && value.length <= 200 ? value : null);
const senderOf = ({ sessionId, agentId, attemptId, eventId, timestamp }) => ({
  sessionId: nameOf(sessionId), agentId: nameOf(agentId), attemptId: nameOf(attemptId), eventId: nameOf(eventId), timestamp,
});

/**
 * @param {object} app
 * @param {{ store, sessionManager, scheduleBroadcast, broadcastMessage, resolveItems }} deps
 */
export function attachActivityRoutes(app, { store, sessionManager, scheduleBroadcast, broadcastMessage, resolveItems }) {
  // POST /api/agent/activity — receive tool use events from hooks
  app.post('/api/agent/activity', (req, res) => {
    const { tool, input, response, timestamp } = req.body || {};
    if (!tool) return res.status(400).json({ error: 'tool is required' });

    let detail = null;
    let filePath = null;
    if (input) {
      filePath = input.file_path || null;
      detail = filePath || input.command || input.pattern || input.query || input.url || input.prompt || null;
      // A path is cut at its start, so the file is still named. Anything else is cut at its end.
      if (detail && detail.length > 120) detail = detail === filePath ? '...' + detail.slice(-117) : detail.slice(0, 117) + '...';
    }

    const items = filePath ? resolveItems(filePath) : [];
    const category = TOOL_CATEGORIES[tool] || 'thinking';
    const sender = senderOf(req.body);

    // Counted first: a report that came before changes nothing and is not shown again.
    const kept = sessionManager?.recordActivity(tool, category, filePath, input, items, sender);
    if (kept?.duplicate) return res.json({ ok: true, ...kept });

    if (kept?.isNew) scheduleBroadcast(); // a row more in the list of sessions

    // Auto-status: Write/Edit on planned items → in_progress
    if (['Write', 'Edit'].includes(tool) && filePath) {
      for (const item of items) {
        if (item.status === 'planned') {
          try {
            store.updateItem(item.id, { status: 'in_progress' });
            scheduleBroadcast();
          } catch (err) { console.warn(`[activity] ${item.id} stays planned: ${err.message}`); }
        }
      }
    }

    let error = null;
    if (response && typeof response === 'string') {
      error = detectError(tool, input, response);
    }

    if (error) {
      if (sessionManager) {
        sessionManager.recordError(tool, filePath, error.type, error.severity, error.message, items, sender);
      }
      broadcastMessage({
        type: 'agentError',
        sessionId: kept?.sessionId,
        errorType: error.type,
        severity: error.severity,
        message: error.message,
        tool,
        detail,
        items: items.map(i => ({ id: i.id, title: i.title })),
        timestamp: timestamp || new Date().toISOString(),
      });
    }

    broadcastMessage({
      type: 'agentActivity',
      sessionId: kept?.sessionId,
      tool,
      category,
      detail,
      error: error ? { type: error.type, severity: error.severity } : null,
      items: items.map(i => ({ id: i.id, title: i.title, status: i.status, phase: i.lifecycle?.currentPhase || null })),
      timestamp: timestamp || new Date().toISOString(),
    });

    res.json({ ok: true, ...kept });
  });

  // POST /api/agent/error — receive PostToolUseFailure events from hooks
  app.post('/api/agent/error', (req, res) => {
    const { tool, input, error: errorMsg } = req.body || {};
    if (!tool) return res.status(400).json({ error: 'tool is required' });

    const filePath = input?.file_path || null;
    const items = filePath ? resolveItems(filePath) : [];

    const detected = detectError(tool, input, errorMsg || '') || {
      type: 'runtime_error',
      severity: 'error',
      message: errorMsg || 'Tool use failed',
    };

    const kept = sessionManager?.recordError(tool, filePath, detected.type, detected.severity, detected.message, items, senderOf(req.body));
    if (kept?.duplicate) return res.json({ ok: true, ...kept, detected });
    if (kept?.isNew) scheduleBroadcast();

    broadcastMessage({
      type: 'agentError',
      sessionId: kept?.sessionId,
      errorType: detected.type,
      severity: detected.severity,
      message: detected.message,
      tool,
      detail: filePath || input?.command || null,
      items: items.map(i => ({ id: i.id, title: i.title })),
      timestamp: req.body.timestamp || new Date().toISOString(),
    });

    console.log(`[vision] Error detected: ${detected.type} (${detected.severity}) from ${tool}: ${detected.message.slice(0, 80)}`);
    res.json({ ok: true, ...kept, detected });
  });
}
