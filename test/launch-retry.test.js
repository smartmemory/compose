/** launch-retry.test.js: a start without an answer and a unit that ended can be tried again, only when the last start is proven not to run. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { launchWorld } from './helpers/launch-world.js';
import * as rules from '../lib/roadmap-dispatch.js';
import * as ledger from '../lib/roadmap-launch-receipts.js';

const { launchReceipts } = ledger;
const SILENT = () => ({ code: 1, stdout: '', stderr: '' });
const at = (args, flag) => args[args.indexOf(flag) + 1];
const entry = async (w, id = 'RD1-A') => (await w.get('/api/launch/list')).body.entries.find((e) => e.id === id);
/** The first start of RD1-A was accepted and its job has a record; `exit` = its last word. */
async function started(t, job = {}) {
  const w = await launchWorld(t);
  const first = await w.launch(await w.preview());
  assert.equal(first.status, 200, JSON.stringify(first.body));
  w.queue('RD1-A', { state: 'authoring', dispatched_at: '2026-12-24T00:00:00Z', title: 'Unit', roadmap_id: 'RD-1' });
  w.job('RD1-A', first.body.job.label, job);
  w.write('.compose/data/feature-events.jsonl', ''); // the launcher writes the history
  return { w, label: first.body.job.label, request: first.body.request };
}
async function unanswered(t) {
  const w = await launchWorld(t);
  const said = w.answer;
  w.answer = SILENT;
  assert.equal((await w.launch(await w.preview())).status, 409);
  w.answer = said;
  return w;
}
const held = async (w, words) => {
  const plan = await w.preview();
  assert.equal(plan.status, 409, JSON.stringify(plan.body));
  assert.match(plan.body.error, words);
  assert.equal((await entry(w)).launchable, false);
  assert.match((await entry(w)).why, words);
  assert.equal(w.calls.length, 1);
};

test('a start without an answer can be tried again when nothing runs, as a new attempt linked to the first', async (t) => {
  const w = await unanswered(t);
  const plan = await w.preview();
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.equal(plan.body.words.retry.attempt, 2);
  assert.equal(plan.body.words.retry.end, 'never started');
  assert.equal((await w.launch(plan)).status, 200);
  const [second, first] = launchReceipts(w.root);
  assert.equal(second.retryOf, first.request);
  assert.equal(first.state, 'pending');
  assert.equal(w.calls.length, 2);
  assert.notEqual(at(w.calls[0], '--label'), at(w.calls[1], '--label'));
  const status = await w.get('/api/roadmap/execution/status?request=' + first.request);
  assert.equal(status.body.receipt.followed, second.request);
});

test('two approvals of a new try start it once', async (t) => {
  const w = await unanswered(t);
  const [a, b] = [await w.preview(), await w.preview()];
  assert.equal((await w.launch(a)).status, 200);
  assert.equal((await w.launch(b)).status, 409);
  assert.equal(w.calls.length, 2);
});

test('two at the same moment start it once', async (t) => {
  const w = await unanswered(t);
  const [a, b] = [await w.preview(), await w.preview()];
  const replies = await Promise.all([w.launch(a), w.launch(b)]);
  assert.equal(replies.filter((r) => r.status === 200).length, 1);
  assert.equal(w.calls.length, 2);
});

test('a launcher or a job that still runs holds the new try, also when it appears after the preview', async (t) => {
  const w = await unanswered(t);
  const plan = await w.preview();
  w.programs = [{ pid: 7, group: 7, started: 1, command: 'python3 detach_job.py run --queue-unit RD1-A --json' }];
  assert.equal((await w.launch(plan)).status, 409);
  await held(w, /still being made/);
  w.programs = [{ pid: 4242, group: 4242, started: Date.now() / 1000, command: 'bash' }];
  w.job('RD1-A', 'some-job');
  await held(w, /still runs/);
});

test('an answer that cannot be read, a job list that cannot be read and an old start stay unproven, with the way on', async (t) => {
  const way = /Look for it in Fleet.*start it again from the command line/;
  const say = /Look for it in Fleet.*choose "It does not run"/; // A07-X11: that way is on the page
  const unclear = await launchWorld(t);
  unclear.answer = () => ({ code: 1, stdout: '{"label":', stderr: '' });
  assert.equal((await unclear.launch(await unclear.preview())).status, 409);
  await held(unclear, say);
  const blind = await unanswered(t);
  blind.programs = null;
  await held(blind, way);
  const broken = await unanswered(t);
  broken.write('ops/units/RD1-A/x.job.json', '{');
  await held(broken, way);
});

