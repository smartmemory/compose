/** launch-shared-file.test.js: a job waits for a running one that changes the same file, and the reason names both. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchWorld } from './helpers/launch-world.js';

const label = (args) => args[args.indexOf('--label') + 1];
async function twoFeatures(t, second) {
  const w = await launchWorld(t);
  w.feature('RD-1', { planningFactors: { version: 1, people: ['Kim'], files: ['src/report.js'] } });
  w.feature('RD-2', { planningFactors: { version: 1, people: ['Kim'], files: [second] } });
  w.unit('RD2-A', 'RD-2');
  const plan = await w.preview();
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  const first = await w.launch(plan);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  w.write('.compose/data/feature-events.jsonl', ''); // the launcher writes the history
  w.job('RD1-A', label(w.calls[0]));
  w.programs = [{ pid: 4242, group: 4242, started: Date.now() / 1000, command: 'bash' }];
  return w;
}

test('the second job waits while the first runs, and may start when it has ended', async (t) => {
  const w = await twoFeatures(t, 'src/report.js');
  const plan = await w.preview('RD2-A');
  assert.equal(plan.status, 409, JSON.stringify(plan.body));
  assert.match(plan.body.error, /^Waits for RD-1 .*both change src\/report\.js\.$/);
  assert.equal(w.calls.length, 1);
  w.programs = [];
  w.job('RD1-A', label(w.calls[0]), { exit: '0' });
  assert.equal((await w.preview('RD2-A')).status, 200);
});

test('a folder that holds the file counts as the same file, a person in common does not hold', async (t) => {
  const folder = await twoFeatures(t, 'src');
  assert.equal((await folder.preview('RD2-A')).status, 409);
  const person = await twoFeatures(t, 'src/other.js');
  const plan = await person.preview('RD2-A');
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
});
