/**
 * An approval of a "New" run (acceptance fault A07-X3): the answer stored by the page moves the run, no key press is waited
 * for, and while it waits the run is visible as a build at an approval, with the document the approval is about.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough, Writable } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { runNew } from '../lib/new.js';
import { abortBuild, writeActiveBuild } from '../lib/build.js';
import { recordOfRun } from '../lib/build-record.js';
import { readBuildHistory } from '../lib/build-history.js';
import { buildStateView } from '../lib/build-stop.js';
import { attemptOfBuild, sameBuild } from '../src/lib/stopBuild.js';
import { KICKOFF, startIsClaimed } from '../lib/build-start-claim.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { pollUntil } from './helpers/poll-until.js';

const LIMIT = { timeout: 75_000 };

const SPEC = `
version: 1
contracts:
  Result:
    summary: string
flows:
  entry: new
  new:
    input:
      projectName: string
      intent: string
    output:
      from: "\${scaffold.output}"
      contract: Result
    steps:
      - id: brainstorm
        agent: claude
        do: "Write docs/discovery/brainstorm.md"
        out: Result
      - id: review_gate
        after: [brainstorm]
        gate:
          on_approve: scaffold
          on_revise: brainstorm
          on_kill: null
      - id: scaffold
        after: [review_gate]
        agent: claude
        do: "Create the folders"
        out: Result
`;

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'compose-new-gate-'));
  const before = { port: process.env.COMPOSE_PORT, tty: process.stdin.isTTY };
  process.env.COMPOSE_PORT = '1'; // no server: the stored record is read from the project
  t.after(() => {
    if (before.port === undefined) delete process.env.COMPOSE_PORT; else process.env.COMPOSE_PORT = before.port;
    process.stdin.isTTY = before.tty;
    rmSync(cwd, { recursive: true, force: true });
  });
  mkdirSync(join(cwd, '.compose', 'data'), { recursive: true });
  writeFileSync(join(cwd, '.compose', 'compose.json'), JSON.stringify({ version: 1 }));
  mkdirSync(join(cwd, 'pipelines'), { recursive: true });
  writeFileSync(join(cwd, 'pipelines', 'new.stratum.yaml'), SPEC);
  mkdirSync(join(cwd, 'docs', 'discovery'), { recursive: true });
  writeFileSync(join(cwd, 'docs', 'discovery', 'brainstorm.md'), '# Ideas\n');
  return { cwd, dataDir: join(cwd, '.compose', 'data') };
}

const READY = (id) => ({ status: 'ready', runId: 'new-flow', ready: [{ id, do: id, agent: 'claude', dispatchToken: `${id}-token` }] });

function engine() {
  const answers = [];
  const flows = [];
  return {
    answers,
    flows,
    async plan() { return { ...READY('brainstorm'), revisionDigest: 'rev-1' }; },
    onEvent() { return () => {}; },
    async agentRun(...args) { flows.push(args.find((arg) => arg?.flow)?.flow); return { text: JSON.stringify({ summary: 'done', valid: true, issues: [] }) }; },
    async stepDone(_run, id) { return id === 'scaffold' ? { status: 'completed', runId: 'new-flow' } : { status: 'running', runId: 'new-flow' }; },
    async audit() { return { status: 'running', steps: { review_gate: { status: 'waiting_gate', gateToken: 'gate-token' } } }; },
    async gateResolve(...args) { answers.push(args); return args[2] === 'approve' ? READY('scaffold') : { status: 'failed', runId: 'new-flow' }; },
    async close() {},
  };
}

const record = (dataDir) => { try { return JSON.parse(readFileSync(join(dataDir, 'active-build.json'), 'utf8')); } catch { return null; } };
const state = (dataDir) => { try { return JSON.parse(readFileSync(join(dataDir, 'vision-state.json'), 'utf8')); } catch { return null; } };
const past = (dataDir) => readBuildHistory(dataDir).map((b) => [b.featureCode, b.flowId, b.mode, b.status]);
const waitingGate = (dataDir) => pollUntil(() => state(dataDir)?.gates?.find((g) => g.status === 'pending'), 'the approval', { timeoutMs: 15000 });
const silent = () => new Writable({ write(_chunk, _enc, done) { done(); } });

test('the page answer moves a New started from the page, with no terminal to ask', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  process.stdin.isTTY = false;
  const stratum = engine();
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum, startRequest: 'r-1' });
  const gate = await waitingGate(dataDir);

  assert.equal(gate.artifact, 'docs/discovery/brainstorm.md');
  assert.equal(gate.artifactSnapshot, '# Ideas\n');
  const waiting = record(dataDir);
  assert.deepEqual([waiting?.mode, waiting?.status, waiting?.currentStepId, waiting?.featureCode, waiting?.flowId],
    ['new', 'running', 'review_gate', 'SHOP', 'new-flow']);
  assert.deepEqual([waiting.workflowRevision, waiting.lastVerified.step, waiting.lastVerified.status], ['rev-1', 'brainstorm', 'done']);

  await new VisionWriter(dataDir).resolveGate(gate.id, 'approve', 'good ideas');
  assert.equal((await run).status, 'completed');
  assert.deepEqual(stratum.answers, [['new-flow', 'review_gate', 'approve', 'good ideas', 'human', 'gate-token']]);
  assert.equal(record(dataDir).status, 'complete');
  assert.equal(record(dataDir).lastVerified.step, 'scaffold');
  const [row, ...more] = readBuildHistory(dataDir);
  assert.deepEqual(more, [], 'one line for one run');
  assert.deepEqual([row.flowId, row.mode, row.workflow, row.status, row.task, row.startRequest, row.cost_usd], ['new-flow', 'new', 'new', 'complete', 'Build it', 'r-1', null]);
  assert.deepEqual(row.steps.map((s) => [s.id, s.status]), [['brainstorm', 'done'], ['review_gate', 'done'], ['scaffold', 'done']]);
  assert.deepEqual(JSON.parse(readFileSync(join(dataDir, 'kickoff-audits', 'new-flow.json'), 'utf8')),
    JSON.parse(readFileSync(join(cwd, 'docs', 'discovery', 'kickoff-audit.json'), 'utf8')));
});

test('the page answer moves a New whose terminal is open and silent', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  const stratum = engine();
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum, gateOpts: { input: new PassThrough(), output: silent() } });
  const gate = await waitingGate(dataDir);
  await new VisionWriter(dataDir).resolveGate(gate.id, 'approve');
  assert.equal((await run).status, 'completed');
  assert.equal(stratum.answers[0][2], 'approve');
});

test('the terminal answer still moves a New, and is stored for the page', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  const stratum = engine();
  const input = new PassThrough();
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum, gateOpts: { input, output: silent() } });
  await waitingGate(dataDir);
  input.write('a\n');
  assert.equal((await run).status, 'completed');
  assert.deepEqual([state(dataDir).gates[0].status, state(dataDir).gates[0].outcome], ['resolved', 'approve']);
});

test('C9-G07-4: a New turned down at an approval ends as turned down, not as failed', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  process.stdin.isTTY = false;
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum: engine(), startRequest: 'r-1' });
  const gate = await waitingGate(dataDir);
  await new VisionWriter(dataDir).resolveGate(gate.id, 'kill', 'not this one');
  assert.equal((await run).status, 'killed', 'the engine says "failed", the person said no');
  assert.deepEqual(past(dataDir), [['SHOP', 'new-flow', 'new', 'killed']]);
});

test('C9-G07-3: a step that is sent back and runs again is not counted twice', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  process.stdin.isTTY = false;
  const stratum = engine();
  let round = 0;
  stratum.audit = async () => ({ status: 'running', steps: { review_gate: { status: 'waiting_gate', gateToken: `gate-token-${round}` } } });
  stratum.gateResolve = async (...args) => { round += 1; return args[2] === 'approve' ? READY('scaffold') : READY('brainstorm'); };
  const seen = [];
  const runAgent = stratum.agentRun;
  stratum.agentRun = async (...args) => { const { currentStepId, stepNum, totalSteps } = record(dataDir); seen.push([round, currentStepId, stepNum, totalSteps].join(' ')); return runAgent(...args); };
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum, startRequest: 'r-1' });
  const first = await waitingGate(dataDir);
  await new VisionWriter(dataDir).resolveGate(first.id, 'revise', 'shorter');
  const second = await pollUntil(() => state(dataDir)?.gates?.find((g) => g.status === 'pending' && g.id !== first.id), 'the second approval', { timeoutMs: 15000 });
  assert.deepEqual([record(dataDir).currentStepId, record(dataDir).stepNum], ['review_gate', 2]);
  await new VisionWriter(dataDir).resolveGate(second.id, 'approve', '');
  assert.equal((await run).status, 'completed');
  assert.deepEqual([...new Set(seen)], ['0 brainstorm 1 3', '1 brainstorm 1 3', '2 scaffold 3 3'], 'a step may ask its agent more than once');
});

for (const settled of [true, false]) test(`Stop during kickoff planning prevents dispatch, cancellation confirmed=${settled}`, LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  const stratum = engine();
  const arrived = Promise.withResolvers();
  const reply = Promise.withResolvers();
  const cancellations = [];
  stratum.plan = () => { arrived.resolve(); return reply.promise; };
  stratum.flowCancel = async (id) => {
    cancellations.push(id);
    return settled ? { flowSettled: true, status: 'cancelled' } : { flowSettled: false, code: 'CANCELLATION_UNCONFIRMED' };
  };
  stratum.agentRun = async () => { stratum.flows.push('unexpected'); throw new Error('dispatched after Stop'); };
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum });
  await Promise.race([arrived.promise, run]);
  const active = record(dataDir);
  const attempt = { flowId: null, pid: active?.pid, startedAt: active?.startedAt };
  const stop = abortBuild(dataDir, 'SHOP', cwd, { attempt, stratum });
  const waiting = buildStateView(record(dataDir), dataDir);
  reply.resolve(READY('brainstorm'));
  const [result, outcome] = await Promise.all([stop, run.catch((error) => error)]);
  assert.equal(waiting?.status, 'stopping');
  assert.equal(active.featureCode, 'SHOP');
  assert.deepEqual(stratum.flows, []);
  assert.deepEqual(cancellations, ['new-flow']);
  assert.equal(result.ok, settled, JSON.stringify(result));
  assert.equal(buildStateView(record(dataDir), dataDir).status, settled ? 'aborted' : 'stopping');
  if (settled) assert.equal(outcome.status, 'aborted');
});

test('Stop during a refused kickoff acknowledges the exact start and restores the earlier record', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  const earlier = record(dataDir);
  const stratum = engine();
  const arrived = Promise.withResolvers();
  const reply = Promise.withResolvers();
  stratum.plan = () => { arrived.resolve(); return reply.promise; };
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum });
  await Promise.race([arrived.promise, run]);
  const { pid, startupId, startedAt } = record(dataDir);
  const attempt = { pid, startupId, startedAt, flowId: null };
  const stop = abortBuild(dataDir, 'SHOP', cwd, { attempt, stratum });
  reply.reject(new Error('plan rejected'));
  const [result, outcome] = await Promise.all([stop, run]);
  assert.equal(result.ok, true);
  assert.equal(outcome.status, 'aborted');
  assert.deepEqual(record(dataDir), earlier);
  assert.deepEqual(stratum.flows, []);
});

test('a stale page cannot stop a kickoff that has yet to publish its first record', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  const setup = Promise.withResolvers();
  const stratum = engine();
  let planned = false;
  stratum.plan = async () => { planned = true; throw new Error('must not plan'); };
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum, prepare: () => setup.promise });
  const stale = await abortBuild(dataDir, 'SHOP', cwd, {
    attempt: { flowId: null, pid: process.pid, startedAt: '2026-01-01', startupId: 'old' }, stratum,
  });
  assert.equal(stale.ok, false);
  const stop = abortBuild(dataDir, 'SHOP', cwd, { stratum });
  setup.resolve({ intent: 'Build it' });
  const [result, outcome] = await Promise.all([stop, run]);
  assert.equal(result.ok, true);
  assert.equal(outcome.status, 'aborted');
  assert.equal(planned, false);
});

test('another CLI can stop a planning kickoff without signaling its server', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  const stratum = engine();
  const arrived = Promise.withResolvers();
  const reply = Promise.withResolvers();
  stratum.plan = () => { arrived.resolve(); return reply.promise; };
  stratum.flowCancel = async () => ({ flowSettled: true, status: 'cancelled' });
  stratum.agentRun = async () => { stratum.flows.push('unexpected'); throw new Error('dispatched after Stop'); };
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum });
  await Promise.race([arrived.promise, run]);
  const cli = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
  const stop = promisify(execFile)(process.execPath, [cli, 'build', 'SHOP', '--abort'], {
    cwd, timeout: 60_000, env: { ...process.env, HOME: cwd, COMPOSE_NO_PLUGIN_INSTALL: '1' },
  });
  try {
    await Promise.race([stop, pollUntil(() => record(dataDir)?.pendingStopAt, 'the CLI stop', { timeoutMs: 8000 })]);
  } finally {
    reply.resolve(READY('brainstorm'));
    await Promise.allSettled([stop, run]);
  }
  assert.equal((await run).status, 'aborted');
  assert.match((await stop).stdout, /Build aborted/);
  assert.equal(existsSync(join(cwd, 'pipelines/build.stratum.yaml')), false, 'Stop must not run init on the project');
  assert.deepEqual(stratum.flows, []);
});

test('confirming Stop just after the run id arrives only touches that start', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  process.stdin.isTTY = false;
  const stratum = engine();
  const plan = stratum.plan;
  let shown;
  stratum.plan = async () => { shown = record(dataDir); return plan(); };
  const run = runNew('Test', { cwd, projectName: 'SHOP', stratum });
  await waitingGate(dataDir);
  const attempt = attemptOfBuild(shown);
  const current = record(dataDir);
  assert.ok(attempt.startupId);
  assert.equal(attempt.flowId, null);
  assert.equal(sameBuild(shown, current), true);
  assert.equal(sameBuild({ ...shown, startupId: 'previous' }, current), false);
  const stale = await abortBuild(dataDir, 'SHOP', cwd, { attempt: { ...attempt, startupId: 'previous' } });
  assert.equal(stale.reason, 'attempt_mismatch');
  const result = await abortBuild(dataDir, 'SHOP', cwd, { attempt, stratum: {
    async connect() {}, async close() {},
    async flowCancel() { return { status: 'cancelled', flowSettled: true, acknowledged: true }; },
  } });
  assert.equal(result.ok, true);
  assert.equal((await run).status, 'aborted');
});

test('a refused kickoff restores the earlier build with all its evidence', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  writeActiveBuild(dataDir, { featureCode: 'SHOP', flowId: 'previous', status: 'complete', steps: [{ id: 'success' }] });
  const before = record(dataDir);
  const stratum = engine();
  stratum.plan = async () => { throw new Error('plan rejected'); };
  await assert.rejects(runNew('Again', { cwd, projectName: 'SHOP', stratum }), /plan rejected/);
  assert.deepEqual(record(dataDir), before);
  assert.deepEqual(readBuildHistory(dataDir).map((b) => [b.flowId, b.status, b.failureReason]), [[null, 'failed', 'plan rejected']]);
});

test('Stop ends a New that waits at an approval', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  process.stdin.isTTY = false;
  const stratum = engine();
  const run = runNew('Build it', { cwd, projectName: 'SHOP', stratum, startRequest: 'r-1' });
  await waitingGate(dataDir);
  const stopped = await abortBuild(dataDir, 'SHOP', cwd, { stratum: {
    async connect() {}, async close() {},
    async flowCancel() { return { status: 'cancelled', flowSettled: true, acknowledged: true }; },
  } });
  assert.equal(stopped.ok, true, JSON.stringify(stopped));
  assert.equal((await run).status, 'aborted');
  assert.equal(record(dataDir).status, 'aborted');
  assert.deepEqual(past(dataDir), [['SHOP', 'new-flow', 'new', 'aborted']]);
  assert.equal(state(dataDir).gates[0].closeReason, 'stopped');
  assert.equal(state(dataDir).gates[0].resolvedBy, 'system');
  assert.equal(state(dataDir).items[0].status, 'in_progress', 'the stopped attempt does not change its item');
  assert.equal(stratum.answers.length, 0);
  assert.ok(stratum.flows.length > 0 && stratum.flows.every((flow) => flow?.runId === 'new-flow'),
    `every agent carries the run it belongs to, so that Stop finds it: ${JSON.stringify(stratum.flows)}`);
});

test('a kickoff in an uninitialized folder leaves no claims or project files', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'compose-no-kickoff-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  await assert.rejects(runNew('a shop', { cwd }), /compose init/);
  assert.equal(existsSync(join(cwd, '.compose')), false);
});

test('a second intent cannot take over the discovery files or Stop while the first waits for approval', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  process.stdin.isTTY = false;
  const run = runNew('a shop', { cwd, projectName: 'SHOP', stratum: engine(), startRequest: 'shop-1' });
  const gate = await waitingGate(dataDir);
  try {
    for (const projectName of ['SHOP', 'OTHER']) {
      const other = { ...engine(), plan: async () => assert.fail('started a second writer') };
      await assert.rejects(runNew('a library', { cwd, projectName, stratum: other, startRequest: 'other' }),
        (err) => err.code === 'BUILD_ALREADY_CLAIMED' && err.holder.request === 'shop-1');
    }
    assert.equal(recordOfRun(dataDir, 'new-flow').startRequest, 'shop-1');
    assert.equal(startIsClaimed(cwd, KICKOFF), true);
    assert.equal(state(dataDir).gates.filter((g) => g.status === 'pending').length, 1);
    assert.equal(state(dataDir).gates[0].id, gate.id);
  } finally {
    const stopped = await abortBuild(dataDir, 'SHOP', cwd, { stratum: {
      async connect() {}, async close() {},
      async flowCancel() { return { status: 'cancelled', flowSettled: true, acknowledged: true }; },
    } });
    assert.equal(stopped.ok, true);
    assert.equal((await run).status, 'aborted');
    assert.equal(startIsClaimed(cwd, 'SHOP'), false);
    assert.equal(startIsClaimed(cwd, KICKOFF), false);
  }
});

test('a New that breaks off does not stay "running"', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  const ended = [];
  const stratum = { ...engine(), async stepDone() { throw new Error('engine went away'); },
    async flowCancel(id) { ended.push(id); return { status: 'cancelled', flowSettled: true }; } };
  await assert.rejects(runNew('Build it', { cwd, projectName: 'SHOP', stratum }), /engine went away/);
  assert.equal(record(dataDir).status, 'failed');
  const [row, ...more] = readBuildHistory(dataDir);
  assert.deepEqual([more.length, row.status, row.failureReason, row.steps.at(-1).id, row.steps.at(-1).status], [0, 'failed', 'engine went away', 'brainstorm', 'failed']);
  assert.deepEqual(ended, ['new-flow'], 'its run is closed too: nothing ever goes on with it');
});

test('a New beside a live build of another feature shows itself and leaves the record of that build alone', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  writeActiveBuild(dataDir, { featureCode: 'OTHER-1', flowId: 'other-flow', status: 'running', currentStepId: 'plan' });
  const stratum = engine();
  await runNew('Build it', { cwd, projectName: 'SHOP', stratum, gateOpts: { nonInteractive: true } });
  assert.deepEqual([record(dataDir).featureCode, record(dataDir).status], ['SHOP', 'complete']);
  const { featureCode, status, currentStepId } = recordOfRun(dataDir, 'other-flow');
  assert.deepEqual({ featureCode, status, currentStepId }, { featureCode: 'OTHER-1', status: 'running', currentStepId: 'plan' });
});

test('a New whose program was closed is among the past builds once the next New takes its place', LIMIT, async (t) => {
  const { cwd, dataDir } = project(t);
  process.stdin.isTTY = false;
  writeFileSync(join(dataDir, 'active-build.json'), JSON.stringify({ featureCode: 'SHOP', flowId: 'cut-off', mode: 'new', pipeline: 'new',
    specPath: 'pipelines/new.stratum.yaml', status: 'running', pid: 999999, startedAt: '2026-12-31T10:00:00.000Z', steps: [{ id: 'brainstorm', status: 'done' }] }));
  const stratum = { ...engine(), async flowCancel() { return { status: 'cancelled', flowSettled: true, acknowledged: true }; } };
  await runNew('Build it', { cwd, projectName: 'SHOP', stratum, gateOpts: { nonInteractive: true } });
  assert.deepEqual(past(dataDir), [['SHOP', 'new-flow', 'new', 'complete'], ['SHOP', 'cut-off', 'new', 'aborted']]);
});
