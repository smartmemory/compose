import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runBuild } from '../lib/build.js';
import { readBuildHistory } from '../lib/build-history.js';
import {
  agentResult,
  fakeBuildStratum,
  makeBuildWorkspace,
  readyWork,
} from './helpers/build-stratum-fixture.js';
import { commitProject } from './helpers/commit-project.js';

function fixture(t, code = 'RESUME-STATE') {
  const cwd = commitProject(makeBuildWorkspace(code), t);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const activePath = join(cwd, '.compose', 'data', 'active-build.json');
  const run = (stratum, opts = {}) => runBuild(code, {
    cwd,
    mode: 'bug',
    template: 'bug-fix',
    stratum,
    skipTriage: true,
    description: 'resume state test',
    ...opts,
  });
  return { cwd, code, activePath, run };
}

test('resume refusal distinguishes a terminal failed run from no active record', async t => {
  const f = fixture(t);
  writeFileSync(f.activePath, JSON.stringify({
    featureCode: f.code,
    flowId: 'flow-failed',
    status: 'failed',
    mode: 'bug',
    currentStepId: 'stale_current_step',
  }));
  const stratum = fakeBuildStratum({
    audit: () => ({
      status: 'failed',
      steps: {
        execute_tasks: { status: 'succeeded' },
        review_lenses: { status: 'failed' },
      },
      events: [],
    }),
  });

  await assert.rejects(
    f.run(stratum, { resume: true, resumeFlowId: 'flow-failed' }),
    /The run failed at step "review_lenses" and cannot be resumed\./,
  );
  assert.equal(stratum.calls.some(call => call.type === 'plan'), false);

  rmSync(f.activePath);
  await assert.rejects(
    f.run(stratum, { resume: true }),
    /Nothing to resume \(no in-progress or failed build found\)/,
  );
  assert.equal(stratum.calls.some(call => call.type === 'plan'), false);
});

test('A07-X6: a fix that goes on after the server was closed keeps what it was asked for', async t => {
  const f = fixture(t, 'RESUME-TASK');
  const asked = 'The sum of two rows is wrong';
  const stop = fakeBuildStratum({ agentRun: async () => { throw new Error('cut off'); } });
  await f.run(stop, { description: asked }).catch(() => {});
  const left = JSON.parse(readFileSync(f.activePath, 'utf8'));
  assert.equal(left.task, asked, 'the record of the run says what it was asked for');
  writeFileSync(f.activePath, JSON.stringify({ ...left, status: 'running', pid: 999999 }));

  const again = fakeBuildStratum({
    audit: () => ({ status: 'running', steps: {}, events: [] }),
    agentRun: () => agentResult({ phase: 'work', outcome: 'complete', summary: 'repaired' }, 'd-2'),
    stepDone: () => ({ status: 'completed', runId: left.flowId }),
  });
  again.resume = async () => ({ ...readyWork(), runId: left.flowId });
  await f.run(again, { description: '', resumeFlowId: left.flowId });
  assert.equal(readBuildHistory(join(f.cwd, '.compose/data')).at(-1).task, asked);
});

