/**
 * own-server.js: how a program on this computer talks to its own Compose server.
 *
 * With remote access on, the server lets nobody in without a credential, also not from this computer (a tunnel arrives from
 * here too). The sign-in of local programs is the key in COMPOSE_API_TOKEN, sent as x-compose-token. It is read from the
 * environment only, goes to an address of this computer only, and is in no text this file writes.
 *
 * A program without the key may read. For a write it shows that it may write the person's files (write-proof.js), which no
 * command of a protected build may.
 */
import { proveWrite } from './write-proof.js';

const KEY_HEADER = 'x-compose-token';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

const ownKey = () => process.env.COMPOSE_API_TOKEN || null;
const isHere = (url) => URL.canParse(url) && LOOPBACK.has(new URL(url).hostname);

/** The sign-in header for a request to `url`: empty without a key and for every address that is not this computer. */
export function ownKeyHeaders(url) {
  const key = ownKey();
  return key && isHere(url) ? { [KEY_HEADER]: key } : {};
}

const isWrite = (method = 'GET') => !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());

/**
 * What lets one request in: the key, or for a write without one its proof. `url` is the whole address of the request, with its
 * port. `project` is the folder of the project the write is about: a server that has another one in view refuses it.
 */
export function ownHeaders(url, { method, body, project } = {}) {
  if (ownKey() || !isHere(url) || !isWrite(method)) return ownKeyHeaders(url);
  const { pathname, search, port } = new URL(url);
  if (!project) {
    console.warn('[compose] WARNING it is not known which project this change is for, so the running Compose will not take it.');
    return {};
  }
  try { return proveWrite({ port: port || 80, project, method, path: pathname + search, body: body ?? '' }); } catch (error) {
    console.warn('[compose] WARNING this program may not write ~/.compose, so the running Compose will not take its change: ' + error.message);
    return {};
  }
}

/**
 * fetch() against the own server. With a key it goes to 127.0.0.1, and to ::1 only when nothing listens there and ::1
 * answered as Compose (as `compose remote` does), and no redirect carries the key away. A write names its `init.project`.
 */
export async function fetchOwnServer(port, path, { project, ...init } = {}) {
  if (!ownKey()) {
    const url = `http://localhost:${port}${path}`;
    return fetch(url, { ...init, headers: { ...init.headers, ...ownHeaders(url, { ...init, project }) } });
  }
  const signedAt = (base) => fetch(base + path, { ...init, redirect: 'error', headers: { ...init.headers, ...ownKeyHeaders(base) } });
  try {
    return await signedAt(`http://127.0.0.1:${port}`);
  } catch (err) {
    if (err.cause?.code !== 'ECONNREFUSED') throw err;
    const other = `http://[::1]:${port}`;
    const health = await fetch(`${other}/api/health`, { redirect: 'error', signal: init.signal }).then((res) => res.json()).catch(() => null);
    if (health?.ok !== true) throw err;
    return signedAt(other);
  }
}

/** What to say on the terminal when the server refused the sign-in (401). */
export function signInRefusal(url = 'http://localhost') {
  if (!isHere(url)) return 'The Compose at this address asks for a key. Compose sends its key only to this computer, so run this command there.';
  const why = ownKey() ? 'The key in COMPOSE_API_TOKEN is not the one Compose was started with.' : 'COMPOSE_API_TOKEN is not set in this terminal.';
  return `The running Compose asks for its key and did not let this command in. ${why} ` +
    'Set it to the key Compose was started with and run this command again. ' +
    'If you never chose a key, stop Compose and start it with COMPOSE_API_TOKEN set to one of your own.';
}
