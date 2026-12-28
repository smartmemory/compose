/**
 * graph-export-routes.test.js — COMP-COCKPIT-10 (S02): graph export routes
 * wired, orphan vision routes removed.
 *
 * Run: node --test test/graph-export-routes.test.js
 *
 * Coverage:
 *   - GET  /api/export/roadmap-graph returns HTML (content-type html, non-empty body)
 *   - POST /api/export/roadmap-graph/save writes docs/roadmap-graph.html under a
 *     tmp target root and returns { ok: true, path }
 *   - Deleted orphan routes 404: GET /api/vision/blocked, POST /api/vision/ui,
 *     POST /api/plan/parse
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { attachGraphExportRoutes } = await import(`${REPO_ROOT}/server/graph-export.js`);
const { attachVisionRoutes } = await import(`${REPO_ROOT}/server/vision-routes.js`);
const { switchProject, getTargetRoot } = await import(`${REPO_ROOT}/server/project-root.js`);

// ─── Harness ────────────────────────────────────────────────────────────────

function makeStore() {
  const items = new Map();
  const item = {
    id: 'item-1',
    type: 'feature',
    title: 'TEST-1',
    status: 'planned',
    description: 'TEST-1 test feature\nA feature for export tests </script><b>',
    lifecycle: { featureCode: 'TEST-1' },
  };
  items.set(item.id, item);
  // Done, and named only by its record; a plain task without a feature code.
  items.set('item-2', { id: 'item-2', type: 'feature', title: 'TEST-2', status: 'complete', lifecycle: { featureCode: 'TEST-2' }, record: { title: 'Read the price list', priority: null } });
  items.set('item-3', { id: 'item-3', type: 'task', title: 'Pay the printer', status: 'planned', group: 'mail' });
  const connections = new Map();
  return {
    items,
    connections,
    getState() {
      return { items: Array.from(items.values()), connections: Array.from(connections.values()) };
    },
    createItem() { throw new Error('not used'); },
    updateItem() {},
  };
}

function listen(app) {
  return new Promise((res) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => res(server));
  });
}

function request(server, urlPath, { method = 'GET', body, headers = {} } = {}) {
  const port = server.address().port;
  const data = body ? JSON.stringify(body) : null;
  const opts = {
    hostname: '127.0.0.1',
    port,
    path: urlPath,
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
      ...headers,
    },
  };
  return new Promise((res, rej) => {
    const req = http.request(opts, (response) => {
      let buf = '';
      response.on('data', d => buf += d);
      response.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch { /* not JSON */ }
        res({ status: response.statusCode, headers: response.headers, text: buf, json });
      });
    });
    req.on('error', rej);
    if (data) req.write(data);
    req.end();
  });
}

// ─── Tests ──────────────────────────────────────────────────────────────────

const TOKEN = 'test-export-token';

