// A desktop request has no bearer credential. Check the origin on every request
// and the OS owner of the browser's end of each TCP connection. Only the API
// server installs this middleware, never the agent server or a remote listener.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const verified = new WeakSet();
const undecided = new WeakSet();
const peers = new WeakMap();
// A busy computer answers lsof late. The question stays open this long. The page's own question is answered sooner,
// with "not checked yet", and the page asks again.
const CHECK_MS = 20_000;
const ANSWER_MS = 2000;
const loopback = new Set(['127.0.0.1', '::1']);
const browser = /^(?:(?:Google Chrome|Chromium|Microsoft Edge|Brave Browser|Arc|Opera)(?: Helper(?: \([^)]+\))?)?|com\.apple\.WebKit\.Networking|Safari|firefox(?:-bin)?|Socket Process|chrome|chromium|msedge|brave)$/i;

export function isDesktopRequest(req) {
  return verified.has(req);
}

/** True while nobody could say in time whose browser sent `req`. It opens nothing: the request is refused as before. */
export function isUncheckedDesktop(req) {
  return undecided.has(req);
}

export function desktopOrigin(req) {
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) return false;
  const { localAddress, remoteAddress, localPort } = req.socket;
  if (!loopback.has(localAddress) || localAddress !== remoteAddress) return false;
  const h = req.headers;
  const host = localAddress === '::1' ? '[::1]' : localAddress;
  const suffix = localPort === 80 ? '' : ':' + localPort;
  if (h.host !== host + suffix && h.host !== 'localhost' + suffix) return false;
  if (h.origin !== 'http://' + h.host || h['sec-fetch-site'] !== 'same-origin' ||
      h['sec-fetch-dest'] !== 'empty' || !['cors', 'same-origin'].includes(h['sec-fetch-mode']) || h['x-compose-desktop'] !== '1') return false;
  if (h.authorization || h['x-compose-token'] || Object.keys(h).some(k => /^(forwarded$|x-forwarded-|via$)/.test(k))) return false;
  return true;
}

// lsof is restricted to the server account and port. Check the exact reversed
// connection, not just the listener, a process name, or another tab on this port.
export function browserOwnsConnection(output, uid, endpoint) {
  let command, owner;
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) { command = null; owner = null; }
    if (line.startsWith('c')) command = line.slice(1);
    if (line.startsWith('u')) owner = line.slice(1);
    if (line === 'n' + endpoint && owner === String(uid) && browser.test(command)) return true;
  }
  return false;
}

/** @returns {Promise<boolean|null>} null when the system tool did not answer in time: nobody knows yet, and nothing opens */
export async function ownerMatches(socket, checkMs = CHECK_MS) {
  if (!process.getuid || !['darwin', 'linux'].includes(process.platform)) return false;
  const executable = ['/usr/sbin/lsof', '/usr/bin/lsof'].find(p => existsSync(p));
  if (!executable) return false;
  const uid = process.getuid();
  const ip = socket.localAddress === '::1' ? '[::1]' : socket.localAddress;
  const endpoint = ip + ':' + socket.remotePort + '->' + ip + ':' + socket.localPort;
  const answer = await run(executable, [
    '-nP', '+c', '0', '-a', '-u', String(uid), '-iTCP@' + ip + ':' + socket.localPort,
    '-sTCP:ESTABLISHED', '-Fucn',
  ], { timeout: checkMs, maxBuffer: 256 * 1024 }).catch(error => {
    if (error.killed && !error.code) return null; // ended by the time limit
    throw error; // it also leaves with 1 when it finds no such connection
  });
  return answer && !socket.destroyed && browserOwnsConnection(answer.stdout, uid, endpoint);
}

/**
 * No page of this server may be shown inside another page. Set on every answer, before any route, in local and remote
 * mode: a list of page addresses would miss /m, another case of the name or an address added later.
 */
export function refuseFraming(app) {
  app.use((_req, res, next) => {
    res.set('Content-Security-Policy', "frame-ancestors 'none'");
    next();
  });
}

export function attachDesktopAccess(app, { remote, packaged, owner = ownerMatches, answerMs = ANSWER_MS }) {
  if (remote !== false || packaged !== true) return;
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/') || !desktopOrigin(req)) return next();
    const socket = req.socket;
    if (!peers.has(socket)) {
      peers.set(socket, owner(socket).then(ok => {
        if (ok !== null) return ok;
        console.warn('[compose] WARNING could not check in time whose browser this is. The page asks again.');
        peers.delete(socket); // no answer is not kept as one: the next request checks again
        return null;
      }, () => {
        console.warn('[compose] WARNING local browser ownership unavailable. Device pairing is required.');
        return false;
      }));
    }
    let timer;
    const late = req.path === '/api/desktop/access'
      ? [new Promise(resolve => { timer = setTimeout(resolve, answerMs, null); })] : [];
    Promise.race([peers.get(socket), ...late]).then(ok => {
      clearTimeout(timer);
      if (ok === true && !socket.destroyed) verified.add(req);
      if (ok === null) undecided.add(req);
      next();
    }, next);
  });
  app.post('/api/desktop/access', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ local: isDesktopRequest(req), ...(isUncheckedDesktop(req) && { unchecked: true }) });
  });
}
