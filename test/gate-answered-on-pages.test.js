/**
 * One approval, two pages (acceptance faults A07-X13 and A07-X14): Compose's own list and the Stratum page inside Compose.
 * The first answer counts, the second is told so in plain words, and nothing is called answered when no program would go on.
 * The engine, its command and the routes are real; the program that waits is a record with the number of a real process.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';

import { pollUntil } from './helpers/poll-until.js';
import { TS_CLI_BIN, TS_MCP_BIN } from './helpers/stratum-test-bin.js';

const stateRoot = mkdtempSync(join(tmpdir(), 'compose-gate-pages-'));
Object.assign(process.env, { STRATUM_STATE_ROOT: stateRoot, COMPOSE_STRATUM_TS_CLI_BIN: TS_CLI_BIN, COMPOSE_PORT: '65534' });

const { createStratumRouter } = await import('../server/stratum-api.js');
const { attachStratumUiRoutes } = await import('../server/stratum-ui-routes.js');
const { attachVisionRoutes } = await import('../server/vision-routes.js');
const { VisionStore } = await import('../server/vision-store.js');
const { resolveStratumUiDir } = await import('../lib/stratum-ui-link.js');
const { StratumMcpClient } = await import('../lib/stratum-mcp-client.js');
const { VisionWriter } = await import('../lib/vision-writer.js');
const { stampDriver } = await import('../lib/build-stop.js');
const { gateInEngine } = await import('../lib/flow-state.js');
const { ROOT_HEADER } = await import('../lib/workspace-binding.js');
const { VisionServer } = await import('../server/vision-server.js');

const uiDir = resolveStratumUiDir();
const SPEC = {
  version: 1,
  contracts: { Result: { value: 'string' } },
  flows: { entry: 'main', main: {
    max_rounds: 5,
    input: { name: 'string' },
    output: { from: '${work.output}', contract: 'Result' },
    steps: [
      { id: 'work', do: 'work ${input.name}', out: 'Result' },
      { id: 'review', after: ['work'], gate: { on_approve: null, on_revise: 'work', on_kill: null } },
    ],
  } },
};

const engine = new StratumMcpClient();
await engine.connect({ command: process.execPath, args: [TS_MCP_BIN], env: { ...process.env } });
const gone = spawn(process.execPath, ['-e', '']); // a program that has ended
await once(gone, 'exit');
const open = [];
after(async () => {
  for (const server of open) server.close();
  await engine.close();
  rmSync(stateRoot, { recursive: true, force: true });
});

/** A run that waits for its approval, Compose's record of it, and both pages. `program`: 'alive' or 'gone'. */
async function waiting(t, { program = 'alive', mode = 'new' } = {}) {
  process.env.COMPOSE_PORT = '65534'; // no server yet
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'compose-gate-pages-project-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, '.compose', 'data');
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ version: 2 }));
  const { runId } = await engine.plan(SPEC, 'main', { name: 'Ada' }, { workspaceRoot: root });
  const { dispatchToken } = (await engine.resume(runId)).ready[0];
  await engine.stepDone(runId, 'work', { output: { value: 'done' } }, dispatchToken);
  const record = { featureCode: 'SHOP', flowId: runId, mode, status: 'running', startedAt: new Date().toISOString() };
  stampDriver(record);
  if (program === 'gone') Object.assign(record, { pid: gone.pid, pidStartId: 'Fri Jan 2 10:00:00 2026' });
  writeFileSync(join(dataDir, 'active-build.json'), JSON.stringify(record));
  const writer = VisionWriter.forProject(root);
  const gateId = await writer.createGate(runId, 'review', null, { round: 0 });
  const store = new VisionStore(dataDir);
  const app = express();
  await attachStratumUiRoutes(app, { env: { STRATUM_STATE_ROOT: stateRoot } });
  app.get('/api/status', (req, res) => res.set(ROOT_HEADER, req.get(ROOT_HEADER)).json({}));
  app.use(express.json()).use('/api/stratum', createStratumRouter());
  const vision = attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  const server = http.createServer(app);
  open.push(server);
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  process.env.COMPOSE_PORT = String(server.address().port); // the Stratum page's answer reaches the record through this server
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body, headers = {}) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const token = (await engine.audit(runId)).steps.review.gateToken;
  const list = async (path) => (await (await fetch(base + path)).json()).filter((gate) => (gate.runId ?? gate.flow_id) === runId);
  return {
    root, dataDir, runId, gateId, store, vision, token,
    saved: () => JSON.parse(readFileSync(join(dataDir, 'vision-state.json'), 'utf8')).gates.find(({ id }) => id === gateId),
    inEngine: () => gateInEngine(store.gates.get(gateId)).answer,
    onStratumPage: (action, note) => post(`/api/stratum-ui/gates/${runId}/review/${action}`, { gateToken: token, note }),
    overApi: (action, note) => post(`/api/stratum/gates/${runId}/review/${action}`, { gateToken: token, note }),
    onStratumList: () => list('/api/stratum-ui/gates'),
    inEngineList: () => list('/api/stratum/gates'),
    inCompose: async (outcome, extra = {}) => {
      const { reviewVersion } = await (await fetch(`${base}/api/vision/gates/${encodeURIComponent(gateId)}`)).json();
      return post(`/api/vision/gates/${encodeURIComponent(gateId)}/resolve`, { outcome, reviewVersion, workspaceId: writer.workspaceId, ...extra });
    },
  };
}

