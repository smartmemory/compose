/** Builds side by side: each one keeps a record of its own, whoever is the latest (C9-G11-6). */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { abortBuild, readActiveBuild, readBuildAccumulator, runBuild, newBuildAccumulatorRecord, writeBuildAccumulator } from '../lib/build.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { appendEvent, readEvents } from '../lib/feature-events.js';
import { runNew } from '../lib/new.js';
import { buildStateView } from '../lib/build-stop.js';
import { recordOfFeature, takeLatestPlace, changeBuildRecord } from '../lib/build-record.js';
import { readBuildHistory } from '../lib/build-history.js';
import { agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';
import { commitProject } from './helpers/commit-project.js';

const json = (...path) => { try { return JSON.parse(readFileSync(join(...path), 'utf8')); } catch { return null; } };

/** The record of one run, wherever it is kept. */
function recordOf(dataDir, flowId) {
  let own = [];
  try { own = readdirSync(join(dataDir, 'build-records')).filter((name) => name.endsWith('.json')); } catch { /* none was displaced */ }
  return [json(dataDir, 'active-build.json'), ...own.map((name) => json(dataDir, 'build-records', name))].find((r) => r?.flowId === flowId) ?? null;
}

/** A project where each build waits in its only step until `go()`. */
function project(t) {
  const cwd = commitProject(makeBuildWorkspace('A-1'), t);
  const started = [];
  // A case that broke off leaves no build behind: each one gets its answer and ends before the folder goes.
  t.after(async () => {
    for (const build of started) build.go();
    await Promise.race([Promise.allSettled(started.map((build) => build.run)), new Promise((done) => { setTimeout(done, 10_000).unref(); })]);
    rmSync(cwd, { recursive: true, force: true });
  });
  const dataDir = join(cwd, '.compose/data');
  const start = async (code, { flowId = `flow-${code}`, usd = 0.01, resumed = false, mode = 'bug', breaks = false, earlier = {}, onFinish, ...opts } = {}) => {
    mkdirSync(join(cwd, 'docs/bugs', code), { recursive: true });
    let go; let reached;
    const may = new Promise((done) => { go = done; });
    const working = new Promise((done) => { reached = done; });
    const ready = { status: 'ready', runId: flowId, ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: `tok-${flowId}` }] };
    let over = false;
    const stratum = fakeBuildStratum({
      plan: () => ready,
      agentRun: async () => { reached(); await may; if (breaks) throw new Error('the agent broke off'); return agentResult({ phase: 'work', outcome: 'complete', summary: `${code} is done` }, `d-${flowId}`, { tokens: 6, usd, ms: 4, usd_source: 'reported' }); },
      stepDone: () => { onFinish?.(); over = true; return { status: 'completed', runId: flowId }; },
      audit: () => ({ status: over ? 'completed' : 'running', steps: earlier, events: [] }),
    });
    Object.assign(stratum, { connect: async () => {}, resume: async () => ready,
      flowCancel: async () => { over = true; return { status: 'cancelled', flowSettled: true, acknowledged: true }; } });
    const run = runBuild(code, { cwd, mode, template: 'bug-fix', stratum, skipTriage: true, description: `fix ${code}`,
      ...(resumed && { resumeFlowId: flowId }), ...opts });
    run.catch(() => {});
    started.push({ go, run });
    await Promise.race([working, run]);
    return { code, flowId, run, stratum, end: () => { go(); return run; } };
  };
  return { cwd, dataDir, start, of: (build) => recordOf(dataDir, build.flowId) };
}

test('overlapping builds stamp only their own events and never leak their identity into manual work', async t => {
  const p = project(t);
  const prior = process.env.COMPOSE_BUILD_ID;
  process.env.COMPOSE_BUILD_ID = 'outside';
  t.after(() => {
    if (prior === undefined) delete process.env.COMPOSE_BUILD_ID;
    else process.env.COMPOSE_BUILD_ID = prior;
  });
  const log = code => appendEvent(p.cwd, { tool: 'test_build_event', code });
  const a = await p.start('A-1', { onFinish: () => log('A-1') });
  const first = readBuildAccumulator(p.cwd, 'A-1').build_id;
  const b = await p.start('B-1', { onFinish: () => log('B-1') });
  const second = readBuildAccumulator(p.cwd, 'B-1').build_id;
  assert.notEqual(first, second);
  log('during');
  await a.end();
  log('between');
  await b.end();
  log('after');
  const seen = Object.fromEntries(readEvents(p.cwd).filter(e => e.tool === 'test_build_event').map(e => [e.code, e.build_id]));
  assert.deepEqual(seen, { 'A-1': first, 'B-1': second, during: 'outside', between: 'outside', after: 'outside' });
  assert.equal(process.env.COMPOSE_BUILD_ID, 'outside');
});