describe('graph export routes (COMP-COCKPIT-10)', () => {
  let server;
  let tmpRoot;
  let originalRoot;
  let _origToken;

  before(async () => {
    originalRoot = getTargetRoot();
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'graph-export-routes-'));
    switchProject(tmpRoot);
    _origToken = process.env.COMPOSE_API_TOKEN;
    process.env.COMPOSE_API_TOKEN = TOKEN;

    const app = express();
    app.use(express.json());
    const store = makeStore();
    const { requireSensitiveToken } = await import(`${REPO_ROOT}/server/security.js`);
    attachGraphExportRoutes(app, { store, requireSensitiveToken });
    attachVisionRoutes(app, {
      store,
      scheduleBroadcast: () => {},
      broadcastMessage: () => {},
      projectRoot: tmpRoot,
    });
    server = await listen(app);
  });

  after(() => {
    server?.close();
    switchProject(originalRoot);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    if (_origToken === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = _origToken;
  });

  test('GET /api/export/roadmap-graph returns non-empty HTML', async () => {
    const res = await request(server, '/api/export/roadmap-graph');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/html/);
    assert.ok(res.text.length > 0, 'body should be non-empty');
    assert.match(res.text, /<html/i);
  });

  test('POST /api/export/roadmap-graph/save without token returns 401', async () => {
    const res = await request(server, '/api/export/roadmap-graph/save', { method: 'POST' });
    assert.equal(res.status, 401);
  });

  test('POST /api/export/roadmap-graph/save writes docs/roadmap-graph.html and returns {ok, path}', async () => {
    const res = await request(server, '/api/export/roadmap-graph/save', {
      method: 'POST',
      headers: { 'x-compose-token': TOKEN },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    const expected = path.join(tmpRoot, 'docs', 'roadmap-graph.html');
    assert.equal(res.json.path, expected);
    assert.ok(fs.existsSync(expected), 'roadmap-graph.html should exist on disk');
    const written = fs.readFileSync(expected, 'utf-8');
    assert.match(written, /<html/i);
  });

  // F-05: the file may be the person's own. Nothing replaces it before they agree, and only the file they agreed to.
  test('saving never replaces a file nobody agreed to replace', async () => {
    const file = path.join(tmpRoot, 'docs', 'roadmap-graph.html');
    const save = (body) => request(server, '/api/export/roadmap-graph/save', { method: 'POST', headers: { 'x-compose-token': TOKEN }, body });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'my own page');

    const asked = await save({});
    assert.equal(asked.status, 409);
    assert.equal(asked.json.code, 'file_exists');
    assert.equal(asked.json.file, 'docs/roadmap-graph.html');
    assert.equal(fs.readFileSync(file, 'utf8'), 'my own page');

    fs.writeFileSync(file, 'my own page, edited meanwhile');
    const changed = await save({ replace: asked.json.fileVersion });
    assert.equal(changed.status, 409);
    assert.equal(changed.json.code, 'file_changed');
    assert.equal(fs.readFileSync(file, 'utf8'), 'my own page, edited meanwhile');

    const saved = await save({ replace: changed.json.fileVersion });
    assert.equal(saved.status, 200);
    assert.match(fs.readFileSync(file, 'utf8'), /<html/i);
    assert.match(saved.json.revision, /^[0-9a-f]{12,}$/);
    assert.ok(fs.readFileSync(file, 'utf8').includes(saved.json.revision.slice(0, 8)), 'the file names the revision too');
    fs.rmSync(file);
    assert.equal((await save({ replace: saved.json.fileVersion })).status, 200, 'a file that is gone has nothing to lose');
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['roadmap-graph.html'], 'no lock or half file stays');
  });

  // F-04: the export is what the person sees: the chosen items, by title, with project, time, revision and filter.
  test('the export holds the chosen items only and says what it is', async () => {
    const res = await request(server, '/api/export/roadmap-graph', { method: 'POST', body: { ids: ['item-2', 'item-3'], filter: 'Status: All. Hidden groups: mail' } });
    assert.equal(res.status, 200);
    const nodes = JSON.parse(res.text.match(/const nodes = (\[[\s\S]*?\]);\n/)[1]);
    assert.deepEqual(nodes.map((n) => n.name).sort(), ['Pay the printer', 'Read the price list']);
    assert.match(res.text, /2 of 3 items/);
    assert.match(res.text, /Status: All\. Hidden groups: mail/);
    assert.match(res.text, /Map version [0-9a-f]{8}/);
    assert.match(res.text, new RegExp(String(new Date().getFullYear())));
    assert.ok(res.text.includes(path.basename(tmpRoot)), 'names the project');

    const whole = await request(server, '/api/export/roadmap-graph');
    assert.match(whole.text, /all 3 items/i);
    const gone = await request(server, '/api/export/roadmap-graph', { method: 'POST', body: { ids: ['item-2', 'nope'] } });
    assert.equal(gone.status, 409);
    assert.equal((await request(server, '/api/export/roadmap-graph', { method: 'POST', body: { ids: 'item-2' } })).status, 400);
  });

  test('words of a person cannot run as code in the export', async () => {
    const res = await request(server, '/api/export/roadmap-graph', { method: 'POST', body: { ids: ['item-1'], filter: '<img src=x onerror=alert(1)>' } });
    assert.equal(res.status, 200);
    assert.ok(!res.text.includes('<img src=x'));
    assert.ok(!res.text.includes('</script><b>'), 'a title cannot end the script either');
  });

  test('GET /api/vision/blocked is removed (404)', async () => {
    const res = await request(server, '/api/vision/blocked');
    assert.equal(res.status, 404);
  });

  test('POST /api/vision/ui is removed (404)', async () => {
    const res = await request(server, '/api/vision/ui', { method: 'POST', body: { lens: 'x' } });
    assert.equal(res.status, 404);
  });

  test('POST /api/plan/parse is removed (404)', async () => {
    const res = await request(server, '/api/plan/parse', { method: 'POST', body: { filePath: 'docs/x.md' } });
    assert.equal(res.status, 404);
  });
});