const NO_CODES = /[A-Z]{3,}_|[0-9a-f]{8}-|\/Users|\/var|4\d\d/;

for (const [action, outcome] of [['approve', 'approve'], ['revise', 'revise'], ['reject', 'kill']]) {
  test(`${action} on the Stratum page is the answer in Compose's list, and the waiting program carries it out`, { skip: !uiDir }, async (t) => {
    const it = await waiting(t);
    const { status, body } = await it.onStratumPage(action, 'three more ideas');
    assert.deepEqual([status, body.ok, body.outcome], [200, true, outcome]);
    assert.deepEqual([it.saved().status, it.saved().outcome, it.saved().comment], ['resolved', outcome, 'three more ideas']);
    assert.deepEqual(await it.onStratumList(), [], 'an answered approval is on no list, also before the program has read the answer');
  });
}

test('answered in Compose, then on the Stratum page: the second is told who was first', { skip: !uiDir }, async (t) => {
  const it = await waiting(t);
  assert.equal((await it.inCompose('approve')).status, 200);
  for (const second of [await it.onStratumPage('reject'), await it.overApi('reject')]) {
    assert.equal(second.status, 409);
    const text = second.body.message ?? second.body.error.message;
    assert.match(text, /came first and approved it/);
    assert.doesNotMatch(text, NO_CODES);
  }
  assert.equal(it.inEngine(), null, 'the second answer did not reach the engine');
});

test('answered in the engine, then in Compose: the first answer counts there too', async (t) => {
  const it = await waiting(t);
  await engine.gateResolve(it.runId, 'review', 'kill', 'not this one', 'human', it.token);
  const { status, body } = await it.inCompose('approve');
  assert.deepEqual([status, body.alreadyResolved, body.gateOutcome], [200, true, 'kill']);
  assert.deepEqual([it.saved().outcome, it.saved().comment], ['kill', 'not this one']);
});

test('both pages at the same moment: one answer counts, the other person is told', { skip: !uiDir }, async (t) => {
  const it = await waiting(t);
  const [stratum, compose] = await Promise.all([it.onStratumPage('reject'), it.inCompose('approve')]);
  const composeWon = compose.body.alreadyResolved !== true;
  assert.equal(stratum.body.ok, !composeWon);
  assert.equal(it.saved().outcome, composeWon ? 'approve' : 'kill');
});

