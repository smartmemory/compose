/** launch-prerequisites.test.js: in a workspace with a roadmap, the preview shows the unit's own prerequisites beside those of its feature. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchWorld } from './helpers/launch-world.js';

const HISTORY = '.compose/data/feature-events.jsonl';

test('own prerequisites are listed in the reviewed plan and hold the start while one is open', async (t) => {
  const w = await launchWorld(t);
  w.write(HISTORY, '');
  w.unit('RD1-A', 'RD-1', { depends_on: ['BASE-1'] });
  w.queue('BASE-1', { state: 'authoring', title: 'The base' });
  const body = { workspace: 'desk', revision: 'x', feature: 'app:RD-1', unit: 'RD1-A' };
  for (const held of [await w.preview(), await w.post('/api/roadmap/execution/preview', body)]) {
    assert.equal(held.status, 409);
    assert.match(held.body.error, /Waits for BASE-1 "The base" \(not finished yet\)/);
  }
  w.queue('BASE-1', { state: 'landed', title: 'The base' });
  const plan = await w.preview();
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.deepEqual(plan.body.words.review.prerequisites, [{ id: 'BASE-1', status: 'finished' }]);
  w.queue('BASE-1', { state: 'authoring', title: 'The base' });
  assert.match((await w.launch(plan)).body.error, /Waits for BASE-1/);
  assert.equal(w.calls.length, 0);
});

test('an open prerequisite of the feature is named', async (t) => {
  const w = await launchWorld(t);
  w.write(HISTORY, '');
  w.feature('RD-2');
  w.feature('RD-1', { links: [{ kind: 'depends_on', to_code: 'RD-2' }] });
  const plan = await w.preview();
  assert.equal(plan.status, 409);
  assert.match(plan.body.error, /Waits for app:RD-2 \(not finished yet\)/);
});
