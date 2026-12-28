/** The secret that signs the sign-in of phones is in the memory of the server only. What a build can read lets nobody in. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer, get } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { project, put } from './helpers/build-work.js';

const compose = fileURLToPath(new URL('..', import.meta.url));
const KEY = 'the-person';
const OLD_SECRET = 'made-up-old-secret';
const FILE = '.compose/data/remote-auth.json';
const hash = text => createHash('sha256').update(Buffer.from(text, 'base64url')).digest('hex');
const bearer = token => ({ authorization: 'Bearer ' + token });

async function freePort() {
  const probe = createServer().listen(0, '::1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

/** The file as an older version left it: its secret, one phone and what that phone trades for a new sign-in. */
function oldFile() {
  const random = Buffer.alloc(32, 7).toString('base64url');
  const phone = { id: 'dev_old', name: 'Phone', user_agent: 'test', paired_at: '2026-12-01T00:00:00.000Z', last_seen: '2026-12-01T00:00:00.000Z',
    refresh_hash: hash(random), refresh_history: [{ hash: hash(Buffer.alloc(32, 6).toString('base64url')), retired_at: '2026-12-01T00:00:00.000Z' }], revoked: false };
  return { state: { secret: OLD_SECRET, devices: [phone] }, phone, refreshToken: phone.id + '.' + random };
}

/** An access token as an older version would have signed it. */
function signedWith(secret, phone) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const data = part({ alg: 'HS256', typ: 'JWT' }) + '.' + part({ sub: phone.id, name: phone.name, iat: now, exp: now + 900 });
  return data + '.' + createHmac('sha256', secret).update(data).digest('base64url');
}

/** The real server with phone access on, on this computer only. */
async function serve(t, root) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], { cwd: compose, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, COMPOSE_TARGET: root, PORT: String(port), COMPOSE_PORT: String(port), AGENT_PORT: '1', COMPOSE_HOST: '::1', COMPOSE_API_TOKEN: KEY, COMPOSE_REMOTE_AUTH: 'enabled' } });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', chunk => { said += chunk; });
  const stop = async () => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } };
  t.after(stop);
  const base = 'http://[::1]:' + port;
  for (let left = 200; ; left--) {
    if (await fetch(base + '/api/health').then(res => res.ok, () => false)) break;
    if (!left || child.exitCode !== null) throw new Error('The server did not start: ' + said.slice(-2000));
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const ask = async (method, path, headers = {}, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body && { body: JSON.stringify(body) }) });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not every answer is JSON */ }
    return { status: res.status, body: json };
  };
  const socket = token => new Promise(done => {
    const ws = new WebSocket('ws://[::1]:' + port + '/ws/vision?token=' + encodeURIComponent(token));
    t.after(() => ws.terminate());
    ws.on('open', () => done('open'));
    ws.on('error', error => done(error.message));
  });
  const stream = token => new Promise(done => {
    const req = get(base + '/api/design/stream?token=' + encodeURIComponent(token), res => done(res.statusCode));
    req.on('error', error => done(error.message));
    t.after(() => req.destroy());
  });
  return { ask, socket, stream, stop, refresh: token => ask('POST', '/api/auth/refresh', {}, { refresh_token: token }) };
}

const saved = root => readFileSync(join(root, FILE), 'utf8');

test('who has the whole old file cannot sign in with it, and the paired phone still can', async t => {
  const root = project(t);
  const { state, phone, refreshToken } = oldFile();
  put(root, '.compose/compose.json', '{"version":1}\n');
  put(root, FILE, JSON.stringify(state));
  const server = await serve(t, root);
  assert.doesNotMatch(saved(root), /secret/, 'the old secret is taken out at the first start');
  const forged = signedWith(OLD_SECRET, phone);
  assert.deepEqual(await server.ask('GET', '/api/status', bearer(forged)), { status: 401, body: { error: 'Unauthorized', code: 'TokenInvalid' } });
  assert.match(await server.socket(forged), /401/);
  assert.equal(await server.stream(forged), 401);
  for (const value of [phone.refresh_hash, phone.refresh_history[0].hash, Buffer.from(phone.refresh_hash, 'hex').toString('base64url'), OLD_SECRET])
    assert.equal((await server.refresh(phone.id + '.' + value)).status, 401);
  const back = await server.refresh(refreshToken);
  assert.equal(back.status, 200);
  assert.equal((await server.ask('GET', '/api/status', bearer(back.body.access_token))).status, 200);
});

test('a phone goes on after a restart without pairing again, and no secret is ever in the file', async t => {
  const root = project(t);
  put(root, '.compose/compose.json', '{"version":1}\n');
  const clean = when => {
    assert.deepEqual(Object.keys(JSON.parse(saved(root))), ['devices'], when);
    for (const name of readdirSync(join(root, '.compose/data')).filter(name => name.startsWith('remote-auth')))
      assert.doesNotMatch(readFileSync(join(root, '.compose/data', name), 'utf8'), /"secret"/, when + ': ' + name);
  };
  let server = await serve(t, root);
  const { body: { code } } = await server.ask('POST', '/api/auth/pair/init', { 'x-compose-token': KEY });
  const { body: paired } = await server.ask('POST', '/api/auth/pair/complete', {}, { code, device_name: 'Phone' });
  clean('after pairing');
  assert.equal(await server.socket(paired.access_token), 'open');
  assert.equal(await server.stream(paired.access_token), 200);
  const { body: second } = await server.refresh(paired.refresh_token);
  clean('after a refresh');
  assert.equal((await server.ask('POST', '/api/auth/rotate-secret', { 'x-compose-token': KEY })).status, 200);
  clean('after a new secret');
  await server.stop();

  server = await serve(t, root);
  clean('after a restart');
  assert.equal((await server.ask('GET', '/api/status', bearer(second.access_token))).body.code, 'TokenInvalid', 'refused once');
  const { status, body: third } = await server.refresh(second.refresh_token);
  assert.equal(status, 200);
  assert.equal((await server.ask('GET', '/api/status', bearer(third.access_token))).status, 200);
  assert.equal(await server.socket(third.access_token), 'open');
  assert.equal(await server.stream(third.access_token), 200);
});

test('a backup with a secret in it that is put back while Compose runs does not count either', async t => {
  const root = project(t);
  put(root, '.compose/compose.json', '{"version":1}\n');
  const server = await serve(t, root);
  const { state, phone, refreshToken } = oldFile();
  put(root, FILE, JSON.stringify(state));
  assert.equal((await server.ask('GET', '/api/status', bearer(signedWith(OLD_SECRET, phone)))).status, 401);
  assert.equal((await server.refresh(refreshToken)).status, 200);
  assert.doesNotMatch(saved(root), /secret/);
});
