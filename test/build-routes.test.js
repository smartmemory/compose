import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { appendBuildHistory, reviewedRetry } from '../lib/build-history.js';
/**
 * build-routes.test.js — POST /api/build/start, POST /api/build/abort.
 *
 * Run: node --test test/build-routes.test.js
 *
 * Coverage:
 *   - 401 without sensitive token
 *   - 400 when featureCode missing
 *   - 400 when mode is invalid
 *   - 200 on valid start (forwards mode/template/description correctly)
 *   - 409 when runBuild rejects with "already active"
 *   - 200 on abort with (dataDir, featureCode)
 *   - 400 on abort without featureCode
 */

import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { attachBuildRoutes } = await import(`${REPO_ROOT}/server/build-routes.js`);

const TOKEN = 'test-build-token';

// A start is recorded in the project, so every app here has a project of its own.
const PROJECT = mkdtempSync(resolve(tmpdir(), 'test_build_project_'));
after(() => rmSync(PROJECT, { recursive: true, force: true }));

function makeApp({ runBuild, abortBuild, getDataDir, getTargetRoot = () => PROJECT }) {
  const app = express();
  app.use(express.json());
  attachBuildRoutes(app, { runBuild, abortBuild, getDataDir, getTargetRoot });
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

describe('Build routes', () => {
  let _origToken;

  before(() => {
    _origToken = process.env.COMPOSE_API_TOKEN;
    process.env.COMPOSE_API_TOKEN = TOKEN;
  });

  after(() => {
    if (_origToken === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = _origToken;
  });

  let server;
  afterEach(() => { server?.close(); server = null; });

  test('finds an exact predecessor outside the page without mixing feature histories', async t => {
    const dir = mkdtempSync(resolve(tmpdir(), 'test_build_history_'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    server = await listen(makeApp({ getDataDir: () => dir }));
    const previous = { flowId: 'run-first', completedAt: '2026-06-11T10:00:00Z' };
    const first = { featureCode: 'TEST-A', status: 'aborted', ...previous };
    const next = { featureCode: 'TEST-A', flowId: 'run-next', status: 'complete', retryOf: previous };
    for (const row of [first, next, { ...first, featureCode: 'TEST-B' }]) appendBuildHistory(dir, row);
    const read = query => request(server, '/api/builds?limit=1&' + new URLSearchParams(query), { method: 'GET' });
    const recent = await read({ featureCode: 'TEST-A' });
    assert.deepEqual(recent.body.builds, [next]);
    const lookup = { featureCode: 'TEST-A', ...recent.body.builds[0].retryOf };
    assert.deepEqual((await read(lookup)).body.builds, [first]);
    assert.deepEqual((await read({ ...lookup, featureCode: 'TEST-C' })).body.builds, []);
    assert.equal((await read({ featureCode: '' })).status, 400);
    appendBuildHistory(dir, first);
    assert.equal((await read(lookup)).status, 409);
  });

  test('current build distinguishes idle, unreadable and active on disk', async t => {
    const dir = mkdtempSync(resolve(tmpdir(), 'test_build_state_'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    server = await listen(makeApp({ getDataDir: () => dir }));
    const read = () => request(server, '/api/build/state', { method: 'GET' });
    const file = resolve(dir, 'active-build.json');
    assert.deepEqual((await read()).body, { state: null, others: [] });
    for (const raw of ['{', '{}', 'null']) {
      writeFileSync(file, raw);
      assert.equal((await read()).status, 503);
    }
    const state = { featureCode: 'TEST-1', flowId: 'first', status: 'running' };
    writeFileSync(file, JSON.stringify(state));
    const old = (await read()).body.state;
    assert.deepEqual(old, { ...state, workflowRevision: 'not recorded', lastVerified: 'not recorded' });
    const facts = { workflowRevision: 'rev-1', lastVerified: null };
    writeFileSync(file, JSON.stringify({ ...state, ...facts }));
    assert.deepEqual((await read()).body, { state: { ...state, ...facts }, others: [] });
  });

  test('refuses changed, ambiguous and widened retry or resume requests before dispatch', async t => {
    const dir = mkdtempSync(resolve(tmpdir(), 'test_build_review_'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    server = await listen(makeApp({ getDataDir: () => dir, getTargetRoot: () => dir }));
    const retryOf = { flowId: 'run-first', completedAt: '2026-06-11T10:00:00Z' };
    const requestBody = { featureCode: 'TEST-1', mode: 'bug', retryOf };
    const row = { ...retryOf, featureCode: 'TEST-1', mode: 'bug', status: 'failed' };
    const refused = async body => {
      const response = await request(server, '/api/build/start', { body, headers: { 'x-compose-token': TOKEN } });
      assert.equal(response.status, 409);
      assert.match(response.body.error, /Retry no longer matches|Active run changed/);
    };
    await refused(requestBody);
    appendBuildHistory(dir, row);
    assert.deepEqual(reviewedRetry(dir, requestBody), retryOf);
    for (const change of [{ mode: 'all' }, { mode: 'feature' }, { resume: true }, { description: 'changed' },
      { retryOf: { ...retryOf, flowId: 'wrong' } }, { retryOf: null }]) await refused({ ...requestBody, ...change });
    appendBuildHistory(dir, row);
    await refused(requestBody);
    appendBuildHistory(dir, { ...row, flowId: 'run-next', status: 'complete' });
    await refused(requestBody);
    writeFileSync(resolve(dir, 'active-build.json'), JSON.stringify({ ...row, flowId: 'run-next' }));
    await refused({ featureCode: 'TEST-1', mode: 'bug', resume: true, expectedFlowId: retryOf.flowId });
  });

  test('a fix that was stopped does not go on, and the answer says so in words', async t => {
    const dir = mkdtempSync(resolve(tmpdir(), 'test_build_stopped_'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(resolve(dir, 'active-build.json'), JSON.stringify({ featureCode: 'TEST-1', mode: 'bug', flowId: 'run-1', status: 'running' }));
    const warned = t.mock.method(console, 'warn', () => {});
    server = await listen(makeApp({ getDataDir: () => dir, getTargetRoot: () => dir, runBuild: async () => {
      throw Object.assign(new Error('Flow run-1 was cancelled; it cannot be resumed. Run with --fresh to start a new build.'), { code: 'FLOW_CANCELLED' });
    } }));
    const { status, body } = await request(server, '/api/build/start', {
      body: { featureCode: 'TEST-1', mode: 'bug', resume: true, expectedFlowId: 'run-1' }, headers: { 'x-compose-token': TOKEN } });
    assert.equal(status, 409);
    assert.equal(body.error, 'This fix was stopped, so it cannot go on where it was. To do it again, start it as a new fix.');
    assert.ok(warned.mock.calls.some(({ arguments: [text] }) => text.includes('Flow run-1 was cancelled')), 'the raw text is in the console');
  });

  describe('an earlier build runs its own workflow again', () => {
    const at = '2026-12-25T07:00:00Z';
    const finished = { featureCode: 'RD-3', mode: 'feature', flowId: 'run-1', status: 'complete', completedAt: at, task: 'Check the folder', workflow: 'local_check' };
    async function desk(t, rows, { active, run = async () => ({ ok: true }) } = {}) {
      const dir = mkdtempSync(resolve(tmpdir(), 'test_build_again_'));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      mkdirSync(resolve(dir, 'pipelines'));
      writeFileSync(resolve(dir, 'pipelines/local_check.stratum.yaml'), 'version: 1\n');
      if (active) writeFileSync(resolve(dir, 'active-build.json'), JSON.stringify(active));
      const started = []; const previewed = [];
      const app = express();
      app.use(express.json());
      attachBuildRoutes(app, { getDataDir: () => dir, getTargetRoot: () => dir,
        runBuild: async (code, opts) => { started.push({ code, ...opts }); return run(dir, opts); },
        previewRetry: async (code, opts) => { previewed.push(opts); return { state: 'ready' }; } });
      for (const row of rows) appendBuildHistory(dir, row);
      server = await listen(app);
      return { dir, started, previewed, send: (body) => request(server, '/api/build/start', { body, headers: { 'x-compose-token': TOKEN } }) };
    }
    const again = { flowId: 'run-1', completedAt: at };

    test('Start again: the workflow, the task and the agents of that build, from the beginning', async (t) => {
      const d = await desk(t, [{ ...finished, implementer: 'codex', reviewer: 'claude' }]);
      assert.equal((await d.send({ featureCode: 'RD-3', mode: 'feature', again })).status, 200);
      const [{ template, description, fresh, implementer, reviewer }] = d.started;
      assert.deepEqual([template, description, fresh, implementer, reviewer], ['local_check', 'Check the folder', true, 'codex', 'claude']);
    });

    test('Retry: preview and start both use the workflow of the failed build', async (t) => {
      const d = await desk(t, [{ ...finished, status: 'failed' }]);
      await request(server, '/api/build/retry-preview?' + new URLSearchParams({ featureCode: 'RD-3', mode: 'feature', ...again }), { method: 'GET' });
      assert.equal(d.previewed[0].template, 'local_check');
      assert.equal((await d.send({ featureCode: 'RD-3', mode: 'feature', retryOf: again })).status, 200);
      assert.equal(d.started[0].template, 'local_check');
    });

    test('Go on: the workflow of the build that stopped, and nothing when another build came in between', async (t) => {
      const active = { featureCode: 'RD-3', flowId: 'run-1', mode: 'feature', status: 'limit_reached', specPath: 'pipelines/local_check.stratum.yaml' };
      const d = await desk(t, [], { active });
      assert.equal((await d.send({ featureCode: 'RD-3', mode: 'feature', expectedFlowId: 'run-1' })).status, 200);
      assert.equal(d.started[0].template, 'local_check');
      assert.equal(d.started[0].resume, true);
      assert.equal(d.started[0].resumeFlowId, 'run-1');
      assert.equal((await d.send({ featureCode: 'RD-3', mode: 'feature', expectedFlowId: 'run-0' })).status, 409);
      assert.equal(d.started.length, 1);
    });

    for (const status of ['aborted', 'failed', 'complete', 'running', 'killed']) {
      test('Go on cannot replace a build now marked ' + status, async t => {
        const d = await desk(t, [], { active: { ...finished, status, specPath: 'pipelines/local_check.stratum.yaml' } });
        const response = await d.send({ featureCode: 'RD-3', mode: 'feature', expectedFlowId: finished.flowId });
        assert.equal(response.status, 409);
        assert.equal(d.started.length, 0);
      });
    }

    test('the standard workflow stays the standard start, with its own sizing', async (t) => {
      const d = await desk(t, [{ ...finished, workflow: 'build' }]);
      await d.send({ featureCode: 'RD-3', mode: 'feature', again });
      assert.deepEqual([d.started.length, d.started[0].template], [1, undefined]);
    });

    test('starts nothing and says why when the workflow is not known, is gone, or the build is not in the list', async (t) => {
      const { workflow, ...unknown } = finished;
      const d = await desk(t, [{ ...unknown, flowId: 'run-u' }, { ...finished, flowId: 'run-g', workflow: 'deleted' }, { ...unknown, flowId: 'run-r', status: 'failed' }]);
      const why = async (more) => { const r = await d.send({ featureCode: 'RD-3', mode: 'feature', ...more }); assert.equal(r.status, 409); return r.body.error; };
      assert.match(await why({ again: { flowId: 'run-u', completedAt: at } }), /no record of the workflow.*Nothing was started.*Open the work item/);
      assert.match(await why({ again: { flowId: 'run-g', completedAt: at } }), /workflow deleted is no longer in this project.*Nothing was started/);
      assert.match(await why({ again: { flowId: 'run-x', completedAt: at } }), /not in the list of past builds/);
      const blocked = await request(server, '/api/build/retry-preview?' + new URLSearchParams({ featureCode: 'RD-3', mode: 'feature', flowId: 'run-r', completedAt: at }), { method: 'GET' });
      assert.equal(blocked.body.state, 'blocked');
      assert.match(blocked.body.why, /no record of the workflow/);
      assert.match(await why({ retryOf: { flowId: 'run-r', completedAt: at } }), /no record of the workflow/);
      assert.deepEqual(d.started, []);
    });

    test('a start that died before its run is known by its receipt, and starts the same again', async (t) => {
      const died = { featureCode: 'RD-3', mode: 'feature', flowId: null, status: 'failed', completedAt: '2026-12-25T08:00:00Z', task: 'Check the folder' };
      const d = await desk(t, [finished], { run: async (dir, { startRequest }) => {
        appendBuildHistory(dir, { ...died, startRequest });
        throw new Error('engine is not there');
      } });
      assert.equal((await d.send({ featureCode: 'RD-3', mode: 'feature', again })).status, 500);
      const { body } = await request(server, '/api/builds?limit=1', { method: 'GET' });
      assert.equal(body.builds[0].workflow, 'local_check');
      await d.send({ featureCode: 'RD-3', mode: 'feature', retryOf: { flowId: null, completedAt: died.completedAt } });
      assert.equal(d.started[1].template, 'local_check');
    });
  });

  test('POST /api/build/start without token returns 401', async () => {
    server = await listen(makeApp({
      runBuild: async () => ({ ok: true }),
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      body: { featureCode: 'F-1' },
    });
    assert.equal(res.status, 401);
  });

  test('POST /api/build/start without featureCode returns 400', async () => {
    server = await listen(makeApp({
      runBuild: async () => ({ ok: true }),
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: {},
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /featureCode/);
  });

  test('POST /api/build/start with invalid mode returns 400', async () => {
    server = await listen(makeApp({
      runBuild: async () => ({ ok: true }),
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { featureCode: 'F-1', mode: 'fix' },
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /feature.*bug/i);
  });

  test('POST /api/build/start with mode=feature calls runBuild and returns result', async () => {
    let captured = null;
    server = await listen(makeApp({
      runBuild: async (featureCode, opts) => {
        captured = { featureCode, opts };
        return { started: true, featureCode };
      },
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { featureCode: 'F-1', mode: 'feature', description: 'do the thing' },
    });
    assert.equal(res.status, 200);
    assert.equal(captured.featureCode, 'F-1');
    assert.equal(captured.opts.mode, 'feature');
    assert.equal(captured.opts.description, 'do the thing');
    assert.equal(captured.opts.template, undefined, 'feature mode should not pass template');
    assert.equal(res.body.started, true);
  });

  test('POST /api/build/start with mode=bug forwards template=bug-fix', async () => {
    let captured = null;
    server = await listen(makeApp({
      runBuild: async (featureCode, opts) => { captured = { featureCode, opts }; return { ok: true }; },
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { featureCode: 'BUG-7', mode: 'bug', description: 'reproduce X' },
    });
    assert.equal(res.status, 200);
    assert.equal(captured.opts.mode, 'bug');
    assert.equal(captured.opts.template, 'bug-fix');
    assert.equal(captured.opts.description, 'reproduce X');
  });

  test('POST /api/build/start when build is already active returns 409', async () => {
    server = await listen(makeApp({
      runBuild: async () => { throw new Error('Build is already active for F-1'); },
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { featureCode: 'F-1' },
    });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /already active/i);
  });

  test('POST /api/build/start surfaces other runBuild errors as 500', async () => {
    server = await listen(makeApp({
      runBuild: async () => { throw new Error('disk full'); },
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/start', {
      headers: { 'x-compose-token': TOKEN },
      body: { featureCode: 'F-1' },
    });
    assert.equal(res.status, 500);
    assert.equal(res.body.error, 'disk full');
  });

  test('POST /api/build/abort without featureCode returns 400', async () => {
    server = await listen(makeApp({
      runBuild: async () => ({ ok: true }),
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/abort', {
      headers: { 'x-compose-token': TOKEN },
      body: {},
    });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /featureCode/);
  });

  test('POST /api/build/abort without token returns 401', async () => {
    server = await listen(makeApp({
      runBuild: async () => ({ ok: true }),
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/x',
    }));
    const res = await request(server, '/api/build/abort', {
      body: { featureCode: 'F-1' },
    });
    assert.equal(res.status, 401);
  });

  test('POST /api/build/abort calls abortBuild(dataDir, featureCode, projectRoot)', async () => {
    let captured = null;
    server = await listen(makeApp({
      runBuild: async () => ({ ok: true }),
      // C2: the route must thread the ACTIVE PROJECT ROOT into abortBuild so the
      // engine is resolved from the project's capabilities, not process.cwd().
      abortBuild: async (dataDir, featureCode, cwd) => {
        captured = { dataDir, featureCode, cwd };
        return { aborted: true, featureCode };
      },
      getDataDir: () => '/tmp/test-data-dir',
      getTargetRoot: () => '/tmp/test-project-root',
    }));
    const res = await request(server, '/api/build/abort', {
      headers: { 'x-compose-token': TOKEN },
      body: { featureCode: 'F-2' },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(captured, { dataDir: '/tmp/test-data-dir', featureCode: 'F-2', cwd: '/tmp/test-project-root' });
    assert.equal(res.body.aborted, true);
  });

  // COMP-COCKPIT-3 — GET /api/builds
  test('GET /api/builds returns archived records, newest first, no token required', async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'builds-route-'));
    writeFileSync(join(dir, 'build-history.jsonl'),
      JSON.stringify({ featureCode: 'A', status: 'complete' }) + '\n' +
      JSON.stringify({ featureCode: 'B', status: 'failed' }) + '\n');
    try {
      server = await listen(makeApp({
        runBuild: async () => ({ ok: true }),
        abortBuild: async () => ({ ok: true }),
        getDataDir: () => dir,
      }));
      const res = await request(server, '/api/builds', { method: 'GET' });
      assert.equal(res.status, 200);
      assert.equal(res.body.builds.length, 2);
      assert.equal(res.body.builds[0].featureCode, 'B', 'newest first');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('GET /api/builds returns empty array when no history exists', async () => {
    server = await listen(makeApp({
      runBuild: async () => ({ ok: true }),
      abortBuild: async () => ({ ok: true }),
      getDataDir: () => '/tmp/no-such-builds-dir-xyz',
    }));
    const res = await request(server, '/api/builds', { method: 'GET' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.builds, []);
  });
});
