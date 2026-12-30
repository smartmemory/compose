import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import express from 'express';
import Ajv from 'ajv/dist/2020.js';

import { runBuild } from '../lib/build.js';
import { lookupBuildCancel } from '../lib/build-cancel.js';
import { claimBuildStart, withBuildClaim } from '../lib/build-start-claim.js';
import { appendBuildHistory, readBuildHistory } from '../lib/build-history.js';
import { launchReceipts } from '../lib/roadmap-launch-receipts.js';
import { attachBuildRoutes, buildEnd } from '../server/build-routes.js';
import { agentResult, fakeBuildStratum, makeBuildWorkspace } from './helpers/build-stratum-fixture.js';
import { commitProject } from './helpers/commit-project.js';
import { isolatedGitEnv } from './helpers/git-sandbox.js';
import { pollUntil } from './helpers/poll-until.js';

const CODE = 'RCPT-1';
const LEDGER = '.compose/data/roadmap-starts';
const conforms = new Ajv({ strict: false }).compile(JSON.parse(readFileSync(resolve('contracts/build-start-receipt.schema.json'), 'utf8')));
const shaped = (answer) => { assert.ok(conforms(answer), JSON.stringify([conforms.errors, answer])); return answer; };
process.env.COMPOSE_API_TOKEN ??= 'test-only';