test('the older build ends first: its end, steps and cost are on its own record, the newer one is untouched', async (t) => {
  const p = project(t);
  const a = await p.start('A-1', { usd: 0.25 });
  const b = await p.start('B-1');
  const before = p.of(b);
  await a.end();
  assert.deepEqual(p.of(b), before);
  assert.equal(readActiveBuild(p.dataDir).featureCode, 'B-1');
  const own = p.of(a);
  assert.equal(own.status, 'complete');
  assert.deepEqual(own.steps.map((s) => [s.id, s.summary]), [['work', 'A-1 is done']]);
  assert.equal(own.cumulative_cost_usd, 0.25);
  await b.end();
  assert.deepEqual(p.of(b).steps.map((s) => s.summary), ['B-1 is done']);
});

test('the newer build ends first: the older one goes on and ends on its own record', async (t) => {
  const p = project(t);
  const a = await p.start('A-1');
  const b = await p.start('B-1');
  await b.end();
  const ended = p.of(b);
  assert.equal(p.of(a).status, 'running');
  await a.end();
  assert.deepEqual(p.of(b), ended);
  assert.equal(p.of(a).status, 'complete');
});

test('three builds: each ends on its own record', async (t) => {
  const p = project(t);
  const all = [await p.start('A-1', { usd: 1 }), await p.start('B-1', { usd: 2 }), await p.start('C-1', { usd: 3 })];
  for (const i of [1, 0, 2]) await all[i].end();
  assert.deepEqual(all.map((b) => [p.of(b)?.featureCode, p.of(b)?.status, p.of(b)?.cumulative_cost_usd, p.of(b)?.steps?.[0]?.summary]),
    [['A-1', 'complete', 1, 'A-1 is done'], ['B-1', 'complete', 2, 'B-1 is done'], ['C-1', 'complete', 3, 'C-1 is done']]);
});

test('the older build breaks off and is resumed while the newer one runs: both records stay whole', async (t) => {
  const p = project(t);
  const earlier = { before: { status: 'succeeded' } }; // finished work, so the run stays open for the resume
  const a = await p.start('A-1', { breaks: true, earlier });
  const b = await p.start('B-1');
  const before = p.of(b);
  await a.end().catch(() => {});
  assert.deepEqual(p.of(b), before);
  assert.deepEqual([p.of(a).status, p.of(a).task], ['failed', 'fix A-1']);
  const again = await p.start('A-1', { flowId: a.flowId, resumed: true, description: undefined, earlier });
  assert.deepEqual([p.of(b)?.featureCode, p.of(b)?.status, p.of(a).status, p.of(a).task], ['B-1', 'running', 'running', 'fix A-1']);
  await again.end();
  await b.end();
  assert.deepEqual([p.of(a).status, p.of(b).status], ['complete', 'complete']);
});

test('a failed start finds its own prior run after another feature has finished', async (t) => {
  const p = project(t);
  const runA = await p.start('A-1');
  await runA.end();
  const runB = await p.start('B-1');
  await runB.end();
  assert.equal(recordOfFeature(p.dataDir, 'A-1'), null);
  const stratum = fakeBuildStratum({ plan: () => { throw new Error('engine refused'); } });
  stratum.connect = async () => {};
  await assert.rejects(runBuild('A-1', { cwd: p.cwd, mode: 'bug', skipTriage: true, description: 'again',
    template: 'bug-fix', stratum }), /engine refused/);
  const [failed, b, a] = readBuildHistory(p.dataDir);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.flowId, null);
  assert.equal(failed.previousFlowId, runA.flowId);
  assert.ok(failed.accumulator_build_id);
  assert.notEqual(failed.accumulator_build_id, a.accumulator_build_id);
  assert.notEqual(failed.accumulator_build_id, b.accumulator_build_id);
  assert.equal(b.flowId, runB.flowId);
  assert.equal(a.flowId, runA.flowId);
});

