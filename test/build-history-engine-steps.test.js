// Steps the engine runs itself (a command, a set) are never handed to Compose. They belong in the past build all the same.
import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { runBuild } from '../lib/build.js';
import { readBuildHistory } from '../lib/build-history.js';
import { readHistory } from '../lib/health-history.js';
import { unfinishedRuns } from '../lib/unfinished-runs.js';
import { agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';
import { commitProject } from './helpers/commit-project.js';

const CODE = 'OWN-1';
const ran = (status, extra = {}) => ({ status, attempts: [{ attempt: 1, at: '2026-12-26T01:00:00.000Z' }], spent: {}, ...extra });
const work = async () => agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1');

async function rowOf(t, handlers, checkScores, checkPending) {
  const cwd = commitProject(makeBuildWorkspace(CODE), t);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  await runBuild(CODE, { cwd, mode: 'bug', template: 'bug-fix', stratum: fakeBuildStratum(handlers), skipTriage: true, description: 'x' })
    .catch(() => {});
  const rows = readBuildHistory(join(cwd, '.compose/data'));
  assert.equal(rows.length, 1);
  if (checkScores) checkScores(readHistory(cwd, CODE));
  if (checkPending) checkPending(unfinishedRuns(join(cwd, '.compose/data')));
  return rows[0];
}
const names = (row) => row.steps.map((step) => [step.id, step.status]);

test('an early failure does not persist a perfect score and a finished run still records its score', async t => {
  for (const status of ['failed', 'completed']) {
    await rowOf(t, {
      plan: { status, runId: 'flow-receipts', ...(status === 'failed' && { failure: { reason: 'command exited 1' } }) },
      audit: () => ({ status, events: [], steps: { check: ran(status === 'failed' ? 'failed' : 'succeeded') } }),
    }, scores => assert.deepEqual(scores.map(row => row.phase), status === 'failed' ? [] : ['complete']));
  }
});

test('a build whose only step the engine ran itself has one step', async (t) => {
  const row = await rowOf(t, {
    plan: { status: 'completed', runId: 'flow-receipts' },
    audit: () => ({ status: 'completed', events: [], steps: { columns: ran('succeeded'), later: ran('skipped', { attempts: [] }) } }),
  });
  assert.equal(row.stepCount, 1);
  assert.deepEqual(row.steps, [{ id: 'columns', status: 'done', agent: null, durationMs: null }]);
});

test('steps of agents and of the engine stand in the order of the workflow, each once', async (t) => {
  const row = await rowOf(t, {
    agentRun: work,
    audit: () => ({ status: 'completed', events: [], steps: {
      prepare: ran('succeeded'), work: ran('succeeded', { acceptedDispatchToken: 'tok-1' }),
      part: ran('succeeded', { sub: { steps: { check: ran('succeeded') } } }), publish: ran('succeeded'),
    } }),
  });
  assert.deepEqual(names(row), [['prepare', 'done'], ['work', 'done'], ['part/check', 'done'], ['publish', 'done']]);
  assert.equal(row.stepCount, 4);
});

test('a build that failed in a step of the engine says so, and does not blame the agent before it', async (t) => {
  const row = await rowOf(t, {
    agentRun: work,
    stepDone: () => ({ status: 'failed', runId: 'flow-receipts', failure: { stepId: 'check', reason: 'the command ended with 1' } }),
    audit: () => ({ status: 'failed', events: [], steps: { work: ran('succeeded', { acceptedDispatchToken: 'tok-1' }), check: ran('failed'), publish: ran('pending', { attempts: [] }) } }),
  });
  assert.equal(row.status, 'failed');
  assert.deepEqual(names(row), [['work', 'done'], ['check', 'failed']]);
  assert.match(row.steps[1].summary, /ended with 1/);
});

test('a build that ended by an error keeps the steps the engine had run', async (t) => {
  const row = await rowOf(t, {
    agentRun: async () => { throw new Error('spawn EPERM'); },
    audit: () => ({ status: 'running', events: [], steps: { prepare: ran('succeeded'), work: ran('ready', { dispatchToken: 'tok-1' }) } }),
  });
  assert.deepEqual(names(row), [['prepare', 'done'], ['work', 'failed']]);
});

test('a build that ends after its agent step was accepted does not call that step failed', async (t) => {
  const row = await rowOf(t, {
    agentRun: work,
    stepDone: () => ({ status: 'failed', runId: 'flow-receipts', failure: { stepId: 'review_gate', reason: 'killed at the approval' } }),
    audit: () => ({ status: 'failed', events: [], steps: { work: ran('succeeded', { acceptedDispatchToken: 'tok-1' }), review_gate: ran('killed') } }),
  });
  assert.equal(row.status, 'failed');
  assert.deepEqual(names(row), [['work', 'done']]);
});

test('where the engine does not answer, the number is unknown and not 0', async (t) => {
  const row = await rowOf(t, {
    plan: { status: 'completed', runId: 'flow-receipts' },
    audit: () => { throw new Error('no such run'); },
  }, null, runs => assert.ok(runs.some(run => run.flowId === 'flow-receipts' && run.stopped),
    'a completed workflow without its audit cannot prove its commands exited'));
  assert.equal(row.stepCount, null);
  assert.deepEqual(row.steps, []);
  assert.equal(row.status, 'failed', 'its work is held, not merged');
  assert.match(row.failureReason, /item remains open .* could not confirm that every command ended/);
});
