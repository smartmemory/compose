/**
 * COMP-VISION-PERSIST-1 (M2): a vision write that does not reach the disk is not acknowledged. The request gets a 500, nothing
 * is broadcast, memory goes back to what the file says, and a retry works. "Restart" is a new store on the same directory.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { VisionStore } from '../server/vision-store.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { attachFeatureScanRoutes } from '../server/feature-scan.js';
import { attachStratumRoutes } from '../server/stratum-sync.js';
import { attachActivityRoutes } from '../server/activity-routes.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { _testOnly_setHistoryClient } from '../lib/completion-gate.js';
import {
  _testOnly_setGuardClient, _testOnly_resetGuardCache, _testOnly_setStatusWriter, _testOnly_resetStatusWriter,
} from '../server/lifecycle-guard.js';
import { withGateVersion } from './helpers/gate-answer.js';

after(() => { _testOnly_resetStatusWriter(); });

/** Every write of the state's temp file fails as on a full disk, until the returned function is called. */
function failSaves(t, dataDir) {
  const write = fs.writeFileSync;
  const mocked = t.mock.method(fs, 'writeFileSync', (target, ...rest) => {
    if (String(target).startsWith(path.join(dataDir, 'vision-state.json'))) {
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    }
    return write(target, ...rest);
  });
  return () => mocked.mock.restore();
}

