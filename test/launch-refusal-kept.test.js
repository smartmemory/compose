/** launch-refusal-kept.test.js: whoever comes second hears who was first, and a start held before the launcher stays on the list. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchWorld } from './helpers/launch-world.js';
import { launchReceipts, startStatus } from '../lib/roadmap-launch-receipts.js';

const label = (args) => args[args.indexOf('--label') + 1];

test('the second of two approvals hears that the unit was just started and by which job', async (t) => {
  const w = await launchWorld(t);
  const [a, b] = [await w.preview(), await w.preview()];
  assert.equal((await w.launch(a)).status, 200);
  const job = label(w.calls[0]);
  w.job('RD1-A', job);
  w.queue('RD1-A', { state: 'landed', dispatched_at: 'x', landed_at: 'x', title: 'Unit', roadmap_id: 'RD-1' });
  const lost = await w.launch(b);
  assert.equal(lost.status, 409);
  assert.match(lost.body.error, new RegExp(`^Another approval already started RD1-A at \\d\\d:\\d\\d, as job ${job}\\. Nothing was started twice\\.$`));
  assert.equal(lost.body.notSubmitted, true);
  assert.equal(w.calls.length, 1);
  const kept = launchReceipts(w.root).find((r) => r.request === b.body.request);
  assert.deepEqual([kept.state, kept.unit, kept.reason], ['refused', 'RD1-A', lost.body.error]);
});

test('a start held before the launcher is kept with its reason, and holds nothing', async (t) => {
  const w = await launchWorld(t);
  const plan = await w.preview();
  w.fleet([{ session: 'print', label: 'print-proof', pid: 1 }]);
  const held = await w.launch(plan);
  assert.equal(held.status, 409);
  assert.equal(held.body.error, 'Lane print is busy with job print-proof. This can start when that job has ended.');
  assert.equal(w.calls.length, 0);
  const status = startStatus(w.root, 'desk', plan.body.request);
  assert.deepEqual([status.state, status.receipt.reason], ['refused', held.body.error]);
  w.fleet([]);
  const again = await w.preview();
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal((await w.launch(again)).status, 200);
});

test('a unit that is not on the list says so in plain words', async (t) => {
  const w = await launchWorld(t);
  const plan = await w.preview('NOBODY-1');
  assert.equal(plan.status, 404);
  assert.match(plan.body.error, /not on the list of work that can be started/);
});
