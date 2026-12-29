/**
 * stratum-api.js — Express router for Stratum pipeline monitor + gate UI.
 *
 * Pure transport adapter: calls stratum-client, maps results to HTTP.
 * Zero domain logic — all gate semantics live in stratum.
 *
 * Routes:
 *   GET  /api/stratum/flows
 *   GET  /api/stratum/flows/:flowId
 *   GET  /api/stratum/gates
 *   POST /api/stratum/gates/:flowId/:stepId/approve
 *   POST /api/stratum/gates/:flowId/:stepId/reject
 *   POST /api/stratum/gates/:flowId/:stepId/revise
 *   (the three POSTs need the gate's `gateToken` in the body)
 */

import { Router } from 'express';
import * as _defaultClient from './stratum-client.js';
import { answerByRun, openByRun } from './gate-by-run.js';

/** Wrap an async route handler so rejections call next(err) instead of going unhandled. */
function ar(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/**
 * @param {object} [client] — override stratum-client (for tests only)
 */
export function createStratumRouter(client) {
  const stratum = client ?? _defaultClient;
  const router = Router();

  // -- Read routes -----------------------------------------------------------

  router.get('/flows', ar(async (_req, res) => {
    const result = await stratum.queryFlows();
    if (result?.error) return res.status(_errorStatus(result.error.code)).json(result);
    res.json(result);
  }));

  router.get('/flows/:flowId', ar(async (req, res) => {
    const result = await stratum.queryFlow(req.params.flowId);
    if (result?.error) return res.status(_errorStatus(result.error.code)).json(result);
    res.json(result);
  }));

  router.get('/gates', ar(async (req, res) => {
    const result = await stratum.queryGates();
    if (result?.error) return res.status(_errorStatus(result.error.code)).json(result);
    res.json(Array.isArray(result) ? openByRun(result, req.workspace?.root) : result);
  }));

  // -- Gate mutation routes --------------------------------------------------

  // Body: { gateToken, note?, resolvedBy? }. gateToken is the `gate_token` that GET /gates gave
  // with the gate the person looked at. It is never fetched here: a gate that has moved on since
  // must refuse the old answer.
  const answerGate = (method, action) => ar(async (req, res) => {
    const { flowId, stepId } = req.params;
    const { note, resolvedBy, gateToken } = req.body || {};
    if (typeof gateToken !== 'string' || !gateToken.trim()) {
      return res.status(400).json({ error: {
        code: 'INVALID',
        message: 'The answer does not say which open question it belongs to. Load the open questions again and answer from there.',
        detail: 'gateToken is required',
      } });
    }
    const taken = await answerByRun(flowId, stepId, action, { gateToken, note, resolvedBy });
    if (taken) return res.status(taken.ok ? 200 : 409).json(taken.ok ? taken : { conflict: true, error: { code: 'CONFLICT', message: taken.message, detail: '' } });
    const result = await stratum[method](flowId, stepId, note, resolvedBy, gateToken);
    res.status(_mutationStatus(result)).json(result);
  });

  router.post('/gates/:flowId/:stepId/approve', answerGate('gateApprove', 'approve'));

  router.post('/gates/:flowId/:stepId/reject', answerGate('gateReject', 'reject'));

  router.post('/gates/:flowId/:stepId/revise', answerGate('gateRevise', 'revise'));

  // -- Error middleware (catches ENOENT, unexpected throws, etc.) -------------
  // eslint-disable-next-line no-unused-vars
  router.use((err, _req, res, _next) => {
    console.error('[stratum-api] unhandled error:', err.message);
    res.status(503).json({ error: { code: 'UNAVAILABLE', message: err.message, detail: '' } });
  });

  return router;
}

// ---------------------------------------------------------------------------
// Status code mapping — error codes → HTTP status
// ---------------------------------------------------------------------------

function _errorStatus(code) {
  switch (code) {
    case 'NOT_FOUND':  return 404;
    case 'TIMEOUT':    return 504;
    case 'SPAWN':      return 503;
    case 'INVALID':    return 400;
    default:           return 500;
  }
}

function _mutationStatus(result) {
  if (result?.conflict)     return 409;
  if (result?.error)        return _errorStatus(result.error.code);
  if (result?.ok === true)  return 200;
  return 500;
}
