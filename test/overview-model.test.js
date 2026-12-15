// COMP-OVERVIEW-1: deterministic graph and source semantics of the Overview model (src/overview/model.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, model } from '../src/overview/model.js';

test('a join follows both prerequisite branches and an unlinked task stays independent', () => {
  const pieces = ['join', 'left', 'right', 'first', 'second', 'solo'].map((id) => ({ id }));
  const graph = layout({ pieces }, [
    { from: 'first', to: 'left' },
    { from: 'first', to: 'second' },
    { from: 'second', to: 'right' },
    { from: 'left', to: 'join' },
    { from: 'right', to: 'join' },
  ]);
  assert.equal(graph.nodes.get('join').depth, 3);
  assert.deepEqual(graph.nodes.get('join').parents, ['left', 'right']);
  assert.deepEqual(
    graph.loose.map((i) => i.id),
    ['solo'],
  );
  assert.equal(graph.unresolved.length, 0);
});

test('a cyclic prerequisite is flagged instead of guessing execution order', () => {
  const pieces = [{ id: 'one' }, { id: 'two' }];
  const graph = layout({ pieces }, [
    { from: 'one', to: 'two' },
    { from: 'two', to: 'one' },
  ]);
  assert.equal(graph.unresolved.length, 2);
  assert.deepEqual(graph.levels, []);
});

test('missing feeds are distinct from empty decisions and zero free seats', () => {
  const missing = model(
    'local',
    { sources: { asks: { ok: false }, seats: { ok: false } }, waiting: [] },
    null,
  );
  assert.equal(missing.decisions, null);
  assert.equal(missing.openJobs, null);
  assert.equal(missing.seats, null);
  const known = model(
    'local',
    { waiting: [], seats: { bars: [{ name: 'one', room: 0 }] } },
    {
      sources: {
        stratum: { value: { count: 3, max: 4 }, stale: true, ts: 12345 },
        cadence: { value: { readiness: { launchable: 0 } } },
      },
    },
  );
  assert.deepEqual(known.decisions, []);
  assert.equal(known.active, 3);
  assert.equal(known.launchable, 0);
  assert.equal(known.seats[0].room, 0);
  assert.deepEqual(known.stale, [{ name: 'Stratum', time: 12345 }]);
});
