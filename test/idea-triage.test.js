import test from 'node:test';
import assert from 'node:assert/strict';
import { startTriage, recordDecision } from '../src/components/vision/triageSession.js';

test('triage keeps tag comparisons in original order, with no private content or repeated decisions', () => {
  const items = [['a', 'b'], ['b'], ['c'], ['a', 'b'], ['a'], ['b'], ['a', 'c', 'd', 'e']].map((tags, index) =>
    ({ tags, id: 'IDEA-' + index, title: 'Private title', source: 'Private source', revision: 'f'.repeat(64) }));
  const state = startTriage('scope', items.slice(0, 2), items);
  assert.deepEqual(state.entries[0].related, ['IDEA-3', 'IDEA-1', 'IDEA-4']);
  assert.doesNotMatch(JSON.stringify(state), /Private/);
  const pending = { ...state, pending: 'kill' };
  assert.equal(recordDecision(pending, 'IDEA-0', 'skip'), pending);
  assert.equal(recordDecision(pending, 'IDEA-1', 'kill'), pending);
  const next = recordDecision(pending, 'IDEA-0', 'review');
  assert.equal(next.pending, null);
  assert.equal(recordDecision(next, 'IDEA-0', 'kill'), next);
  const done = recordDecision(next, 'IDEA-1', 'P0');
  assert.deepEqual(done.results, ['review', 'P0']);
  assert.deepEqual(done.entries, state.entries);
});
