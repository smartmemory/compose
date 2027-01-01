/**
 * The budget of a feature over HTTP: money, limit and unpriced calls apart, who set the limit, and what happens at it.
 *
 * Run: node --test test/feature-budget-routes.test.js
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import express from 'express';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { recordOfFeature, takeLatestPlace } from '../lib/build-record.js';
import { clearStopRequest, noteStopRequest } from '../lib/build-stop.js';
import { recordIteration } from '../lib/budget-ledger.js';
import { appendEvent } from '../lib/dispatch-ledger.js';
import { SettingsStore } from '../server/settings-store.js';
import { VisionStore } from '../server/vision-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { attachSettingsRoutes } from '../server/settings-routes.js';
import { createAuthGate } from '../server/auth-middleware.js';

const CONTRACT = {
  phases: [{ id: 'execute', defaultPolicy: null }],
  iterationDefaults: { review: { maxIterations: 4, maxTotal: 5 }, coverage: { maxIterations: 15 } },
  policyModes: ['gate', 'flag', 'skip'],
};
const contract = (name) => JSON.parse(readFileSync(new URL(`../contracts/${name}.schema.json`, import.meta.url), 'utf8'));
const schema = (name) => new Ajv({ strict: false, allErrors: true }).compile(contract(name));
const valid = (check, value) => assert.ok(check(value), JSON.stringify(check.errors));
const cleanup = [];
after(() => cleanup.forEach((undo) => undo()));

async function serve({ root = mkdtempSync(join(tmpdir(), 'budget-routes-')), phone = false } = {}) {
  const dataDir = join(root, '.compose', 'data');
  mkdirSync(dataDir, { recursive: true });
  const store = new VisionStore(dataDir);
  if (!store.getItemByFeatureCode('BUD-1')) {
    const item = store.createItem({ type: 'feature', title: 'BUD-1' });
    store.updateLifecycle(item.id, { currentPhase: 'execute', featureCode: 'BUD-1' });
  }
  const sent = [];
  const app = express();
  app.use(express.json());
  if (phone) app.use(createAuthGate({ store: { verifyAccessToken: () => ({ ok: true, device_id: 'd', name: 'phone' }) }, allowlist: [] }));
  const settingsStore = new SettingsStore(dataDir, CONTRACT);
  const broadcastMessage = (message) => sent.push(message);
  attachVisionRoutes(app, { store, scheduleBroadcast: () => {}, broadcastMessage, projectRoot: root, settingsStore });
  attachSettingsRoutes(app, { settingsStore, broadcastMessage });
  const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  cleanup.push(() => { server.close(); rmSync(root, { recursive: true, force: true }); });
  const call = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer phone' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };
  return {
    root, call, sent, dataDir,
    read: async () => (await call('GET', '/api/lifecycle/budget?featureCode=BUD-1')).body,
    set: (usd, revision, more) => call('PUT', '/api/lifecycle/budget/ceiling', { featureCode: 'BUD-1', usd, revision, ...more }),
    remove: (revision) => call('DELETE', '/api/lifecycle/budget/ceiling', { featureCode: 'BUD-1', revision }),
  };
}
const spend = (root, usd) => appendEvent(root, {
  kind: 'dispatch', dispatch_id: String(Math.random()), site: 'build-step', agent: 'claude', outcome: 'ok', feature_code: 'BUD-1',
  build_id: 'b1', usd, usd_source: usd == null ? null : 'reported',
});

test('A08-Na: a feature that is on the roadmap and has no item yet can have a limit, an unknown one cannot', async () => {
  const { root, call } = await serve();
  writeFileSync(join(root, 'ROADMAP.md'), '# Roadmap\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n| 1 | RD-4 | Export | PLANNED |\n');
  const set = (featureCode) => call('PUT', '/api/lifecycle/budget/ceiling', { featureCode, usd: 5, revision: 0 });
  assert.deepEqual([(await set('RD-4')).status, (await set('RD-5')).status], [200, 404]);
});

describe('reading', () => {
  test('three values apart, rounds and time beside them, in the shape of the contract', async () => {
    const { root, read } = await serve();
    spend(root, 2.5); spend(root, null);
    const budget = await read();
    valid(schema('feature-budget'), budget);
    assert.equal(budget.money.spend.usd, 2.5);
    assert.equal(budget.money.spend.state, 'at_least');
    assert.equal(budget.money.spend.unpricedCalls, 1);
    assert.equal(budget.money.ceiling, null);
    assert.equal(budget.per_loop_type.review.maxTotal, 5);
    assert.equal(budget.feature_total.totalTimeMs, 0);
  });

  test('a ledger that cannot be read is said, not answered as an empty budget', async () => {
    const { dataDir, call } = await serve();
    writeFileSync(join(dataDir, 'budget-ledger.json'), '{broken');
    const answer = await call('GET', '/api/lifecycle/budget?featureCode=BUD-1');
    assert.equal(answer.status, 500);
    assert.match(answer.body.error, /budget of this feature cannot be read/);
    assert.doesNotMatch(answer.body.error, /\//);
  });
});

describe('rounds of one kind of loop', () => {
  const roundsOf = async (sessions) => {
    const { root, read } = await serve();
    for (const session of sessions) recordIteration(join(root, '.compose'), 'BUD-1', session);
    const budget = await read();
    valid(schema('feature-budget'), budget);
    return [budget.per_loop_type.review.rounds, budget.per_loop_type.coverage.rounds];
  };

  test('review and coverage are counted apart, the limit still counts all of them', async () => {
    assert.deepEqual(await roundsOf([{ iterations: 3, loopType: 'review' }, { iterations: 2, loopType: 'coverage' }]),
      [{ used: 3, state: 'complete' }, { used: 2, state: 'complete' }]);
  });

  test('rounds recorded without their kind are unknown, or "at least" beside known ones', async () => {
    assert.deepEqual(await roundsOf([{ iterations: 4 }, { iterations: 1, loopType: 'review' }]),
      [{ used: 1, state: 'at_least' }, { used: null, state: 'unknown' }]);
  });
});

describe('the limits that are reached', () => {
  test('named with the sentence to read, gone after a raise, and "stop" says that it stops', async () => {
    const { root, call, set } = await serve();
    const limits = async () => (await call('GET', '/api/lifecycle/budget/limits')).body.limits;
    assert.deepEqual(await limits(), []);
    spend(root, 3); await set(10, 0);
    assert.deepEqual(await limits(), [], 'under the limit');
    await set(3, 1);
    const [row] = await limits();
    valid(new Ajv({ strict: false }).compile({ ...contract('feature-budget').definitions.reachedLimit }), row);
    assert.deepEqual([row.featureCode, row.title, row.stops], ['BUD-1', 'BUD-1', false]);
    assert.match(row.text, /limit of \$3\.00/);
    await call('PATCH', '/api/settings', { budget: { at_ceiling: 'stop' } });
    assert.equal((await limits())[0].stops, true);
    await set(30, 2);
    assert.deepEqual(await limits(), []);
  });

  test('a ledger that cannot be read is an error, not "no limit is reached"', async () => {
    const { dataDir, call } = await serve();
    writeFileSync(join(dataDir, 'budget-ledger.json'), '{broken');
    const answer = await call('GET', '/api/lifecycle/budget/limits');
    assert.equal(answer.status, 500);
    assert.match(answer.body.error, /limits of the features cannot be read/);
  });
});

describe('setting and removing the limit', () => {
  test('set, raise, remove: with who and when, told to every open page, still there after a restart', async () => {
    const { root, set, remove, sent } = await serve();
    const first = await set(10, 0, { by: 'Ana' });
    assert.equal(first.status, 200);
    valid(schema('feature-budget'), first.body);
    assert.equal(first.body.money.ceiling.usd, 10);
    assert.equal(first.body.money.ceiling.setBy, 'Ana (name not verified)');
    assert.deepEqual([sent.at(-1).type, sent.at(-1).featureCode, sent.at(-1).budget.money.revision], ['featureBudgetUpdate', 'BUD-1', 1]);
    assert.equal((await set(25, 1)).status, 200);
    const again = await serve({ root });
    assert.equal((await again.read()).money.ceiling.usd, 25);
    const gone = await remove(2);
    assert.equal(gone.body.money.ceiling, null);
    assert.equal(gone.body.money.changes.length, 3);
  });

  test('made on an older limit: refused, with the one that is set now', async () => {
    const { set, remove, read } = await serve();
    await set(10, 0);
    const late = await set(99, 0);
    assert.deepEqual([late.status, late.body.code, late.body.budget.money.ceiling.usd], [409, 'CeilingChanged', 10]);
    assert.equal((await remove(0)).status, 409);
    assert.equal((await read()).money.ceiling.usd, 10);
  });

  test('no feature, a feature this project does not have, no version and no real amount are refused', async () => {
    const { call, set, read } = await serve();
    const put = (body) => call('PUT', '/api/lifecycle/budget/ceiling', body);
    assert.equal((await put({ usd: 5, revision: 0 })).status, 400);
    assert.equal((await put({ featureCode: '__proto__', usd: 5, revision: 0 })).status, 400);
    assert.equal((await put({ featureCode: 'NOT-HERE-1', usd: 5, revision: 0 })).status, 404);
    assert.equal((await set(5, undefined)).status, 400);
    assert.equal((await set(0, 0)).status, 400);
    assert.equal((await set('5', 0)).status, 400);
    assert.equal((await read()).money.revision, 0);
  });

  test('a phone reads, and changes neither the limit nor what happens at it', async () => {
    const { call, set, remove, read } = await serve({ phone: true });
    assert.equal((await set(5, 0)).status, 403);
    assert.equal((await remove(0)).status, 403);
    assert.equal((await call('PATCH', '/api/settings', { budget: { at_ceiling: 'stop' } })).status, 403);
    assert.equal((await call('POST', '/api/settings/reset', { section: 'budget' })).status, 403);
    assert.equal((await read()).money.ceiling, null);
  });
});

describe('what happens at the limit is a rule of the project', () => {
  test('warn unless somebody chose stop, checked, and in the read of the settings', async () => {
    const { root, call, set, read } = await serve();
    spend(root, 3); await set(3, 0);
    assert.deepEqual([(await read()).money.reached, (await read()).money.atCeiling], [true, 'warn']);
    const before = (await call('GET', '/api/settings')).body;
    valid(schema('settings'), before);
    assert.deepEqual(before.budget, { at_ceiling: 'warn' });
    assert.deepEqual(before.fields['budget.at_ceiling'], { scope: 'rule', origin: 'default', default: 'warn' });
    assert.equal((await call('PATCH', '/api/settings', { budget: { at_ceiling: 'kill' } })).status, 400);
    assert.equal((await call('PATCH', '/api/settings', { budget: { limit: 3 } })).status, 400);
    assert.equal((await call('PATCH', '/api/settings', { budget: { at_ceiling: 'stop' } })).status, 200);
    assert.equal((await read()).money.atCeiling, 'stop');
  });
});

describe('the feature attempt seen with a limit', () => {
  const run = (dataDir, flowId, featureCode = 'BUD-1', status = 'limit_reached') => takeLatestPlace(dataDir,
    { featureCode, flowId, mode: 'feature', status, startedAt: '2026-12-15T00:00:00Z', specPath: 'build.stratum.yaml' },
    { stampPid: false });

  test('changing and removing a limit stays with the paused feature beside a newer build, including after restart', async () => {
    const { dataDir, root, read, set, call } = await serve();
    run(dataDir, 'run-one');
    const before = await read();
    assert.deepEqual(before.attempt, { flowId: 'run-one', status: 'limit_reached', mode: 'feature', startedAt: '2026-12-15T00:00:00Z' });
    valid(schema('feature-budget'), before);
    run(dataDir, 'other', 'BUD-2', 'running');
    const raise = await set(9, 0, { expectedAttempt: before.attempt });
    assert.equal(raise.status, 200);
    assert.deepEqual(raise.body.attempt, before.attempt);
    assert.equal(raise.body.money.ceiling.usd, 9);
    const remove = await call('DELETE', '/api/lifecycle/budget/ceiling', { featureCode: 'BUD-1', revision: 1, expectedAttempt: before.attempt });
    assert.equal(remove.status, 200);
    const again = await (await serve({ root })).read();
    assert.equal(again.money.ceiling, null);
    assert.equal(again.money.revision, 2);
    assert.deepEqual(again.attempt, before.attempt);
    assert.equal(recordOfFeature(dataDir, 'BUD-2').flowId, 'other');
  });

  test('a changed attempt refuses the edit and removal even when the limit revision matches', async () => {
    const { dataDir, read, set, call } = await serve();
    const noBuild = await read();
    assert.equal(noBuild.attempt, null);
    run(dataDir, 'run-one');
    const missed = await set(3, 0, { expectedAttempt: noBuild.attempt });
    assert.equal(missed.status, 409);
    assert.equal(missed.body.budget.attempt.flowId, 'run-one');
    const current = await set(3, 0, { expectedAttempt: missed.body.budget.attempt });
    assert.equal(current.status, 200);
    run(dataDir, 'run-two');
    for (const method of ['PUT', 'DELETE']) {
      const result = await call(method, '/api/lifecycle/budget/ceiling', {
        featureCode: 'BUD-1', revision: 1, usd: 8, expectedAttempt: current.body.attempt,
      });
      assert.equal(result.status, 409);
      assert.equal(result.body.code, 'BudgetAttemptChanged');
      assert.equal(result.body.budget.attempt.flowId, 'run-two');
      assert.equal(result.body.budget.money.ceiling.usd, 3);
    }
    const paused = await read();
    run(dataDir, 'run-two', 'BUD-1', 'running');
    assert.equal((await set(7, 1, { expectedAttempt: paused.attempt })).status, 409);
    const saved = await read();
    assert.equal(saved.money.revision, 1);
    assert.equal(saved.money.changes.length, 1);
    assert.equal(saved.attempt.status, 'running');
  });
});

test('a limit edit cannot follow a substituted run without a fresh reading', async () => {
  const { set, dataDir, read } = await serve();
  const seen = { flowId: 'first', mode: 'bug', startedAt: '2026-12-12T16:00:00Z', status: 'limit_reached' };
  takeLatestPlace(dataDir, { ...seen, featureCode: 'BUD-1', flowId: 'second' }, { stampPid: false });
  const result = await set(6, 0, { expectedAttempt: seen });
  assert.equal(result.status, 409);
  assert.equal((await read()).money.ceiling, null);
});

test('a revision-only editor can change a limit without a build but cannot update an unseen active run', async () => {
  const { dataDir, set, remove, read } = await serve();
  assert.equal((await set(4, 0)).status, 200);
  takeLatestPlace(dataDir, { featureCode: 'BUD-1', mode: 'feature', flowId: 'test-budget-unseen',
    status: 'running', startedAt: '2026-12-11T00:00:00Z' }, { stampPid: false });
  assert.equal((await set(12, 1)).status, 409);
  assert.equal((await remove(1)).status, 409);
  const budget = await read();
  assert.equal(budget.money.ceiling.usd, 4);
  assert.equal(budget.money.revision, 1);
});

test('the attempt reads as Builds shows it: a paused run with an open stop and one whose program is gone are not offered', async () => {
  const { dataDir, set, read } = await serve();
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const record = { featureCode: 'BUD-1', mode: 'feature', flowId: 'run-one', pid: gone, startedAt: '2026-12-15T00:00:00Z' };
  takeLatestPlace(dataDir, { ...record, status: 'limit_reached' }, { stampPid: false });
  const paused = (await read()).attempt;
  assert.equal(paused.status, 'limit_reached');

  noteStopRequest(dataDir, record);
  assert.equal((await read()).attempt, null);
  const late = await set(9, 0, { expectedAttempt: paused });
  assert.deepEqual([late.status, late.body.code, late.body.budget.attempt], [409, 'BudgetAttemptChanged', null]);
  clearStopRequest(dataDir, record);
  assert.deepEqual((await read()).attempt, paused);

  takeLatestPlace(dataDir, { ...record, status: 'running' }, { stampPid: false });
  assert.equal((await read()).attempt, null);
  assert.equal((await read()).money.revision, 0);
});
