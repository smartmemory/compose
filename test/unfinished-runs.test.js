import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { abortBuild, deleteActiveBuild, runBuild, writeActiveBuild } from '../lib/build.js';
import { readBuildHistory } from '../lib/build-history.js';
import { runNew } from '../lib/new.js';
import { agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';
import { commitProject } from './helpers/commit-project.js';

const unconfirmed = () => Object.assign(new Error('unconfirmed'), {
  code: 'CANCELLATION_UNCONFIRMED', status: 'cancelled', flowSettled: true, acknowledged: false, reason: null,
  agents: { signalled: 0, unreachable: 1 },
});

/** An engine where each build runs to its end, except that the agents named in `staying` do not end when their run is closed. */
function project(t) {
  const cwd = commitProject(makeBuildWorkspace('ONE-1'), t);
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dataDir = join(cwd, '.compose/data');
  const flows = new Map();
  const staying = new Set();
  const stratum = fakeBuildStratum({
    plan: () => {
      const runId = `flow-${flows.size + 1}`;
      flows.set(runId, 'running');
      return { status: 'ready', runId, ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: runId }] };
    },
    agentRun: async () => agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1'),
    stepDone: (runId) => { flows.set(runId, 'completed'); return { status: 'completed', runId }; },
    audit: (runId) => ({ status: flows.get(runId), steps: {}, events: [] }),
  });
  Object.assign(stratum, { connect: async () => {}, close: async () => {}, disconnect: async () => {} });
  const asked = [];
  stratum.flowCancel = async (runId) => {
    asked.push(runId);
    if (flows.get(runId) === 'completed') return { status: 'completed', flowSettled: false, reason: 'already_completed' };
    flows.set(runId, 'cancelled');
    if (staying.has(runId)) throw unconfirmed();
    return { status: 'cancelled', flowSettled: true, acknowledged: false };
  };
  const build = (code, extra) => runBuild(code, { cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'x', ...extra });
  /** A build of `code` that is open at the engine and whose program ended. */
  const open = (code, runId, extra) => {
    flows.set(runId, 'running');
    writeActiveBuild(dataDir, { featureCode: code, flowId: runId, mode: 'bug', status: 'running', startedAt: '2026-01-01T00:00:00Z', ...extra });
    const file = join(dataDir, 'active-build.json');
    const record = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...record, pid: null, pidStartId: undefined }));
  };
  const stop = (code) => abortBuild(dataDir, code, cwd, { stratum, visionWriter: { findFeatureItem: async () => null } });
  const kept = () => { try { return readdirSync(join(dataDir, 'unfinished-runs')).filter((f) => f.endsWith('.json')); } catch { return []; } };
  return { cwd, dataDir, flows, staying, stratum, asked, build, open, stop, kept };
}

const REFUSED = /Refusing to start.*ONE-1.*its end was not seen.*restart the computer/s;

/** A stop of ONE-1 whose agent stays, and after it the record of another build. */
async function stoppedAndOverwritten(t) {
  const p = project(t);
  p.staying.add('old-1');
  p.open('ONE-1', 'old-1');
  assert.equal((await p.stop('ONE-1')).reason, 'agents_left');
  writeActiveBuild(p.dataDir, { featureCode: 'TWO-2', flowId: 'two', mode: 'bug', status: 'complete' });
  return p;
}

test('an unfinished stop holds every start in the project, also after the build record names another build', async (t) => {
  const p = await stoppedAndOverwritten(t);
  const size = p.flows.size;
  await assert.rejects(p.build('ONE-1'), /its end was not seen/, 'the same feature');
  await assert.rejects(p.build('THREE-3'), REFUSED, 'another feature');
  await assert.rejects(p.build('ONE-1', { fresh: true }), /its end was not seen/, 'from the beginning');
  assert.equal(p.flows.size, size, 'nothing was planned');
  p.staying.clear();
  await p.build('THREE-3');
  assert.equal(p.flows.get(`flow-${size + 1}`), 'completed', 'the end was seen: it starts');
  assert.deepEqual(p.kept(), []);
});

test('deleting the build record does not delete what is known about the run', async (t) => {
  const p = project(t);
  p.staying.add('old-1');
  p.open('ONE-1', 'old-1');
  await assert.rejects(p.build('ONE-1', { fresh: true }), /its end was not seen/);
  deleteActiveBuild(p.dataDir);
  await assert.rejects(p.build('ONE-1'), /its end was not seen/);
});

test('a run that another build displaced is closed before its own feature starts again from the beginning, and holds nobody else', async (t) => {
  const p = project(t);
  p.staying.add('old-1');
  p.open('ONE-1', 'old-1');
  await p.build('TWO-2');
  assert.deepEqual(p.asked, [], 'it may be a build that works beside this one');
  await assert.rejects(p.build('ONE-1', { fresh: true }), /its end was not seen/);
  p.staying.clear();
  await p.build('ONE-1', { fresh: true });
  assert.deepEqual(p.kept(), []);
});

