/**
 * wsFetch.js — workspace-aware, auth-aware fetch wrapper.
 *
 * COMP-WORKSPACE-HTTP T1:
 *   Wraps the global fetch() and injects the X-Compose-Workspace-Id header
 *   from a module-local id. Accepts both relative (/api/foo) and absolute
 *   (http://localhost:4001/api/foo) URLs — the URL is passed through to
 *   fetch unchanged; only the headers are augmented.
 *
 * The workspace id is set once at app boot by the WorkspaceProvider, after
 * it fetches GET /api/workspace.
 *
 * COMP-MOBILE-REMOTE S05:
 *   Central auth abstraction. A module-level mode ('cockpit' | 'mobile-paired')
 *   decides credential transport:
 *     - cockpit (default): attach x-compose-token whenever a sensitive token is
 *       set (inert on localhost where no token exists).
 *     - mobile-paired: refresh the access JWT before the request and attach it
 *       as Authorization: Bearer.
 *   The 401 ladder is keyed on the remote gate's distinctive body codes
 *   (TokenExpired/TokenInvalid), NOT on the mode — the mode may have just been
 *   dropped to legacy by a failed refresh, but a gate 401 still means this
 *   server demands pairing. Localhost (gate unmounted) and plain
 *   requireSensitiveToken 401s carry no `code`, so legacy mode on a non-remote
 *   server can never hit that branch.
 */

import { getPageProject, setPageProject } from './pageProject.js';
import {
  accessEnded,
  CHANNEL_CLOSED,
  OTHER_PROJECT_REFUSAL,
  otherProject,
  setOtherProject,
  EXPIRY_KEY,
  REFRESH_KEY,
  getValidAccessToken,
  getSensitiveToken,
  refreshAccessToken,
  injectAuthModeCallback,
} from './compose-api.js';

let _mode = 'cockpit'; // 'cockpit' | 'mobile-paired'

// Register our mode setter with compose-api so refreshAccessToken's failure
// path can drop us to legacy mode without a circular import.
injectAuthModeCallback((mode) => { _mode = mode; });

export function setWorkspaceId(id) {
  setPageProject(id ?? null);
}

export function getWorkspaceId() {
  return getPageProject();
}

export function setAuthMode(mode) {
  _mode = mode;
}

export function getAuthMode() {
  return _mode;
}

/**
 * COMP-OVERVIEW-4: the desktop shell's sign-in. A packaged install bakes no token into its bundle, so the desktop
 * reuses the device pairing the browser already holds (the same stored refresh token MobileApp's boot reads; pairing
 * is `compose remote pair` and /m/pair). No new credential store; nothing is read from or written to the URL.
 * @returns {boolean} true when a stored pairing put this tab in paired mode
 */
export function adoptStoredPairing() {
  try {
    if (localStorage.getItem(REFRESH_KEY)) { _mode = 'mobile-paired'; return true; }
  } catch { /* no localStorage: stay in cockpit mode */ }
  return false;
}

/**
 * Where the pairing page sends this tab back to: a same-origin path only (no scheme, no `//host`, no backslash).
 * @param {string} path location.pathname + search + hash
 * @returns {string} the /m/pair link carrying `next`
 */
export function pairLinkBackTo(path) {
  return '/m/pair?next=' + encodeURIComponent(safeNextPath(path) ?? '/');
}

/** A same-origin absolute path, or null. */
export function safeNextPath(p) {
  if (typeof p !== 'string' || !p.startsWith('/') || p.startsWith('//') || p.includes('\\') || /[\u0000-\u001f]/.test(p)) return null;
  if (p.startsWith('/m/pair')) return null;
  return p;
}

// Paired in another tab of this browser: this page goes on with that pairing, and keeps what is typed on it. The expiry is
// written last. A page the server signed in itself has no use for it.
if (typeof window !== 'undefined') window.addEventListener?.('storage', (event) => {
  if (event.key === EXPIRY_KEY && event.newValue && desktop === false) adoptStoredPairing();
});

// This marker is not a credential. The server independently verifies the
// page origin and browser process on every connection, including after reload.
let desktop = false; // null while the server could not say in time: neither the person's own browser nor a stranger's
const desktopWatchers = new Set();
export function localDesktop() { return desktop; }
export function watchDesktop(fn) { desktopWatchers.add(fn); return () => desktopWatchers.delete(fn); }
function setDesktop(next) {
  desktop = next;
  if (desktop === false) adoptStoredPairing();
  for (const fn of desktopWatchers) fn();
}

