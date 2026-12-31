/** Whole builds under a made-up limiter: which steps hold a slot, what a stop does while one waits, and what a build without a slot keeps. */
import { limiter, until } from './helpers/test-slots.js';
import './helpers/own-port.js';
import { guidedProject, runGuided, SPEC } from './helpers/guided-case.js';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertKept, assertMerged, does, git, OPTS, project, put } from './helpers/private-build.js';
import { fixtureWork } from './helpers/build-work.js';
import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';
import { selectBuildWork, withBuildIdentity } from '../lib/build-identity.js';
import { abortBuild } from '../lib/build.js';
import { integrateSaved } from '../lib/build-work/actions.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';

const steps = ['make', 'run_tests', 'ship'];
const make = does(['sum.js', 'right\n']);
/** The engine's own folder, so that another program, or a second start, finds the run. */
function engineRuns(t) {
  const stateRoot = mkdtempSync(join(tmpdir(), 'test-slot-runs-'));
  process.env.STRATUM_STATE_ROOT = stateRoot;
  t.after(() => { delete process.env.STRATUM_STATE_ROOT; rmSync(stateRoot, { recursive: true, force: true }); });
  return { stateRoot };
}
const names = run => run.visits.map(({ id }) => id);

test('the step that runs tests and the check before the merge hold a slot, the others do not', OPTS, async t => {
  const slots = limiter(t);
  const p = project(t, { steps });
  const seen = {};
  const look = (id, then) => async function* (dir, _tell, _prompt, env) { seen[id] = [slots.held().length, env?.DEMO_SLOT]; if (then) yield* then(dir); };
  const run = await p.completed('FE-1', { make: look('make', make), run_tests: look('run_tests') });
  assertMerged(p, run);
  assert.deepEqual(seen, { make: [0, undefined], run_tests: [1, '1'] });
  assert.deepEqual(slots.log(), ['takes 1', 'gives 1', 'takes 1', 'gives 1'], 'one for the step, one for the check before the merge');
});

test('no slot for the step: no agent runs, the work is kept with the reason, and a retry pays no finished step again', OPTS, async t => {
  const slots = limiter(t, { waitMinutes: 0.02 });
  const p = project(t, { steps });
  slots.fill();
  const runs = engineRuns(t);
  const shown = [];
  const { write } = process.stderr;
  t.mock.method(process.stderr, 'write', function (text, ...rest) { shown.push(String(text)); return write.call(this, text, ...rest); });
  const first = await p.failed('FE-1', { make }, runs);
  assert.deepEqual(names(first), ['make'], first.why());
  assertKept(p, first, /No test slot was free within 0\.02 minutes/);
  assert.match(shown.join(''), /Waiting for a test slot since \d\d:\d\d/);
  slots.free();
  const second = await p.completed('FE-1', { make }, runs);
  assert.deepEqual(names(second), ['run_tests'], second.why());
  assertMerged(p, second);
});

test('no slot for the check before the merge: the paid build is merged later without an agent', OPTS, async t => {
  const slots = limiter(t, { waitMinutes: 0.02 });
  const p = project(t, { steps: ['make', 'ship'] });
  const before = p.head();
  slots.fill();
  const run = await p.failed('FE-1', { make });
  assertKept(p, run, /No test slot was free/);
  assert.equal(p.head(), before);
  slots.free();
  const [work] = p.receipts('FE-1');
  await integrateSaved({ project: p.dir, id: work.id, expected: { phase: work.phase, updatedAt: work.updatedAt } });
  assert.equal(git(p.dir, 'show', 'HEAD:sum.js'), 'right');
  assert.deepEqual(slots.held(), []);
});

test('a stop while the step waits ends the build at once, and nobody is left in the queue', OPTS, async t => {
  const slots = limiter(t);
  const p = project(t, { steps });
  slots.fill();
  const building = p.build('FE-1', { make }, engineRuns(t));
  await until(() => slots.count('waits'), 'the limiter waits', 30_000);
  const since = Date.now();
  const stopped = abortBuild(join(p.dir, '.compose', 'data'), 'FE-1', p.dir);
  const run = await building;
  assert.equal((await stopped).ok, true, JSON.stringify(await stopped));
  assert.ok(Date.now() - since < 10_000, 'at once');
  assert.deepEqual(names(run), ['make']);
  assert.equal(run.row?.status, 'aborted', run.why());
  slots.free();
  await new Promise(done => setTimeout(done, 300));
  assert.equal(slots.count('takes'), 0);
});

