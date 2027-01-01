// A design review is tied to a tracker item only when exactly one item records its feature code. The gate comes from the
// real server writer and is read back through the real items projection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designReviewRecords } from './helpers/design-review-fixture.js';
import { gateItemFinder, gatesOfItem } from '../src/components/roadmap/reader/decisionPaths.js';

const coded = (title, featureCode = 'AX-1') => ({ title, featureCode });
const lifecycle = title => ({ title, lifecycle: { featureCode: 'AX-1', currentPhase: 'explore_design' } });

for (const [name, before] of [
  ['two items record the code', [lifecycle('First copy'), lifecycle('Second copy')]],
  ['one item records it in each of the two places', [lifecycle('First copy'), coded('Second copy')]],
  ['an item is only titled like the code', [{ type: 'task', title: 'AX-1' }]],
]) {
  test('the review is left unplaced when ' + name, async () => {
    const { items, gates } = await designReviewRecords([], { before });
    assert.equal(gates[0].itemId, null);
    for (const item of items) assert.deepEqual(gatesOfItem(item, items, gates), []);
  });
}

test('the review is tied to the only item that records the code', async () => {
  const { items, gates } = await designReviewRecords([], { before: [{ type: 'task', title: 'AX-1' }, lifecycle('Alpha export')] });
  const alpha = items.find(item => item.title === 'Alpha export');
  assert.equal(gates[0].itemId, alpha.id);
  assert.deepEqual(gatesOfItem(alpha, items, gates), gates);
});

test('a stored direct link that was a guess offers the review on no item', async () => {
  const { items, gates } = await designReviewRecords([], {
    before: [lifecycle('First copy'), lifecycle('Second copy'), { type: 'task', title: 'AX-1' }],
  });
  for (const item of items) {
    assert.equal(gateItemFinder(items)({ ...gates[0], itemId: item.id }), null, item.title);
  }
});
