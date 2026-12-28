/**
 * A phone whose access was ended is really out: what it holds open closes at once, a token for a phone that is not in
 * the list counts nowhere, and a pairing file that cannot be read is refused and left alone.
 *
 * Run: node --test --test-timeout=90000 test/auth-access-ended.test.js
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuthStore } from '../server/auth-store.js';
import * as middleware from '../server/auth-middleware.js';
import { attachAuthRoutes } from '../server/auth-routes.js';

const channels = await import('../server/auth-channels.js').catch(() => ({}));
const DESKTOP = 'desktop-value-for-this-test';
const FILE = 'remote-auth.json';

let dir; let store; let server; let port; let before; let opened;

function pair(name) {
  return store.consumePairingCode(store.createPairingCode().code, { name, user_agent: 'test' });
}

/** The server of remote mode in small: the gate, one endless stream, the pairing routes and one socket. */
async function serve() {
  const app = express();
  app.use(express.json());
  app.use(middleware.createAuthGate({ store, allowlist: ['/api/auth/refresh'], streamPaths: ['/api/stream'] }));
  app.get('/api/stream', (_req, res) => { res.set('Content-Type', 'text/event-stream'); res.write('data: on\n\n'); });
  app.get('/api/status', (_req, res) => res.json({ ok: true }));
  const requireSensitive = (req, res, next) => (req.get('x-compose-token') === DESKTOP ? next() : res.status(401).json({}));
  attachAuthRoutes(app, { store, requireSensitive });
  const wss = new WebSocketServer({ noServer: true });
  server = http.createServer(app);
  server.on('upgrade', (req, socket, head) => {
    const access = middleware.wsUpgradeAccess ? middleware.wsUpgradeAccess(store, req)
      : { ok: middleware.wsUpgradeTokenOk(store, req), deviceId: null };
    if (!access.ok) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
    channels.trackSocket?.(store, access.deviceId, socket);
    wss.handleUpgrade(req, socket, head, () => {});
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  port = server.address().port;
}

/** Opens a stream and answers { closed } as soon as the first line came. */
function openStream(headers) {
  return new Promise((done, fail) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/stream', headers }, res => {
      const held = { closed: false };
      res.on('close', () => { held.closed = true; });
      res.on('error', () => {});
      res.once('data', () => done(held));
      if (res.statusCode !== 200) fail(new Error('stream answered ' + res.statusCode));
    });
    req.on('error', () => {});
    opened.push(() => req.destroy());
  });
}

