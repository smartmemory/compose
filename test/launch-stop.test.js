/** launch-stop.test.js (A08-G1): a job started through "Start a filed unit" can be stopped here, that job and no other. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchWorld } from './helpers/launch-world.js';
import { readAttempts } from '../server/launch-attempts.js';

const STOP = '/api/launch/stop';
const MARK = 'rd1-a-sonnet:1';

/** A started job that runs, and a launcher that can stop it. */
async function running(t, { recordMark = MARK, ends = true } = {}) {
  const w = await launchWorld(t);
  const plan = await w.preview();
  assert.equal((await w.launch(plan)).status, 200);
  const job = w.calls[0][w.calls[0].indexOf('--label') + 1];
  assert.equal(`${job}:1`, MARK);
  const row = { pid: 4242, group: 4242, started: Date.now() / 1000, command: `bash detach-job-mark ${recordMark}; work` };
  w.queue('RD1-A', { state: 'authoring', dispatched_at: 'x', title: 'Unit', roadmap_id: 'RD-1' });
  w.job('RD1-A', job, { mark: recordMark, session: 'print' });
  w.programs = [row, { pid: 5, group: 5, started: 1, command: 'another job' }];
  w.calls.length = 0;
  w.answer = () => {
    if (ends) {
      w.job('RD1-A', job, { mark: recordMark, session: 'print', exit: 'stopped' });
      w.programs = w.programs.filter((p) => p !== row);
    }
    return { code: ends ? 0 : 3, stdout: '', stderr: '' };
  };
  return { w, job, request: plan.body.request };
}

test('the stop goes to the launcher with the mark of exactly this job', async (t) => {
  const { w, job, request } = await running(t);
  const { status, body } = await w.post(STOP, { request });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual([body.state, body.unit], ['stopped', 'RD1-A']);
  assert.deepEqual(w.calls, [[`${w.cfg.scriptsDir}/detach_job.py`, 'stop', job, `--expect-mark=${MARK}`]]);
  assert.equal((await w.get('/api/roadmap/execution')).body.outcomes[request].end, 'stopped');
});

test('pressed twice, at once or later, it answers the same and asks the launcher once', async (t) => {
  const { w, request } = await running(t);
  const [a, b] = await Promise.all([w.post(STOP, { request }), w.post(STOP, { request })]);
  const c = await w.post(STOP, { request });
  assert.equal(a.body.state, 'stopped');
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
  assert.equal(w.calls.length, 1);
});

test('a job that had already ended is said to have ended, and nothing is stopped', async (t) => {
  const { w, job, request } = await running(t);
  w.programs = [];
  w.job('RD1-A', job, { mark: MARK, exit: '0' });
  const { status, body } = await w.post(STOP, { request });
  assert.deepEqual([status, body.state], [200, 'ended']);
  assert.match(body.message, /RD1-A had already ended/);
  assert.equal(w.calls.length, 0);
});

test('a job with another mark, an unread program list and an unknown start are refused with a way on', async (t) => {
  const { w, request } = await running(t, { recordMark: 'rd1-a-sonnet:later' });
  const other = await w.post(STOP, { request });
  assert.equal(other.status, 409);
  assert.match(other.body.error, /Nothing was stopped\./);
  w.programs = null;
  const unread = await w.post(STOP, { request });
  assert.equal(unread.status, 409);
  assert.match(unread.body.error, /Nothing was stopped\./);
  assert.equal((await w.post(STOP, { request: 'nobody' })).status, 404);
  assert.equal((await w.post(STOP, { request, label: 'x' })).status, 400);
  assert.equal(w.calls.length, 0);
});

test('a start made on another computer is not stopped from here', async (t) => {
  const { w, request } = await running(t);
  const { readdirSync, readFileSync, writeFileSync } = await import('node:fs');
  const dir = `${w.root}/.compose/data/roadmap-starts`;
  const file = `${dir}/${readdirSync(dir).find((n) => n.endsWith('.claim'))}`;
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), machine: 'elsewhere' }));
  const { status, body } = await w.post(STOP, { request });
  assert.equal(status, 409);
  assert.match(body.error, /on another computer/);
  assert.equal(w.calls.length, 0);
});

test('a job that goes on after the stop is said to run still', async (t) => {
  const { w, request } = await running(t, { ends: false });
  const { status, body } = await w.post(STOP, { request });
  assert.equal(status, 409);
  assert.match(body.error, /still runs/);
});

