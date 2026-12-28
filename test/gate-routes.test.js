/**
 * gate-routes.test.js — Integration tests for gate REST endpoints.
 *
 * Gates are now created directly in the store (not by advance).
 * Tests verify: gate listing, single gate fetch, resolve outcomes,
 * broadcast shapes, and gate object fields in getState.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const { VisionStore } = await import(`${REPO_ROOT}/server/vision-store.js`);
const { attachVisionRoutes } = await import(`${REPO_ROOT}/server/vision-routes.js`);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Fix r2 (H1): a gate decision must name its project. Requests carry the test server's own workspace in the header the
// CLI and MCP layer send, unless the body names one or the case asks for a bare request.
let OWN_WS = null;
const { deriveId: deriveOwnId } = await import(`${REPO_ROOT}/lib/discover-workspaces.js`);

function setupServer(deps = {}) {
  const tmpDir = mkdtempSync(join(tmpdir(), 'gr-test-'));
  OWN_WS = deriveOwnId({ root: tmpDir }).id;
  const dataDir = join(tmpDir, 'data');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(tmpDir, 'docs', 'features', 'TEST-1'), { recursive: true });

  const store = new VisionStore(dataDir);
  const item = store.createItem({ type: 'feature', title: 'Gate Route Test' });

  let scheduleBroadcastCalls = 0;
  const broadcasts = [];
  const app = express();
  app.use(express.json());
  attachVisionRoutes(app, {
    store,
    scheduleBroadcast: () => { scheduleBroadcastCalls++; },
    broadcastMessage: (msg) => broadcasts.push(msg),
    projectRoot: tmpDir,
    ...deps,
  });

  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ tmpDir, store, item, server, port, broadcasts, getScheduleCount: () => scheduleBroadcastCalls });
    });
  });
}

/** Start lifecycle and create a pending gate in the store. */
function startAndCreateGate(ctx) {
  const item = ctx.store.items.get(ctx.item.id);
  const now = new Date().toISOString();
  ctx.store.updateLifecycle(ctx.item.id, {
    currentPhase: 'explore_design',
    featureCode: 'TEST-1',
    startedAt: now,
    completedAt: null,
    killedAt: null,
    killReason: null,
  });
  const gateId = randomUUID();
  ctx.store.createGate({
    id: gateId,
    itemId: ctx.item.id,
    fromPhase: 'explore_design',
    toPhase: 'blueprint',
    status: 'pending',
    createdAt: now,
  });
  return gateId;
}

// A decision also names the version of the gate it was made on. A case that is not about the version sends the current one.
async function request(port, method, path, body, opts) {
  const at = path.match(/^(.*)\/resolve$/)?.[1];
  if (at && body && !Object.hasOwn(body, 'reviewVersion')) {
    const { reviewVersion } = (await send(port, 'GET', at)).body;
    if (reviewVersion) body = { ...body, reviewVersion };
  }
  return send(port, method, path, body, opts);
}

function send(port, method, path, body, { bare = false } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const named = !bare && OWN_WS && !body?.workspaceId ? { 'X-Compose-Workspace-Id': OWN_WS } : {};
    const req = http.request(
      { hostname: '127.0.0.1', port, path, method,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...named } },
      (res) => {
        let buf = '';
        res.on('data', (chunk) => buf += chunk);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(buf) }); }
          catch { resolve({ status: res.statusCode, body: buf }); }
        });
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('visionState includes gates', () => {
  let ctx;
  beforeEach(async () => { ctx = await setupServer(); });
  afterEach(() => {
    ctx.server.close();
    rmSync(ctx.tmpDir, { recursive: true, force: true });
  });

  test('a changed artifact or policy invalidates the previous decision, and the receipt matches the accepted version', async () => {
    const id = startAndCreateGate(ctx);
    const url = '/api/vision/gates/' + id;
    const read = async () => (await request(ctx.port, 'GET', url)).body;
    const send = reviewVersion => request(ctx.port, 'POST', url + '/resolve', { outcome:'approved', reviewVersion });
    const original = await read();
    const list = await request(ctx.port, 'GET', '/api/vision/gates?itemId=' + encodeURIComponent(ctx.item.id));
    assert.equal(list.status, 200);
    assert.equal(list.body.gates.find(g => g.id === id).reviewVersion, original.reviewVersion);
    assert.match(original.reviewVersion, /^[0-9a-f]{64}$/);
    ctx.store.gates.get(id).artifactSnapshot = 'Updated evidence';
    assert.equal((await send(original.reviewVersion)).status, 409);
    const second = await read();
    ctx.store.gates.get(id).policyMode = 'strict';
    assert.equal((await send(second.reviewVersion)).body.code, 'ReviewChanged');
    assert.equal(ctx.store.gates.get(id).status, 'pending');
    assert.equal(ctx.broadcasts.filter(b => b.type === 'gateResolved').length, 0);
    const latest = await read();
    const accepted = await send(latest.reviewVersion);
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.reviewedVersion, latest.reviewVersion);
    const decision = await read();
    assert.equal(decision.reviewedVersion, latest.reviewVersion);
    assert.equal(accepted.body.resolvedAt, decision.resolvedAt);
    assert.equal((await send(original.reviewVersion)).body.alreadyResolved, true);
  });

  test('getState returns gates array', () => {
    const state = ctx.store.getState();
    assert.ok(Array.isArray(state.gates), 'getState().gates should be an array');
    assert.equal(state.gates.length, 0);
  });

  test('getState includes gate after direct store creation', () => {
    const gateId = startAndCreateGate(ctx);
    const state = ctx.store.getState();
    assert.equal(state.gates.length, 1);
    assert.equal(state.gates[0].status, 'pending');
    assert.equal(state.gates[0].itemId, ctx.item.id);
    assert.equal(state.gates[0].fromPhase, 'explore_design');
    assert.equal(state.gates[0].toPhase, 'blueprint');
  });
});