test('a stop that names the older build stops that one', async (t) => {
  const p = project(t);
  const a = await p.start('A-1');
  const b = await p.start('B-1');
  const { flowId, pid, startedAt } = p.of(a) ?? {};
  const stopping = abortBuild(p.dataDir, 'A-1', p.cwd, { stratum: a.stratum, attempt: { flowId, pid, startedAt }, visionWriter: { findFeatureItem: async () => null } });
  setTimeout(() => a.end().catch(() => {}), 100);
  const result = await stopping;
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(p.of(a).status, 'aborted');
  assert.equal(p.of(b).status, 'running');
  await b.end();
});

for (const resume of [false, true]) test(`Stop before the engine replies protects the neighboring run, resume=${resume}`, async (t) => {
  const p = project(t);
  const other = await p.start('B-1');
  const before = p.of(other);
  const arrived = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const wait = () => { arrived.resolve(); return reply.promise; };
  const cancelled = [];
  const stratum = fakeBuildStratum({
    plan: wait,
    agentRun: async () => { throw new Error('agent started after Stop'); },
    audit: () => ({ status: cancelled.length ? 'cancelled' : 'running', steps: {} }),
  });
  stratum.resume = wait;
  stratum.connect = async () => {};
  stratum.flowCancel = async (id) => { cancelled.push(id); return { flowSettled: true, status: 'cancelled' }; };
  const run = runBuild('A-1', { cwd: p.cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'A',
    ...(resume && { resumeFlowId: 'flow-A' }) });
  await Promise.race([arrived.promise, run]);
  const active = recordOfFeature(p.dataDir, 'A-1');
  const attempt = { flowId: active.flowId ?? null, pid: active.pid, startedAt: active.startedAt ?? null };
  const stop = abortBuild(p.dataDir, 'A-1', p.cwd, { stratum, attempt });
  const waiting = buildStateView(recordOfFeature(p.dataDir, 'A-1'), p.dataDir);
  reply.resolve({ status: 'ready', runId: 'flow-A', ready: [{ id: 'work', agent: 'claude', do: 'work', dispatchToken: 'token' }] });
  const [result, ended] = await Promise.all([stop, run.catch((error) => error)]);
  assert.equal(waiting.status, 'stopping');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(ended.buildStopped || ended.status === 'aborted');
  assert.equal(recordOfFeature(p.dataDir, 'A-1').status, 'aborted');
  assert.deepEqual(cancelled, ['flow-A']);
  assert.equal(stratum.calls.some(c => c.type === 'agentRun'), false);
  assert.deepEqual(p.of(other), before);
  await other.end();
});

