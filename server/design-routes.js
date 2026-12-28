/**
 * design-routes.js — Design conversation REST + SSE routes.
 *
 * Routes:
 *   POST /api/design/start
 *   POST /api/design/message
 *   GET  /api/design/session
 *   GET  /api/design/earlier
 *   POST /api/design/complete
 *   POST /api/design/review
 *   POST /api/design/revise
 *   GET  /api/design/stream
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseDecisionBlocks } from '../lib/decision-blocks.js';
import { KNOWN_VERSIONS } from '../lib/build-stream-schema.js';
import { trackProjectWork } from './project-root.js';
import { relForDisplay } from '../lib/project-paths.js';
import { isKnownFeature } from '../lib/known-feature.js';
import { enrolledFeatures } from '../lib/roadmap-reader/enrolled-feature.js';
import { getStratum as _getStratum, closeStratum } from './stratum-connection.js';
import { featureDesignPath, savedDesignPath, writeDesignDoc } from './design-doc.js';
import { isComposeGateExpired } from '../lib/owner-gates.js';
import { resolveGateTimeoutMs } from '../lib/gate-timeout.js';
import { beginAgentRun, beginDesignLog, broadcastDesignEvent, designListeners, openDesignStream, sessionKey, streamState } from './design-stream.js';
import { chosen, conversationText } from './design-choice.js';
import { agentAuthor, messageMarks, personAuthor, seenOf, staleCompletion, staleDesign, startMarks } from './design-marks.js';

// Test-only export: exercise the root-keyed connect/cache without a live server.
export { _getStratum as _getDesignStratumForTest };

/** Tear down an evicted workspace's connection, or all connections at shutdown. */
export const closeDesignStratum = closeStratum;

export { broadcastDesignEvent, designListeners, sessionKey };

/** Saved designs that cannot be read or written are a fault on this side, everything else is a wrong request. */
const statusOf = (err) => ({ DESIGNS_UNREADABLE: 503, DESIGNS_NOT_SAVED: 500, DESIGN_CHANGED: 409, DESIGN_ACTIVE: 409 })[err.code] ?? 400;
const errorBody = (err) => ({ error: err.message, ...(['DESIGN_CHANGED', 'DESIGN_ACTIVE'].includes(err.code) && { code: err.code }) });

/** Refuses a request made on another version of the design than the stored one, before anything is written. */
function refuseStale(res, session, body) {
  const error = staleDesign(session, body);
  if (error) res.status(409).json({ error, code: 'DESIGN_CHANGED' });
  return Boolean(error);
}

/** In-flight guard — prevents overlapping agent runs for the same session. */
const _inFlight = new Set();

export function hasDesignWork(projectRoot) {
  const prefix = `${projectRoot}:`;
  return [..._inFlight].some(key => key.startsWith(prefix))
    || [...designListeners].some(([key, clients]) => key.startsWith(prefix) && clients.size > 0);
}

/**
 * Dispatch the LLM agent after a human message. Fire-and-forget.
 *
 * Creates a fresh connector per dispatch so concurrent sessions
 * (product + feature) don't block each other.
 *
 * @param {import('./design-session.js').DesignSessionManager} sessionManager
 * @param {string} projectRoot — cwd for the new connector
 * @param {string} scope
 * @param {string|null} featureCode
 */
