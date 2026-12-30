/**
 * build-all-gsd-routes.test.js — POST /api/build/start modes 'all' and 'gsd'.
 *
 * Run: node --test test/build-all-gsd-routes.test.js
 *
 * Covers the PARITY-8 additions to attachBuildRoutes:
 *   - mode=all calls runBuildAll and needs no featureCode
 *   - mode=gsd calls runGsd with the featureCode
 *   - mode=gsd with no featureCode → 400 featureCode required
 *   - runBuildAll/runGsd errors surface as 500
 */

import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { attachBuildRoutes } = await import(`${REPO_ROOT}/server/build-routes.js`);

const TOKEN = 'test-gsd-token';

/** A project whose COMP-X-1 is ready for GSD, whose COMP-X-2 has no blueprint and whose roadmap also names COMP-X-3. */
const project = mkdtempSync(join(tmpdir(), 'gsd-routes-'));
const features = join(project, 'docs/features');
for (const code of ['COMP-X-1', 'COMP-X-2']) {
  mkdirSync(join(features, code), { recursive: true });
  writeFileSync(join(features, code, 'feature.json'), JSON.stringify({ code, status: 'PLANNED', title: 'Title of ' + code }));
}
writeFileSync(join(features, 'COMP-X-1/blueprint.md'), '# Blueprint\n');
writeFileSync(join(project, 'ROADMAP.md'), '# Roadmap\n\n## Phase 1: Desk\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | COMP-X-3 | Only a row | PLANNED |\n');

function makeApp(deps) {
  deps = { getTargetRoot: () => project, ...deps };
  const app = express();
  app.use(express.json());
  attachBuildRoutes(app, deps);
  return app;
}

function listen(app) {
  return new Promise((res) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => res(server));
  });
}

function request(server, urlPath, { method = 'POST', body, headers = {} } = {}) {
  const port = server.address().port;
  const data = body ? JSON.stringify(body) : null;
  const opts = {
    hostname: '127.0.0.1', port, path: urlPath, method,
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
        let parsed = buf;
        try { parsed = JSON.parse(buf); } catch {}
        res({ status: response.statusCode, body: parsed });
      });
    });
    req.on('error', rej);
    if (data) req.write(data);
    req.end();
  });
}

