/**
 * launch-give-up.test.js (A07-X11): a start whose answer cannot be read has a way on from the page. A person says that it does not run;
 * Compose looks once more, and only then can the unit be tried again. A start that may still run stays as it is.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchWorld } from './helpers/launch-world.js';
import { launchReceipts } from '../lib/roadmap-launch-receipts.js';

const entry = async (w) => (await w.get('/api/launch/list')).body.entries.find((e) => e.id === 'RD1-A');
const outcome = async (w, request) => (await w.get('/api/launch/list')).body.outcomes[request];
const giveUp = (w, request) => w.post('/api/launch/give-up', { request });
async function unclear(t) {
  const w = await launchWorld(t);
  const said = w.answer;
  w.answer = () => ({ code: 1, stdout: '{"label":', stderr: '' });
  assert.equal((await w.launch(await w.preview())).status, 409);
  w.answer = said;
  return { w, request: launchReceipts(w.root)[0].request };
}

test('a person says that it does not run, then the unit can be tried again once, linked to the first start', async (t) => {
  const { w, request } = await unclear(t);
  assert.deepEqual(await outcome(w, request), { state: 'unproven', canGiveUp: true });
  assert.match((await entry(w)).why, /Look for it in Fleet.*choose "It does not run"/);
  const said = await giveUp(w, request);
  assert.equal(said.status, 200, JSON.stringify(said.body));
  assert.equal(w.calls.length, 1, 'saying so starts nothing');
  const plan = await w.preview();
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.equal(plan.body.words.retry.end, 'given up');
  const second = await w.preview();
  assert.equal((await w.launch(plan)).status, 200);
  assert.equal((await w.launch(second)).status, 409);
  assert.equal(w.calls.length, 2);
  assert.equal(launchReceipts(w.root).find((r) => r.state === 'accepted').retryOf, request);
});

test('a job or a launcher that runs, and a list nobody can read, are not given up', async (t) => {
  const { w, request } = await unclear(t);
  const refused = async (words) => {
    const said = await giveUp(w, request);
    assert.equal(said.status, 409, JSON.stringify(said.body));
    assert.match(said.body.error, words);
  };
  w.programs = [{ pid: 7, group: 7, started: 1, command: 'python3 detach_job.py run --queue-unit RD1-A --json' }];
  await refused(/still being made/);
  w.programs = null;
  await refused(/list of running programs cannot be read/);
  w.programs = [{ pid: 4242, group: 4242, started: Date.now() / 1000, command: 'bash' }];
  w.job('RD1-A', 'some-job');
  await refused(/still runs/);
  assert.equal((await entry(w)).launchable, false);
});

test('a job that shows up after it was given up holds the unit again', async (t) => {
  const { w, request } = await unclear(t);
  const plan = (assert.equal((await giveUp(w, request)).status, 200), await w.preview());
  w.programs = [{ pid: 4242, group: 4242, started: Date.now() / 1000, command: 'bash' }];
  w.job('RD1-A', 'late-job');
  assert.equal((await w.launch(plan)).status, 409);
  assert.equal(w.calls.length, 1);
});

test('an accepted start whose record is missing can be given up; an unknown start and a request with more in it are refused', async (t) => {
  const w = await launchWorld(t);
  const first = await w.launch(await w.preview());
  w.write('.compose/data/feature-events.jsonl', '');
  assert.equal((await entry(w)).launchable, false);
  assert.equal((await giveUp(w, first.body.request)).status, 200);
  assert.equal((await entry(w)).launchable, true);
  assert.equal((await giveUp(w, 'nobody')).status, 404);
  assert.equal((await w.post('/api/launch/give-up', { request: first.body.request, unit: 'RD1-A' })).status, 400);
});

test('a start of a wave step that does not run: the answer says that the step is still taken and the command that frees it', async (t) => {
  const w = await launchWorld(t);
  const wave = w.wave('RD1-W', 'RD-1');
  w.answer = () => { wave.claim({ token: 'one', status: 'launching' }); return { code: 1, stdout: '{"label":', stderr: '' }; };
  assert.equal((await wave.launch(await wave.preview())).status, 409);
  const said = await giveUp(w, launchReceipts(w.root)[0].request);
  assert.equal(said.status, 200, JSON.stringify(said.body));
  assert.match(said.body.message, /^RD1-W does not run\. .*stays taken.*wave_plan\.py done W-1 --step s1 --failed "<reason>"/);
  assert.doesNotMatch(said.body.message, /can be tried again/);
});
