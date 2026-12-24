// A desktop request has no bearer credential. Check the origin on every request
// and the OS owner of the browser's end of each TCP connection. Only the API
// server installs this middleware, never the agent server or a remote listener.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const verified = new WeakSet();
const peers = new WeakMap();
const loopback = new Set(['127.0.0.1', '::1']);
const browser = /^(?:(?:Google Chrome|Chromium|Microsoft Edge|Brave Browser|Arc|Opera)(?: Helper(?: \([^)]+\))?)?|com\.apple\.WebKit\.Networking|Safari|firefox(?:-bin)?|Socket Process|chrome|chromium|msedge|brave)$/i;

export function isDesktopRequest(req) {
  return verified.has(req);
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

async function ownerMatches(socket) {
  if (!process.getuid || !['darwin', 'linux'].includes(process.platform)) return false;
  const executable = ['/usr/sbin/lsof', '/usr/bin/lsof'].find(p => existsSync(p));
  if (!executable) return false;
  const uid = process.getuid();
  const ip = socket.localAddress === '::1' ? '[::1]' : socket.localAddress;
  const endpoint = ip + ':' + socket.remotePort + '->' + ip + ':' + socket.localPort;
  const { stdout } = await run(executable, [
    '-nP', '+c', '0', '-a', '-u', String(uid), '-iTCP@' + ip + ':' + socket.localPort,
    '-sTCP:ESTABLISHED', '-Fucn',
  ], { timeout: 2000, maxBuffer: 256 * 1024 });
  return !socket.destroyed && browserOwnsConnection(stdout, uid, endpoint);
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

export function attachDesktopAccess(app, { remote, packaged }) {
  if (remote !== false || packaged !== true) return;
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/') || !desktopOrigin(req)) return next();
    const socket = req.socket;
    if (!peers.has(socket)) {
      peers.set(socket, ownerMatches(socket).catch(() => {
        console.warn('[compose] WARNING local browser ownership unavailable. Device pairing is required.');
        return false;
      }));
    }
    peers.get(socket).then(ok => {
      if (ok && !socket.destroyed) verified.add(req);
      next();
    }, next);
  });
  app.post('/api/desktop/access', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ local: isDesktopRequest(req) });
  });
}