test('a start that got no answer can be stopped when its own record proves which job it is', async (t) => {
  const w = await launchWorld(t);
  const plan = await w.preview();
  w.answer = () => ({ code: 1, stdout: '', stderr: 'lost' });
  await w.launch(plan);
  const at = (flag) => w.calls[0][w.calls[0].indexOf(flag) + 1];
  const [label, brief_sha256] = [at('--label'), at('--expected-brief-sha256')];
  const run = { pid: 4242, group: 4242, started: Date.now() / 1000, command: 'bash' };
  w.programs = [run];
  w.job('RD1-A', label, { session: 'side', brief_sha256 });
  w.calls.length = 0;
  assert.equal((await w.post(STOP, { request: plan.body.request })).status, 409, 'another session made that record');
  w.job('RD1-A', label, { session: 'print', brief_sha256 });
  w.answer = () => { w.programs = []; w.job('RD1-A', label, { session: 'print', brief_sha256, exit: 'stopped' }); return { code: 0, stdout: '', stderr: '' }; };
  assert.equal((await w.post(STOP, { request: plan.body.request })).body.state, 'stopped');
  assert.deepEqual(w.calls.map((c) => c.at(-1)), [`--expect-mark=${label}:abc`]);
});

test('the list of started jobs says which can be stopped', async (t) => {
  const { w, job, request } = await running(t);
  const list = async () => (await w.get('/api/launch/jobs')).body.jobs;
  assert.deepEqual((await list()).map(({ request: r, unit, job: j, session, state }) => [r, unit, j, session, state]), [[request, 'RD1-A', job, 'print', 'running']]);
  await w.post(STOP, { request });
  assert.deepEqual((await list()).map((j) => [j.state, j.end]), [['gone', 'stopped']]);
});

test('a stopped step of a wave: the answer, the list and the filed work say that it stays taken and the command that frees it', async (t) => {
  const w = await launchWorld(t);
  const { claim, issued, preview, launch } = w.wave('RD1-W', 'RD-1');
  let label;
  w.answer = (args) => {
    label = args[args.indexOf('--label') + 1];
    return { code: 0, stderr: '', stdout: JSON.stringify({ label, session: 'print', account: 'seat1', mark: label + ':1',
      brief_sha256: args[args.indexOf('--expected-brief-sha256') + 1] }) };
  };
  const plan = await preview();
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  const start = await launch(plan);
  assert.equal(start.status, 200, JSON.stringify(start.body));
  w.job('RD1-W', label, { mark: label + ':1', session: 'print' });
  claim({ token: 'one', status: 'launched', label });
  w.programs = [{ pid: 4242, group: 4242, started: Date.now() / 1000, command: `bash detach-job-mark ${label}:1; work` }];
  w.answer = () => { w.programs = []; w.job('RD1-W', label, { mark: label + ':1', session: 'print', exit: 'stopped' }); return { code: 0, stdout: '', stderr: '' }; };
  const command = 'wave_plan.py done W-1 --step s1 --failed "<reason>"';
  const listed = async () => (await w.get('/api/launch/jobs')).body.jobs[0];
  assert.equal((await listed()).left, undefined, 'a running job leaves nothing to do');

  const { body } = await w.post(STOP, { request: plan.body.request });
  assert.equal(body.state, 'stopped', JSON.stringify(body));
  assert.ok(body.message.startsWith('RD1-W was stopped. ') && body.message.includes(command), body.message);
  assert.ok((await listed()).left?.includes(command), 'the list still says it after a reload');
  const filed = (await w.get('/api/launch/list')).body.entries.find((e) => e.id === 'RD1-W');
  assert.equal(filed.launchable, false);
  assert.ok(filed.why.includes(command), filed.why);

  // An end with an error leaves the step just as taken; an end by itself may have done the work.
  for (const [exit, says] of [['1', true], ['0', false]]) {
    w.job('RD1-W', label, { mark: label + ':1', session: 'print', exit });
    assert.equal(Boolean((await listed()).left?.includes(command)), says, `exit ${exit}`);
  }
  // So does an end by itself: the step is free only when its result is taken over, and nobody calls it free before (C9-G08-2).
  assert.match((await listed()).left ?? '', /stays taken.*result.*wave_plan\.py done W-1 --step s1 --sha "<sha>"/);
  assert.match((await w.post(STOP, { request: plan.body.request })).body.message, /had already ended.*stays taken/);
  // Every page reads the same answer: the outcome of the start carries it too.
  const outcome = () => readAttempts(w.root, w.cfg.unitsDir, () => w.programs, w.cfg).outcomes[plan.body.request];
  for (const exit of ['stopped', '1', '0']) {
    w.job('RD1-W', label, { mark: label + ':1', session: 'print', exit });
    assert.equal(outcome().left, (await listed()).left, `exit ${exit}`);
    assert.ok(outcome().left, `exit ${exit}`);
  }
  w.job('RD1-W', label, { mark: label + ':1', session: 'print' });
  assert.match(outcome().left ?? '', /stays taken.*--failed/, 'a job that died without a word leaves its step taken too');

  // The command was run: Stratum hands the step out anew, and nothing is left to do.
  claim({ token: 'one', status: 'failed', label }); issued('two');
  w.write('.compose/data/feature-events.jsonl', '');
  assert.equal((await listed()).left, undefined);
  const again = (await w.get('/api/launch/list')).body.entries.find((e) => e.id === 'RD1-W');
  assert.equal(again.launchable, true, again.why);
});