async function dispatchDesignAgent(sessionManager, projectRoot, scope, featureCode) {
  const key = sessionKey(scope, featureCode, projectRoot);
  if (_inFlight.has(key)) return; // already running
  // Tests assert on the HTTP response only — skip the LLM round-trip to avoid
  // keeping a Stratum subprocess alive past the test lifetime.
  if (process.env.NODE_ENV === 'test' || process.env.COMPOSE_DESIGN_DISPATCH === '0') return;
  _inFlight.add(key);
  // Snapshot message count so we can detect new messages arriving during the run
  let promptMessageCount = 0;
  let askedDesign = null;
  let run = null;
  try {
    const session = sessionManager.getSession(scope, featureCode);
    if (!session) return;

    promptMessageCount = session.messages.length;
    // The answer is about the design the agent is asked with, also when a decision is made meanwhile.
    const marks = messageMarks(projectRoot, session, agentAuthor());
    askedDesign = session.id;
    run = beginAgentRun(key, marks);

    // Build formatted conversation history
    const formattedMessages = conversationText(session.messages);

    const systemPrompt = `You are a product design partner. Your job is to help the human design a product or feature through an interactive conversation.

Rules:
1. Ask ONE question at a time. Never dump multiple questions.
2. When presenting options, use a \`\`\`decision fenced block with this JSON format:
   {"question": "...", "options": [{"id": "A", "title": "...", "bullets": ["...", "..."]}, ...], "recommendation": {"id": "A", "rationale": "..."}}
3. Always include a recommendation after presenting options.
4. Track the decisions made so far (provided in context) and build on them.
5. When you have enough context (typically 5-10 decisions), offer to complete the design document.
6. Research the codebase when relevant — announce what you're looking at.

Decisions made so far:
${JSON.stringify(session.decisions, null, 2)}

Conversation history:
${formattedMessages}`;

    let fullContent = '';
    let toolUseCounter = 0;

    const stratum = await _getStratum(projectRoot);
    const correlationId = randomUUID();
    const subStepId = '_agent_run';

    const unsub = stratum.onEvent(correlationId, subStepId, (env) => {
      // Accept all KNOWN_VERSIONS (producer emits 0.2.6); pinning '0.2.5' dropped
      // the current producer's events. Client already validated before dispatch.
      if (!env || !KNOWN_VERSIONS.has(env.schema_version)) return;
      const m = env.metadata ?? {};
      switch (env.kind) {
        case 'agent_relay':
          if (m.role === 'assistant' && typeof m.text === 'string' && m.text.length > 0) {
            fullContent += m.text;
            run.send('text', { content: m.text, ...marks });
          }
          break;
        case 'tool_use_summary': {
          const toolUseId = `tu-${++toolUseCounter}`;
          if (m.tool) {
            run.send('research', {
              id: toolUseId,
              tool: m.tool,
              input: m.input ?? {},
              timestamp: new Date().toISOString(),
            });
          }
          if (m.summary) {
            run.send('research_result', {
              id: toolUseId,
              tool: m.tool ?? null,
              summary: String(m.summary).slice(0, 200),
              timestamp: new Date().toISOString(),
            });
          }
          break;
        }
        default:
          break;
      }
    });

    let runResult;
    try {
      runResult = await stratum.agentRun('claude', systemPrompt, {
        cwd: projectRoot,
        correlationId,
        cancellationId: randomUUID(),
      });
    } finally {
      unsub();
    }
    // Fall back to result.text if no agent_relay events arrived (older producers).
    if (!fullContent && runResult?.text) {
      fullContent = runResult.text;
      run.send('text', { content: fullContent, ...marks });
    }

    if (fullContent && !run.current()) {
      console.warn('[design] An answer came in after a new design was started. It belongs to the design before it and was not kept.');
    }
    // Parse for decision blocks and broadcast them
    if (fullContent && run.current()) {
      const { parts } = parseDecisionBlocks(fullContent);
      for (const part of parts) {
        if (part.type === 'decision') {
          run.send('decision', part.content);
        }
      }

      // Append assistant message to session
      sessionManager.appendMessage(scope, featureCode, {
        role: 'assistant',
        type: 'text',
        content: fullContent,
        timestamp: new Date().toISOString(),
        ...marks,
      }, { designId: askedDesign });
    }

    run.send('done', {});
  } catch (err) {
    if (run) run.send('error', { message: err.message || String(err) });
    else broadcastDesignEvent(key, 'error', { message: err.message || String(err) });
  } finally {
    run?.end();
    _inFlight.delete(key);
    // Check for human messages that arrived during the run (after our prompt snapshot)
    let updated = null;
    try {
      updated = sessionManager.getSession(scope, featureCode);
    } catch (err) {
      broadcastDesignEvent(key, 'error', { message: err.message });
    }
    if (updated) {
      const newMessages = updated.messages.slice(updated.id === askedDesign ? promptMessageCount : 0);
      const hasNewHumanMessage = newMessages.some(m => m.role === 'human');
      if (hasNewHumanMessage) {
        // Re-dispatch to answer the queued message(s)
        dispatchDesignAgent(sessionManager, projectRoot, scope, featureCode);
      }
    }
  }
}

/**
 * Attach design conversation routes to an Express app.
 *
 * Accepts getter functions so that deps resolve dynamically per-request,
 * surviving project switches via /api/project/switch.
 *
 * @param {object} app — Express app
 * @param {{ getSessionManager: () => import('./design-session.js').DesignSessionManager, getProjectRoot: () => string }} deps
 */
