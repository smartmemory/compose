import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import express from 'express';

import { runBuild } from '../lib/build.js';
import { runBuildAll } from '../lib/build-all.js';
import { runGsd } from '../lib/gsd.js';
import { claimBuildStart } from '../lib/build-start-claim.js';
import { appendBuildHistory } from '../lib/build-history.js';
import { listWork } from '../lib/build-work/record.js';
import { attachBuildRoutes } from '../server/build-routes.js';
import { agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';

const CODE = 'CLAIM-1';
const claimsIn = (cwd) => { try { return readdirSync(join(cwd, '.compose/data/build-claims')).filter((name) => name !== '.gitignore'); } catch { return []; } };

/** A workspace whose agent waits until `go()`: the run is really going while the second start arrives. */
function fixture(t) {
  const cwd = makeBuildWorkspace(CODE);
  t.after(() => {
    for (const { root } of listWork(cwd)) if (root) rmSync(dirname(root), { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  });
  // A build works in a copy of the last commit, so the workspace has one.
  for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.email=t@t.invalid', '-c', 'user.name=t', 'commit', '-qm', 'one']]) execFileSync('git', args, { cwd });
  let go;
  let reached;
  const gate = new Promise((done) => { go = done; });
  const working = new Promise((done) => { reached = done; });
  let run = 0;
  const stratum = fakeBuildStratum({
    plan: () => ({ status: 'ready', runId: `flow-${++run}`, ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: `tok-${run}` }] }),
    agentRun: async () => { reached(); await gate; return agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1'); },
    stepDone: (id) => ({ status: 'completed', runId: id }),
    audit: () => ({ status: 'completed', steps: {}, events: [] }),
  });
  const opts = { cwd, mode: 'bug', template: 'bug-fix', stratum, skipTriage: true, description: 'claim test' };
  return { cwd, stratum, opts, go, working, plans: () => stratum.calls.filter((c) => c.type === 'plan').length };
}

/** Another program that holds the claim of CODE, until it is killed. */
async function otherProgram(t, cwd) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    const { claimBuildStart } = await import(${JSON.stringify(resolve('lib/build-start-claim.js'))});
    claimBuildStart(${JSON.stringify(cwd)}, ${JSON.stringify(CODE)}, 'feature');
    console.log('held'); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  await once(child.stdout, 'data');
  return child;
}

test('the same retry sent twice at once starts one build, the second gets a 409', async (t) => {
  const f = fixture(t);
  const dataDir = join(f.cwd, '.compose/data');
  const failed = { featureCode: CODE, mode: 'bug', flowId: 'flow-old', status: 'failed', completedAt: '2026-12-24T07:41:23.967Z' };
  appendBuildHistory(dataDir, failed);
  const app = express();
  app.use(express.json());
  process.env.COMPOSE_API_TOKEN ??= 'test-only';
  attachBuildRoutes(app, { getDataDir: () => dataDir, getTargetRoot: () => f.cwd,
    runBuild: (code, o) => runBuild(code, { ...f.opts, ...o, description: 'claim test' }) });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const send = () => fetch(`http://127.0.0.1:${server.address().port}/api/build/start`, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-compose-token': process.env.COMPOSE_API_TOKEN },
    body: JSON.stringify({ featureCode: CODE, mode: 'bug', retryOf: { flowId: failed.flowId, completedAt: failed.completedAt } }) });

  const both = [send(), send()];
  const first = await Promise.race(both);
  assert.equal(first.status, 409);
  assert.match((await first.json()).error, /already running for CLAIM-1\. Nothing new was started/);
  f.go();
  const answers = await Promise.all(both);
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409]);
  assert.equal(f.plans(), 1);

  // The winner has ended. The same old retry is still a repeat, not a new start.
  assert.equal((await send()).status, 409);
  assert.equal(f.plans(), 1);
});