describe('gateResolved broadcast includes itemId', () => {
  let ctx;
  beforeEach(async () => { ctx = await setupServer(); });
  afterEach(() => {
    ctx.server.close();
    rmSync(ctx.tmpDir, { recursive: true, force: true });
  });

  test('approved resolve includes itemId in broadcast', async () => {
    const gateId = startAndCreateGate(ctx);
    ctx.broadcasts.length = 0;

    await request(ctx.port, 'POST',
      `/api/vision/gates/${gateId}/resolve`,
      { outcome: 'approved' });

    const resolveBroadcast = ctx.broadcasts.find(b => b.type === 'gateResolved');
    assert.ok(resolveBroadcast);
    assert.equal(resolveBroadcast.itemId, ctx.item.id);
    assert.equal(resolveBroadcast.outcome, 'approve');
  });

  test('revised resolve includes itemId in broadcast', async () => {
    const gateId = startAndCreateGate(ctx);
    ctx.broadcasts.length = 0;

    await request(ctx.port, 'POST',
      `/api/vision/gates/${gateId}/resolve`,
      { outcome: 'revised', comment: 'Needs work' });

    const resolveBroadcast = ctx.broadcasts.find(b => b.type === 'gateResolved');
    assert.ok(resolveBroadcast);
    assert.equal(resolveBroadcast.itemId, ctx.item.id);
    assert.equal(resolveBroadcast.outcome, 'revise');
  });

  test('killed resolve includes itemId in broadcast', async () => {
    const gateId = startAndCreateGate(ctx);
    ctx.broadcasts.length = 0;

    await request(ctx.port, 'POST',
      `/api/vision/gates/${gateId}/resolve`,
      { outcome: 'killed', comment: 'Cancelled' });

    const resolveBroadcast = ctx.broadcasts.find(b => b.type === 'gateResolved');
    assert.ok(resolveBroadcast);
    assert.equal(resolveBroadcast.itemId, ctx.item.id);
    assert.equal(resolveBroadcast.outcome, 'kill');
  });
});

describe('gate object shape in getState', () => {
  let ctx;
  beforeEach(async () => { ctx = await setupServer(); });
  afterEach(() => {
    ctx.server.close();
    rmSync(ctx.tmpDir, { recursive: true, force: true });
  });

  test('gate has all required fields for client rendering', () => {
    const gateId = startAndCreateGate(ctx);
    const gate = ctx.store.getState().gates[0];
    assert.ok(gate.id, 'gate.id');
    assert.ok(gate.itemId, 'gate.itemId');
    assert.ok(gate.fromPhase, 'gate.fromPhase');
    assert.ok(gate.toPhase, 'gate.toPhase');
    assert.equal(gate.status, 'pending');
    assert.ok(gate.createdAt, 'gate.createdAt');
  });
});

// COMP-UI-GATES-IN-DRAWER-1 fix r1 (H1): a decision names its workspace; another project's id is refused before the store moves.
describe('gate resolve names its workspace (fix r1 H1)', () => {
  let ctx;
  beforeEach(async () => { ctx = await setupServer(); });
  afterEach(() => { ctx.server.close(); rmSync(ctx.tmpDir, { recursive: true, force: true }); });

  test('another workspace id: 409 WorkspaceMismatch and the gate stays pending; own id or none: resolved', async () => {
    const { deriveId } = await import(`${REPO_ROOT}/lib/discover-workspaces.js`);
    const own = deriveId({ root: ctx.tmpDir }).id;
    const a = startAndCreateGate(ctx);
    const res = await request(ctx.port, 'POST', `/api/vision/gates/${a}/resolve`, { outcome: 'approved', workspaceId: `${own}-other` });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'WorkspaceMismatch');
    assert.equal(ctx.store.gates.get(a).status, 'pending');
    const ok = await request(ctx.port, 'POST', `/api/vision/gates/${a}/resolve`, { outcome: 'approved', workspaceId: own });
    assert.equal(ok.status, 200);
    assert.equal(ctx.store.gates.get(a).status, 'resolved');
    const again = await request(ctx.port, 'POST', `/api/vision/gates/${a}/resolve`, { outcome: 'killed', comment: 'x' });
    assert.equal(again.body.alreadyResolved, true);
    assert.equal(again.body.status, 'resolved');
  });
});

