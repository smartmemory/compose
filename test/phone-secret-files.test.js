/**
 * A phone gets no file that holds keys by its name, on any way out. The page on the computer gets everything it got before.
 * All keys here are made up.
 *
 * Run: node --test --test-timeout=90000 test/phone-secret-files.test.js
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { WebSocket } from 'ws';
import { createAuthStore } from '../server/auth-store.js';
import { createAuthGate, wsUpgradeAccess } from '../server/auth-middleware.js';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { deriveId } from '../lib/discover-workspaces.js';
import * as files from '../server/project-files.js';
import { pollUntil } from './helpers/poll-until.js';

const SENTENCE = 'This file may hold keys, so it opens only on the computer.';
const MADE_UP = 'made-up-value-0001';
const OWN_KEY = 'own-key-of-this-test';

const HIDDEN = ['.env', '.env.local', '.env.example.local', 'prod.env', 'docs/tls.pem', 'docs/tls.key', 'a.p12', 'a.pfx', 'a.jks',
  'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa', '.netrc', '.npmrc', '.pypirc', '.git-credentials',
  '.ssh/known_hosts', '.aws/config', '.gnupg/sub/x.txt', '.git/config', 'pkg/.git/hooks/note.md', 'Server.PEM', 'docs/.Env.md'];
const OPEN = ['.env.example', '.env.sample', '.env.template', 'docs/note.md', 'environment.md', 'docs/monkey.md', 'id_rsa.md', '.gitignore',
  'docs/.github/x.md', 'docs/certs.key/readme.md'];

let dir; let root; let store; let phoneKey; let sockets; let running; let ownKeyBefore;
const put = (name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const link = (to, name) => fs.symlinkSync(to, path.join(root, name));

/** The server as index.js puts it together: with phone access the gate comes first, without it no gate runs. */
async function serve(remote) {
  const app = express();
  app.use(express.json());
  if (remote) app.use(createAuthGate({ store, allowlist: ['/api/health'], streamPaths: [] }));
  const server = http.createServer(app);
  const workspaces = new WorkspaceRuntime(server);
  workspaces.switch(root, { capabilities: { stratum: false } });
  app.use((req, res, next) => workspaces.handle(req, res, next));
  server.on('upgrade', (req, socket, head) => {
    if (remote && !wsUpgradeAccess(store, req).ok) return socket.destroy();
    const { fileWatcher, visionServer } = workspaces.active;
    const wss = req.url.startsWith('/ws/files') ? fileWatcher.wss : visionServer.wss;
    return wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const at = { base: '127.0.0.1:' + server.address().port, workspaces, server };
  running.push(at);
  return at;
}

const asPhone = () => ({ authorization: 'Bearer ' + phoneKey });
const asComputer = () => ({ 'x-compose-token': OWN_KEY });

async function ask(at, headers, method, route, body) {
  const response = await fetch('http://' + at.base + route, {
    method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not every refusal is JSON */ }
  return { status: response.status, text, body: json };
}
const read = (at, headers, name) => ask(at, headers, 'GET', '/api/file?path=' + encodeURIComponent(name));
const save = (at, headers, name, content = 'new text') => ask(at, headers, 'PUT', '/api/file', { path: name, content });

function refused(answer, what) {
  assert.deepEqual([answer.status, answer.body?.error], [403, SENTENCE], what);
  assert.ok(!answer.text.includes(MADE_UP), what);
}

async function listen(at, route, key) {
  const ws = new WebSocket('ws://' + at.base + route + (key ? '?token=' + encodeURIComponent(key) : ''));
  const got = [];
  ws.on('message', data => got.push(JSON.parse(data)));
  sockets.push(ws);
  await new Promise((done, fail) => { ws.on('open', done); ws.on('error', fail); });
  return got;
}
const until = (check, what) => pollUntil(check, what);

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'phone-files-')));
  root = path.join(dir, 'project');
  put('docs/features/F-1/design.md', 'design');
  put('.compose/compose.json', JSON.stringify({ capabilities: { stratum: false } }));
  for (const name of HIDDEN) put(name, MADE_UP);
  for (const name of OPEN) put(name, 'open text');
  sockets = []; running = [];
  ownKeyBefore = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = OWN_KEY;
  const pairing = path.join(dir, 'pairing');
  fs.mkdirSync(pairing);
  store = createAuthStore(pairing);
  phoneKey = store.consumePairingCode(store.createPairingCode().code, { name: 'phone', user_agent: 'test' }).access_token;
});

