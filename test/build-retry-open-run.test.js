import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { runBuild } from '../lib/build.js';
import { readBuildHistory } from '../lib/build-history.js';
import { agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';

const CODE = 'OPEN-1';

/** The first agent cannot start. The engine keeps its run open ("running") until somebody closes it. */
function fixture(t, { cancel } = {}) {
  const cwd = makeBuildWorkspace(CODE);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const flows = new Map();
  let canStart = false;
  const stratum = fakeBuildStratum({
    plan: () => {
      const runId = `flow-${flows.size + 1}`;
      flows.set(runId, 'running');
      return { status: 'ready', runId, ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: runId }] };
    },
    agentRun: async () => {
      if (!canStart) throw new Error('MCP error -32603: spawn EPERM');
      return agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1');
    },
    stepDone: (runId) => { flows.set(runId, 'completed'); return { status: 'completed', runId }; },
    audit: (runId) => ({ status: flows.get(runId), steps: {}, events: [] }),
  });
  stratum.flowCancel = async (runId) => {
    if (cancel) return cancel(runId);
    flows.set(runId, 'cancelled');
    return { status: 'cancelled', flowSettled: true };
  };
  const run = (extra) => runBuild(CODE, { cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'x', ...extra });
  const history = () => readBuildHistory(join(cwd, '.compose/data'));
  const retry = () => run({ retryOf: { flowId: history()[0].flowId, completedAt: history()[0].completedAt } });
  return { cwd, flows, run, retry, history, repair: () => { canStart = true; } };
}

test('Retry works after an agent that could not start, and the old run is closed first', async (t) => {
  const f = fixture(t);
  await f.run().catch(() => {});
  assert.equal(f.history()[0].status, 'failed');
  assert.equal(f.flows.get('flow-1'), 'running', 'the fault: failed for Compose, open at the engine');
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
