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
import { getTargetRoot } from './project-root.js';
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

/** Default binding for an app with no WorkspaceRuntime: the served root, and nothing else. */
function resolveTargetRoot(id) {
  const root = getTargetRoot();
  return deriveId({ root }).id === id ? { id, root, source: 'explicit-header' } : null;
}

function unboundWorkspace(id) {
  const err = new WorkspaceUnknown(id);
  err.message = `Workspace "${id}" is not served by this Compose server. Open it in the cockpit (POST /api/project/switch with its path) or start a server for it with COMPOSE_TARGET.`;
  return err;
}

/**
 * Factory for the Express middleware.
 *
 * @param {object} [opts]
 * @param {(id: string) => {id: string, root: string, source: string}|null} [opts.resolveKnownWorkspace]
 *   — maps an id to a bound root; null when unknown, throws WorkspaceIdCollision when ambiguous.
 * @param {boolean} [opts.allowGetFallback=true] — when true, requests without
 *   the workspace header soft-fallback to the target root with a hint header.
 *   When false, missing header surfaces as a WorkspaceUnknown(null) → 400.
 */
export function createWorkspaceMiddleware({ allowGetFallback = true, resolveKnownWorkspace = resolveTargetRoot } = {}) {
  return function workspaceMiddleware(req, res, next) {
    if (EXEMPT_PATHS.has(req.path)) {
      req.workspace = { id: null, root: getTargetRoot(), source: 'exempt' };
      return next();
    }

    const headerId = req.headers['x-compose-workspace-id'];

    try {
      const expected = req.headers[ROOT_HEADER];
      if (!headerId && expected !== undefined) throw unboundWorkspace(null);
      if (!headerId) {
        if (allowGetFallback) {
          req.workspace = { id: null, root: getTargetRoot(), source: 'fallback' };
          res.setHeader('X-Compose-Workspace-Fallback', 'true');
          return next();
        }
        // Hard-fail mode: missing header is treated as an unknown id.
        throw new WorkspaceUnknown(null);
      }
      const resolved = resolveKnownWorkspace(headerId);
      if (!resolved) throw unboundWorkspace(headerId);
      if (expected !== undefined) {
        if (expected !== rootBinding(resolved.root)) {
          return res.status(409).json({ code: 'WorkspaceRootMismatch', error: 'Workspace root changed' });
        }
        res.setHeader(ROOT_HEADER, expected);
      }
      req.workspace = resolved;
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
