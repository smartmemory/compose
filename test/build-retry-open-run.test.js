import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runBuild } from '../lib/build.js';
import { readBuildHistory } from '../lib/build-history.js';
import { agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';
import { commitProject } from './helpers/commit-project.js';
import { addFileTest } from './helpers/build-work.js';
import { integrateSaved } from '../lib/build-work/actions.js';
import { listWork } from '../lib/build-work/record.js';

const CODE = 'OPEN-1';

/** The first agent cannot start. The engine keeps its run open ("running") until Compose closes it. */
function fixture(t, { cancel, commands, writes } = {}) {
  const cwd = makeBuildWorkspace(CODE);
  if (writes) addFileTest(cwd, writes);
  commitProject(cwd, t);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const flows = new Map();
  let canStart = false;
  const stratum = fakeBuildStratum({
    plan: () => {
      const runId = `flow-${flows.size + 1}`;
      flows.set(runId, 'running');
      return { status: 'ready', runId, ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: runId }] };
    },
    agentRun: async (_agent, _prompt, opts) => {
      if (!canStart) throw new Error('MCP error -32603: spawn EPERM');
      if (writes) writeFileSync(join(opts.cwd, writes), 'written by the agent\n');
      return agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1');
    },
    stepDone: (runId) => { flows.set(runId, 'completed'); return { status: 'completed', runId }; },
    audit: (runId) => ({ status: flows.get(runId), steps: {}, events: [], ...(commands?.().length && { commands: commands() }) }),
  });
  stratum.flowCancel = async (runId) => {
    if (cancel) return cancel(runId);
    flows.set(runId, 'cancelled');
    return { status: 'cancelled', flowSettled: true };
  };
  const run = (extra) => runBuild(CODE, { cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'x', ...extra });
  const history = () => readBuildHistory(join(cwd, '.compose/data'));
  const retry = () => run({ retryOf: { flowId: history()[0].flowId, completedAt: history()[0].completedAt } });
  return { cwd, flows, stratum, run, retry, history, repair: () => { canStart = true; } };
}

test('Retry works after an agent that could not start, and the old run is closed first', async (t) => {
  const f = fixture(t);
  await f.run().catch(() => {});
  assert.equal(f.history()[0].status, 'failed');
  assert.equal(f.flows.get('flow-1'), 'cancelled', 'Compose closes it with the failure (A05-N2)');
  f.repair();
  await f.retry();
  assert.deepEqual([...f.flows], [['flow-1', 'cancelled'], ['flow-2', 'completed']]);
  const [newest, old] = f.history();
  assert.deepEqual([newest.status, newest.retryOf.flowId, old.status], ['complete', 'flow-1', 'failed']);
});

test('a failed run that cannot be closed refuses the retry and changes nothing', async (t) => {
  const refused = Object.assign(new Error('held'), { code: 'CANCELLATION_UNCONFIRMED', reason: 'transport', flowSettled: false, status: null });
  const f = fixture(t, { cancel: () => { throw refused; } });
  await f.run().catch(() => {});
  const record = readFileSync(join(f.cwd, '.compose/data/active-build.json'), 'utf8');
  f.repair();
  await assert.rejects(f.retry(), /Refusing to start a retry: work of the failed run may still be going/);
  assert.equal(f.flows.size, 1);
  assert.equal(f.history().length, 1);
  assert.equal(readFileSync(join(f.cwd, '.compose/data/active-build.json'), 'utf8'), record);
});

const settled = (extra = {}) => ({ status: 'cancelled', flowSettled: true, acknowledged: false, ...extra });
const agentStays = () => Object.assign(new Error('unconfirmed'), settled({
  code: 'CANCELLATION_UNCONFIRMED', reason: null, agents: { signalled: 0, unreachable: 1 },
}));

/** The engine closes the run, but the end of one agent was not seen. `end()` = that agent is gone. */
function agentThatStays(t) {
  let gone = false;
  const f = fixture(t, { cancel: (runId) => {
    f.flows.set(runId, 'cancelled');
    if (!gone) throw agentStays();
    return settled({ reason: 'already_cancelled' });
  } });
  return Object.assign(f, { end: () => { gone = true; } });
}

test('a run closed without seeing the end of its agent holds the retry, each time, until the end is seen (D11)', async (t) => {
  const f = agentThatStays(t);
  await f.run().catch(() => {});
  f.repair();
  await assert.rejects(f.retry(), /Refusing to start a retry: .*its end was not seen/);
  await assert.rejects(f.retry(), /its end was not seen/, 'the run now counts as cancelled, its agent is still not gone');
  assert.equal(f.flows.size, 1, 'no replacement beside the old agent');
  assert.equal(f.history().length, 1);
  f.end();
  await f.retry();
  assert.equal(f.flows.get('flow-2'), 'completed');
});

for (const fresh of [true, false]) {
  test(`a ${fresh ? 'new build from the beginning' : 'plain start after a stop'} waits for the end of the old agent too (D11)`, async (t) => {
    const f = agentThatStays(t);
    await f.run().catch(() => {});
    f.repair();
    const file = join(f.cwd, '.compose/data/active-build.json');
    if (!fresh) {
      f.flows.set('flow-1', 'cancelled');
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), status: 'aborted' }));
    }
    await assert.rejects(f.run({ fresh }), /its end was not seen/);
    assert.equal(f.flows.size, 1);
    f.end();
    await f.run({ fresh });
    assert.equal(f.flows.get('flow-2'), 'completed');
  });
}