/** true, false, or null when no answer came in time. */
async function askDesktop() {
  try {
    const response = await fetch('/api/desktop/access', {
      method: 'POST', headers: { 'X-Compose-Desktop': '1' }, cache: 'no-store',
      mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return false;
    const { local, unchecked } = await response.json();
    return local === true ? true : unchecked === true ? null : false;
  } catch (error) {
    if (error?.name === 'TimeoutError') return null;
    console.warn('[compose] WARNING automatic desktop sign-in unavailable. Checking device pairing.');
    return false;
  }
}

async function askDesktopAgain() {
  while (desktop === null) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    setDesktop(await askDesktop());
  }
}

export async function startDesktop() {
  if (getSensitiveToken()) { adoptStoredPairing(); return; }
  if (window.top === window && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) {
    setDesktop(await askDesktop());
    askDesktopAgain();
    return;
  }
  adoptStoredPairing();
}

/** A write whose project the page left before the answer came. `accepted`: that project took it. */
export class ProjectLeft extends Error {
  constructor(accepted) {
    super(accepted ? 'This was done in the project you left. Look there for the result.'
      : 'The project you left did not take this change. It was not made.');
    this.name = 'ProjectLeft';
    this.accepted = accepted;
  }
}

/**
 * One request of this page. An answer of the project the page showed when it asked stays an answer about that project:
 * if the person has gone to another one meanwhile, a read is asked again there and a write ends as ProjectLeft. A caller
 * that names its project itself (X-Compose-Workspace-Id) gets the answer of that one, and writes only while it is open.
 */
export async function wsFetch(url, opts = {}) {
  const named = opts.headers?.['X-Compose-Workspace-Id'] ?? null;
  const reads = ['GET', 'HEAD'].includes((opts.method || 'GET').toUpperCase());
  const left = (project) => project !== null && getPageProject() !== null && getPageProject() !== project;
  if (named && !reads && left(named)) throw Object.assign(new Error('This page now shows another project. Nothing was sent.'), { notSubmitted: true });
  for (;;) {
    const asked = named ?? getPageProject();
    const r = await send(url, opts, asked);
    if (named || asked === null || url === '/api/project/switch') return r;
    // The text of a long answer comes after its head: the project may change in between.
    if (/json/.test(r.headers?.get?.('content-type') ?? '')) await r.clone().arrayBuffer().catch(() => {});
    if (!left(asked)) return r;
    console.warn(`[compose] an answer of the project this page has left is not used: ${String(url).split('?')[0]}`);
    if (!reads) throw new ProjectLeft(r.ok);
  }
}

async function send(url, opts, project) {
  let paired = _mode === 'mobile-paired';
  if (paired) {
    // Ensure access token is fresh BEFORE the request. Refresh failure does
    // NOT redirect here — refreshAccessToken() has already dropped us to
    // legacy mode; the request proceeds with the sensitive-token headers and
    // only a remote-gate 401 below triggers the /m/pair redirect.
    try { await getValidAccessToken(); } catch (error) {
      paired = _mode === 'mobile-paired' && error.message !== 'OtherProject';
    }
  }

  const headers = { ...(opts.headers || {}) };
  // Also while it is not known yet: the server then checks again itself, and says so if it still cannot tell.
  if (desktop !== false && !['GET', 'HEAD'].includes((opts.method || 'GET').toUpperCase()) && typeof url === 'string' && url.startsWith('/api/') && !url.startsWith('/api/auth/')) {
    headers['X-Compose-Desktop'] = '1';
  }
  if (project) headers['X-Compose-Workspace-Id'] = project;
  const tok = getSensitiveToken();
  if (tok) {
    if (paired) {
      headers['Authorization'] = `Bearer ${tok}`; // mobile path (access JWT)
    } else {
      headers['x-compose-token'] = tok; // cockpit path
    }
  }

  let r = await fetch(url, { ...opts, headers });

  // Keyed off the remote gate's distinctive body codes, NOT _mode.
  if (r.status === 401) {
    const { code } = await r.clone().json().catch(() => ({}));
    // Expired, or refused although it is still young: the signing secret changed, or access was ended. Only the
    // stored pairing can tell which, so it is asked once.
    if (code === 'TokenExpired' || (code === 'TokenInvalid' && hasStoredPairing())) {
      try {
        await refreshAccessToken(); // re-enters 'mobile-paired' on success
      } catch (error) {
        if (error.message === 'RefreshUnavailable') return r;
        if (error.message === 'OtherProject') {
          // The page stays, with what is typed on it. Its channels keep trying, and it goes on when its project is back.
          setOtherProject(true);
          throw new Error(OTHER_PROJECT_REFUSAL);
        }
        goToPairing();
      }
      r = await fetch(url, { ...opts, headers: { ...headers, Authorization: `Bearer ${getSensitiveToken()}` } });
    }
    if (r.status === 401) {
      const again = await r.clone().json().catch(() => ({}));
      if (again.code === 'TokenExpired' || again.code === 'TokenInvalid') goToPairing();
      // 401 without a gate code: legacy sensitive-token failure — surface normally
    }
  }

  if (otherProject() && r.ok && headers.Authorization && url !== '/api/health') setOtherProject(false);
  return r;
}

function hasStoredPairing() {
  try { return !!localStorage.getItem(REFRESH_KEY); } catch { return false; }
}

/** Leave for the pairing page. It says so when the access of this browser was ended on the computer. */
function goToPairing() {
  window.location.href = accessEnded() ? '/m/pair?ended=1' : '/m/pair';
  throw new Error('NeedsPairing');
}

// A phone whose access was ended loses its sockets and streams at once. One question to the server, whatever number
// of channels closed together, tells that from a lost connection, and wsFetch takes it from there.
let _asking = null;
if (typeof window !== 'undefined') window.addEventListener?.(CHANNEL_CLOSED, () => {
  if (_mode !== 'mobile-paired' || _asking) return;
  _asking = wsFetch('/api/status').catch(() => { /* offline, or already on the way to pairing */ })
    .finally(() => { _asking = null; });
});