// The engine answers a start and a resume only after its first local check. Until then the app showed the build before (C5-A12-3).
for (const call of ['plan', 'resume']) {
  test(`a ${call === 'plan' ? 'new build' : 'build that goes on'} is shown as running while the engine works on its first step, and not when the engine refuses it`, async t => {
    const f = fixture(t, `SHOWN-${call.toUpperCase()}`);
    const now = () => JSON.parse(readFileSync(f.activePath, 'utf8'));
    const before = call === 'plan'
      ? { featureCode: 'EARLIER-1', flowId: 'flow-earlier', status: 'complete', mode: 'bug', pid: 999999, completedAt: '2026-01-01T00:00:00.000Z' }
      : { featureCode: f.code, flowId: 'flow-goes-on', status: 'failed', mode: 'bug', pid: 999999, currentStepId: 'work', task: 'asked before', failureReason: 'cut off', completedAt: '2026-01-01T00:00:00.000Z' };
    const seen = [];
    const engine = (taken) => {
      const stratum = fakeBuildStratum({
        audit: () => ({ status: 'running', steps: {}, events: [] }),
        agentRun: () => agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1'),
        stepDone: () => ({ status: 'completed', runId: 'flow-goes-on' }),
      });
      stratum[call] = async () => {
        seen.push(now());
        if (!taken) throw new Error('not taken');
        return { ...readyWork(), runId: 'flow-goes-on' };
      };
      return stratum;
    };
    const options = call === 'resume' ? { resume: true, resumeFlowId: 'flow-goes-on' } : {};
    writeFileSync(f.activePath, JSON.stringify(before));
    await assert.rejects(f.run(engine(false), options), /not taken/);
    assert.deepEqual([seen[0].featureCode, seen[0].status, seen[0].pid, seen[0].completedAt, seen[0].failureReason],
      [f.code, 'running', process.pid, undefined, undefined]);
    assert.deepEqual(now(), before, 'the earlier build is shown again');
    await f.run(engine(true), options);
    assert.equal(seen[1].status, 'running');
    assert.deepEqual([now().featureCode, now().status], [f.code, 'complete']);
  });
}

test('resume rehydrates persisted step summaries while a fresh run starts empty', async t => {
  const resumed = fixture(t, 'RESUME-HISTORY');
  writeFileSync(resumed.activePath, JSON.stringify({
    featureCode: resumed.code,
    flowId: 'flow-resume-history',
    status: 'running',
    mode: 'bug',
    currentStepId: 'work',
    steps: [{
      id: 'explore_design',
      status: 'done',
      summary: 'Design finished',
      artifact: 'docs/design.md',
      agent: 'claude',
      durationMs: 42,
      filesChanged: ['lib/design.js'],
      retries: 1,
      violations: [],
      input_tokens: 10,
      output_tokens: 5,
      cost_usd: 0.02,
    }],
  }));
  let resumedPrompt = null;
  const resumeStratum = fakeBuildStratum({
    audit: () => ({ status: 'running', steps: {}, events: [] }),
    agentRun: (_provider, prompt) => {
      resumedPrompt = prompt;
      return agentResult(
        { phase: 'work', outcome: 'complete', summary: 'Resumed work complete' },
        'resume-dispatch',
      );
    },
    stepDone: () => ({ status: 'completed', runId: 'flow-resume-history' }),
  });
  resumeStratum.resume = async () => ({
    ...readyWork(),
    runId: 'flow-resume-history',
  });

  await resumed.run(resumeStratum, { resume: true, resumeFlowId: 'flow-resume-history' });

  assert.match(resumedPrompt, /## Prior Steps\n- \*\*explore_design\*\*: Design finished → `docs\/design\.md`/);
  assert.deepEqual(
    JSON.parse(readFileSync(resumed.activePath, 'utf8')).steps.map(step => step.id),
    ['explore_design', 'work'],
  );

  const fresh = fixture(t, 'FRESH-HISTORY');
  writeFileSync(fresh.activePath, JSON.stringify({
    featureCode: fresh.code,
    flowId: 'stale-flow',
    status: 'complete',
    mode: 'bug',
    steps: [{ id: 'stale_step', status: 'done', summary: 'Must not leak' }],
  }));
  let freshPrompt = null;
  const freshStratum = fakeBuildStratum({
    plan: () => ({ ...readyWork(), runId: 'fresh-flow' }),
    agentRun: (_provider, prompt) => {
      freshPrompt = prompt;
      return agentResult(
        { phase: 'work', outcome: 'complete', summary: 'Fresh work complete' },
        'fresh-dispatch',
      );
    },
    stepDone: () => ({ status: 'completed', runId: 'fresh-flow' }),
  });

  await fresh.run(freshStratum, { fresh: true });
  assert.doesNotMatch(freshPrompt, /Must not leak|## Prior Steps/);
});
