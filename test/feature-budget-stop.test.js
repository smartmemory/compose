/**
 * What a build does at the limit of its feature: "warn" goes on, "stop" starts no new step, says why, and goes on after a raise.
 *
 * Run: node --test test/feature-budget-stop.test.js
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendEvent } from '../lib/dispatch-ledger.js';
import { recordGsdUsage } from '../lib/budget-ledger.js';
import { measuredSpend, removeCeiling, setCeiling } from '../lib/feature-budget.js';
import { limitNow } from '../lib/build-limit.js';
import { runBuild } from '../lib/build.js';
import { runBuildAll } from '../lib/build-all.js';
import { buildWaveFixture, task } from './helpers/build-wave-fixture.js';
import { agentResult, readyWork } from './helpers/build-stratum-fixture.js';

const call = (cwd, feature, more = {}) => appendEvent(cwd, { kind: 'dispatch', dispatch_id: 'c-' + Math.random(), site: 'build-step',
  agent: 'claude', outcome: 'ok', feature_code: feature, usd: 3, usd_source: 'reported', ...more });
const settingsFile = (cwd) => join(cwd, '.compose/data/settings.json');
const rule = (cwd, at_ceiling) => writeFileSync(settingsFile(cwd),
  JSON.stringify({ ...JSON.parse(readFileSync(settingsFile(cwd), 'utf8')), budget: { at_ceiling } }));
const limit = (f, usd, revision = 0) => setCeiling(join(f.cwd, '.compose'), f.code, { usd, by: 'Ruze', revision });
const record = (f) => JSON.parse(readFileSync(join(f.cwd, '.compose/data/active-build.json'), 'utf8'));
const stream = (f) => readFileSync(join(f.cwd, '.compose/build-stream.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const count = (f, type) => f.stratum.calls.filter((c) => c.type === type).length;

/** The fixture with a price on every agent call, recorded the way the connector records it. */
function priced(t, options, usd = 3) {
  const f = buildWaveFixture(t, options);
  const run = f.stratum.agentRun;
  f.stratum.agentRun = async (...args) => { const out = await run(...args); call(f.cwd, f.code, { usd }); return out; };
  return f;
}

describe('the rule "warn"', () => {
  test('goes on at the limit and says so once', async (t) => {
    const f = priced(t, { tasks: [task(1), task(2)] });
    limit(f, 1);
    call(f.cwd, f.code);
    const said = t.mock.method(console, 'warn', () => {});
    const result = await f.run();
    assert.notEqual(result?.status, 'limit_reached');
    assert.equal(count(f, 'agentRun'), 2);
    assert.equal(said.mock.calls.filter((c) => /reached its limit of \$1\.00/.test(c.arguments[0])).length, 1);
  });
});

describe('the rule "stop"', () => {
  test('a new build is refused with the reason, and nothing starts', async (t) => {
    const f = priced(t, {});
    rule(f.cwd, 'stop'); limit(f, 1); call(f.cwd, f.code);
    await assert.rejects(f.run(), /Refusing to start: .*limit of \$1\.00.*\$3\.00/);
    assert.equal(f.stratum.calls.length, 0);
    assert.equal(existsSync(join(f.cwd, '.compose/data/active-build.json')), false);
  });

  test('what runs ends, the next step does not start, the reason is in the build', async (t) => {
    const f = priced(t, { tasks: [task(1), task(2), task(3), task(4)] });
    rule(f.cwd, 'stop'); limit(f, 3);
    const result = await f.run();
    assert.equal(result.status, 'limit_reached');
    assert.equal(result.ok, false);
    assert.match(result.reason, /limit of \$3\.00.*Raise or remove the limit/);
    assert.equal(count(f, 'agentRun'), 3, 'the three that ran together ended, the fourth never started');
    assert.equal(count(f, 'stepDone'), 3);
    assert.deepEqual([record(f).status, record(f).reason], ['limit_reached', result.reason]);
    const last = stream(f).at(-1);
    assert.deepEqual([last.type, last.status, last.reason], ['build_paused', 'limit_reached', result.reason]);
  });

  test('after a raise the same build goes on where it was, without the old reason', async (t) => {
    const f = priced(t, { tasks: [task(1), task(2), task(3), task(4)] });
    rule(f.cwd, 'stop'); limit(f, 3);
    await f.run();
    await assert.rejects(f.run(), /Refusing to start: /, 'not before the raise');
    assert.equal(record(f).status, 'limit_reached');
    limit(f, 50, 1);
    const result = await f.run();
    assert.notEqual(result?.status, 'limit_reached');
    assert.equal(count(f, 'plan'), 1, 'no second build');
    assert.equal(count(f, 'agentRun'), 4);
    assert.equal(record(f).reason, undefined);
  });

  test('removing the limit lets it go on too', async (t) => {
    const f = priced(t, { tasks: [task(1), task(2), task(3), task(4)] });
    rule(f.cwd, 'stop'); limit(f, 3);
    await f.run();
    removeCeiling(join(f.cwd, '.compose'), f.code, { by: 'Ruze', revision: 1 });
    await f.run();
    assert.equal(count(f, 'agentRun'), 4);
  });

  test('another feature is not held', async (t) => {
    const f = priced(t, {});
    rule(f.cwd, 'stop');
    setCeiling(join(f.cwd, '.compose'), 'OTHER-1', { usd: 1, by: 'Ruze', revision: 0 });
    call(f.cwd, 'OTHER-1');
    await f.run();
    assert.equal(count(f, 'agentRun'), 1);
  });

  test('an open question can still be decided at the limit', async (t) => {
    const f = priced(t, { gate: true });
    rule(f.cwd, 'stop'); limit(f, 1); call(f.cwd, f.code);
    writeFileSync(join(f.cwd, '.compose/data/active-build.json'),
      JSON.stringify({ featureCode: f.code, flowId: f.runId, mode: 'bug', status: 'waiting_gate', gateToken: 'gate-token' }));
    await f.run();
    assert.equal(count(f, 'gateResolve'), 1);
    assert.equal(count(f, 'agentRun'), 0);
  });

  test('a step that is ready at once is held before any agent is called', async (t) => {
    const f = priced(t, {});
    f.stratum.plan = async () => { f.stratum.calls.push({ type: 'plan' }); call(f.cwd, f.code); return { ...readyWork(), runId: f.runId }; };
    f.stratum.agentRun = async () => { f.stratum.calls.push({ type: 'agentRun' }); return agentResult({}, 'x'); };
    rule(f.cwd, 'stop'); limit(f, 1);
    const result = await runBuild(f.code, { cwd: f.cwd, mode: 'bug', template: 'bug-fix', stratum: f.stratum, skipTriage: true });
    assert.equal(result.status, 'limit_reached');
    assert.equal(count(f, 'agentRun'), 0);
    assert.equal(stream(f).some((e) => e.type === 'build_step_start'), false);
  });
});