for (const [mode, todo] of [['new', /Start New again/], ['feature', /Continue the build/], ['bug', /Continue the build/]]) {
  test(`the program of a ${mode} has ended: the Stratum page takes no answer and says what to do`, { skip: !uiDir }, async (t) => {
    const it = await waiting(t, { program: 'gone', mode });
    const { status, body } = await it.onStratumPage('approve');
    assert.equal(status, 422);
    assert.match(body.message, todo);
    assert.doesNotMatch(body.message + body.code, NO_CODES);
    assert.equal(it.inEngine(), null);
    assert.equal(it.saved().status, 'pending');
    const [listed] = await it.onStratumList();
    assert.match(listed.stopped, todo, 'the list says it before anybody presses a button');
  });
}

test('a page that shows an earlier round is refused by the engine, the open approval stays', { skip: !uiDir }, async (t) => {
  const it = await waiting(t);
  await engine.gateResolve(it.runId, 'review', 'revise', '', 'human', it.token);
  assert.equal((await it.onStratumPage('approve')).body.ok, false);
  assert.equal(it.saved().status, 'pending');
});

test('an answer given straight in the engine closes the approval in Compose\'s list', async (t) => {
  const it = await waiting(t);
  await engine.gateResolve(it.runId, 'review', 'approve', 'good', 'human', it.token);
  it.vision.settleGates();
  assert.deepEqual([it.saved().status, it.saved().outcome, it.saved().comment], ['resolved', 'approve', 'good']);
});

test('X14: an approval nobody waits for any more leaves the list: its run was ended, or its New is gone', async (t) => {
  const ended = await waiting(t);
  await engine.flowCancel(ended.runId);
  ended.vision.settleGates();
  assert.deepEqual([ended.saved().status, ended.saved().outcome], ['resolved', 'kill']);
  assert.equal(ended.saved().closeReason, 'stopped');

  const closed = await waiting(t, { program: 'gone' });
  closed.vision.settleGates();
  assert.equal(closed.saved().status, 'resolved');
  assert.equal(closed.saved().closeReason, 'ended');

  const alive = await waiting(t);
  alive.vision.settleGates();
  const build = await waiting(t, { program: 'gone', mode: 'feature' });
  build.vision.settleGates();
  assert.deepEqual([alive.saved().status, build.saved().status], ['pending', 'pending'], 'a waiting run and a build that can be continued keep theirs');
});

test('a missing driver can resume, and a late approval cannot revive a cancelled engine run', async (t) => {
  const paused = await waiting(t, { program: 'gone', mode: 'feature' });
  const request = await paused.inCompose('kill', { resolvedBy: 'system', closeReason: 'stopped' });
  assert.equal(request.status, 409);
  assert.equal(paused.saved().status, 'pending');

  const stopped = await waiting(t, { mode: 'bug' });
  await engine.flowCancel(stopped.runId);
  const reply = await stopped.inCompose('approve');
  assert.equal(reply.body.alreadyResolved, true);
  assert.equal(reply.body.closeReason, 'stopped');
  assert.equal(stopped.saved().closeReason, 'stopped');
  assert.equal(stopped.inEngine(), null);
});

test('the open server closes it by itself, and a suspended one stops looking', async (t) => {
  const it = await waiting(t);
  const server = new VisionServer(it.store, null, { config: { capabilities: { stratum: false } } });
  const http1 = http.createServer();
  t.after(() => { server.close(); http1.close(); });
  server.attach(http1, express(), { startServices: false });
  server._worktreeGC = { start() {}, stop() {} }; // it would clean the checkout this test runs in
  server.resume();
  await engine.gateResolve(it.runId, 'review', 'approve', '', 'human', it.token);
  await pollUntil(() => it.saved().status === 'resolved', 'the open server closes the approval');
  server.suspend();
  assert.equal(server._gateWatch._destroyed, true);
});
