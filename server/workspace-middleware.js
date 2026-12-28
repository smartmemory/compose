/**
 * workspace-middleware.js — Express middleware that resolves the per-request
 * workspace from the `X-Compose-Workspace-Id` header and attaches it as
 * `req.workspace = { id, root, source, configPath? }`.
 *
 * Behavior (v1):
 *   - Exempt paths (/api/workspace, /api/project/switch, /api/health) bypass
 *     resolution entirely and get `req.workspace.source = 'exempt'`.
 *   - Header present → resolved ONLY against the roots bound to this server
 *     (resolveKnownWorkspace; COMP-WORKSPACE-ID-BINDING-1). An unknown or
 *     ambiguous id is refused here, before any workspace is prepared. There is
 *     no walk up to an ancestor and no scan for descendants: an id sent over
 *     HTTP must not open a directory nobody told this server to serve.
 *   - Header absent + soft fallback enabled → fallback to getTargetRoot() with
 *     the `X-Compose-Workspace-Fallback: true` response header. Applies to
 *     ALL methods in v1 (GET and POST alike).
 *   - Resolver errors map to HTTP via mapResolverErrorToResponse:
 *       WorkspaceUnknown          → 400 { error, code, id }
 *       WorkspaceAmbiguous        → 409 { error, code, candidates }
 *       WorkspaceIdCollision      → 409 { error, code, roots }
 *       WorkspaceDiscoveryTooBroad → 400 { error, code }
 *       (anything else)           → 500 { error: '...' }
 *
 * Roadmap: COMP-WORKSPACE-HTTP T3.
 */
import { ROOT_HEADER, rootBinding } from '../lib/workspace-binding.js';
import { realpathSync } from 'node:fs';
import { getStartupRoot, getTargetRoot, prepareProject, withProjectContext } from './project-root.js';
import { deriveId } from '../lib/discover-workspaces.js';
import {
  WorkspaceUnknown,
  WorkspaceAmbiguous,
  WorkspaceIdCollision,
} from '../lib/resolve-workspace.js';

const EXEMPT_PATHS = new Set([
  '/api/workspace',
  '/api/project/switch',
  '/api/health',
]);

const STREAM_PATHS = new Set(['/api/agent/proxy/stream', '/api/design/stream']);

/** Default binding for an app with no WorkspaceRuntime: the served root, and nothing else. */
function resolveTargetRoot(id) {
  const root = getTargetRoot();
  return deriveId({ root }).id === id ? { id, root, source: 'explicit-header' } : null;
}

/** HTTP and live channels use the folder that owns the pairing, even after the desktop moves on. */
export function pairedWorkspace(pairedRoot, requested, resolveKnownWorkspace) {
  try {
    const id = requested || deriveId({ root: pairedRoot }).id;
    const workspace = resolveKnownWorkspace(id);
    if (workspace && realpathSync(workspace.root) === pairedRoot) return workspace;
  } catch { /* A missing folder or an ambiguous id is not a usable pairing. */ }
  return null;
}

function unboundWorkspace(id) {
  const err = new WorkspaceUnknown(id);
  err.message = `Workspace "${id}" is not served by this Compose server. Open it in the cockpit (POST /api/project/switch with its path) or start a server for it with COMPOSE_TARGET.`;
  return err;
}

/**
 * The project a request of this computer will use, or the error that refuses it. One answer for the middleware below and for
 * the question whether a write proof was made for this project (write-authority.js).
 */
export function requestedWorkspace(req, { resolveKnownWorkspace = resolveTargetRoot, id = req.headers['x-compose-workspace-id'] } = {}) {
  if (EXEMPT_PATHS.has(req.path)) return { id: null, root: getTargetRoot(), source: 'exempt' };
  if (!id && req.headers[ROOT_HEADER] !== undefined) throw unboundWorkspace(null);
  if (!id) return { id: null, root: getTargetRoot(), source: 'fallback' };
  const known = resolveKnownWorkspace(id);
  if (!known) throw unboundWorkspace(id);
  return known;
}