describe('Build-all / GSD routes (PARITY-8)', () => {
  let _origToken;

  before(() => {
    _origToken = process.env.COMPOSE_API_TOKEN;
    process.env.COMPOSE_API_TOKEN = TOKEN;
  });

  after(() => {
    if (_origToken === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = _origToken;
  });

  after(() => rmSync(project, { recursive: true, force: true }));

  let server;
  afterEach(() => { server?.close(); server = null; });

  test('mode=all calls runBuildAll and needs no featureCode', async () => {
    let called = false;
    server = await listen(makeApp({
      runBuildAll: async () => { called = true; return { ok: true, started: 3 }; },
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { mode: 'all' },
    });
    assert.equal(res.status, 200);
    assert.equal(called, true);
    assert.equal(res.body.started, 3);
  });

  test('a completed batch without skips returns the same result as its stored receipt', async () => {
    const built = ['COMP-X-3'];
    server = await listen(makeApp({ runBuildAll: async () => ({ built }), getDataDir: () => join(project, '.compose/data') }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN }, body: { mode: 'all', features: built },
    });
    assert.equal(res.status, 200);
    const expected = { state: 'ended', outcome: 'complete', built, failed: [], skipped: [], busy: [] };
    assert.deepEqual(res.body.startResult, expected);
    const status = await request(server, '/api/build/start-status?request=' + res.body.request, { method: 'GET' });
    assert.equal(status.status, 200);
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(status.body.receipt[key], value, key);
  });

  test('mode=all returns {ok:true} when runBuildAll resolves undefined', async () => {
    server = await listen(makeApp({
      runBuildAll: async () => undefined,
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { mode: 'all' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
  });

  test('the list is told before the start, and the start builds exactly the list that was sent', async () => {
    let seen = null;
    server = await listen(makeApp({ runBuildAll: async (opts) => { seen = opts; return { ok: true }; }, getDataDir: () => '/tmp/x' }));
    const list = await request(server, '/api/build/all-check', { method: 'GET' });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.order.map((row) => row.code), ['COMP-X-3']);
    assert.equal(list.body.policy, 'legacy-order');
    assert.deepEqual(list.body.order[0].prerequisites, []);
    assert.ok('approvals' in list.body, 'C9-G07-9: the question says which approvals wait');
    const start = (features) => request(server, '/api/build/start', { headers: { 'x-compose-token': TOKEN }, body: { mode: 'all', features } });
    assert.equal((await start(['COMP-X-3'])).status, 200);
    assert.deepEqual(seen.features, ['COMP-X-3']);
    seen = null;
    assert.equal((await start([])).status, 400, 'an empty list is not "everything"');
    assert.equal(seen, null);
  });

  test('one bad entry is explained by both page checks without refusing unrelated work', async t => {
    const root = mkdtempSync(join(tmpdir(), 'test_compose_partial_'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, '.compose'));
    writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ version: 2 }));
    const codes = ['A-1', 'B-1', 'C-1', 'D-1', 'E-1'];
    const byCode = [['B-1'], ['A-1'], [], 'bad', ['D-1']];
    writeFileSync(join(root, 'ROADMAP.md'), ['# Roadmap', '', '## Phase 1', '', '| ID | Item | Status |', '|---|---|---|',
      ...codes.map(code => '| ' + code + ' | Example | PLANNED |'), ''].join('\n'));
    for (const [i, code] of codes.entries()) {
      const dir = join(root, 'docs/features', code);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'feature.json'), JSON.stringify({ code, status: 'PLANNED', depends_on: byCode[i] }));
    }
    server = await listen(makeApp({ getTargetRoot: () => root, getDataDir: () => join(root, '.compose/data') }));
    const check = code => request(server, '/api/build/feature-check?featureCode=' + code, { method: 'GET' });
    const list = await request(server, '/api/build/all-check', { method: 'GET' });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.order.map(row => row.code), ['C-1']);
    assert.equal((await check('C-1')).body.state, 'ready');
    assert.equal(list.body.leftOut.length, 4);
    for (const row of list.body.leftOut) {
      const single = (await check(row.code)).body;
      assert.equal(single.state, 'held');
      const reason = ['A-1', 'B-1'].includes(row.code) ? /A-1 -> B-1 -> A-1/ : /D-1.*feature.json/;
      assert.match(row.why, reason);
      assert.match(single.why, reason);
    }
  });

  test('mode=gsd calls runGsd with the featureCode', async () => {
    let seen = null;
    server = await listen(makeApp({
      runGsd: async (code) => { seen = code; return { ok: true }; },
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { mode: 'gsd', featureCode: 'COMP-X-1' },
    });
    assert.equal(res.status, 200);
    assert.equal(seen, 'COMP-X-1');
  });

  test('mode=gsd with no featureCode returns 400', async () => {
    server = await listen(makeApp({
      runGsd: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { mode: 'gsd' },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /featureCode/i);
  });

  test('forwards cwd=getTargetRoot() to the runners (binds dispatch to active project)', async () => {
    let allOpts = null;
    let gsdOpts = null;
    server = await listen(makeApp({
      runBuildAll: async (o) => { allOpts = o; return { ok: true }; },
      runGsd: async (_c, o) => { gsdOpts = o; return { ok: true }; },
      getDataDir: () => '/tmp/x',
      getTargetRoot: () => project,
    }));
    await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { mode: 'all' },
    });
    await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { mode: 'gsd', featureCode: 'COMP-X-1' },
    });
    assert.equal(allOpts.cwd, project);
    assert.equal(gsdOpts.cwd, project);
  });

  test('mode=gsd concurrent-run refusal surfaces as 409, not 500', async () => {
    server = await listen(makeApp({
      runGsd: async () => {
        throw new Error('runGsd: another gsd run owns COMP-X-1 (pid 123 alive). Refusing to start a concurrent run.');
      },
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { mode: 'gsd', featureCode: 'COMP-X-1' },
    });
    assert.equal(res.status, 409);
  });

  test('runBuildAll error surfaces as 500', async () => {
    server = await listen(makeApp({
      runBuildAll: async () => { throw new Error('boom'); },
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { mode: 'all' },
    });
    assert.equal(res.status, 500);
    assert.match(res.body.error, /boom/);
  });

  test('mode=gsd refuses a code it does not know, or cannot start, in plain words and starts nothing', async () => {
    const started = [];
    server = await listen(makeApp({ runGsd: async (code) => { started.push(code); return { ok: true }; }, getDataDir: () => '/tmp/x' }));
    const start = (featureCode) => request(server, '/api/build/start', { headers: { 'x-compose-token': TOKEN }, body: { mode: 'gsd', featureCode } });
    const check = (featureCode) => request(server, '/api/build/gsd-check?featureCode=' + encodeURIComponent(featureCode), { method: 'GET' });
    for (const [code, status, words] of [
      ['NOT-A-CODE', 404, /This project has no feature NOT-A-CODE\. Nothing was started/],
      ['comp-x-1', 404, /no feature comp-x-1/], // another spelling is another code, also on a disk that does not tell them apart
      ['../features/COMP-X-1', 404, /no feature/],
      ['..', 404, /no feature/],
      ['COMP-X-2', 409, /COMP-X-2 has no blueprint yet.*Build COMP-X-2 first/],
      ['COMP-X-3', 409, /COMP-X-3 has no blueprint yet/],
    ]) {
      for (const answer of [await start(code), await check(code)]) {
        assert.equal(answer.status, status, `${code}: ${JSON.stringify(answer.body)}`);
        assert.match(answer.body.error, words);
        assert.ok(!answer.body.error.includes(project), 'no path in the words');
      }
    }
    assert.deepEqual(started, []);
    assert.deepEqual((await check('COMP-X-1')).body, { featureCode: 'COMP-X-1', title: 'Title of COMP-X-1' });
    assert.equal((await start('COMP-X-1')).status, 200);
    assert.deepEqual(started, ['COMP-X-1']);
  });

  test('features that cannot be read are not "no such feature": nothing starts and the words say so', { skip: process.getuid?.() === 0 }, async (t) => {
    const started = [];
    server = await listen(makeApp({ runGsd: async (code) => { started.push(code); return { ok: true }; }, getDataDir: () => '/tmp/x' }));
    chmodSync(features, 0o000);
    t.after(() => chmodSync(features, 0o755));
    const answer = await request(server, '/api/build/start', { headers: { 'x-compose-token': TOKEN }, body: { mode: 'gsd', featureCode: 'COMP-X-1' } });
    assert.equal(answer.status, 503, JSON.stringify(answer.body));
    assert.match(answer.body.error, /cannot be read.*Nothing was started/);
    assert.deepEqual(started, []);
  });
});