const AT_WORK = /^Refusing to start: an earlier agent or command of this build is still at work.*stop the build.*restart the computer/s;

test('a step that is refused in the middle of a build ends it with the sentence, and the next start goes on with the run (G6)', async (t) => {
  const p = project(t);
  const agentRun = p.stratum.agentRun;
  p.stratum.agentRun = async () => { throw Object.assign(new Error('MCP error -32600: agent group 4711 lives'), { code: 'STEP_AT_WORK' }); };
  await assert.rejects(p.build('ONE-1'), (error) => AT_WORK.test(error.message));
  const record = JSON.parse(readFileSync(join(p.dataDir, 'active-build.json'), 'utf8'));
  assert.equal(record.flowId, 'flow-1');
  assert.deepEqual(readBuildHistory(p.dataDir).map((row) => AT_WORK.test(row.failureReason)), [true]);
  p.stratum.agentRun = agentRun;
  p.stratum.resume = async (runId) => ({ status: 'ready', runId, ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: runId }] });
  await p.build('ONE-1');
  assert.deepEqual([...p.flows], [['flow-1', 'completed']]);
});

for (const extra of [{}, { resumeFlowId: 'old-1' }]) {
  test(`the engine refuses to go on while an agent of that run works: a sentence, and the run is not lost (${extra.resumeFlowId ? 'resume' : 'plain start'}) (G6)`, async (t) => {
    const p = project(t);
    p.open('ONE-1', 'old-1');
    const file = join(p.dataDir, 'active-build.json');
    const record = readFileSync(file, 'utf8');
    let working = true;
    p.stratum.resume = async (runId) => {
      if (working) throw Object.assign(new Error(`run ${runId} step work: agent group 4711 lives`), { code: 'STEP_AT_WORK' });
      return { status: 'ready', runId, ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: runId }] };
    };
    for (let i = 0; i < 2; i++) {
      await assert.rejects(p.build('ONE-1', extra), (error) => {
        assert.match(error.message, AT_WORK);
        assert.doesNotMatch(error.message, /old-1|4711/);
        return error.code === 'EARLIER_AGENTS_LEFT';
      });
    }
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), JSON.parse(record), 'the earlier record stands there again, field by field');
    assert.deepEqual(readBuildHistory(p.dataDir), []);
    assert.deepEqual([...p.flows], [['old-1', 'running']], 'nothing was planned beside it');
    assert.deepEqual(p.asked, [], 'and it was not cancelled');
    working = false;
    await p.build('ONE-1', extra);
    assert.equal(p.flows.get('old-1'), 'completed', 'it goes on where it was');
  });
}

for (const end of ['unseen', 'seen']) {
  test(`Ctrl-C while the record names another build: the run is remembered unless the end of its agents was seen (${end})`, (t) => {
    const p = project(t);
    const child = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/interrupted-build.mjs', import.meta.url)), p.cwd, end],
      { encoding: 'utf8', timeout: 30000, env: { ...process.env, COMPOSE_CANCEL_TIMEOUT_MS: '200', COMPOSE_TEARDOWN_DRAIN_MS: '200' } });
    assert.equal(child.status, 130, child.stderr);
    assert.deepEqual(p.kept(), end === 'seen' ? [] : ['flow-1.json']);
    if (end === 'unseen') assert.equal(JSON.parse(readFileSync(join(p.dataDir, 'unfinished-runs/flow-1.json'), 'utf8')).stopped, true);
  });
}

test('a kickoff asks too', async (t) => {
  const p = await stoppedAndOverwritten(t);
  writeFileSync(join(p.cwd, 'pipelines/new.stratum.yaml'), readFileSync(new URL('../pipelines/new.stratum.yaml', import.meta.url)));
  const size = p.flows.size;
  await assert.rejects(runNew('an idea', { cwd: p.cwd, stratum: p.stratum }), REFUSED);
  assert.equal(p.flows.size, size);
});

test('after a restart of the computer nothing is left of the old agents, whatever the engine still counts', async (t) => {
  const p = await stoppedAndOverwritten(t);
  const file = join(p.dataDir, 'unfinished-runs', p.kept()[0]);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), boot: 'before the restart' }));
  await p.build('THREE-3');
  assert.equal(existsSync(file), false);
});

test('a note that cannot be read still holds, and goes when the engine proves the end', async (t) => {
  const p = await stoppedAndOverwritten(t);
  const file = join(p.dataDir, 'unfinished-runs', p.kept()[0]);
  writeFileSync(file, '{');
  await assert.rejects(p.build('THREE-3'), /its end was not seen/);
  p.staying.clear();
  await p.build('THREE-3');
  assert.deepEqual(p.kept(), []);
});