for (const resume of [false, true]) test(`Stop wins when the engine refuses the start, resume=${resume}`, async (t) => {
  const p = project(t);
  const other = await p.start('B-1');
  const before = p.of(other);
  if (resume) takeLatestPlace(p.dataDir, {
    featureCode: 'A-1', flowId: 'flow-A', mode: 'bug', status: 'failed', failureReason: 'prior failure',
    startedAt: '2026-01-10T12:00:00.000Z', startupId: 'prior-start',
  });
  const prior = recordOfFeature(p.dataDir, 'A-1');
  const arrived = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const spent = resume && writeBuildAccumulator(p.cwd, { ...newBuildAccumulatorRecord('A-1'),
    tokens_total: 80, usd: 0.5, review_iterations: 1, tests_attested: 'passed' });
  const wait = () => { arrived.resolve(); return reply.promise; };
  const stratum = fakeBuildStratum({ plan: wait, audit: () => ({ status: 'running', steps: {} }) });
  const cancelled = [];
  Object.assign(stratum, { resume: wait, connect: async () => {}, flowCancel: async id => cancelled.push(id) });
  const run = runBuild('A-1', { cwd: p.cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'A',
    ...(resume && { resumeFlowId: 'flow-A' }) });
  await Promise.race([arrived.promise, run]);
  const { flowId = null, pid, startedAt, startupId } = recordOfFeature(p.dataDir, 'A-1');
  const attempt = { flowId, pid, startedAt, startupId };
  const stop = () => abortBuild(p.dataDir, 'A-1', p.cwd, { stratum, attempt });
  const first = stop();
  reply.reject(new Error('engine refused the request'));
  const [result, ended] = await Promise.all([first, run.catch(error => error)]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal((await stop()).ok, true, 'the same page can confirm the refused start stopped');
  assert.equal((await abortBuild(p.dataDir, 'A-1', p.cwd, { stratum, attempt: { ...attempt, startupId: 'another' } })).ok, false);
  assert.ok(ended.buildStopped || ended.status === 'aborted');
  assert.deepEqual(cancelled, []);
  assert.deepEqual(recordOfFeature(p.dataDir, 'A-1'), prior);
  assert.deepEqual(p.of(other), before);
  const history = readBuildHistory(p.dataDir).filter(row => row.featureCode === 'A-1');
  assert.deepEqual(history.map(row => row.status), ['aborted']);
  assert.equal(history[0].flowId, null, 'a refused resume did not end the previous run');
  if (resume) assert.deepEqual(readBuildAccumulator(p.cwd, 'A-1'), spent);
  await other.end();
});

test('Stop while an ended flow closes prevents the automatic replacement', async (t) => {
  const p = project(t);
  takeLatestPlace(p.dataDir, { featureCode: 'A-1', flowId: 'prior-flow', mode: 'bug',
    status: 'running', pid: 99999999, startedAt: new Date(0).toISOString() }, { stampPid: false });
  const closing = Promise.withResolvers();
  const release = Promise.withResolvers();
  let audits = 0;
  const stratum = fakeBuildStratum({
    audit: () => ({ status: ++audits > 1 ? 'failed' : 'running', steps: {}, events: [], commands: [{ id: 'c' }] }),
    plan: () => { throw new Error('unexpected replacement'); },
  });
  stratum.resume = async () => ({ status: 'failed', runId: 'prior-flow' });
  stratum.flowCancel = async () => {
    closing.resolve();
    await release.promise;
    return { flowSettled: true, status: 'cancelled' };
  };
  const run = runBuild('A-1', { cwd: p.cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'A' });
  await Promise.race([closing.promise, run]);
  const stop = abortBuild(p.dataDir, 'A-1', p.cwd, { stratum });
  release.resolve();
  const [answer, ended] = await Promise.all([stop, run.catch(error => error)]);
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(stratum.calls.some(c => c.type === 'plan' || c.type === 'agentRun'), false);
  assert.ok(ended.buildStopped || ended.status === 'aborted');
});

test('a failed start does not tell a waiting Stop it was aborted', async (t) => {
  const p = project(t);
  const visionWriter = new VisionWriter(p.dataDir);
  const arrived = Promise.withResolvers();
  const reply = Promise.withResolvers();
  visionWriter.ensureFeatureItem = () => { arrived.resolve(); return reply.promise; };
  const stratum = fakeBuildStratum({});
  const run = runBuild('A-1', { cwd: p.cwd, mode: 'bug', template: 'bug-fix', stratum, visionWriter, skipTriage: true, description: 'A' });
  await Promise.race([arrived.promise, run]);
  const stop = abortBuild(p.dataDir, 'A-1', p.cwd, { stratum });
  reply.reject(new Error('vision store broken'));
  await assert.rejects(run, /vision store broken/);
  const answer = await stop;
  assert.equal(answer.ok, false);
  assert.equal(answer.reason, 'already_failed');
  assert.equal(readBuildHistory(p.dataDir)[0].status, 'failed');
});

test('a failed check after accepting a resume cannot leave its record preparing', async (t) => {
  const p = project(t);
  const active = { featureCode: 'A-1', flowId: 'resumed', mode: 'bug', startupId: 'new-start',
    startedAt: new Date().toISOString(), status: 'running', preparing: true, pendingStopAt: new Date().toISOString() };
  takeLatestPlace(p.dataDir, active);
  changeBuildRecord(p.dataDir, active, record => ({ ...record, status: 'failed', failureReason: 'revision changed' }));
  const failed = recordOfFeature(p.dataDir, 'A-1');
  assert.equal(failed.preparing, undefined);
  assert.equal(failed.pendingStopAt, undefined);
  assert.equal(buildStateView(failed, p.dataDir).status, 'failed');
  assert.equal((await abortBuild(p.dataDir, 'A-1', p.cwd)).reason, 'already_failed');
});

test('named Stop before a record exists prevents that start beside another build', async (t) => {
  const p = project(t);
  const other = await p.start('B-1');
  const before = p.of(other);
  const stratum = fakeBuildStratum({ plan: () => { throw new Error('plan called after Stop'); } });
  stratum.connect = async () => {};
  const run = runBuild('A-1', { cwd: p.cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'A' });
  assert.equal(recordOfFeature(p.dataDir, 'A-1'), null);
  const stop = abortBuild(p.dataDir, 'A-1', p.cwd, { stratum });
  const [result, ended] = await Promise.all([stop, run.catch(error => error)]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(ended.buildStopped || ended.status === 'aborted');
  assert.equal(stratum.calls.some(c => ['plan', 'agentRun', 'flowCancel'].includes(c.type)), false);
  assert.deepEqual(p.of(other), before);
  await other.end();
});

test('a stop that names no build refuses when two are at work', async (t) => {
  const p = project(t);
  const a = await p.start('A-1');
  const b = await p.start('B-1');
  const result = await abortBuild(p.dataDir, null, p.cwd, { stratum: b.stratum });
  assert.equal(result.reason, 'several_builds');
  assert.deepEqual([p.of(a)?.status, p.of(b)?.status], ['running', 'running']);
  await a.end(); await b.end();
});

test('a feature, a bug fix and a plan side by side: each ends on its own record', async (t) => {
  const p = project(t);
  const all = [];
  for (const [code, mode] of [['FEAT-1', 'feature'], ['BUG-1', 'bug'], ['PLAN-1', 'plan']]) all.push(await p.start(code, { mode }));
  assert.deepEqual(all.map((b) => [p.of(b)?.mode, p.of(b)?.status]), [['feature', 'running'], ['bug', 'running'], ['plan', 'running']]);
  for (const build of all) {
    await build.end().catch(() => {}); // a plan of this stand-in brings no documents, so its end may be a failure: on its own record
    assert.notEqual(p.of(build)?.status, 'running');
    assert.deepEqual(p.of(build)?.steps?.map((s) => s.summary), [`${build.code} is done`]);
  }
});

test('a New started beside a build shows itself and leaves the record of the build alone', async (t) => {
  const p = project(t);
  const a = await p.start('A-1');
  const before = p.of(a);
  writeFileSync(join(p.cwd, 'pipelines/new.stratum.yaml'), `version: 1
contracts:
  R:
    summary: string
flows:
  entry: new
  new:
    input:
      projectName: string
      intent: string
    output:
      from: "\${kickoff.output}"
      contract: R
    steps:
      - id: kickoff
        agent: claude
        do: stub
        out: R
`);
  let shown;
  await runNew('a product', { cwd: p.cwd, projectName: 'PRODUCT', stratum: {
    plan: async () => ({ status: 'ready', runId: 'flow-new', ready: [{ id: 'kickoff', do: 'stub', agent: 'claude', dispatchToken: 'tok' }] }),
    onEvent: () => () => {}, close: async () => {}, audit: async () => ({ status: 'completed', steps: {} }),
    agentRun: async () => { shown = readActiveBuild(p.dataDir); return agentResult({ summary: 'made' }, 'd-new'); },
    stepDone: async () => ({ status: 'completed', runId: 'flow-new', output: { summary: 'made' } }),
  } });
  assert.deepEqual([shown.featureCode, shown.status], ['PRODUCT', 'running']);
  assert.deepEqual(p.of(a), before);
  assert.equal(recordOf(p.dataDir, 'flow-new').status, 'complete');
  await a.end();
  assert.deepEqual([p.of(a).status, recordOf(p.dataDir, 'flow-new').steps.length], ['complete', 1]);
});