/** The real routes over the real `runBuild`. Its agent waits until `go()`. `runs` counts every runner that was called. */
async function desk(t, deps = {}) {
  const cwd = realpathSync(commitProject(makeBuildWorkspace(CODE), t));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  let go; let reached; let plans = 0;
  const gate = new Promise((done) => { go = done; });
  const working = new Promise((done) => { reached = done; });
  const stratum = fakeBuildStratum({
    plan: () => ({ status: 'ready', runId: `flow-${++plans}`, ready: [{ id: 'work', agent: 'claude', do: 'stub', attempt: 1, dispatchToken: 'tok' }] }),
    agentRun: async () => { reached(); await gate; return agentResult({ phase: 'work', outcome: 'complete', summary: 'done' }, 'd-1'); },
    stepDone: (id) => ({ status: 'completed', runId: id }),
    audit: () => ({ status: 'completed', steps: {}, events: [] }),
  });
  t.after(() => go());
  const dataDir = join(cwd, '.compose/data');
  const app = express();
  app.use(express.json());
  attachBuildRoutes(app, { getDataDir: () => dataDir, getTargetRoot: () => cwd,
    runBuild: (code, o) => runBuild(code, { ...o, stratum, skipTriage: true, description: 'receipt test' }), ...deps });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/build`;
  const send = async (body) => {
    const headers = { 'content-type': 'application/json' };
    headers['x-compose-token'] = process.env.COMPOSE_API_TOKEN;
    const res = await fetch(`${url}/start`, { method: 'POST', headers, body: JSON.stringify(body) });
    const got = await res.json();
    if (got.repeated) shaped(got);
    if (got.first) shaped({ workspace: 'w', request: got.request, state: got.first.state, receipt: got.first });
    return { status: res.status, body: got };
  };
  const ask = async (request) => {
    const res = await fetch(`${url}/start-status?request=${encodeURIComponent(request)}`);
    const got = await res.json();
    if (res.ok) shaped(got);
    return { status: res.status, ...got };
  };
  return { cwd, dataDir, send, ask, go, working, plans: () => plans };
}
const fix = (request, more = {}) => ({ featureCode: CODE, mode: 'bug', request, ...more });

test('a refused guided start returns the same explanation a later lookup gives', async t => {
  const d = await desk(t);
  const request = 'guided-refusal';
  const { body, status } = await d.send({ featureCode: 'NO-GSD-42', mode: 'gsd', request });
  assert.equal(status, 404);
  const saved = await d.ask(request);
  assert.equal(saved.state, 'refused');
  assert.equal(body.startResult.state, saved.state);
  assert.equal(body.startResult.reason, saved.receipt.reason);
  assert.match(saved.receipt.reason, /NO-GSD-42/);
  assert.equal(d.plans(), 0);
});

test('the same request sent again gives the first receipt and starts nothing, running or ended', async (t) => {
  const d = await desk(t);
  const first = d.send(fix('try-1'));
  await d.working;
  const again = await d.send(fix('try-1'));
  assert.equal(again.status, 200);
  assert.deepEqual([again.body.repeated, again.body.request, again.body.state], [true, 'try-1', 'running']);
  assert.deepEqual([again.body.receipt.code, again.body.receipt.mode, again.body.receipt.kind], [CODE, 'bug', 'build']);
  d.go();
  const done = await first;
  assert.deepEqual([done.status, done.body.request, done.body.ok], [200, 'try-1', true]);
  const later = await d.send(fix('try-1'));
  assert.deepEqual([later.body.repeated, later.body.state, later.body.receipt.outcome, later.body.receipt.flowId], [true, 'ended', 'complete', 'flow-1']);
  assert.equal(d.plans(), 1);
  assert.equal(readBuildHistory(d.dataDir)[0].startRequest, 'try-1', 'the past build names its start');
});

test('a known request with other contents is a conflict: nothing starts and the first receipt stays', async (t) => {
  const d = await desk(t);
  const first = d.send(fix('try-1'));
  await d.working;
  const other = await d.send({ featureCode: 'OTHER-1', mode: 'feature', request: 'try-1' });
  assert.equal(other.status, 409);
  assert.match(other.body.error, /already sent once, for something else\. Nothing new was started/);
  assert.equal(other.body.first.code, CODE);
  assert.equal((await d.ask('try-1')).receipt.code, CODE);
  d.go();
  await first;
  assert.equal(d.plans(), 1);
});

test('a second start under a new request is refused, names the first, and the refusal is kept', async (t) => {
  const d = await desk(t);
  const first = d.send(fix('try-1'));
  await d.working;
  const second = await d.send({ featureCode: CODE, mode: 'feature', request: 'try-2' });
  assert.equal(second.status, 409);
  assert.deepEqual([second.body.first.request, second.body.first.state, second.body.first.mode], ['try-1', 'running', 'bug']);
  const kept = await d.ask('try-2');
  assert.equal(kept.state, 'refused');
  assert.match(kept.receipt.reason, /already running for RCPT-1/);
  d.go();
  await first;
  assert.equal(d.plans(), 1);
});

test('a start made from the command line is named without a request', async (t) => {
  const d = await desk(t);
  const release = claimBuildStart(d.cwd, CODE, 'feature');
  const { status, body } = await d.send(fix('try-1'));
  release();
  assert.equal(status, 409);
  assert.deepEqual([body.first.request, body.first.code, body.first.mode, body.first.state], [null, CODE, 'feature', 'running']);
  assert.ok(Date.parse(body.first.at));
});

test('a request never sent is unknown, a bad one is refused, a failed start says why', async (t) => {
  const d = await desk(t, { runBuild: async () => { throw new Error('engine is not there'); } });
  assert.deepEqual(await d.ask('never-sent').then(({ state, receipt }) => ({ state, receipt })), { state: 'unknown', receipt: null });
  assert.equal((await d.ask('../x')).status, 400);
  assert.equal((await d.send(fix('../x'))).status, 400);
  assert.equal(existsSync(join(d.cwd, LEDGER)), false, 'nothing was recorded for these');
  assert.equal((await d.send(fix('try-1'))).status, 500);
  const { state, receipt } = await d.ask('try-1');
  assert.deepEqual([state, receipt.outcome, receipt.reason], ['ended', 'failed', 'engine is not there']);
});

test('a caller that sends no request gets one', async (t) => {
  const d = await desk(t, { runBuild: async () => undefined });
  const { body } = await d.send({ featureCode: CODE, mode: 'bug' });
  assert.equal((await d.ask(body.request)).receipt.outcome, null, 'a run that said nothing about its end is not called done');
});

test('the same retry a second time gives the same successor', async (t) => {
  const d = await desk(t);
  const retryOf = { flowId: 'flow-old', completedAt: '2026-12-24T07:41:23.967Z' };
  appendBuildHistory(d.dataDir, { ...retryOf, featureCode: CODE, mode: 'bug', status: 'failed' });
  d.go();
  const one = await d.send(fix('retry-1', { retryOf }));
  assert.equal(one.status, 200);
  const two = await d.send(fix('retry-1', { retryOf }));
  assert.deepEqual([two.body.repeated, two.body.receipt.flowId], [true, one.body.flowId]);
  assert.deepEqual(two.body.receipt.retryOf, retryOf);
  const three = await d.send(fix('retry-2', { retryOf }));
  assert.equal(three.status, 409);
  assert.equal((await d.ask('retry-2')).state, 'refused');
  assert.equal(d.plans(), 1);
});

test('a completed workflow with held output gets a review receipt, not a completion claim', async t => {
  const d = await desk(t, { runBuild: async () => ({ ok: true, status: 'complete', flowId: 'held-1', completionHeld: true }) });
  const first = await d.send(fix('held-review'));
  assert.equal(first.status, 200);
  const { receipt } = await d.ask('held-review');
  assert.deepEqual([receipt.outcome, receipt.flowId], ['review', 'held-1']);
});

test('"Build all" names confirmed features that could not run and why', async t => {
  const d = await desk(t, { runBuildAll: async () => ({
    built: ['A-1'], skipped: ['A-2'], failed: [], skippedReasons: { 'A-2': 'parked' },
  }) });
  await d.send({ mode: 'all', features: ['A-1', 'A-2'], request: 'changed-list' });
  const { receipt } = await d.ask('changed-list');
  assert.equal(receipt.outcome, 'partial');
  assert.match(receipt.reason, /A-2.*parked/);
});

test('a skipped reason is masked before storage, on the first reply and on lookup', async t => {
  const result = { built: [], skipped: ['A-2'], skippedReasons: { 'A-2': 'check APP_TOKEN=made1up2value3for4this5test before retry' } };
  const expected = { 'A-2': 'check APP_TOKEN=*** before retry' };
  result.fileHolds = { ...result.skippedReasons };
  assert.deepEqual(buildEnd('all', result).skippedReasons, expected);
  assert.deepEqual(buildEnd('all', result).fileHolds, expected);
  const d = await desk(t, { runBuildAll: async () => result });
  const { body } = await d.send({ mode: 'all', features: ['A-2'], request: 'held-text' });
  assert.deepEqual(body.skippedReasons, expected);
  assert.deepEqual(body.startResult.skippedReasons, expected);
  assert.deepEqual(body.fileHolds, expected);
  assert.deepEqual(body.startResult.fileHolds, expected);
  const { receipt } = await d.ask('held-text');
  assert.deepEqual(receipt.skippedReasons, expected);
  assert.deepEqual(receipt.fileHolds, expected);
  assert.doesNotMatch(JSON.stringify(receipt), /made1up/);
  const ledger = join(d.cwd, LEDGER);
  const saved = readdirSync(ledger).filter(name => name.endsWith('.build.result'));
  assert.equal(saved.length, 1);
  assert.doesNotMatch(readFileSync(join(ledger, saved[0]), 'utf8'), /made1up/);
});

test('"Build all" has one receipt with its result, and a second one meets the first', async (t) => {
  let go; let runs = 0;
  const gate = new Promise((done) => { go = done; });
  const d = await desk(t, { runBuildAll: ({ cwd, startRequest }) => withBuildClaim(cwd, '@all', 'all', async () => {
    runs += 1; await gate; return { built: ['A-1'], failed: [], skipped: ['A-2'], skippedComplete: [] };
  }, startRequest) });
  const first = d.send({ mode: 'all', features: ['A-1', 'A-2'], request: 'all-1' });
  await pollUntil(() => runs === 1, 'the sweep runs');
  assert.equal((await d.send({ mode: 'all', features: ['A-1', 'A-2'], request: 'all-1' })).body.repeated, true);
  const second = await d.send({ mode: 'all', request: 'all-2' });
  assert.deepEqual([second.status, second.body.first.request, second.body.first.mode], [409, 'all-1', 'all']);
  go();
  await first;
  const { receipt } = await d.ask('all-1');
  assert.deepEqual([receipt.outcome, receipt.built, receipt.skipped, receipt.features], ['partial', ['A-1'], ['A-2'], 2]);
  assert.equal(runs, 1);
});

test('a new project from the same words is not made twice while the first is being made', async (t) => {
  let go; const made = [];
  const gate = new Promise((done) => { go = done; });
  const d = await desk(t, { runNew: async (words) => { made.push(words); await gate; return { status: 'completed', runId: 'k-1' }; } });
  const first = d.send({ mode: 'new', description: 'a shop', request: 'new-1' });
  await pollUntil(() => made.length === 1, 'the kickoff runs');
  const second = await d.send({ mode: 'new', description: 'a shop', request: 'new-2' });
  assert.deepEqual([second.status, second.body.first.request], [409, 'new-1']);
  const other = d.send({ mode: 'new', description: 'a library', request: 'new-3' });
  await pollUntil(() => made.length === 2, 'other words are another project');
  go();
  await Promise.all([first, other]);
  assert.equal((await d.send({ mode: 'new', description: 'a shop', request: 'new-4' })).status, 200, 'the first one ended');
  assert.deepEqual(made, ['a shop', 'a library', 'a shop']);
});

test('New uses the same trimmed intent for duplicate receipts and the runner', async (t) => {
  let go; let runs = 0;
  const gate = new Promise((done) => { go = done; });
  const d = await desk(t, { runNew: async () => {
    if (++runs === 1) await gate;
    return { status: 'completed', runId: 'original' };
  } });
  const first = d.send({ mode: 'new', description: ' a shop', request: 'shop-1' });
  try {
    await pollUntil(() => runs === 1, 'the first kickoff runs');
    const second = await d.send({ mode: 'new', description: 'a shop \n', request: 'shop-2' });
    assert.deepEqual([second.status, second.body.first?.request], [409, 'shop-1']);
    const repeat = await d.send({ mode: 'new', description: 'a shop', request: 'shop-1' });
    assert.equal(repeat.body.repeated, true);
    assert.equal(runs, 1);
  } finally { go(); await first; }
});

test('a second kickoff in the same project gets the first request back while it owns the discovery files', async (t) => {
  const d = await desk(t, { runNew: (_intent, { cwd, startRequest }) =>
    withBuildClaim(cwd, 'SHOP', 'new', () => assert.fail('already running'), startRequest) });
  const release = claimBuildStart(d.cwd, 'SHOP', 'new', 'running-1');
  try {
    const other = await d.send({ mode: 'new', description: 'a library', request: 'start-2' });
    assert.deepEqual([other.status, other.body.first?.request, (await d.ask('start-2')).state], [409, 'running-1', 'refused']);
  } finally { release(); }
});

test('after the program was killed the receipt says so, nothing starts by itself, and a new start is free', async (t) => {
  const d = await desk(t);
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    const { recordBuildStart } = await import(${JSON.stringify(resolve('lib/build-start-receipts.js'))});
    const { deriveId } = await import(${JSON.stringify(resolve('lib/discover-workspaces.js'))});
    const root = ${JSON.stringify(d.cwd)};
    recordBuildStart(root, deriveId({ root }).id, 'try-1', { featureCode: ${JSON.stringify(CODE)}, mode: 'bug', description: '', resume: false });
    console.log('recorded'); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  await once(child.stdout, 'data');
  assert.equal((await d.ask('try-1')).state, 'running', 'another program works on it');
  child.kill('SIGKILL');
  await once(child, 'exit');
  const { state, receipt } = await d.ask('try-1');
  assert.deepEqual([state, receipt.outcome], ['interrupted', undefined]);
  assert.equal((await d.send(fix('try-1'))).body.state, 'interrupted');
  assert.equal(d.plans(), 0);
  d.go();
  assert.equal((await d.send(fix('try-2'))).status, 200);
});

test('C9-G09-4: when somebody goes on with the run of a start whose program closed, its receipt follows that run to its end', async (t) => {
  const d = await desk(t);
  const folder = join(d.cwd, LEDGER), ended = d.send(fix('try-1'));
  await d.working;
  const name = readdirSync(folder).find((file) => file.endsWith('.build'));
  // The same receipt, as the server that was closed left it: another program, and no end.
  const closed = { ...JSON.parse(readFileSync(join(folder, name), 'utf8')), pid: 999999, pidStartId: 'gone' };
  writeFileSync(join(folder, name), JSON.stringify(closed));
  assert.equal((await d.ask('try-1')).state, 'running', 'its run is at work again');
  d.go();
  await ended;
  rmSync(join(folder, `${name}.result`));
  const history = readBuildHistory(d.dataDir), { state, receipt } = await d.ask('try-1');
  assert.deepEqual([state, receipt.outcome, receipt.flowId], ['ended', history[0].status, 'flow-1']);
  rmSync(join(d.dataDir, 'build-history.jsonl'));
  assert.equal((await d.ask('try-1')).state, 'interrupted', 'no end is known: none is made up');
  appendBuildHistory(d.dataDir, { ...history[0], status: 'complete', completionHeld: true });
  const recovered = await d.ask('try-1');
  assert.deepEqual([recovered.state, recovered.receipt.outcome, recovered.receipt.flowId],
    ['ended', 'review', 'flow-1'], 'a held item still needs review after a restart');
});

test('a start that cannot be recorded is not made', async (t) => {
  let runs = 0;
  const d = await desk(t, { runBuild: async () => { runs += 1; } });
  mkdirSync(join(d.cwd, LEDGER), { recursive: true });
  chmodSync(join(d.cwd, LEDGER), 0o500);
  const { status, body } = await d.send(fix('try-1'));
  chmodSync(join(d.cwd, LEDGER), 0o700);
  assert.deepEqual([status, body.error], [503, 'The start could not be recorded, so nothing was started.']);
  assert.equal(runs, 0);
});

test('receipts of builds leave the project clean and the starts of units alone', async (t) => {
  const d = await desk(t, { runBuild: async () => ({ ok: true }) });
  const env = isolatedGitEnv();
  const git = (...args) => execFileSync('git', args, { cwd: d.cwd, encoding: 'utf8', env });
  assert.equal(git('status', '--porcelain', '-uall'), '', 'the project starts out clean');
  await d.send(fix('try-1'));
  assert.equal(readdirSync(join(d.cwd, LEDGER)).filter((name) => /\.build(\.result)?$/.test(name)).length, 2);
  assert.equal(git('status', '--porcelain', '-uall'), '');
  assert.deepEqual(launchReceipts(d.cwd), []);
  assert.ok(!readFileSync(join(d.cwd, LEDGER, '.gitignore'), 'utf8').includes('.claim\n'), 'starts of units stay visible to git');
  writeFileSync(join(d.cwd, LEDGER, 'x.claim'), '{}');
  assert.match(git('status', '--porcelain', '-uall'), /x\.claim/);
});

test('C5-A15-2: a build a person stopped has ended as stopped, not as failed', async (t) => {
  const d = await desk(t);
  const started = d.send(fix('try-stop'));
  await d.working;
  lookupBuildCancel('flow-1').cancel('abort');
  d.go();
  const { status, body } = await started;
  assert.deepEqual([status, body.status], [200, 'aborted']);
  const { state, receipt } = await d.ask('try-stop');
  assert.deepEqual([state, receipt.outcome, receipt.reason ?? null], ['ended', 'aborted', null]);
  assert.deepEqual(readBuildHistory(d.dataDir).map((row) => row.status), ['aborted']);
});
