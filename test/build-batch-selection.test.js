import test from 'node:test';
import assert from 'node:assert/strict';
import { batchSelection, buildAllPayload } from '../src/components/cockpit/buildAllGsdControlState.js';
import { hideInFailures } from '../lib/mask-secrets.js';

const row = (n, ...prerequisites) => ({ code: 'SYNC-' + n, prerequisites, sourceRevision: String(n).repeat(64) });
const order = [row(1, 'done:OTHER'), row(2), row(3, 'SYNC-1'), row(4, 'SYNC-1', 'SYNC-2'), row(5, 'SYNC-3', 'SYNC-4')];
const select = (which, policy = 'declared') => batchSelection({ order, policy }, new Set(which.map(n => 'SYNC-' + n)));

test('choosing a later task never adds its dependencies and does not move an independent task', () => {
  const chosen = select([5, 4, 3, 2]);
  assert.deepEqual([...chosen.holds], [['SYNC-3', ['SYNC-1']], ['SYNC-4', ['SYNC-1']], ['SYNC-5', ['SYNC-3', 'SYNC-4']]]);
  assert.deepEqual(chosen.order, [order[1]]);
  assert.deepEqual([...chosen.ranks], [['SYNC-2', 1]]);
  assert.deepEqual(select([4, 2, 1]).order, [order[0], order[1], order[3]]);
  assert.deepEqual(buildAllPayload(select([4, 2, 1])), {
    mode: 'all', features: ['SYNC-1', 'SYNC-2', 'SYNC-4'], revisions: [1, 2, 4].map(n => String(n).repeat(64)),
  });
  assert.deepEqual(select([5, 4, 3, 2, 1]).order, order);
  assert.deepEqual(select([]).order, []);
});

test('table order is not a declaration that a skipped row is a prerequisite', () => {
  assert.deepEqual(select([5, 4, 2], 'legacy-order').order, [order[1], order[3], order[4]]);
});

test('skip details protect failure text while leaving the feature and revision identifiable', () => {
  const revision = order[2].sourceRevision;
  const result = JSON.parse(JSON.stringify({ revisions: [revision],
    skippedReasons: { 'SYNC-3': 'Blocked by APP_API_KEY=example08value02not01real' } }, hideInFailures));
  assert.deepEqual(result.revisions, [revision]);
  assert.equal(Object.keys(result.skippedReasons)[0], 'SYNC-3');
  assert.match(result.skippedReasons['SYNC-3'], /Blocked by/);
  assert.doesNotMatch(result.skippedReasons['SYNC-3'], /example08value02not01real/);
});