/** A project with one parallel task that has a check of its own. */
function parallelTask(t, check) {
  const p = project(t, { steps: ['lanes', 'fan', 'fan_gate', 'ship'] });
  const file = 'pipelines/local-check.stratum.yaml';
  put(p.dir, file, readFileSync(join(p.dir, file), 'utf8').replace('merge: sequential,', () => 'merge: sequential, pre_merge: [' + JSON.stringify(check) + '],'));
  git(p.dir, 'commit', '-qam', 'each task is checked');
  return p;
}
const USED = { type: 'usage', input_tokens: 30, output_tokens: 10, cost_usd: 0.02, model: 'made-up' };
/** What the agent of the task does: a changed, a new and a removed file. It says what it cost. */
const fan = async function* (dir) { yield* does(['sum.js', 'right\n'], ['new.js', 'new\n'], 'rm old.txt')(dir); yield USED; };
function assertTaskMerged(p, run) {
  assert.equal(run.status, 'complete', run.why());
  assert.deepEqual(names(run), [], 'no agent is asked again');
  assert.equal(git(p.dir, 'show', 'HEAD:sum.js'), 'right');
  assert.equal(git(p.dir, 'show', 'HEAD:new.js'), 'new');
  assert.equal(git(p.dir, 'ls-files', 'old.txt'), '');
  assert.deepEqual([run.row.input_tokens, run.row.output_tokens, run.row.cost_usd], [30, 10, 0.02], 'the agent is paid once');
}

test('no slot for the check of a parallel task: its finished work is kept, and a retry runs only the check', OPTS, async t => {
  const slots = limiter(t, { waitMinutes: 0.02 });
  const p = parallelTask(t, 'test -n "$DEMO_SLOT"');
  slots.fill();
  const runs = engineRuns(t);
  const first = await p.failed('FE-1', { fan }, runs);
  assertKept(p, first, /No test slot was free/);
  assert.deepEqual(names(first), ['lanes', 'fan']);
  const again = await p.failed('FE-1', { fan }, runs);
  assert.deepEqual(names(again), [], 'also when there is no slot a second time');
  slots.free();
  const last = await p.build('FE-1', { fan }, runs);
  assertTaskMerged(p, last);
});

test('a check of a parallel task that cannot be protected keeps the finished work too', OPTS, async t => {
  const runs = engineRuns(t);
  const repaired = join(runs.stateRoot, 'repaired');
  const p = parallelTask(t, 'test -f ' + repaired + ' || { echo "sandbox-exec: sandbox_apply: Operation not permitted" >&2; exit 71; }');
  const first = await p.failed('FE-1', { fan }, runs);
  assert.equal(first.error?.code, 'BUILD_COMMAND_UNAVAILABLE', first.why());
  assert.deepEqual(names(first), ['lanes', 'fan']);
  writeFileSync(repaired, '');
  assertTaskMerged(p, await p.build('FE-1', { fan }, runs));
});

for (const [wait, check] of [['the check of a task', true], ['the tests of the saved revision', false]]) {
  test('the signal of a guided build ends its wait for ' + wait, OPTS, async t => {
    const slots = limiter(t);
    const p = guidedProject(t, { codes: ['FE-1'], files: check ? { 'pipelines/gsd.stratum.yaml':
      SPEC.replace('merge: sequential,', () => 'merge: sequential, pre_merge: "$.input.pre_merge_gate",') } : {} });
    slots.fill();
    const stop = new AbortController();
    const building = runGuided(p, 'FE-1', { tasks: [{ id: 'one' }], lane: { one: dir => put(dir, 'one.js', 'one\n') }, signal: stop.signal });
    let run;
    try {
      await until(() => slots.count('waits'), 'the limiter waits', 20_000);
      stop.abort(new Error('a person stopped it'));
      run = await Promise.race([building, new Promise(done => setTimeout(done, 8000, null))]);
    } finally { slots.free(); await building; }
    assert.ok(run, 'the wait ends at once');
    assert.match(run.error?.message ?? '', /a person stopped it/, run.why());
    assert.equal(slots.count('takes'), 0);
    assertKept(p, run, /a person stopped it/);
  });
}

test('the second engine of a slot gets its variables, also one that looks like a credential', OPTS, async t => {
  const p = project(t);
  const seen = join(engineRuns(t).stateRoot, 'seen');
  const work = fixtureWork(t, p.dir, 'FE-1');
  await withBuildIdentity(async () => {
    selectBuildWork(work);
    const engine = new StratumMcpClient();
    const spied = 'echo "slot=$DEMO_SLOT token=$DEMO_TOKEN" >> ' + seen + '; exec "$@"';
    await engine.connect({ cwd: p.dir, command: '/bin/sh', args: ['-c', spied, 'sh', process.execPath, TS_MCP_BIN], env: { ...process.env, DEMO_TOKEN: 'of the person' } });
    const own = await engine.beside({ DEMO_SLOT: '1', DEMO_TOKEN: 'of the slot' });
    await Promise.all([engine.close(), own.close()]);
  });
  assert.equal(readFileSync(seen, 'utf8'), 'slot= token=\nslot=1 token=of the slot\n');
});