export function attachDesignRoutes(app, { getSessionManager, getProjectRoot, requestDesignReview }) {
  // A design is only started for a feature that exists. A code in a wrong form is refused by the start itself.
  app.post('/api/design/start', (req, res, next) => {
    const { scope, featureCode } = req.body || {};
    if (scope !== 'feature' || !/^[A-Za-z0-9][\w-]*$/.test(featureCode ?? '')) return next();
    const projects = enrolledFeatures(getProjectRoot()).shared.get(featureCode);
    if (projects) {
      return res.status(409).json({
        error: `${featureCode} is in more than one project: ${projects.join(', ')}. Open the project you mean and start the design there.`,
      });
    }
    if (isKnownFeature(getProjectRoot(), featureCode)) return next();
    return res.status(404).json({
      error: `${featureCode} is not a feature of this project. Check the code, or add it to the roadmap first.`,
    });
  });

  // POST /api/design/start
  app.post('/api/design/start', (req, res) => {
    const { scope, featureCode } = req.body || {};
    if (!scope || !['product', 'feature'].includes(scope)) {
      return res.status(400).json({ error: 'scope must be "product" or "feature"' });
    }
    if (scope === 'feature' && !featureCode) {
      return res.status(400).json({ error: 'featureCode required for feature scope' });
    }
    try {
      const sessionManager = getSessionManager();
      const projectRoot = getProjectRoot();
      sessionManager.getSession(scope, featureCode); // refuses a code in a wrong form before anything is read for it
      const session = sessionManager.startSession(scope, featureCode, startMarks(projectRoot, featureCode));
      const key = sessionKey(scope, featureCode, projectRoot);
      beginDesignLog(key);
      res.json({ session, stream: streamState(key) });
    } catch (err) {
      res.status(statusOf(err)).json(errorBody(err));
    }
  });

  // POST /api/design/message
  app.post('/api/design/message', (req, res) => {
    const { scope, featureCode, type, content, cardId, comment, messageIndex, questionIndex } = req.body || {};
    if (!scope || !['product', 'feature'].includes(scope)) {
      return res.status(400).json({ error: 'scope must be "product" or "feature"' });
    }
    if (!type || !['text', 'card_select'].includes(type)) {
      return res.status(400).json({ error: 'type must be "text" or "card_select"' });
    }
    try {
      const sessionManager = getSessionManager();
      const projectRoot = getProjectRoot();
      const existingSession = sessionManager.getSession(scope, featureCode);
      if (!existingSession) {
        return res.status(404).json({ error: 'No session found' });
      }
      if (existingSession.status === 'complete') {
        return res.status(409).json({ error: 'Session is complete. Start a new session to continue.' });
      }
      if (refuseStale(res, existingSession, req.body)) return;
      const marks = messageMarks(projectRoot, existingSession, personAuthor(req.body.author, req));
      const key = sessionKey(scope, featureCode, projectRoot);
      const timestamp = new Date().toISOString();
      const seen = seenOf(existingSession);
      let session;
      if (type === 'text') {
        session = sessionManager.appendMessage(scope, featureCode, {
          role: 'human',
          type: 'text',
          content,
          timestamp,
          ...marks,
        }, seen);
      } else {
        // card_select: the decision keeps the question and the whole card of the message that asked
        const { question, card, answered, several } = chosen(existingSession.messages, { cardId, messageIndex, questionIndex });
        session = sessionManager.recordDecision(scope, featureCode, question, card, comment, answered, {
          message: { role: 'human', type: 'card_select', content: { cardId, comment, ...(several && { question }) }, timestamp, ...marks },
          seen,
        });
      }
      broadcastDesignEvent(key, 'ack', { messageCount: session.messages.length, message: session.messages.at(-1), decisions: session.decisions });
      res.json({ session });

      // Fire-and-forget LLM dispatch (don't block the HTTP response)
      if (projectRoot) {
        dispatchDesignAgent(sessionManager, projectRoot, scope, featureCode);
      }
    } catch (err) {
      if (err.message.includes('No session found')) {
        return res.status(404).json({ error: err.message });
      }
      res.status(statusOf(err)).json(errorBody(err));
    }
  });

  // GET /api/design/session
  app.get('/api/design/session', (req, res) => {
    const { scope, featureCode } = req.query;
    try {
      const sessionManager = getSessionManager();
      const session = sessionManager.getSession(scope || 'product', featureCode);
      res.json({ session, stream: streamState(sessionKey(scope, featureCode, getProjectRoot())) });
    } catch (err) {
      res.status(statusOf(err)).json(errorBody(err));
    }
  });

  // GET /api/design/earlier — the completed designs a newer one took the place of
  app.get('/api/design/earlier', (req, res) => {
    try {
      res.json({ designs: getSessionManager().getEarlierDesigns() });
    } catch (err) {
      res.status(statusOf(err)).json(errorBody(err));
    }
  });

  // POST /api/design/complete — generate design doc and mark session complete
  app.post('/api/design/complete', (req, res) => trackProjectWork(async () => {
    const { scope, featureCode, draftDoc } = req.body || {};
    try {
      const sessionManager = getSessionManager();
      const projectRoot = getProjectRoot();
      const key = sessionKey(scope, featureCode, projectRoot);
      const session = sessionManager.getSession(scope, featureCode);
      if (!session) {
        return res.status(404).json({ error: `No session found for ${scope}${featureCode ? `:${featureCode}` : ''}` });
      }

      if (refuseStale(res, session, req.body)) return;
      const twice = staleCompletion(session, session);
      if (twice) return res.status(409).json({ error: twice, code: 'DESIGN_CHANGED' });

      const { about } = messageMarks(projectRoot, session, null); // the version the document is made from

      // No projectRoot, or test/dispatch-disabled mode → mark complete and skip doc generation.
      const dispatchDisabled =
        process.env.NODE_ENV === 'test' || process.env.COMPOSE_DESIGN_DISPATCH === '0';
      if (!projectRoot || dispatchDisabled) {
        const completedSession = sessionManager.completeSession(scope, featureCode, draftDoc, null, { asked: session, about });
        broadcastDesignEvent(key, 'complete', { designDocPath: null });
        res.json({ session: completedSession });
        return;
      }

      // Build the design doc generation prompt
      const activeDecisions = session.decisions.filter(d => !d.superseded);
      const formattedMessages = conversationText(session.messages);

      const decisionsJson = JSON.stringify(activeDecisions, null, 2);
      const docPrompt = draftDoc
        ? `Polish and finalize this draft design document. Improve structure, add transitions, ensure completeness.

Draft:
${draftDoc}

Decisions:
${decisionsJson}

Conversation:
${formattedMessages}

Output ONLY the Markdown content, no code fences.`
        : `Based on the following design conversation, write a comprehensive design document.

Decisions made:
${decisionsJson}

Conversation history:
${formattedMessages}

Write the design document in Markdown format. Include:
- Problem statement (from early conversation)
- Key decisions with rationale
- Architecture approach
- Open questions (if any remain)
- Recommended next steps

Output ONLY the Markdown content, no code fences.`;

      // Generate the design doc via the persistent Stratum TS client.
      // No streaming needed for the one-shot doc generation.
      let docContent = '';
      try {
        const stratum = await _getStratum(projectRoot);
        const result = await stratum.runAgentText('claude', docPrompt, { cwd: projectRoot, cancellationId: randomUUID() });
        docContent = result || '';
      } catch (err) {
        // If generation fails, don't complete — let user retry
        console.error('[design] Doc generation failed:', err.message);
        res.status(500).json({ error: `Doc generation failed: ${err.message}` });
        return;
      }

      // Determine the output path. Resolve the absolute write target first
      // (features may be relocated outside the root — COMP-PATHS-EXTERNAL),
      // then derive the display-relative string from it.
      let absPath, designDocPath;
      if (scope === 'feature' && featureCode) {
        absPath = featureDesignPath(projectRoot, featureCode);
        designDocPath = relForDisplay(projectRoot, absPath);
      } else {
        designDocPath = path.join('docs', 'design.md');
        absPath = path.join(projectRoot, designDocPath);
      }

      // Guard: never overwrite an existing doc with empty content
      if (!docContent.trim()) {
        console.error('[design] Generated doc is empty — refusing to overwrite');
        res.status(500).json({ error: 'Doc generation produced empty content' });
        return;
      }

      // Complete only the design this was asked for, as it was then, and only after its document is written
      const completedSession = sessionManager.completeSession(scope, featureCode, docContent, designDocPath, {
        asked: session, about, write: (text) => writeDesignDoc(absPath, text),
      });

      broadcastDesignEvent(key, 'complete', { designDocPath });

      if (scope === 'feature' && featureCode) {
        try {
          requestDesignReview(completedSession);
        } catch (err) {
          console.warn('[design] Gate creation failed:', err.message);
          return res.json({ session: completedSession, designDocPath,
            error: 'The document was saved, but no new review was opened. Check the feature and request a review before advancing.' });
        }
      }
      res.json({ session: completedSession, designDocPath });
    } catch (err) {
      if (err.message.includes('No session found')) {
        return res.status(404).json({ error: err.message });
      }
      res.status(statusOf(err)).json(errorBody(err));
    }
  }));

  // Reopen only the handoff. A repeated request reuses the decision for that design.
  app.post('/api/design/review', (req, res) => {
    const { scope, featureCode, designId } = req.body || {};
    if (scope !== 'feature' || !featureCode || typeof designId !== 'string' || !designId.trim()) {
      return res.status(400).json({ error: 'Choose a saved feature design to request a review.' });
    }
    try {
      const session = getSessionManager().getSession(scope, featureCode, { requireCurrent: true });
      if (!session) return res.status(404).json({ error: 'This design is no longer available.' });
      if (refuseStale(res, session, req.body)) return;
      const documentFile = savedDesignPath(getProjectRoot(), session);
      if (!documentFile) {
        return res.status(409).json({ error: 'The saved document has changed or cannot be read. Check the file before requesting a review.' });
      }
      const gate = requestDesignReview({ ...session, documentFile }, {
        renewExpired: true, inferredPath: session.documentFile === undefined,
      });
      const status = isComposeGateExpired(gate, Date.now(), resolveGateTimeoutMs()) ? 'expired' : gate.status;
      return res.json({ gateId: gate.id, status, outcome: gate.outcome });
    } catch (err) {
      if (err.code === 'DESIGNS_UNREADABLE') return res.status(statusOf(err)).json(errorBody(err));
      return res.status(503).json({ error: 'Could not open the review. Your document is saved. Check the tracker and try again.' });
    }
  });

  // POST /api/design/revise — mark a decision as superseded and re-ask
  app.post('/api/design/revise', (req, res) => {
    const { scope, featureCode, decisionIndex } = req.body || {};
    if (!scope || !['product', 'feature'].includes(scope)) {
      return res.status(400).json({ error: 'scope must be "product" or "feature"' });
    }
    if (typeof decisionIndex !== 'number' || decisionIndex < 0) {
      return res.status(400).json({ error: 'decisionIndex must be a non-negative number' });
    }
    try {
      const sessionManager = getSessionManager();
      const existingSession = sessionManager.getSession(scope, featureCode);
      if (!existingSession) {
        return res.status(404).json({ error: 'No session found' });
      }
      if (existingSession.status === 'complete') {
        return res.status(409).json({ error: 'Cannot revise a completed session' });
      }
      if (refuseStale(res, existingSession, req.body)) return;
      const projectRoot = getProjectRoot();
      const key = sessionKey(scope, featureCode, projectRoot);
      const marks = messageMarks(projectRoot, existingSession, personAuthor(req.body.author, req));
      const decision = existingSession.decisions[decisionIndex];
      // The change and the message that asks again are one save
      const reaskContent = `I want to revise my decision on "${decision?.question || 'this question'}". I previously chose "${decision?.selectedOption?.title || decision?.selectedOption?.id || 'an option'}". Let me reconsider.`;
      sessionManager.reviseDecision(scope, featureCode, decisionIndex, {
        message: { role: 'human', type: 'text', content: reaskContent, timestamp: new Date().toISOString(), ...marks },
        seen: seenOf(existingSession),
      });
      broadcastDesignEvent(key, 'revision', { decisionIndex });
      // Dispatch agent to re-ask the question
      if (projectRoot) {
        dispatchDesignAgent(sessionManager, projectRoot, scope, featureCode);
      }
      res.json({ session: sessionManager.getSession(scope, featureCode) });
    } catch (err) {
      if (err.message.includes('No session found')) {
        return res.status(404).json({ error: err.message });
      }
      res.status(statusOf(err)).json(errorBody(err));
    }
  });

  // GET /api/design/stream — numbered SSE events of one design. `Last-Event-ID` or `after` names the last one the reader has.
  app.get('/api/design/stream', (req, res) => {
    const { scope, featureCode } = req.query;
    const key = sessionKey(scope, featureCode, getProjectRoot());

    openDesignStream(req, res, key, req.get('Last-Event-ID') || req.query.after);
  });
}
