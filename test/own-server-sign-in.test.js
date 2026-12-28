/**
 * own-server-sign-in.test.js: with remote access on, the programs on this computer sign in to their own server
 * (C5-A15-3), and nobody else gets in.
 */
import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import express from 'express';
import { tmpdir } from 'node:os';
import { createAuthGate } from '../server/auth-middleware.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { probeWorkspace } from '../lib/server-probe.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KEY = 'the-key-of-this-server';
const store = { verifyAccessToken: () => ({ ok: false, reason: 'invalid' }) };

let server; let port; let gates; let seen; let cwd; let saved; let warned; let warn;

before(async () => {
  const app = express();
  app.use((req, _res, next) => { seen.push({ path: req.path, key: req.headers['x-compose-token'] }); next(); });
  app.use(express.json());
  // The server's own key stays KEY, whatever the program under test (in this same process) has in its environment.
  const gate = createAuthGate({ store, allowlist: ['/api/health'], streamPaths: [] });
  app.use((req, res, next) => {
    const theirs = process.env.COMPOSE_API_TOKEN;
    process.env.COMPOSE_API_TOKEN = KEY;
    try { gate(req, res, next); } finally { process.env.COMPOSE_API_TOKEN = theirs; }
  });
  app.get('/api/health', (_req, res) => res.json({ ok: true, remote: true }));
  app.get('/api/vision/items', (_req, res) => res.json({ items: [{ id: 'i1', lifecycle: { featureCode: 'SIGN-1' } }] }));
  app.post('/api/vision/gates', (req, res) => { gates.push(req.body); res.json({ id: 'g1' }); });
  app.get('/api/vision/gates', (_req, res) => res.json({ gates: [] }));
  app.get('/away', (_req, res) => res.redirect(`http://127.0.0.1:${port}/api/health`));
  server = http.createServer(app);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  port = server.address().port;
});
after(() => server.close());
beforeEach(() => {
  gates = []; seen = []; warned = [];
  cwd = mkdtempSync(join(tmpdir(), 'sign-in-'));
  mkdirSync(join(cwd, '.compose', 'data'), { recursive: true });
  writeFileSync(join(cwd, '.compose', 'compose.json'), '{"version":1}');
  saved = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = KEY;
  warn = console.warn; console.warn = (...a) => warned.push(a.join(' '));
});
afterEach(() => {
  console.warn = warn;
  if (saved === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = saved;
  rmSync(cwd, { recursive: true, force: true });
});

const writer = () => new VisionWriter(join(cwd, '.compose', 'data'), { port, workspaceId: 'w1' });
const direct = (headers) => fetch(`http://127.0.0.1:${port}/api/vision/items`, { headers }).then((r) => r.status);
/** The command line, with the server's key in its environment or not; its output is what the person reads. */
const compose = (args, env) => new Promise((done) => {
  const child = spawn(process.execPath, [join(ROOT, 'bin', 'compose.js'), ...args], {
    cwd, env: { ...process.env, COMPOSE_PORT: String(port), COMPOSE_API_TOKEN: '', ...env },
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => done({ code, out }));
});

describe('a local program and its own server with remote access on', () => {
  test('the question of a build reaches the server', async () => {
    assert.equal(await probeWorkspace(port, 'w1'), true);
    assert.equal(await writer().createGate('flow', 'design', 'i1', { summary: 'ok?' }), 'g1');
    assert.equal(gates.length, 1);
  });

  test('without the key and with a wrong one the server refuses, and the writer says so once, without the key', async () => {
    for (const key of ['', 'some-other-key']) {
      warned = [];
      process.env.COMPOSE_API_TOKEN = key;
      const w = writer();
      assert.equal(await probeWorkspace(port, 'w1'), false);
      assert.equal(await w.findFeatureItem('SIGN-1'), null);
      await w.findFeatureItem('SIGN-1');
      assert.equal(warned.length, 1);
      assert.match(warned[0], /asks for its key and did not let this command in/);
      if (key) assert.doesNotMatch(warned[0], new RegExp(key));
    }
  });

  test('the server lets in nobody new: no credential, a wrong one, through a tunnel', async () => {
    const tunnel = { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https', 'cf-connecting-ip': '203.0.113.9' };
    assert.equal(await direct({}), 401);
    assert.equal(await direct({ 'x-compose-token': 'wrong' }), 401);
    assert.equal(await direct(tunnel), 401);
    assert.equal(await direct({ ...tunnel, 'x-compose-token': 'wrong' }), 401);
  });

  test('the key goes to this computer only and follows no redirect', async () => {
    const { fetchOwnServer, ownKeyHeaders } = await import('../lib/own-server.js');
    assert.deepEqual(ownKeyHeaders('https://example.com/api'), {});
    assert.deepEqual(ownKeyHeaders('http://127.0.0.1.example.com/'), {});
    assert.deepEqual(ownKeyHeaders('http://localhost:4001/'), { 'x-compose-token': KEY });
    await assert.rejects(fetchOwnServer(port, '/away'));
    assert.deepEqual(seen.map((s) => s.path), ['/away']);
  });

  for (const args of [['gates', 'list'], ['loops', 'list', '--feature', 'SIGN-1']]) {
    test(`compose ${args[0]} ${args[1]} signs in, and says it in words when it cannot`, async () => {
      const ok = await compose(args, { COMPOSE_API_TOKEN: KEY });
      assert.ok(seen.length > 0 && seen.every((s) => s.key === KEY), ok.out);
      const refused = await compose(args, {});
      assert.equal(refused.code, 1);
      assert.match(refused.out, /COMPOSE_API_TOKEN is not set in this terminal/);
      const wrong = await compose(args, { COMPOSE_API_TOKEN: 'some-other-key' });
      assert.match(wrong.out, /is not the one Compose was started with/);
      assert.doesNotMatch(wrong.out, /some-other-key/);
    });
  }

  test('the tools of an agent sign in too', async () => {
    const before = process.env.COMPOSE_PORT;
    process.env.COMPOSE_PORT = String(port);
    try {
      const { toolKillFeature } = await import('../server/compose-mcp-tools.js');
      await toolKillFeature({ id: 'i1', reason: 'r' }).catch(() => {});
      assert.equal(seen.at(-1).key, KEY);
      process.env.COMPOSE_API_TOKEN = '';
      await assert.rejects(toolKillFeature({ id: 'i1', reason: 'r' }), /did not let this command in/);
    } finally { if (before === undefined) delete process.env.COMPOSE_PORT; else process.env.COMPOSE_PORT = before; }
  });
});