test('two callers that both looked before the first retry ended start one build', async (t) => {
  const f = fixture(t);
  const retryOf = { flowId: 'flow-old', completedAt: '2026-12-24T07:41:23.967Z' };
  appendBuildHistory(join(f.cwd, '.compose/data'), { ...retryOf, featureCode: CODE, mode: 'bug', status: 'failed' });
  f.go();
  await runBuild(CODE, { ...f.opts, retryOf });
  await assert.rejects(runBuild(CODE, { ...f.opts, retryOf }), /already retried/);
  assert.equal(f.plans(), 1);
});

test('a plain start, a GSD run and "Build all" of a feature that is being built start nothing', async (t) => {
  const f = fixture(t);
  const first = runBuild(CODE, f.opts);
  await f.working;
  await assert.rejects(runBuild(CODE, f.opts), /A bug fix is already running for CLAIM-1/);
  await assert.rejects(runBuild(CODE, { ...f.opts, mode: 'feature' }), /already running/);
  await assert.rejects(runGsd(CODE, { cwd: f.cwd }), /already running/);

  const roadmapPath = join(f.cwd, 'ROADMAP.md');
  writeFileSync(roadmapPath, `# Roadmap\n\n## Phase 1: One\n\n| # | Feature | Item | Status |\n|---|---|---|---|\n| 1 | ${CODE} | First | PLANNED |\n`);
  const swept = await runBuildAll({ cwd: f.cwd, roadmapPath });
  assert.deepEqual([swept.busy, swept.failed, swept.built], [[CODE], [], []]);
  assert.ok(existsSync(join(f.cwd, '.compose/data/active-build.json')), 'the record of the running build stays');

  f.go();
  await first;
  assert.equal(f.plans(), 1);
  assert.deepEqual(claimsIn(f.cwd), []);
});

test('a start that fails gives the claim back', async (t) => {
  const f = fixture(t);
  const broken = { ...f.stratum, plan: async () => { throw new Error('engine is not there'); } };
  await assert.rejects(runBuild(CODE, { ...f.opts, stratum: broken }), /engine is not there/);
  assert.deepEqual(claimsIn(f.cwd), []);
  f.go();
  await runBuild(CODE, f.opts);
  assert.equal(f.plans(), 1);
});

test('another program holds the feature until it is gone, a killed one leaves nothing locked', async (t) => {
  const f = fixture(t);
  const child = await otherProgram(t, f.cwd);
  await assert.rejects(runBuild(CODE, f.opts), /already running for CLAIM-1/);
  assert.equal(f.plans(), 0);
  child.kill('SIGKILL');
  await once(child, 'exit');
  f.go();
  await runBuild(CODE, f.opts);
  assert.equal(f.plans(), 1);
  assert.deepEqual(claimsIn(f.cwd), []);
});

test('a claim does not make a clean project look changed', async (t) => {
  const f = fixture(t);
  const git = (...args) => execFileSync('git', args, { cwd: f.cwd, encoding: 'utf8' });
  assert.equal(git('status', '--porcelain', '-uall'), '');
  const release = claimBuildStart(f.cwd, CODE, 'gsd');
  assert.equal(git('status', '--porcelain', '-uall'), '');
  release();
  assert.equal(git('status', '--porcelain', '-uall'), '');
});

test('eight programs at once over a left-over claim: one wins', async (t) => {
  const f = fixture(t);
  const folder = join(f.cwd, '.compose/data/build-claims');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${CODE}.json`), JSON.stringify({ featureCode: CODE, kind: 'feature', pid: 2 ** 30, token: 'old' }));
  const script = `
    const { claimBuildStart } = await import(${JSON.stringify(resolve('lib/build-start-claim.js'))});
    try { claimBuildStart(${JSON.stringify(f.cwd)}, ${JSON.stringify(CODE)}, 'feature'); console.log('won'); } catch (e) { console.log(e.code); }
    setInterval(() => {}, 1000);`;
  const said = await Promise.all(Array.from({ length: 8 }, async () => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => child.kill('SIGKILL'));
    return String((await once(child.stdout, 'data'))[0]).trim();
  }));
  assert.equal(said.filter((word) => word === 'won').length, 1, said.join());
  assert.equal(said.filter((word) => word === 'BUILD_ALREADY_CLAIMED').length, 7, said.join());
});
