/**
 * security.js — Shared guards for sensitive local endpoints.
 *
 * Usage:
 * 1) In normal dev flow, server/supervisor.js auto-generates COMPOSE_API_TOKEN.
 * 2) If running servers directly, set COMPOSE_API_TOKEN in the environment.
 * 3) Send header: x-compose-token: <COMPOSE_API_TOKEN>
 *
 * S02 (COMP-MOBILE-REMOTE): adds configureAuthStore() shim so that build-routes,
 * vision-routes, and vision-server can swap their import from requireSensitiveToken
 * to requireSensitiveOrPaired without changing call-site syntax.
 *
 * When no store is configured, requireSensitiveOrPaired behaves byte-identically
 * to requireSensitiveToken (503 when env unset, 401 on mismatch).
 */

import { bearerOf, requireSensitiveOrPaired as _makeComposite } from './auth-middleware.js';
import { isDesktopRequest, isUncheckedDesktop } from './desktop-access.js';

let _store = null;

/**
 * Configure the module-level auth store.
 * Called from server/index.js when the store is created (both modes).
 * When not called (tests, direct runs without pairing), _store stays null
 * and requireSensitiveOrPaired delegates only to the sensitive-token path.
 *
 * @param {object|null} store  Auth store from createAuthStore, or null to clear
 */
export function configureAuthStore(store) {
  _store = store;
}

// Such a request shows no key, so it would be refused in any case. It is told why, and that a second try may do.
function refuseUnchecked(res) {
  return res.status(503).json({
    error: 'This computer is busy: Compose could not check in time that this is your own browser. Nothing was changed. Try again.',
    code: 'DesktopUnchecked',
  });
}

/**
 * Accept the verified local desktop or the configured integration token.
 * Call sites that already import this continue to work unchanged.
 */
export function requireSensitiveToken(req, res, next) {
  if (isDesktopRequest(req)) return next();
  if (isUncheckedDesktop(req)) return refuseUnchecked(res);
  const expected = process.env.COMPOSE_API_TOKEN;
  if (!expected) {
    return res.status(503).json({
      error: 'Sensitive endpoint disabled: missing COMPOSE_API_TOKEN (run via supervisor or set it manually)',
    });
  }

  const provided = req.get('x-compose-token');
  if (!provided || provided !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  next();
}

/**
 * Composite guard: also accepts a valid pairing JWT.
 *
 * When _store is null (no pairing configured) the JWT branch is never reached
 * and behavior is byte-identical to requireSensitiveToken.
 *
 * Exported so build-routes.js / vision-routes.js can import it directly.
 */
export function requireSensitiveOrPaired(req, res, next) {
  if (isDesktopRequest(req)) return next();
  if (isUncheckedDesktop(req)) return refuseUnchecked(res);
  if (_store) {
    // Delegate to auth-middleware's factory with the configured store
    return _makeComposite(_store)(req, res, next);
  }
  // No store — fall back to legacy sensitive-token behavior
  return requireSensitiveToken(req, res, next);
}

/**
 * What requireSensitiveOrPaired would say to a write from whoever sent `req`, without answering it: true, false, or null
 * when the request shows no key at all. The computer's own page shows none and is recognised on writes only.
 */
export function mayWriteHere(req) {
  if (isDesktopRequest(req)) return true;
  const expected = process.env.COMPOSE_API_TOKEN, provided = req.get('x-compose-token');
  if (expected && provided === expected) return true;
  const paired = bearerOf(req);
  if (paired && _store?.verifyAccessToken(paired).ok) return true;
  return provided || paired ? false : null;
}
