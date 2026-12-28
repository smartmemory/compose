import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import http from 'node:http';
import { attachDesktopAccess, browserOwnsConnection, desktopOrigin, ownerMatches, refuseFraming } from '../server/desktop-access.js';
import { requireSensitiveToken } from '../server/security.js';

test('local desktop eligibility binds the browser request to one listener and origin', () => {
  const socket = { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1', localPort: 4001 };
  const headers = {
    host: '127.0.0.1:4001', origin: 'http://127.0.0.1:4001',
    'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty', 'x-compose-desktop': '1',
  };
  const req = { socket, headers, method: 'POST' };
  assert.ok(desktopOrigin(req));
  for (const change of [
    { origin: 'http://127.0.0.1:4002' }, { host: 'localhost:4001' },
    { host: 'example.org:4001', origin: 'http://example.org:4001' },
    { origin: undefined }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-dest': 'iframe' },
    { 'x-compose-desktop': undefined }, { 'x-forwarded-for': '192.0.2.1' }, { authorization: 'Bearer example' },
  ]) assert.equal(desktopOrigin({ ...req, headers: { ...headers, ...change } }), false);
  assert.equal(desktopOrigin({ ...req, socket: { ...socket, remoteAddress: '192.0.2.1' } }), false);
  assert.equal(desktopOrigin({ ...req, socket: { ...socket, localPort: 4002 } }), false);
  assert.equal(desktopOrigin({ ...req, method: 'GET' }), false);
});

test('socket ownership requires one matching browser, OS account and reversed connection', () => {
  const endpoint = '127.0.0.1:51000->127.0.0.1:4001';
  const listing = 'p12\ncGoogle Chrome Helper (Aperitif)\nu501\nf33\nn' + endpoint + '\n';
  assert.equal(browserOwnsConnection(listing, 501, endpoint), true);
  assert.equal(browserOwnsConnection(listing, 502, endpoint), false);
  assert.equal(browserOwnsConnection(listing, 501, endpoint.replace('4001', '4002')), false);
  assert.equal(browserOwnsConnection(listing.replace('f33', 'p13\nf33'), 501, endpoint), false);
  assert.equal(browserOwnsConnection(listing.replace('Google Chrome Helper (Aperitif)', 'node'), 501, endpoint), false);
});

test('only packaged loopback enables the desktop check, ordinary API calls retain their guard', async t => {
  for (const options of [{ remote: true, packaged: true }, { remote: false, packaged: false }, { remote: false, packaged: true }]) {
    const app = express();
    attachDesktopAccess(app, options);
    app.post('/api/write', requireSensitiveToken, (_req, res) => res.sendStatus(204));
    const server = app.listen(0, '127.0.0.1');
    t.after(() => server.close());
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const post = path => fetch(origin + path, { method: 'POST' });
    const response = await post('/api/desktop/access');
    if (options.remote || !options.packaged) assert.equal(response.status, 404);
    else assert.deepEqual(await response.json(), { local: false });
    assert.ok([401, 503].includes((await post('/api/write')).status));
  }
});

// COMP-ROOM-ACCEPTANCE C9-G11-8: a busy computer answers late whose browser it is.
async function busyDesktop(t, owner) {
  const app = express(), wrote = [];
  attachDesktopAccess(app, { remote: false, packaged: true, owner, answerMs: 40 });
  app.post('/api/write', requireSensitiveToken, (_req, res) => { wrote.push(1); res.json({ ok: true }); });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => { agent.destroy(); server.close(); });
  const host = '127.0.0.1:' + server.address().port;
  const post = path => new Promise((resolve, reject) => http.request('http://' + host + path, { method: 'POST', agent, headers: {
    host, origin: 'http://' + host, 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty', 'x-compose-desktop': '1',
  } }, async res => { let text = ''; for await (const part of res) text += part; resolve({ status: res.statusCode, body: JSON.parse(text) }); }).on('error', reject).end());
  return { post, wrote };
}

test('a late answer is "not checked yet", never "not local", and the next question gets it', async t => {
  let tell, asked = 0;
  const { post } = await busyDesktop(t, () => { asked++; return new Promise(resolve => { tell = resolve; }); });
  assert.deepEqual((await post('/api/desktop/access')).body, { local: false, unchecked: true });
  tell(true);
  assert.deepEqual((await post('/api/desktop/access')).body, { local: true });
  assert.equal(asked, 1);
});

test('nobody gets in by a slow answer: another account is refused late as it is refused at once', async t => {
  let tell;
  const { post, wrote } = await busyDesktop(t, () => new Promise(resolve => { tell = resolve; }));
  assert.deepEqual((await post('/api/desktop/access')).body, { local: false, unchecked: true });
  const write = post('/api/write');
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(wrote, []);
  tell(false);
  assert.ok([401, 503].includes((await write).status));
  assert.deepEqual((await post('/api/desktop/access')).body, { local: false });
  assert.deepEqual(wrote, []);
});

test('no answer at all opens nothing, says so in words, and is asked again', async t => {
  const answers = [null, true];
  const { post, wrote } = await busyDesktop(t, async () => answers.shift());
  const refused = await post('/api/write');
  assert.equal(refused.status, 503);
  assert.equal(refused.body.code, 'DesktopUnchecked');
  assert.match(refused.body.error, /busy.*Nothing was changed\. Try again\./);
  assert.deepEqual(wrote, []);
  assert.equal((await post('/api/write')).status, 200);
});

test('the system tool: out of time is no answer, a program that is no browser is a no', async t => {
  let socket;
  const server = http.createServer((req, res) => { socket = req.socket; res.end(); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const agent = new http.Agent({ keepAlive: true });
  t.after(() => { agent.destroy(); server.close(); });
  await new Promise(resolve => http.get({ port: server.address().port, host: '127.0.0.1', agent }, res => res.resume().on('end', resolve)));
  assert.equal(await ownerMatches(socket, 1), null);
  assert.equal(await ownerMatches(socket), false);
});

test('no page address may be framed: desktop, phone, another case or spelling of the name', async t => {
  const app = express();
  refuseFraming(app);
  app.get(['/', '/index.html', '/overview', /^\/m(\/|$)/i], (_req, res) => res.type('html').send('<p>page</p>'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  for (const path of ['/', '/index.html', '/overview', '/OVERVIEW', '/m', '/m/', '/m/pair', '/m/status?x=1', '/M/pair']) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path);
    assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'none'", path);
  }
  // An address nobody answers: Express writes its own short 'Cannot GET', with its own header that allows nothing on it.
  assert.equal((await fetch('http://127.0.0.1:' + server.address().port + '/not-there')).headers.get('content-security-policy'), "default-src 'none'");
});