test('a unit whose job ended is offered again and the first job stays', async (t) => {
  for (const [exit, end] of [['0', 'ended'], ['1', 'failed'], ['stopped', 'stopped'], [undefined, 'ended without a result']]) {
    const { w, label, request } = await started(t, { exit });
    const e = await entry(w);
    assert.equal(e.launchable, true, e.why);
    assert.deepEqual([e.retry.of, e.retry.attempt, e.retry.end], [request, 2, end]);
    const plan = await w.preview();
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    assert.equal((await w.launch(plan)).status, 200);
    assert.notEqual(at(w.calls[1], '--label'), label);
  }
});

test('a job is running while its group lives; a reused process number is another program', async (t) => {
  const now = Date.now() / 1000;
  const { w } = await started(t, { started: now, exit: '0' });
  w.programs = [{ pid: 4242, group: 4242, started: now, command: 'bash' }];
  await held(w, /still runs/);
  w.programs = [{ pid: 9, group: 4242, started: now + 50, command: 'worker' }];
  await held(w, /still runs/);
  w.programs = [{ pid: 4242, group: 4242, started: now + 900, command: 'editor' }];
  assert.equal((await w.preview()).status, 200);
});

test('an accepted start without its job record is not proven, and a landed unit is not offered', async (t) => {
  const w = await launchWorld(t);
  assert.equal((await w.launch(await w.preview())).status, 200);
  await held(w, /job record of the last start is missing/);
  w.job('RD1-A', at(w.calls[0], '--label'), { exit: '0' });
  w.queue('RD1-A', { state: 'landed', dispatched_at: 'x', landed_at: 'x', roadmap_id: 'RD-1' });
  assert.equal(await entry(w), undefined);
});

test('a refused new try leaves the first one open for another', async (t) => {
  const w = await unanswered(t);
  w.answer = () => ({ code: 77, stdout: '{"refused":true,"reason":"no seat"}', stderr: '' });
  assert.equal((await w.launch(await w.preview())).status, 422);
  assert.equal((await w.preview()).status, 200);
});

test('a dead start does not hold its lane; one that is not proven does and is named', async (t) => {
  const w = await unanswered(t);
  w.feature('RD-2');
  w.unit('RD2-A', 'RD-2');
  assert.equal((await w.preview('RD2-A')).status, 200);
  w.programs = null;
  const plan = await w.preview('RD2-A');
  assert.equal(plan.status, 409);
  assert.match(plan.body.error, /Waits for the last start of RD1-A/);
});

test('the real program list sees a running group and its end', async (t) => {
  if (spawnSync('ps', ['-p', String(process.pid)]).status !== 0) return t.skip('this place does not let a test run ps');
  const { readPrograms } = await import('../server/launch-attempts.js');
  const child = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
  t.after(() => { try { process.kill(-child.pid); } catch { /* ended */ } });
  const row = readPrograms().find((p) => p.pid === child.pid);
  assert.equal(row.group, child.pid);
  assert.ok(Math.abs(row.started - Date.now() / 1000) < 10);
  const end = new Promise((done) => child.once('exit', done));
  child.kill('SIGKILL');
  await end;
  assert.equal(readPrograms().some((p) => p.pid === child.pid), false);
});

test('a start proven dead holds nothing in the history, any other one does', () => {
  const rows = [{ unit: 'A', state: 'requested' }, { unit: 'B', state: 'running' }];
  const receipts = [{ unit: 'A', request: '1', state: 'accepted' }, { unit: 'B', request: '2', state: 'accepted' }];
  assert.deepEqual(rules.provenRows(rows, receipts, new Set(['1'])).map((r) => r.state), ['ended', 'running']);
  assert.deepEqual(rules.liveReceipts([{ request: '3', state: 'refused', retryOf: '1' }, ...receipts]).map((r) => r.request), ['1', '2']);
  assert.deepEqual(rules.liveReceipts([{ request: '3', state: 'pending', retryOf: '1' }, ...receipts]).map((r) => r.request), ['3', '2']);
});