afterEach(async () => {
  for (const ws of sockets) ws.terminate();
  for (const { workspaces, server } of running) {
    for (const context of workspaces.contexts.values()) { context.fileWatcher.close(); context.visionServer.close(); }
    await new Promise(done => { server.close(done); server.closeAllConnections(); });
  }
  if (ownKeyBefore === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = ownKeyBefore;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('GET and PUT /api/file', () => {
  test('a phone neither reads nor changes a file that holds keys, and reads the sentence', async () => {
    const at = await serve(true);
    for (const name of HIDDEN) {
      refused(await read(at, asPhone(), name), 'read ' + name);
      refused(await save(at, asPhone(), name), 'save ' + name);
      assert.equal(fs.readFileSync(path.join(root, name), 'utf8'), MADE_UP, name);
    }
  });

  test('the computer reads and saves them, with phone access on and off', async () => {
    for (const [at, headers] of [[await serve(true), asComputer()], [await serve(false), {}]]) {
      for (const name of HIDDEN) {
        assert.equal((await read(at, headers, name)).body.content, MADE_UP, name);
        assert.equal((await save(at, headers, name, MADE_UP)).status, 200, name);
      }
    }
  });

  test('ordinary files and the templates are served to both', async () => {
    const at = await serve(true);
    for (const headers of [asPhone(), asComputer()]) for (const name of OPEN) {
      assert.equal((await read(at, headers, name)).body.content, 'open text', name);
      assert.equal((await save(at, headers, name, 'open text')).status, 200, name);
    }
  });

  test('another spelling, "..", a link, a link on a link and a linked folder change nothing', async () => {
    link('../.env', 'docs/plain.md');
    link('plain.md', 'docs/twice.md');
    link('../.ssh', 'docs/folder');
    link('../.env', 'docs/.env.example');
    put('vault/prod.txt', MADE_UP);
    link('vault/prod.txt', 'linked.env');
    link('linked.env', 'docs-link.md');
    link('docs/note.md', 'alias.md');
    const names = ['docs/../.env', './/.env', 'docs/plain.md', 'docs/twice.md', 'docs/folder/known_hosts', 'docs/.env.example', 'linked.env', 'docs-link.md',
      path.join(root, '.env'), ...(fs.existsSync(path.join(root, '.ENV')) ? ['.ENV', '.Ssh/known_hosts', '.ſsh/known_hosts', 'ID_RSA'] : [])];
    const at = await serve(true);
    for (const name of names) {
      refused(await read(at, asPhone(), name), 'read ' + name);
      refused(await save(at, asPhone(), name), 'save ' + name);
      assert.equal((await read(at, asComputer(), name)).body.content, MADE_UP, 'computer ' + name);
    }
    assert.equal(fs.readFileSync(path.join(root, '.env'), 'utf8'), MADE_UP);
    assert.equal((await read(at, asPhone(), 'alias.md')).body.content, 'open text');
  });

  test('a phone makes no new file of such a name and does not learn whether one is there', async () => {
    const at = await serve(true);
    for (const name of ['docs/.env', 'docs/New.KEY', '.ssh/authorized_keys', 'nowhere/.aws/x', '.ENV.production']) {
      refused(await save(at, asPhone(), name), name);
      refused(await read(at, asPhone(), name), name);
      assert.ok(!fs.existsSync(path.join(root, name)), name);
    }
  });

  test('a project that lies in such a folder is closed to a phone as a whole', async () => {
    const at = await serve(true);
    const switchTo = path.join(root, '.ssh');
    at.workspaces.switch(switchTo, { capabilities: { stratum: false } });
    refused(await read(at, asPhone(), 'known_hosts'));
    assert.equal((await read(at, asComputer(), 'known_hosts')).body.content, MADE_UP);
  });
});

describe('a phone does not pass as the computer', () => {
  test('by a header, a guessed key, its own key in the place of the other, or an address', async () => {
    const at = await serve(true);
    const tries = [
      { 'x-compose-desktop': '1' }, { origin: 'http://localhost:4001' }, { 'x-forwarded-for': '127.0.0.1', 'x-real-ip': '127.0.0.1' },
      { 'x-compose-token': phoneKey }, { 'x-compose-token': 'guess' }, { 'x-compose-token': OWN_KEY + ' x' },
      { 'x-compose-workspace-id': deriveId({ root }).id }, { 'x-http-method-override': 'GET' },
    ];
    for (const extra of tries) refused(await read(at, { ...asPhone(), ...extra }, '.env'), JSON.stringify(Object.keys(extra)));
    for (const route of ['/api/file?path=.env&forPhone=false&token=guess', '/api/file?path=.env&token=' + encodeURIComponent(phoneKey)])
      refused(await ask(at, asPhone(), 'GET', route), 'query');
    assert.equal((await ask(at, {}, 'GET', '/api/file?path=.env&token=' + OWN_KEY)).status, 401);
    assert.equal((await read(at, {}, '.env')).status, 401);
  });

  test('and a call that does not say who asks is an error, not an open door', () => {
    for (const call of [() => files.readProjectFile(root, '.env'), () => files.writeProjectFile(root, '.env', 'x'), () => files.isListable(root, 'docs/note.md')])
      assert.throws(call, TypeError);
    assert.equal(fs.readFileSync(path.join(root, '.env'), 'utf8'), MADE_UP);
  });
});

describe('GET /api/files, which is also what the file search looks through', () => {
  test('names no such file to a phone', async () => {
    link('../.env', 'docs/plain.md');
    const at = await serve(true);
    const forPhone = (await ask(at, asPhone(), 'GET', '/api/files')).body.files;
    const forComputer = (await ask(at, asComputer(), 'GET', '/api/files')).body.files;
    for (const name of ['docs/plain.md', 'docs/.Env.md']) {
      assert.ok(!forPhone.includes(name), name);
      assert.ok(forComputer.includes(name), name);
    }
    for (const list of [forPhone, forComputer]) assert.ok(list.includes('docs/note.md') && list.includes('docs/monkey.md'));
    assert.deepEqual((await ask(await serve(false), {}, 'GET', '/api/files')).body.files, forComputer);
  });

  test('nor the documents of a feature', async () => {
    put('docs/features/F-1/.env.md', MADE_UP);
    put('docs/features/F-1/.aws/plan.md', MADE_UP);
    const at = await serve(true);
    const list = async headers => (await ask(at, headers, 'GET', '/api/files?feature=F-1')).body.files;
    const names = files => files.map(f => path.basename(f.path)).sort();
    const forComputer = await list(asComputer());
    assert.deepEqual(names(forComputer), ['.env.md', 'design.md', 'plan.md']);
    assert.deepEqual(names(await list(asPhone())), ['design.md']);
    for (const file of forComputer) {
      const route = '/api/file?' + new URLSearchParams({ feature: 'F-1', path: file.path, revision: file.revision });
      assert.equal((await ask(at, asComputer(), 'GET', route)).status, 200, file.path);
      const answer = await ask(at, asPhone(), 'GET', route);
      if (file.path.endsWith('design.md')) assert.equal(answer.body.content, 'design');
      else refused(answer, file.path);
    }
  });
});

describe('the canvas and /ws/files', () => {
  test('a phone opens no such file, and one opened on the computer goes to the computer only', async () => {
    const at = await serve(true);
    const phone = await listen(at, '/ws/files', phoneKey);
    const computer = await listen(at, '/ws/files', OWN_KEY);
    const open = (headers, name) => ask(at, headers, 'POST', '/api/canvas/open', { path: name });
    refused(await open(asPhone(), '.env'));
    assert.equal((await open(asComputer(), '.env')).status, 200);
    await ask(at, asComputer(), 'POST', '/api/canvas/scroll', { path: '.env', anchor: 'a' });
    await ask(at, asComputer(), 'POST', '/api/canvas/close', { path: '.env' });
    for (const name of ['docs/note.md', '.env.example', 'vision://surface']) assert.equal((await open(asPhone(), name)).status, 200, name);
    await until(() => computer.length >= 6 && phone.length >= 3, 'the canvas messages');
    assert.deepEqual(computer.map(m => m.type + ' ' + m.path), ['openFile .env', 'scrollTo .env', 'closeFile .env',
      'openFile docs/note.md', 'openFile .env.example', 'openFile vision://surface']);
    assert.equal(computer[0].content, MADE_UP);
    assert.deepEqual(phone.map(m => m.path), ['docs/note.md', '.env.example', 'vision://surface']);
  });

  test('a change of such a file is sent to the computer only', async () => {
    const at = await serve(true);
    const phone = await listen(at, '/ws/files', phoneKey);
    const computer = await listen(at, '/ws/files', OWN_KEY);
    const changed = (got, name) => got.filter(m => m.type === 'fileChanged' && m.path === name);
    await new Promise(done => setTimeout(done, 300)); // the files made before the start
    put('docs/.env.plan.md', MADE_UP + ' again');
    link('../.env', 'docs/plain.md');
    await until(() => changed(computer, 'docs/.env.plan.md').length && changed(computer, 'docs/plain.md').length, 'the change on the computer');
    put('docs/note.md', 'changed');
    await until(() => changed(phone, 'docs/note.md').length && changed(computer, 'docs/note.md').length, 'the ordinary change');
    assert.ok(!JSON.stringify(phone).includes(MADE_UP));
    assert.deepEqual(phone.filter(m => /env|plain/i.test(m.path ?? '')), []);
  });
});

describe('the document of a gate', () => {
  const make = (at, headers, stepId, artifact) => ask(at, headers, 'POST', '/api/vision/gates', { flowId: 'f', stepId, artifact });

  test('goes to a phone as the sentence, by every route and on /ws/vision, and the phone can still decide', async () => {
    link('../.env', 'docs/plain.md');
    const at = await serve(true);
    const phone = await listen(at, '/ws/vision', phoneKey);
    const computer = await listen(at, '/ws/vision', OWN_KEY);
    assert.equal((await make(at, asComputer(), 'secret', 'docs/plain.md')).body.artifactSnapshot, null, 'no copy is kept');
    assert.equal((await make(at, asComputer(), 'open', 'docs/note.md')).body.artifactSnapshot, 'open text');
    fs.unlinkSync(path.join(root, 'docs/plain.md')); // the rule stays with the gate

    const id = encodeURIComponent('f:secret:1');
    const routes = ['/api/vision/gates', '/api/vision/gates?status=all', '/api/vision/items', '/api/vision/items?group=x', '/api/vision/gates/' + id];
    for (const route of routes) {
      const pick = body => (body.gates ?? [body]);
      const seen = await ask(at, asPhone(), 'GET', route);
      assert.ok(!seen.text.includes(MADE_UP) && !seen.text.includes('plain.md'), route);
      assert.equal(pick(seen.body).find(g => g.stepId === 'secret').artifactSnapshot, SENTENCE, route);
      if (pick(seen.body).length > 1) assert.equal(pick(seen.body).find(g => g.stepId === 'open').artifactSnapshot, 'open text', route);
      assert.equal(pick((await ask(at, asComputer(), 'GET', route)).body).find(g => g.stepId === 'secret').artifactSnapshot, null, route);
    }
    const again = await make(at, asPhone(), 'secret', 'docs/note.md');
    assert.deepEqual([again.status, again.body.artifactSnapshot], [200, SENTENCE]);

    const states = got => got.filter(m => m.type === 'visionState' && m.gates.length === 2);
    await until(() => states(phone).length && states(computer).length, 'the state on /ws/vision');
    const later = await listen(at, '/ws/vision', phoneKey);
    await until(() => later.some(m => m.type === 'hydrate'), 'the first state of a new page');
    assert.ok(!JSON.stringify([phone, later]).includes(MADE_UP));
    assert.ok(JSON.stringify(later).includes(SENTENCE));
    assert.ok(!JSON.stringify(computer).includes(MADE_UP), 'the computer opens the file itself, the gate carries no copy');

    const { reviewVersion } = (await ask(at, asPhone(), 'GET', '/api/vision/gates/' + id)).body;
    const decided = await ask(at, asPhone(), 'POST', '/api/vision/gates/' + id + '/resolve',
      { outcome: 'approve', reviewVersion, workspaceId: deriveId({ root }).id });
    assert.equal(decided.status, 200, decided.text);
    const resolved = await ask(at, asPhone(), 'GET', '/api/vision/gates?status=resolved');
    assert.equal(resolved.body.gates[0].artifactSnapshot, SENTENCE);
  });

  test('changed after the gate was opened: the phone learns that it changed, never the new text', async () => {
    link('../.env', 'docs/plain.md');
    const at = await serve(true);
    await make(at, asComputer(), 'secret', 'docs/plain.md');
    await make(at, asComputer(), 'open', 'docs/note.md');
    const later = 'NEW_' + MADE_UP;
    put('.env', later);
    put('docs/note.md', 'open text, second');

    const id = encodeURIComponent('f:secret:1');
    for (const route of ['/api/vision/gates', '/api/vision/gates?status=all', '/api/vision/gates/' + id]) {
      const secret = answer => (answer.body.gates ?? [answer.body]).find(g => g.stepId === 'secret');
      const seen = await ask(at, asPhone(), 'GET', route);
      assert.ok(!seen.text.includes(MADE_UP), route);
      assert.deepEqual([secret(seen).artifactSnapshot, secret(seen).artifactChange], [SENTENCE, 'changed'], route);
      const own = secret(await ask(at, asComputer(), 'GET', route));
      assert.deepEqual([own.artifactNow, own.artifactChange, own.reviewVersion], [undefined, 'changed', secret(seen).reviewVersion], route);
      const open = seen.body.gates?.find(g => g.stepId === 'open');
      if (open) assert.equal(open.artifactNow, 'open text, second', route);
    }
    assert.ok(!(await make(at, asPhone(), 'secret', 'docs/plain.md')).text.includes(MADE_UP), 'made again');
    const page = await listen(at, '/ws/vision', phoneKey);
    await until(() => page.some(m => m.type === 'hydrate'), 'the first state of a new page');
    assert.ok(!JSON.stringify(page).includes(MADE_UP));
  });

  test('and what changed in it: no text under any address, also when the file is an ordinary one by now', async () => {
    link('../.env', 'docs/plain.md');
    const at = await serve(true);
    await make(at, asComputer(), 'secret', 'docs/plain.md');
    await make(at, asComputer(), 'open', 'docs/note.md');
    put('docs/note.md', 'open text, second');
    const route = step => '/api/vision/gates/' + encodeURIComponent('f:' + step + ':1') + '/change';
    const own = await ask(at, asComputer(), 'GET', route('secret'));
    assert.deepEqual([own.body.state, own.body.after], ['withheld', null]);
    const { opened } = (await ask(at, asComputer(), 'GET', '/api/vision/gates/' + encodeURIComponent('f:secret:1'))).body.artifactVersions;
    const versions = [route('secret').replace(/change$/, 'versions/' + opened), route('secret') + '?to=' + opened];
    fs.unlinkSync(path.join(root, 'docs/plain.md'));
    put('docs/plain.md', 'ordinary by now');
    for (const address of [route('secret'), ...versions]) {
      const seen = await ask(at, asPhone(), 'GET', address);
      assert.ok(!seen.text.includes(MADE_UP) && !seen.text.includes('plain.md'), address);
    }
    assert.equal((await ask(at, asPhone(), 'GET', route('secret'))).body.reason, SENTENCE);
    const open = await ask(at, asPhone(), 'GET', route('open'));
    assert.equal(open.body.after.text, 'open text, second');
    assert.equal((await ask(at, asPhone(), 'GET', open.body.after.address)).body.text, 'open text, second');
  });

  test('is not read for a gate a phone makes', async () => {
    const at = await serve(true);
    const made = await make(at, asPhone(), 'mine', 'docs/.env.md');
    assert.ok(!made.text.includes(MADE_UP));
    assert.equal((await ask(at, asComputer(), 'GET', '/api/vision/gates/' + encodeURIComponent('f:mine:1'))).text.includes(MADE_UP), false);
  });
});

test('a phone does not get the text on the screen of the computer', async () => {
  const at = await serve(true);
  const answers = async (key, text) => {
    const ws = new WebSocket('ws://' + at.base + '/ws/vision?token=' + encodeURIComponent(key));
    sockets.push(ws);
    ws.on('message', data => {
      const msg = JSON.parse(data);
      if (msg.type === 'snapshotRequest') ws.send(JSON.stringify({ type: 'snapshotResponse', requestId: msg.requestId, snapshot: { text } }));
    });
    await new Promise(done => ws.on('open', done));
  };
  await answers(OWN_KEY, MADE_UP);
  assert.equal((await ask(at, asPhone(), 'GET', '/api/snapshot')).status, 503);
  await answers(phoneKey, 'phone page');
  assert.equal((await ask(at, asPhone(), 'GET', '/api/snapshot')).body.text, 'phone page');
  assert.equal((await ask(at, asComputer(), 'GET', '/api/snapshot')).body.text, MADE_UP);
});
