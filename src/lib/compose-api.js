// import.meta.env?. — node-safe (plain `node --test` imports this module
// without Vite; same pattern as agentServer.js).
export const COMPOSE_API_TOKEN = import.meta.env?.VITE_COMPOSE_API_TOKEN || '';

let _runtimeToken = null;

export function setSensitiveToken(t) {
  _runtimeToken = t || null;
}

export function getSensitiveToken() {
  return _runtimeToken || COMPOSE_API_TOKEN || '';
}

export function withComposeToken(headers = {}) {
  const tok = getSensitiveToken();
  if (!tok) return headers;
  return { ...headers, 'x-compose-token': tok };
}

// ── Mobile pairing token storage (COMP-MOBILE-REMOTE S05) ────────────────────

export const ACCESS_KEY = 'compose:mobile:accessToken';
export const REFRESH_KEY = 'compose:mobile:refreshToken';
export const EXPIRY_KEY = 'compose:mobile:accessExpiry';

let _refreshPromise = null;
// Callback injected by wsFetch at module load — avoids a circular import
// (wsFetch imports compose-api; compose-api must NOT import wsFetch).
let _authModeCallback = null;

// True once the server refused this browser's pairing: its access was ended on the computer.
let _accessEnded = false;
export function accessEnded() { return _accessEnded; }

// True while the server shows a project this browser is not paired with. Its pairing, for another project, is kept.
let _otherProject = false;
let _unknownAt = 0;
const ASK_AGAIN_MS = 15_000; // the server takes ten questions a minute, and a new pairing needs some of them
export const OTHER_PROJECT_CHANGED = 'compose:other-project';
export const OTHER_PROJECT_REFUSAL = 'This computer now shows another project, and this device is not paired with it.';
export function otherProject() { return _otherProject; }
export function setOtherProject(value) {
  if (_otherProject === value) return;
  _otherProject = value;
  if (typeof window !== 'undefined' && typeof Event === 'function') window.dispatchEvent?.(new Event(OTHER_PROJECT_CHANGED));
}

/** A socket or stream closed by itself. wsFetch listens and asks the server whether this browser still has access. */
export const CHANNEL_CLOSED = 'compose:channel-closed';
export function announceChannelClosed() {
  if (typeof window !== 'undefined' && typeof Event === 'function') window.dispatchEvent?.(new Event(CHANNEL_CLOSED));
}

export function injectAuthModeCallback(fn) {
  _authModeCallback = fn;
}

export async function getValidAccessToken() {
  const tok = localStorage.getItem(ACCESS_KEY);
  const exp = parseInt(localStorage.getItem(EXPIRY_KEY) || '0', 10);
  if (tok && exp > Date.now() + 30_000) {
    // Keep the in-memory token in sync — on a fresh boot the stored access
    // JWT is valid but setSensitiveToken was never called this session.
    if (getSensitiveToken() !== tok) setSensitiveToken(tok);
    return tok; // 30s skew
  }
  return refreshAccessToken();
}

export async function refreshAccessToken() {
  if (_refreshPromise) return _refreshPromise;
  if (!localStorage.getItem(REFRESH_KEY)) throw new Error('NoRefreshToken');
  if (Date.now() - _unknownAt < ASK_AGAIN_MS) throw new Error('OtherProject');
  // Two tabs share one pairing, and a refresh token used twice ends it: one tab at a time where the browser can.
  const before = localStorage.getItem(ACCESS_KEY);
  const locks = typeof navigator !== 'undefined' ? navigator.locks : null;
  _refreshPromise = Promise.resolve(locks ? locks.request('compose:pairing-refresh', () => exchangeRefreshToken(before)) : exchangeRefreshToken(before))
    .finally(() => { _refreshPromise = null; });
  return _refreshPromise;
}

/** Trade the stored refresh token for new tokens. `before` is the access token this tab found too old. */
async function exchangeRefreshToken(before) {
  const stored = localStorage.getItem(ACCESS_KEY);
  if (stored && stored !== before) { setSensitiveToken(stored); return stored; } // another tab was first
  const r = await fetch('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: localStorage.getItem(REFRESH_KEY) }),
  });
  if (!r.ok) {
    // Busy or out of order says nothing about this pairing: keep it and let the next request try again.
    if (r.status === 429 || r.status >= 500) throw new Error('RefreshUnavailable');
    const { code } = await Promise.resolve(r.json?.()).catch(() => ({})) ?? {};
    if (code === 'DeviceUnknown') {
      _unknownAt = Date.now();
      setSensitiveToken(localStorage.getItem('compose:mobile:sensitiveToken') || null);
      throw new Error('OtherProject');
    }
    _accessEnded = r.status === 401;
    dropPairing();
    throw new Error('RefreshFailed');
  }
  const j = await r.json();
  localStorage.setItem(ACCESS_KEY, j.access_token);
  localStorage.setItem(REFRESH_KEY, j.refresh_token);
  localStorage.setItem(EXPIRY_KEY, String(Date.now() + j.expires_in * 1000));
  setSensitiveToken(j.access_token);
  _unknownAt = 0;
  setOtherProject(false);
  return j.access_token;
}

/**
 * Clear stored JWT state and drop to legacy mode (dual-mode contract).
 * Restore the in-memory token to what legacy mode would have: the legacy ?token= pairing value if this device ever
 * had one, else null (NOT the stale access JWT). Whether the next request then succeeds (localhost / legacy server)
 * or gate-401s (remote server, where wsFetch goes to /m/pair) is the server's call.
 */
function dropPairing() {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(EXPIRY_KEY);
  setSensitiveToken(localStorage.getItem('compose:mobile:sensitiveToken') || null);
  _authModeCallback?.('cockpit'); // legacy
  setOtherProject(false);
}