describe('Build all', () => {
  test('a feature at its limit is held, not failed', async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'budget-all-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    mkdirSync(join(cwd, '.compose/data'), { recursive: true });
    writeFileSync(join(cwd, '.compose/compose.json'), JSON.stringify({ version: 2 }));
    writeFileSync(settingsFile(cwd), JSON.stringify({ budget: { at_ceiling: 'stop' } }));
    writeFileSync(join(cwd, 'ROADMAP.md'), '# Roadmap\n\n## Phase 1: Desk\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | DESK-1 | First | PLANNED |\n');
    setCeiling(join(cwd, '.compose'), 'DESK-1', { usd: 1, by: 'Ruze', revision: 0 });
    call(cwd, 'DESK-1');
    const result = await runBuildAll({ cwd });
    assert.deepEqual([result.built, result.failed, result.skipped, result.atLimit], [[], [], ['DESK-1'], ['DESK-1']]);
  });
});

describe('what is not known', () => {
  const setup = (t, at_ceiling) => { const f = buildWaveFixture(t); if (at_ceiling) rule(f.cwd, at_ceiling); limit(f, 5); return f; };

  test('calls without a price warn and do not stop: nobody knows that the limit is reached', (t) => {
    const f = setup(t, 'stop');
    call(f.cwd, f.code, { usd: null, usd_source: null });
    const now = limitNow(f.cwd, f.code);
    assert.equal(now.stop, null);
    assert.match(now.warning, /limit of \$5\.00.*1 call has no price.*may/);
  });

  test('a record of calls that cannot be read stops under "stop" and warns under "warn"', (t) => {
    const f = setup(t, 'stop');
    mkdirSync(join(f.cwd, '.compose/data/dispatch-ledger.jsonl'));
    assert.match(limitNow(f.cwd, f.code).stop, /cannot be read/);
    rule(f.cwd, 'warn');
    assert.equal(limitNow(f.cwd, f.code).stop, null);
    assert.match(limitNow(f.cwd, f.code).warning, /unknown/);
  });

  test('a limit that cannot be read stops under "stop" and warns under "warn"', (t) => {
    const f = setup(t, 'stop');
    writeFileSync(join(f.cwd, '.compose/data/budget-ledger.json'), '{torn');
    assert.match(limitNow(f.cwd, f.code).stop, /limit .*cannot be read/);
    rule(f.cwd, 'warn');
    assert.equal(limitNow(f.cwd, f.code).stop, null);
    assert.match(limitNow(f.cwd, f.code).warning, /cannot be read/);
  });

  test('GSD work that is only in the budget record counts, and is never "nothing measured" (B-3)', (t) => {
    const f = priced(t, {});
    const composeDir = join(f.cwd, '.compose');
    recordGsdUsage(composeDir, f.code, { costUsd: 12, tokens: 1000, dispatches: 1 });
    rule(f.cwd, 'stop'); limit(f, 1);
    assert.match(limitNow(f.cwd, f.code).stop, /limit of \$1\.00: at least \$12\.00 measured/);
    // The same call in both records is one call.
    call(f.cwd, f.code, { site: 'gsd', usd: 12 });
    const both = measuredSpend(f.cwd, f.code);
    assert.deepEqual([both.state, both.usd], ['complete', 12]);
    // One without a price: more may have been spent than anybody knows.
    recordGsdUsage(composeDir, f.code, { dispatches: 1, unknownCostCalls: 1 });
    const partly = measuredSpend(f.cwd, f.code);
    assert.deepEqual([partly.state, partly.usd], ['at_least', 12]);
  });

  test('GSD work without any price warns that the limit may be reached (B-3)', (t) => {
    const f = priced(t, {});
    recordGsdUsage(join(f.cwd, '.compose'), f.code, { tokens: 1000, dispatches: 1, unknownCostCalls: 1 });
    rule(f.cwd, 'stop'); limit(f, 1);
    const { stop, warning } = limitNow(f.cwd, f.code);
    assert.equal(stop, null);
    assert.match(warning, /Spend: unknown\. The limit may be reached already/);
  });

  test('no limit set: nothing to say, whatever was spent', (t) => {
    const f = buildWaveFixture(t);
    rule(f.cwd, 'stop'); call(f.cwd, f.code, { usd: 9999 });
    assert.deepEqual(limitNow(f.cwd, f.code), { stop: null, warning: null });
  });
});