/**
 * Factory for the Express middleware.
 *
 * @param {object} [opts]
 * @param {string} [opts.pairedRoot] Physical project directory at the time the phone store was opened.
 * @param {(id: string) => {id: string, root: string, source: string}|null} [opts.resolveKnownWorkspace]
 *   — maps an id to a bound root; null when unknown, throws WorkspaceIdCollision when ambiguous.
 * @param {boolean} [opts.allowGetFallback=true] — when true, requests without
 *   the workspace header soft-fallback to the target root with a hint header.
 *   When false, missing header surfaces as a WorkspaceUnknown(null) → 400.
 */
export function createWorkspaceMiddleware({ allowGetFallback = true, resolveKnownWorkspace = resolveTargetRoot, pairedRoot = getStartupRoot() } = {}) {
  return function workspaceMiddleware(req, res, next) {
    if (!req.device && EXEMPT_PATHS.has(req.path)) {
      req.workspace = requestedWorkspace(req);
      return next();
    }

    // An event stream of a browser can send no header: it names its project in the address, as the live channels do.
    const headerId = req.headers['x-compose-workspace-id'] ??
      (STREAM_PATHS.has(req.path) ? new URLSearchParams(req.url.split('?')[1]).get('workspaceId') ?? undefined : undefined);

    try {
      const expected = req.headers[ROOT_HEADER];
      if (!headerId && expected !== undefined) throw unboundWorkspace(null);
      if (!headerId && !req.device) {
        if (allowGetFallback) {
          req.workspace = requestedWorkspace(req);
          res.setHeader('X-Compose-Workspace-Fallback', 'true');
          return next();
        }
        // Hard-fail mode: missing header is treated as an unknown id.
        throw new WorkspaceUnknown(null);
      }
      const resolved = req.device ? pairedWorkspace(pairedRoot, headerId, resolveKnownWorkspace)
        : requestedWorkspace(req, { resolveKnownWorkspace, id: headerId });
      if (req.device && (!resolved || /^\/api\/project\/switch\/?$/i.test(req.path))) {
        return res.status(403).json({ code: 'PairedProjectOnly', error: 'This browser is paired with one project. To switch projects, open Compose locally or pair this browser with the other project.' });
      }
      if (!resolved) throw unboundWorkspace(headerId);
      if (expected !== undefined) {
        if (expected !== rootBinding(resolved.root)) {
          return res.status(409).json({ code: 'WorkspaceRootMismatch', error: 'Workspace root changed' });
        }
        res.setHeader(ROOT_HEADER, expected);
      }
      req.workspace = resolved;
      // Bootstrap, project info and routes before the workspace router also use the paired folder.
      if (req.device) return withProjectContext(prepareProject(resolved.root, { create: false }), next);
      next();
    } catch (err) {
      mapResolverErrorToResponse(err, res, next);
    }
  };
}

/**
 * Translate a resolver error into a JSON HTTP response.
 *
 * @param {Error} err
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} [next] — optional; if provided,
 *   truly unknown errors are forwarded to it instead of generating a 500.
 */
export function mapResolverErrorToResponse(err, res, next) {
  if (err?.code === 'InvalidProjectConfig') {
    return res.status(503).json({ code: err.code, error: 'Compose could not read this project’s .compose/compose.json. Check the file on the computer running Compose, then try again.' });
  }
  if (err instanceof WorkspaceUnknown || err?.code === 'WorkspaceUnknown') {
    return res.status(400).json({
      error: err.message,
      code: 'WorkspaceUnknown',
      id: err.id ?? null,
    });
  }
  if (err instanceof WorkspaceAmbiguous || err?.code === 'WorkspaceAmbiguous') {
    return res.status(409).json({
      error: err.message,
      code: 'WorkspaceAmbiguous',
      candidates: err.candidates ?? [],
    });
  }
  if (err instanceof WorkspaceIdCollision || err?.code === 'WorkspaceIdCollision') {
    return res.status(409).json({
      error: err.message,
      code: 'WorkspaceIdCollision',
      roots: err.roots ?? [],
    });
  }
  if (err?.code === 'WorkspaceDiscoveryTooBroad') {
    return res.status(400).json({
      error: err.message,
      code: 'WorkspaceDiscoveryTooBroad',
    });
  }
  if (typeof next === 'function') {
    return next(err);
  }
  return res.status(500).json({
    error: err?.message || 'Internal workspace resolver error',
    code: err?.code || 'WorkspaceResolverInternalError',
  });
}

export { EXEMPT_PATHS };
