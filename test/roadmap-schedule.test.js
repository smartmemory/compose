import test from 'node:test';
import assert from 'node:assert/strict';
import { ordering } from '../src/components/roadmap/reader/schedule.js';
import { catalog } from '../src/components/roadmap/reader/model.js';

test('planning includes outside prerequisites and separates disputed, waiting and cyclic branches from available layers', () => {
  const item = (id, depends_on = [], extra = {}) => ({
    id,
    depends_on,
    status: 'PLANNED',
    project: 'client',
    ...extra,
  });
  const index = catalog([
    item('api', [], { project: 'engine' }),
    item('approve', ['api']),
    item('release', ['api', 'approve']),
    item('hold', [], { status: 'BLOCKED' }),
    item('wait', ['hold']),
    item('legacy', ['unknown']),
    item('retired', [], { status: 'KILLED' }),
    item('redo', ['retired']),
    item('loop', ['other']),
    item('other', ['loop']),
    item('done', [], { status: 'COMPLETE' }),
    item('low', ['done'], { priority: 'P3' }),
    item('high', [], { priority: 'P1' }),
    item('review', [], { review: [{}] }),
    item('pending', ['review']),
  ]);
  const result = ordering(index, 'client');
  const ids = (rows) => rows.map((r) => r.id);
  assert.deepEqual(
    result.layers.map(([level, rows]) => [level, ids(rows)]),
    [
      [1, ['high', 'low']],
      [2, ['approve']],
      [3, ['release']],
    ],
  );
  assert.deepEqual(ids(result.check), ['legacy', 'redo', 'loop', 'other', 'review', 'pending']);
  assert.deepEqual(ids(result.blocked), ['hold', 'wait']);
  assert.equal(result.total, 12);
});

test('remaining effort traces all tied paths, cuts completed branches and never substitutes original estimates', async () => {
  const { dependencyPlan } = await import('../src/components/roadmap/reader/model.js');
  const item = (id, depends_on, remainingMinutes, status = 'PLANNED') => ({
    id, depends_on, status, planningFactors: { version: 1, remainingMinutes, estimateMinutes: 100 },
  });
  const rows = [item('base', [], 5), item('short', ['base'], 5), item('a', [], 60), item('b', [], 60),
    item('old', []), item('complete', ['old'], undefined, 'COMPLETE'),
    item('join', ['a','b','short','complete'], 0), item('end',['join'],10)];
  const graph = () => dependencyPlan(catalog(rows), 'end');
  assert.equal(graph().steps,4);
  assert.equal(graph().effort.minutes,70);
  assert.equal(graph().effort.tied,true);
  assert.deepEqual([...graph().effort.edges].sort(), ['a>join','b>join','join>end']);
  rows[1].planningFactors.remainingMinutes = undefined;
  assert.equal(graph().effort.minutes,null);
  assert.deepEqual(graph().effort.unknown,['short']);
  rows[1].depends_on = ['end'];
  assert.equal(graph().effort.minutes,null);
  rows[1].depends_on = ['missing'];
  assert.equal(graph().effort.minutes,null);
});

test('closed work cuts off incomplete history but active gaps still prevent a total', async () => {
  const { dependencyPlan } = await import('../src/components/roadmap/reader/model.js');
  const row = (id, depends_on, status = 'PLANNED') => ({
    id, depends_on, status, planningFactors: { version: 1, remainingMinutes: 30 },
  });
  const closed = row('closed', ['past'], 'COMPLETE');
  const past = row('past', ['missing']);
  const target = row('target', ['closed', 'open']);
  const graph = () => dependencyPlan(catalog([closed, past, target, row('open', [])]), 'target');
  assert.deepEqual(graph().missing, ['missing']);
  assert.equal(graph().effort.minutes, 60);
  assert.deepEqual([...graph().effort.edges], ['open>target']);
  past.depends_on = ['target'];
  assert.equal(graph().cycle, true);
  assert.equal(graph().effort.minutes, 60);
  closed.status = 'PLANNED';
  assert.equal(graph().effort.minutes, null);
  past.depends_on = ['missing'];
  assert.equal(graph().effort.minutes, null);
  past.depends_on = [];
  past.ambiguous = true;
  assert.equal(graph().effort.minutes, null);
  closed.status = 'COMPLETE';
  assert.equal(graph().effort.minutes, 60);
  closed.ambiguous = true;
  assert.equal(graph().effort.minutes, null);
});

test('path estimates and planning agree on inactive or invalid inputs without discarding their links', async () => {
  const { dependencyPlan } = await import('../src/components/roadmap/reader/model.js');
  const row = (id, depends_on = []) => ({ id, depends_on, status: 'PLANNED', planningFactors: { remainingMinutes: 5 } });
  for (const condition of [{ status: 'PARKED' }, { status: 'SUPERSEDED' }, { status: 'KILLED' }, { invalidRecord: true }]) {
    const input = { ...row('input'), ...condition };
    const middle = row('middle', ['input']);
    const rows = [input, middle, row('deliver', ['middle', 'parallel']), row('parallel')];
    const index = catalog(rows);
    const graph = dependencyPlan(index, 'deliver');
    assert.equal(graph.steps, null);
    assert.equal(graph.effort.minutes, null);
    assert.equal(graph.longest.size, 0);
    assert.ok(graph.ids.includes('input'));
    assert.deepEqual(graph.unavailable, ['input']);
    const plan = ordering(index);
    assert.ok(plan.check.includes(middle));
    assert.equal(plan.levels.has('middle'), false);
    assert.equal(plan.levels.has('deliver'), false);
    assert.equal(plan.levels.get('parallel'), 1);
    middle.status = 'COMPLETE';
    const closed = dependencyPlan(index, 'deliver');
    assert.equal(closed.steps, 2);
    assert.equal(closed.effort.minutes, 10);
    assert.deepEqual(closed.unavailable, []);
    assert.ok(closed.ids.includes('input'));
  }
});