function openSocket(token) {
  return new Promise((done, fail) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/vision?token=${encodeURIComponent(token)}`);
    const held = { closed: false };
    ws.on('close', () => { held.closed = true; });
    ws.on('open', () => done(held));
    ws.on('error', fail);
    opened.push(() => ws.terminate());
  });
}

const as = token => ({ Authorization: 'Bearer ' + token });
const ask = async (path, options = {}) => {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, options);
  return { status: response.status, body: await response.json() };
};
const settle = () => new Promise(done => setTimeout(done, 150));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'auth-ended-'));
  before = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = DESKTOP;
  opened = [];
});

afterEach(async () => {
  for (const close of opened) close();
  if (server) await new Promise(done => { server.close(done); server.closeAllConnections(); });
  server = null;
  if (before === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = before;
  rmSync(dir, { recursive: true, force: true });
});

describe('ending access closes what a phone holds open', () => {
  async function everyone() {
    store = createAuthStore(dir);
    await serve();
    const lost = pair('Lost phone'); const kept = pair('Kept phone');
    return {
      lost, kept,
      lostStream: await openStream(as(lost.access_token)), lostSocket: await openSocket(lost.access_token),
      keptStream: await openStream(as(kept.access_token)), keptSocket: await openSocket(kept.access_token),
      desktopStream: await openStream({ 'x-compose-token': DESKTOP }), desktopSocket: await openSocket(DESKTOP),
    };
  }

  test('revoking one phone closes its stream and socket at once, the others stay', async () => {
    const all = await everyone();
    const answer = await ask('/api/auth/devices/' + all.lost.device.id, { method: 'DELETE', headers: { 'x-compose-token': DESKTOP } });
    assert.equal(answer.status, 200);
    await settle();
    assert.deepEqual([all.lostStream.closed, all.lostSocket.closed], [true, true], 'the ended phone is out');
    assert.deepEqual([all.keptStream.closed, all.keptSocket.closed], [false, false], 'the other phone stays');
    assert.deepEqual([all.desktopStream.closed, all.desktopSocket.closed], [false, false], 'the desktop stays');
    assert.equal((await ask('/api/status', { headers: as(all.lost.access_token) })).status, 401);
    assert.equal((await ask('/api/status', { headers: as(all.kept.access_token) })).status, 200);
  });

  test('a new signing secret closes every phone, the desktop stays, and a phone comes back with its pairing', async () => {
    const all = await everyone();
    store.rotateSecret();
    await settle();
    assert.deepEqual([all.lostStream.closed, all.lostSocket.closed, all.keptStream.closed, all.keptSocket.closed], [true, true, true, true]);
    assert.deepEqual([all.desktopStream.closed, all.desktopSocket.closed], [false, false]);
    const again = await ask('/api/auth/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: all.kept.refresh_token }),
    });
    assert.equal(again.status, 200);
    assert.equal((await ask('/api/status', { headers: as(again.body.access_token) })).status, 200);
  });

  test('"revoke all" ends every phone, makes a new secret and takes back a waiting code', async () => {
    const all = await everyone();
    const waiting = store.createPairingCode().code;
    const answer = await ask('/api/auth/revoke-all', { method: 'POST', headers: { 'x-compose-token': DESKTOP } });
    assert.deepEqual([answer.status, answer.body], [200, { ok: true, ended: 2 }]);
    await settle();
    assert.deepEqual([all.lostSocket.closed, all.keptSocket.closed, all.desktopSocket.closed], [true, true, false]);
    const saved = JSON.parse(readFileSync(join(dir, FILE), 'utf8'));
    writeFileSync(join(dir, FILE), JSON.stringify({ devices: saved.devices.map(device => ({ ...device, revoked: false })) }));
    assert.equal(store.verifyAccessToken(all.kept.access_token).ok, false, 'the secret is new: what was signed before does not count, whatever the list says');
    writeFileSync(join(dir, FILE), JSON.stringify(saved));
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, FILE), 'utf8'))), ['devices'], 'the new secret is not saved');
    assert.ok(store.refresh(all.kept.refresh_token).error, 'a pairing from before does not come back');
    assert.ok(store.consumePairingCode(waiting, { name: 'Late' }).error, 'a code from before does not pair');
  });

  test('a phone cannot end the others', async () => {
    const all = await everyone();
    const answer = await ask('/api/auth/revoke-all', { method: 'POST', headers: as(all.lost.access_token) });
    assert.equal(answer.status, 401);
    assert.equal(all.keptSocket.closed, false);
  });
});

describe('a phone that is not in the list', () => {
  test('is refused by the store, the gate and the socket although the token is signed well', async () => {
    store = createAuthStore(dir);
    await serve();
    const forged = store.signAccessToken({ id: 'dev_0123456789abcdef', name: 'Not paired' });
    assert.deepEqual(store.verifyAccessToken(forged), { ok: false, code: 'TokenInvalid' });
    const answer = await ask('/api/status', { headers: as(forged) });
    assert.deepEqual([answer.status, answer.body.code], [401, 'TokenInvalid']);
    await assert.rejects(openSocket(forged), /401/);
  });

  test('a token signed before for a listed phone stays good', () => {
    store = createAuthStore(dir);
    const { access_token: token } = pair('Phone');
    assert.equal(createAuthStore(dir).verifyAccessToken(token).ok, true);
  });
});

describe('a pairing file that cannot be read', () => {
  const file = () => join(dir, FILE);
  const refused = () => assert.throws(() => createAuthStore(dir), error => {
    assert.match(error.message, /put back a good copy or move the file away, restart Compose, then pair the phone again/);
    assert.ok(!error.message.includes(dir), 'no path in the sentence for the screen');
    return true;
  });

  for (const [what, text] of [['damaged', '{"secret":"abc","devices":['], ['empty', ''], ['of another shape', '{"devices":{}}']]) {
    test(`${what}: refused and left as it is`, () => {
      writeFileSync(file(), text, { mode: 0o600 });
      refused();
      assert.equal(readFileSync(file(), 'utf8'), text);
    });
  }

  test('a link that leads nowhere: refused, the link stays and nothing is made behind it', () => {
    const target = join(dir, 'gone.json');
    symlinkSync(target, file());
    refused();
    assert.ok(lstatSync(file()).isSymbolicLink());
    assert.equal(existsSync(target), false);
  });

  test('a missing file is still made', () => {
    store = createAuthStore(dir);
    pair('Phone');
    assert.equal(JSON.parse(readFileSync(file(), 'utf8')).devices.length, 1);
  });

  test('damaged while Compose runs: phones get the sentence, not "pair again", and the file is left alone', async () => {
    store = createAuthStore(dir);
    await serve();
    const phone = pair('Phone');
    writeFileSync(file(), 'broken', { mode: 0o600 });
    const answer = await ask('/api/status', { headers: as(phone.access_token) });
    assert.deepEqual([answer.status, answer.body.code], [503, 'PairingDamaged']);
    assert.match(answer.body.error, /cannot be read/);
    const start = await ask('/api/auth/pair/init', { method: 'POST', headers: { 'x-compose-token': DESKTOP } });
    assert.deepEqual([start.status, start.body.code], [503, 'PairingDamaged']);
    assert.equal(readFileSync(file(), 'utf8'), 'broken');
  });
});