/** The routes over a store that holds two items, one connection and one pending gate; item a runs a lifecycle. */
async function setup(t, { capabilities = {} } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vision-write-failure-')));
  const dataDir = path.join(root, '.compose/data');
  fs.mkdirSync(dataDir, { recursive: true });
  const store = new VisionStore(dataDir);
  const a = store.createItem({ type: 'feature', title: 'WF-1' }), b = store.createItem({ type: 'task', title: 'other' });
  store.updateLifecycle(a.id, { currentPhase: 'explore_design', featureCode: 'WF-1', startedAt: new Date().toISOString() });
  const conn = store.createConnection({ fromId: a.id, toId: b.id, type: 'informs' });
  const gate = store.createGate({ id: 'flow:step:1', flowId: 'flow', stepId: 'step', round: 1, itemId: a.id, status: 'pending', createdAt: new Date().toISOString() });
  const sent = [];
  const deps = {
    store, projectRoot: root, capabilities, scheduleBroadcast: () => sent.push('state'), broadcastMessage: message => sent.push(message.type),
    resolveItems: () => [store.items.get(b.id)],
  };
  const app = express();
  app.use(express.json());
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  attachVisionRoutes(app, deps);
  attachFeatureScanRoutes(app, deps);
  attachStratumRoutes(app, deps);
  attachActivityRoutes(app, deps);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const call = async (method, route, body) => {
    body = await withGateVersion(server.address().port, route, body);
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method, headers: { 'Content-Type': 'application/json', Connection: 'close' }, body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const writer = new VisionWriter(dataDir, { port: server.address().port });
  return { root, dataDir, store, a, b, conn, gate, sent, call, writer };
}

const stateOf = store => JSON.parse(JSON.stringify(store.getState()));
const restart = dataDir => stateOf(new VisionStore(dataDir));
const itemOf = (state, id) => state.items.find(item => item.id === id);

const running = ctx => {
  ctx.store.updateLifecycle(ctx.a.id, {
    ...ctx.a.lifecycle,
    iterationState: { loopType: 'coverage', loopId: 'iter-1', status: 'running', count: 0, maxIterations: 3, startedAt: new Date().toISOString(), iterations: [], outcome: null, totalActions: 0 },
  });
};
const life = (step, body, extra = {}) => ({ route: ctx => ['POST', `/api/vision/items/${ctx.a.id}/lifecycle/${step}`, body], ...extra });

/** name -> the request, the state it needs first, and what the saved state shows once it has worked. */
const WRITES = {
  'item create': { route: () => ['POST', '/api/vision/items', { type: 'task', title: 'new one' }], saved: s => s.items.some(i => i.title === 'new one') },
  'item update': { route: ctx => ['PATCH', `/api/vision/items/${ctx.b.id}`, { status: 'ready' }], saved: (s, ctx) => itemOf(s, ctx.b.id).status === 'ready' },
  'item delete': { route: ctx => ['DELETE', `/api/vision/items/${ctx.a.id}`],
    // The approval stays as history and says what the deleted item was (CHANGELOG, test/item-delete-keeps-approvals.test.js).
    saved: (s, ctx) => !itemOf(s, ctx.a.id) && s.connections.length === 0 && s.gates.length === 1
      && s.gates[0].id === ctx.gate.id && s.gates[0].itemId === ctx.a.id && s.gates[0].deletedItem?.title === ctx.a.title },
  'connection create': { route: ctx => ['POST', '/api/vision/connections', { fromId: ctx.b.id, toId: ctx.a.id, type: 'blocks' }], saved: s => s.connections.length === 2 },
  'connection delete': { route: ctx => ['DELETE', `/api/vision/connections/${ctx.conn.id}`], saved: s => s.connections.length === 0 },
  'gate create': { route: ctx => ['POST', '/api/vision/gates', { flowId: 'flow', stepId: 'later', itemId: ctx.a.id }], saved: s => s.gates.length === 2 },
  'gate resolve': {
    route: ctx => ['POST', `/api/vision/gates/${ctx.gate.id}/resolve`, { outcome: 'approve', workspaceId: deriveId({ root: ctx.root }).id }],
    saved: s => s.gates[0].status === 'resolved' && s.gates[0].outcome === 'approve',
  },
  'lifecycle start': {
    route: ctx => ['POST', `/api/vision/items/${ctx.b.id}/lifecycle/start`, { featureCode: 'WF-2' }],
    saved: (s, ctx) => itemOf(s, ctx.b.id).lifecycle?.featureCode === 'WF-2',
  },
  'lifecycle advance': life('advance', { targetPhase: 'blueprint' }, { saved: (s, ctx) => itemOf(s, ctx.a.id).lifecycle.currentPhase === 'blueprint' }),
  'lifecycle skip': life('skip', { targetPhase: 'blueprint', reason: 'r' }, {
    before: ctx => ctx.store.updateLifecycle(ctx.a.id, { ...ctx.a.lifecycle, currentPhase: 'prd' }),
    saved: (s, ctx) => itemOf(s, ctx.a.id).lifecycle.currentPhase === 'blueprint',
  }),
  'lifecycle kill': life('kill', { reason: 'r' }, { saved: (s, ctx) => itemOf(s, ctx.a.id).lifecycle.currentPhase === 'killed' && itemOf(s, ctx.a.id).status === 'killed' }),
  'lifecycle complete': life('complete', {}, {
    before: ctx => ctx.store.updateLifecycle(ctx.a.id, { ...ctx.a.lifecycle, currentPhase: 'ship' }),
    saved: (s, ctx) => itemOf(s, ctx.a.id).lifecycle.currentPhase === 'complete' && itemOf(s, ctx.a.id).status === 'complete',
  }),
  'iteration start': life('iteration/start', { loopType: 'coverage', maxIterations: 3 }, { saved: (s, ctx) => itemOf(s, ctx.a.id).lifecycle.iterationState?.status === 'running' }),
  'iteration report': life('iteration/report', { result: { passing: true } }, { before: running, saved: (s, ctx) => itemOf(s, ctx.a.id).lifecycle.iterationState.outcome === 'clean', ledger: true }),
  'iteration abort': life('iteration/abort', { reason: 'r' }, { before: running, saved: (s, ctx) => itemOf(s, ctx.a.id).lifecycle.iterationState.outcome === 'aborted', ledger: true }),
  'open loop add': { route: ctx => ['POST', `/api/vision/items/${ctx.a.id}/loops`, { kind: 'blocked', summary: 'x' }], saved: (s, ctx) => itemOf(s, ctx.a.id).lifecycle.lifecycle_ext?.open_loops?.length === 1 },
  'stratum bind': { route: ctx => ['POST', '/api/stratum/bind', { flowId: 'f1', itemId: ctx.b.id }], saved: (s, ctx) => itemOf(s, ctx.b.id).stratumFlowId === 'f1' },
};

/** Totals per feature in the iteration budget ledger. */
const budget = root => {
  const file = path.join(root, '.compose/data/budget-ledger.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)).features : {};
};

for (const [name, { route, before, saved, ledger }] of Object.entries(WRITES)) {
  test(`${name}: a failed save is a 500 with no broadcast and no change, and a retry is saved`, { timeout: 75_000 }, async t => {
    const ctx = await setup(t);
    before?.(ctx);
    const expected = stateOf(ctx.store);
    const restore = failSaves(t, ctx.dataDir);
    const refused = await ctx.call(...route(ctx));
    restore();

    assert.equal(refused.status, 500, JSON.stringify(refused.body));
    assert.equal(refused.body.code, 'VisionStateNotSaved');
    assert.deepEqual(ctx.sent, [], 'a change that is not on disk was broadcast');
    assert.deepEqual(stateOf(ctx.store), expected, 'memory holds a change the disk does not');
    assert.deepEqual(restart(ctx.dataDir), expected);
    assert.deepEqual(budget(ctx.root), {}, 'a refused report was charged to the budget');
    assert.deepEqual(fs.readdirSync(ctx.dataDir).filter(file => file.includes('.tmp.')), []);

    const retried = await ctx.call(...route(ctx));
    assert.ok([200, 201].includes(retried.status), JSON.stringify(retried.body));
    assert.ok(ctx.sent.length > 0, 'the saved change is broadcast');
    assert.ok(saved(restart(ctx.dataDir), ctx), 'the retry survives a restart');
    if (ledger) assert.equal(budget(ctx.root)['WF-1'].sessions.length, 1, 'the loop is charged once');
  });
}

for (const [step, from, to, body] of [['advance', 'explore_design', 'blueprint', { targetPhase: 'blueprint' }], ['kill', 'explore_design', 'killed', { reason: 'r' }]]) {
  test(`${step} under the guard: the ledger moved but the save failed, so a retry catches the item up`, { timeout: 75_000 }, async t => {
    const ctx = await setup(t, { capabilities: { guard: true } });
    let state = from;
    _testOnly_resetGuardCache();
    _testOnly_setStatusWriter(async () => {});
    _testOnly_setHistoryClient(async () => ({ current_state: state }));
    t.after(() => _testOnly_setHistoryClient(null));
    _testOnly_setGuardClient({
      register: async () => ({ status: 'registered', checksum: 'c', guard_id: 'g' }),
      policy: async () => ({ status: 'ok' }),
      // As stratum answers: a transition from a state the ledger has left is an error.
      transition: async ({ fromState, toState }) => {
        if (fromState !== state) return { status: 'error', error_type: 'stale_from_state', message: `from_state ${fromState} != current_state ${state}` };
        state = toState;
        return { status: 'applied', current_state: state };
      },
    });
    const url = `/api/vision/items/${ctx.a.id}/lifecycle/${step}`;
    const restore = failSaves(t, ctx.dataDir);
    assert.equal((await ctx.call('POST', url, body)).status, 500);
    restore();
    assert.equal(state, to);
    assert.equal(ctx.store.items.get(ctx.a.id).lifecycle.currentPhase, from);
    assert.deepEqual(ctx.sent, []);

    const retried = await ctx.call('POST', url, body);
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    assert.equal(itemOf(restart(ctx.dataDir), ctx.a.id).lifecycle.currentPhase, to);

    // A ledger that is somewhere else entirely is still a refusal.
    if (step === 'advance') {
      state = 'plan';
      const refused = await ctx.call('POST', url, { targetPhase: 'verification' });
      assert.ok(refused.status >= 400, JSON.stringify(refused.body));
      assert.equal(ctx.store.items.get(ctx.a.id).lifecycle.currentPhase, to);
    }
  });
}

test('an automatic status change that cannot be saved is undone, and the activity is still recorded', { timeout: 75_000 }, async t => {
  const ctx = await setup(t);
  const restore = failSaves(t, ctx.dataDir);
  const answer = await ctx.call('POST', '/api/agent/activity', { tool: 'Edit', input: { file_path: 'x.js' } });
  restore();
  assert.equal(answer.status, 200);
  assert.equal(ctx.store.items.get(ctx.b.id).status, 'planned');
  assert.equal(ctx.sent.includes('state'), false);
});

test('a gate that expires while the disk is full is reported expired, and the expiry is saved with the next write', { timeout: 75_000 }, async t => {
  const ctx = await setup(t);
  ctx.store.createGate({ id: 'old:step:1', flowId: 'old', stepId: 'step', round: 1, status: 'pending', createdAt: '2020-01-01T00:00:00.000Z' });
  const restore = failSaves(t, ctx.dataDir);
  const answer = await ctx.call('POST', '/api/vision/gates/old:step:1/resolve', { outcome: 'approve', reviewVersion: 'shown before it expired', workspaceId: deriveId({ root: ctx.root }).id });
  assert.equal(answer.status, 409);
  assert.equal((await ctx.call('PATCH', `/api/vision/items/${ctx.b.id}`, { status: 'ready' })).status, 500);
  restore();
  assert.ok(ctx.store.saveError, 'the unsaved expiry is marked');
  assert.equal(ctx.store.gates.get('old:step:1').status, 'expired', 'undoing another change keeps the expiry');
  assert.equal((await ctx.call('PATCH', `/api/vision/items/${ctx.b.id}`, { status: 'ready' })).status, 200);
  assert.equal(ctx.store.saveError, null);
  assert.equal(restart(ctx.dataDir).gates.find(gate => gate.id === 'old:step:1').status, 'expired');
});

test('VisionWriter.updateItemPhase rejects when the server could not save the phase', { timeout: 75_000 }, async t => {
  const ctx = await setup(t);
  const expected = stateOf(ctx.store);
  const restore = failSaves(t, ctx.dataDir);
  await assert.rejects(ctx.writer.updateItemPhase(ctx.a.id, 'blueprint'), { status: 500, message: /VisionStateNotSaved/ });
  restore();
  assert.deepEqual(restart(ctx.dataDir), expected);

  await ctx.writer.updateItemPhase(ctx.a.id, 'blueprint');
  assert.equal(itemOf(restart(ctx.dataDir), ctx.a.id).lifecycle.currentPhase, 'blueprint');
});

test('VisionWriter.updateItemPhase ignores only an answer that the transition is not allowed', { timeout: 75_000 }, async t => {
  const guard = { error: { code: 'TIMEOUT', message: 'stratum did not answer' } };
  _testOnly_resetGuardCache();
  _testOnly_setStatusWriter(async () => {});
  _testOnly_setGuardClient({ register: async () => ({ status: 'registered', checksum: 'c', guard_id: 'g' }), policy: async () => ({ status: 'ok' }), transition: async () => guard });
  const capabilities = { guard: false };
  const ctx = await setup(t, { capabilities });
  const phase = () => ctx.store.items.get(ctx.a.id).lifecycle.currentPhase;

  // Build steps are not all lifecycle phases, and a finished item stays finished.
  await ctx.writer.updateItemPhase(ctx.a.id, 'not_a_phase');
  assert.equal(phase(), 'explore_design');
  await assert.rejects(ctx.writer.updateItemPhase('no-such-item', 'blueprint'), { status: 404 });

  capabilities.guard = true;
  await assert.rejects(ctx.writer.updateItemPhase(ctx.a.id, 'blueprint'), { status: 503 }, 'a guard that did not answer recorded nothing');
  Object.assign(guard, { error: undefined, status: 'error', error_type: 'policy_checksum_mismatch', message: 'stale policy' });
  await assert.rejects(ctx.writer.updateItemPhase(ctx.a.id, 'blueprint'), { status: 422 }, 'a guard that failed on the step refused nothing');
  Object.assign(guard, { status: 'refused', error_type: undefined, message: undefined, verdict: { ok: false } });
  await ctx.writer.updateItemPhase(ctx.a.id, 'blueprint');
  assert.equal(phase(), 'explore_design', 'the guard refused the step');

  capabilities.guard = false;
  ctx.store.updateLifecycle(ctx.a.id, { ...ctx.a.lifecycle, currentPhase: 'complete' });
  await ctx.writer.updateItemPhase(ctx.a.id, 'blueprint');
  assert.equal(phase(), 'complete');
});

/** Requests the store must refuse: each would leave an item that cannot be loaded again. */
const patchOf = body => ctx => ['PATCH', `/api/vision/items/${ctx.b.id}`, body];
const UNLOADABLE = {
  'a title that is a number': patchOf({ title: 42, status: 'ready' }),
  'a title that is null': patchOf({ title: null, status: 'ready' }),
  'a feature code that is a number': patchOf({ featureCode: 42, status: 'ready' }),
  'a feature code that is a number, with a group': patchOf({ featureCode: 42, group: 'G' }),
  'a lifecycle for a numeric feature code': ctx => ['POST', `/api/vision/items/${ctx.b.id}/lifecycle/start`, { featureCode: 42 }],
  'a new item with a numeric feature code and a group': () => ['POST', '/api/vision/items', { type: 'task', title: 'bad', featureCode: 42, group: 'G' }],
};
for (const [name, route] of Object.entries(UNLOADABLE)) {
  test(`${name}: a 400 that leaves no trace after the next save and a restart`, { timeout: 75_000 }, async t => {
    const ctx = await setup(t);
    const expected = stateOf(ctx.store);
    const refused = await ctx.call(...route(ctx));
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.deepEqual(stateOf(ctx.store), expected);
    assert.deepEqual(ctx.sent, []);

    const other = await ctx.call('POST', '/api/vision/items', { type: 'task', title: 'valid' });
    assert.equal(other.status, 201);
    const reopened = new VisionStore(ctx.dataDir);
    assert.equal(reopened.loadError, null);
    assert.deepEqual(stateOf(reopened), { ...expected, items: [...expected.items, other.body] });
  });
}

test('a replaced state with an item that cannot be loaded again is refused whole', { timeout: 75_000 }, async t => {
  const ctx = await setup(t);
  const expected = stateOf(ctx.store);
  assert.throws(() => ctx.store.replaceState({ ...expected, items: [...expected.items, { id: 'bad', title: 'x', featureCode: 42 }] }), /must be strings/);
  assert.deepEqual(stateOf(ctx.store), expected);
  assert.deepEqual(restart(ctx.dataDir), expected);
});

test('a replaced state with a gate that is not a record leaves memory and disk as they were', { timeout: 75_000 }, async t => {
  const ctx = await setup(t);
  const expected = stateOf(ctx.store);
  assert.throws(() => ctx.store.replaceState({ items: [], connections: [], gates: [null] }), /not a gate record/);
  assert.deepEqual(stateOf(ctx.store), expected);
  const saved = await ctx.call('POST', '/api/vision/items', { type: 'task', title: 'after' });
  assert.equal(saved.status, 201);
  assert.deepEqual(restart(ctx.dataDir), { ...expected, items: [...expected.items, saved.body] });
});

// COMP-V2-ACCEPTANCE-FIXES-1 (A01 notes): the person reads what to do. The raw text goes beside it, for the browser console.
test('a change that was not saved is refused in plain words, with the raw text beside it', async (t) => {
  const { call, dataDir } = await setup(t);
  const create = () => call('POST', '/api/vision/items', { type: 'task', title: 'by hand' });
  const internal = /vision|persist|\/|\.json|ENOSPC|JSON/i;

  const restore = failSaves(t, dataDir);
  const full = await create();
  restore();
  assert.deepEqual([full.status, full.body.code], [500, 'VisionStateNotSaved']);
  assert.match(full.body.error, /could not save this, so nothing was changed\. Check that the disk has room .* then try again\./);
  assert.doesNotMatch(full.body.error, internal);
  assert.match(full.body.detail, /ENOSPC/);

  const file = path.join(dataDir, 'vision-state.json'), good = fs.readFileSync(file, 'utf-8');
  fs.writeFileSync(file, '{ damaged');
  const damaged = await create();
  assert.equal(damaged.status, 500);
  assert.match(damaged.body.error, /saved items of this project .* damaged/, 'not a full disk');
  assert.doesNotMatch(damaged.body.error, internal);
  assert.match(damaged.body.detail, /vision-state\.json/);
  fs.writeFileSync(file, good);
  assert.equal((await create()).status, 201);
});
