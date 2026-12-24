import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { runBuild } from '../lib/build.js';
import { readBuildHistory } from '../lib/build-history.js';
import { agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';

const CODE = 'WHY-1';

/** One failed build with this engine and agent, and the record it left. */
async function failed(t, handlers) {
  const cwd = makeBuildWorkspace(CODE);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  await runBuild(CODE, { cwd, mode: 'bug', template: 'bug-fix', stratum: fakeBuildStratum(handlers), skipTriage: true, description: 'x' })
    .catch(() => {});
  const rows = readBuildHistory(join(cwd, '.compose/data'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'failed');
  return rows[0];
}

test('an agent that cannot start: its step is in the history, with what came out of it', async (t) => {
  const row = await failed(t, { agentRun: async () => { throw new Error('MCP error -32603: spawn EPERM'); } });
  assert.equal(row.stepCount, 1);
  const [step] = row.steps;
  assert.deepEqual([step.id, step.status, step.agent], ['work', 'failed', 'claude']);
  assert.match(step.summary, /spawn EPERM/);
});

test('a step the engine turned down reads failed, with the reason and what the step said', async (t) => {
  const row = await failed(t, {
    agentRun: async () => agentResult({ phase: 'work', outcome: 'complete', summary: 'all 3 tests pass' }, 'd-1'),
    stepDone: () => ({ status: 'failed', runId: 'flow-receipts', failure: { stepId: 'work', reason: 'the check found 2 red tests' } }),
  });
  assert.equal(row.steps.length, 1);
  assert.equal(row.steps[0].status, 'failed');
  assert.match(row.steps[0].summary, /2 red tests/);
  assert.match(row.steps[0].summary, /all 3 tests pass/);
});

test('an error after a good first step belongs to the second one', async (t) => {
  let calls = 0;
  const row = await failed(t, {
    agentRun: async () => {
      calls += 1;
      if (calls > 1) throw new Error('the agent broke off');
      return agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1');
    },
    stepDone: () => ({ status: 'ready', runId: 'flow-receipts', ready: [{ id: 'check', agent: 'codex', do: 'x', attempt: 1, dispatchToken: 'tok-2' }] }),
  });
  assert.deepEqual(row.steps.map((step) => [step.id, step.status]), [['work', 'done'], ['check', 'failed']]);
});