describe('gate resolve requires its workspace (fix r2 H1)', () => {
  let ctx;
  beforeEach(async () => { ctx = await setupServer(); });
  afterEach(() => { ctx.server.close(); rmSync(ctx.tmpDir, { recursive: true, force: true }); });

  test('no workspace in body or header: 409 WorkspaceRequired and the gate stays pending', async () => {
    const a = startAndCreateGate(ctx);
    const res = await request(ctx.port, 'POST', `/api/vision/gates/${a}/resolve`, { outcome: 'killed', comment: 'x' }, { bare: true });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'WorkspaceRequired');
    assert.equal(ctx.store.gates.get(a).status, 'pending');
    // The same decision naming this project in the body is applied.
    const mixed = await request(ctx.port, 'POST', `/api/vision/gates/${a}/resolve`, { outcome: 'killed', comment: 'x', workspaceId: OWN_WS });
    assert.equal(mixed.status, 200);
    assert.equal(ctx.store.gates.get(a).status, 'resolved');
  });
});

// ---------------------------------------------------------------------------
// B-GT1, B-GT2: what an answer needs to know about a gate
// ---------------------------------------------------------------------------

describe('a gate says its version, whether it can be answered and what took its place', () => {
  let ctx;
  const NOW = Date.now(), ago = (min) => new Date(NOW - min * 60_000).toISOString();
  const gate = (id, over) => ({ id, flowId: 'flow-1', stepId: 'review', round: 1, itemId: ctx.item.id, status: 'pending', createdAt: ago(5), ...over });
  const start = async (deps) => { ctx = await setupServer(deps); };
  afterEach(() => { ctx.server.close(); rmSync(ctx.tmpDir, { recursive: true, force: true }); });

  test('list, items and by id agree; the version is the one an answer must name', async () => {
    await start();
    ctx.store.createGate(gate('old-round', { status: 'resolved', outcome: 'revise', reviewedVersion: 'v-old', createdAt: ago(9) }));
    ctx.store.createGate(gate('open', { round: 2 }));
    ctx.store.createGate(gate('other-run', { flowId: 'flow-2', createdAt: ago(3) }));
    ctx.store.createGate(gate('ran-out', { flowId: 'flow-0', status: 'expired', createdAt: ago(20) }));
    const list = (await send(ctx.port, 'GET', '/api/vision/gates?status=all')).body.gates;
    const items = (await send(ctx.port, 'GET', '/api/vision/items')).body.gates;
    const by = Object.fromEntries(list.map(g => [g.id, g]));
    for (const g of list) {
      const one = (await send(ctx.port, 'GET', `/api/vision/gates/${g.id}`)).body;
      for (const other of [one, items.find(i => i.id === g.id)]) {
        assert.deepEqual([other.version, other.supersededBy, other.answer], [g.version, g.supersededBy, g.answer], g.id);
      }
    }
    assert.equal(new Set(list.map(g => g.version)).size, 4, 'each gate has a version of its own');
    assert.equal(by.open.version, by.open.reviewVersion);
    assert.equal(by['old-round'].version, 'v-old');
    assert.deepEqual([by['old-round'].supersededBy, by.open.supersededBy, by['other-run'].supersededBy, by['ran-out'].supersededBy], ['open', null, null, 'other-run']);
    assert.deepEqual(by.open.answer, { allowed: true, why: null });
    assert.equal(by['old-round'].answer.allowed, false);
    assert.match(by['ran-out'].answer.why, /expired/);
    assert.equal(ctx.store.getGateById('open').version, undefined, 'nothing of it is stored');
    assert.equal((await request(ctx.port, 'POST', '/api/vision/gates/open/resolve', { outcome: 'approve', reviewVersion: by.open.version })).status, 200);
  });

  test('a waiting gate past its time cannot be answered, also in the item list', async () => {
    await start();
    ctx.store.createGate(gate('late', { createdAt: new Date(0).toISOString() }));
    const [late] = (await send(ctx.port, 'GET', '/api/vision/items')).body.gates;
    assert.equal(late.answer.allowed, false);
  });

  test('with sign-in on, the right to answer is what the answer route would say', async () => {
    const before = process.env.COMPOSE_API_TOKEN;
    process.env.COMPOSE_API_TOKEN = 'test-own-key';
    try {
      await start({ capabilities: { guardAuth: true } });
      ctx.store.createGate(gate('open'));
      const ask = async (key) => (await fetch(`http://127.0.0.1:${ctx.port}/api/vision/gates/open`, { headers: key ? { 'x-compose-token': key } : {} })).json();
      assert.equal((await ask('test-own-key')).answer.allowed, true);
      assert.equal((await ask('something-else')).answer.allowed, false);
      assert.equal((await ask()).answer.allowed, null, 'the page on the computer shows no key: only its answer can tell');
    } finally {
      if (before === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = before;
    }
  });
});