for (const fresh of [false, true]) for (const flowSettled of [false, true]) {
  test('a successful run with a surviving command cannot be replaced, fresh=' + fresh + ', settled=' + flowSettled, async t => {
    let left = [{ stepId: 'work', pid: 4711 }];
    const f = fixture(t, {
      writes: 'made.txt',
      commands: () => left,
      cancel: () => {
        if (left.length) throw Object.assign(new Error('unconfirmed'), settled({ flowSettled, status: 'completed', code: 'CANCELLATION_UNCONFIRMED', reason: null }));
        return settled({ status: 'completed' });
      },
    });
    f.repair();
    await assert.rejects(f.run(), { code: 'BUILD_WORK_HELD', message: /could not confirm that every command ended/ });
    assert.equal(f.flows.get('flow-1'), 'completed', 'the workflow itself came to its end');
    assert.equal(f.history()[0].status, 'failed');
    assert.match(f.history()[0].failureReason, /item remains open .* could not confirm that every command ended/);
    const merge = () => {
      const { id, phase, updatedAt } = listWork(f.cwd).find(work => work.flowId === 'flow-1');
      return integrateSaved({ project: f.cwd, id, expected: { phase, updatedAt }, stratum: f.stratum });
    };
    const made = join(f.cwd, 'made.txt');
    // From the beginning = a second build, so the old command must be gone. A plain start never builds finished work twice.
    await assert.rejects(f.run({ fresh }), fresh ? /its end was not seen/ : /Refusing to start: .* is finished and not merged/);
    await assert.rejects(merge(), /cannot confirm that every command of this run ended/);
    assert.equal(f.flows.size, 1);
    assert.equal(existsSync(made), false, 'nothing reached the project while the command may still write');
    left = [];
    if (fresh) {
      await f.run({ fresh });
      assert.equal(f.flows.get('flow-2'), 'completed');
    } else {
      await assert.rejects(f.run({ fresh }), /is finished and not merged/);
      await merge();
      assert.equal(f.flows.size, 1, 'merged without a second build');
    }
    assert.equal(readFileSync(made, 'utf8'), 'written by the agent\n');
    const delivered = listWork(f.cwd).find(work => work.delivery);
    assert.equal(delivered.delivery.testDecision, 'passed');
    assert.equal(delivered.testProof.commit, delivered.delivery.commit);
  });
}

test('the driver rechecks a budget continuation after the service has accepted it', async t => {
  const f = fixture(t);
  f.repair();
  await f.run();
  await assert.rejects(f.run({ resume: true, resumeFlowId: 'flow-1', expectedFlowId: 'flow-1' }), /Refusing to start/);
  assert.equal(f.history().length, 1);
  assert.equal(f.flows.size, 1);
});

test('a release hold applied while the prior command ends prevents a replacement', async t => {
  let pending = true;
  const f = fixture(t, {
    commands: () => pending ? [{ stepId: 'work', pid: 4711 }] : [],
    cancel: () => {
      pending = false;
      const dir = join(f.cwd, 'docs/features', CODE);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'feature.json'), JSON.stringify({
        code: CODE, description: 'x', status: 'PLANNED', planningFactors: { version: 1, release: 'hold' },
      }));
      return settled({ status: 'completed' });
    },
  });
  f.repair();
  await assert.rejects(f.run(), { code: 'BUILD_WORK_HELD', message: /could not confirm that every command ended/ });
  assert.equal(pending, true);
  await assert.rejects(f.run({ fresh: true }), { code: 'RELEASE_HOLD' });
  assert.equal(pending, false);
  assert.equal(f.flows.size, 1);
  assert.deepEqual(f.history().map((row) => row.status), ['failed']);
});

for (const phase of ['audit', 'resume']) {
  test('a hold still applies if recovery discovers a finished run during ' + phase, async t => {
    const f = fixture(t);
    f.repair();
    await f.run();
    const file = join(f.cwd, '.compose/data/active-build.json');
    const old = { ...JSON.parse(readFileSync(file, 'utf8')), status: 'running', pid: 2 ** 30 };
    delete old.completedAt;
    writeFileSync(file, JSON.stringify(old));
    if (phase === 'resume') {
      f.flows.set('flow-1', 'running');
      f.stratum.resume = async id => {
        f.flows.set(id, 'completed');
        return { runId: id, status: 'completed' };
      };
    }
    const dir = join(f.cwd, 'docs/features', CODE);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'feature.json'), JSON.stringify({
      code: CODE, description: 'x', status: 'PLANNED', planningFactors: { version: 1, release: 'hold' },
    }));
    await assert.rejects(f.run(), { code: 'RELEASE_HOLD' });
    assert.equal(f.flows.size, 1);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).pid, old.pid);
  });
}

test('a run that ended by itself but left a command at work holds a new build until that command is gone', async (t) => {
  let left = [{ stepId: 'work', pid: 4711 }];
  const f = fixture(t, {
    commands: () => left,
    cancel: () => {
      if (left.length) throw Object.assign(new Error('unconfirmed'), settled({ status: 'completed', code: 'CANCELLATION_UNCONFIRMED', reason: null }));
      return settled({ status: 'completed' });
    },
  });
  await f.run().catch(() => {});
  f.flows.set('flow-1', 'completed');
  const file = join(f.cwd, '.compose/data/active-build.json'); // Compose itself broke off: its record still says "running"
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), status: 'running', pid: 2 ** 30, completedAt: undefined }));
  rmSync(join(f.cwd, '.compose/data/unfinished-runs'), { recursive: true, force: true }); // and it noted nothing
  f.repair();
  await assert.rejects(f.run(), /its end was not seen/);
  assert.equal(f.flows.size, 1, 'nothing starts beside it');
  left = [];
  await f.run();
  assert.equal(f.flows.get('flow-2'), 'completed');
});
