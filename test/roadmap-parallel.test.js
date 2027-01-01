import test from 'node:test';
import assert from 'node:assert/strict';
import { laneGeometry, verticalLinks } from '../src/components/roadmap/reader/laneGeometry.js';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { parallelPlan, traceLanes } from '../src/components/roadmap/reader/parallel.js';

const item = (id, deps = [], extra = {}) => ({
  id,
  code: id,
  title: id,
  depends_on: deps,
  parent: 'group',
  project: 'app',
  status: 'PLANNED',
  ...extra,
});
const index = catalog([
  item('foundation', [], { parent: 'lib', project: 'lib' }),
  item('a', ['foundation']),
  item('b', ['foundation']),
  item('c'),
  item('ship', ['a', 'b', 'c']),
  item('second', ['a']),
  item('shipped', ['foundation'], { status: 'COMPLETE' }),
  item('after', ['shipped']),
  item('parent'),
  item('task', [], { itemParent: 'parent' }),
  item('parked', ['ship'], { status: 'PARKED' }),
  item('held', [], { status: 'BLOCKED' }),
  item('waiting', ['held']),
  item('missing', ['absent']),
  item('cycle', ['loop']),
  item('loop', ['cycle']),
  item('disputed', [], { review: ['check'] }),
  item('needs', ['disputed']),
]);
test('a group keeps outside prerequisites, parallel branches, all tied critical edges and a join', () => {
  const plan = parallelPlan(index, 'group');
  const path = traceLanes(plan, 'ship');
  assert.deepEqual(
    path.columns.map((c) => c.map((r) => r.id)),
    [['foundation', 'c'], ['a', 'b'], ['ship']],
  );
  assert.deepEqual(path.critical, new Set(['ship', 'b', 'a', 'foundation']));
  assert.equal(path.edges.filter((e) => e.critical).length, 4);
  assert.equal(path.edges.length, 5);
  assert.equal(path.joins, 1);
  assert.equal(path.tied, true);
  assert.equal(path.outside, 1);
  assert.ok(!path.critical.has('second'));
  assert.deepEqual(
    plan.leaders.map((f) => f.id),
    ['second', 'ship'],
  );
  assert.deepEqual(
    traceLanes(plan, 'after')
      .columns.flat()
      .map((f) => f.id),
    ['after'],
  );
  assert.equal(traceLanes(plan, 'task').columns.length, 1);
});
test('cycles, unavailable and disputed branches never yield a misleading critical path', () => {
  const plan = parallelPlan(index);
  for (const id of ['missing', 'cycle', 'needs', 'disputed', 'absent', 'parked', 'shipped']) {
    assert.equal(traceLanes(plan, id).columns.length, 0, id);
  }
  assert.equal(traceLanes(plan, 'waiting').blocked, true);
  assert.equal(plan.blocked.length, 2);
  assert.equal(plan.check.length, 5);
  assert.equal(plan.total, plan.stages.flatMap((s) => s.items).length + plan.blocked.length + plan.check.length);
});
test('longest paths include every tied target without enumerating combinations', () => {
  const rows = [];
  for (let i = 0; i < 400; i++)
    for (const side of ['a', 'b']) rows.push(item(side + i, i ? ['a' + (i - 1), 'b' + (i - 1)] : []));
  const plan = parallelPlan(catalog(rows));
  const all = traceLanes(plan);
  assert.equal(plan.leaders.length, 2);
  assert.equal(all.critical.size, 800);
  assert.equal(all.columns.length, 400);
  assert.equal(all.edges.length, 399 * 4);
});

test('picked work includes shorter chains, independent items and shared prerequisites only once', () => {
  const picks = new Set(['ship', 'a', 'after', 'waiting', 'needs', 'shipped', 'gone']);
  const plan = parallelPlan(index, '', 'app', '', picks);
  const path = traceLanes(plan);
  assert.equal(plan.total, 5);
  assert.equal(plan.unavailable, 2);
  assert.deepEqual(
    plan.blocked.map((r) => r.id),
    ['waiting'],
  );
  assert.deepEqual(
    plan.check.map((r) => r.id),
    ['needs'],
  );
  assert.deepEqual(
    path.columns.map((c) => c.map((r) => r.id)),
    [['foundation', 'after', 'c'], ['a', 'b'], ['ship']],
  );
  assert.deepEqual(path.critical, new Set(['foundation', 'a', 'b', 'ship']));
  assert.equal(path.outside, 3);
  assert.equal(traceLanes(plan, 'waiting').blocked, true);
  assert.equal(traceLanes(plan, 'needs').columns.length, 0);
  assert.equal(traceLanes(parallelPlan(index, '', '', '', new Set())).columns.length, 0);
});

test('commitment filters preserve external dependencies and independent one-step plans', () => {
  const idx = catalog([item('one'), item('two'), item('ship', ['two'], { commitment: 'active' })]);
  const active = traceLanes(parallelPlan(idx, '', '', '', 'active'));
  assert.equal(active.outside, 1);
  assert.deepEqual(
    active.columns.flat().map((r) => r.id),
    ['two', 'ship'],
  );
  const backlog = traceLanes(parallelPlan(idx, '', '', '', 'backlog'));
  assert.deepEqual(
    backlog.columns.flat().map((r) => r.id),
    ['one', 'two'],
  );
  assert.equal(backlog.tied, true);
  assert.equal(backlog.outside, 0);
});

test('a compact path keeps every stage and arrow within the available width, including a short parallel input', () => {
  const path = traceLanes(parallelPlan(index, 'group'), 'ship');
  const wide = laneGeometry(path.columns, 920, path.edges);
  assert.equal(wide.vertical, false);
  assert.equal(wide.points.get('foundation').x, wide.points.get('c').x);
  assert.ok(wide.points.get('a').x > wide.points.get('foundation').x);
  const narrow = laneGeometry(path.columns, 252, path.edges);
  assert.equal(narrow.vertical, true);
  assert.equal(narrow.width, 252);
  assert.deepEqual([...narrow.points.keys()], [...wide.points.keys()]);
  const links = verticalLinks(path.edges, narrow.points, narrow.cardHeight);
  assert.deepEqual(new Set(links.map(link => link.edge)), new Set(path.edges));
  const rails = new Set();
  for (const { edge, d } of links) {
    const from = narrow.points.get(edge.from), to = narrow.points.get(edge.to);
    assert.ok(from.y + narrow.cardHeight < to.y);
    assert.ok(to.y + narrow.cardHeight < narrow.height);
    assert.ok(d.startsWith('M' + from.x + ' ') && d.endsWith('H' + to.x));
    const turn = Number(d.match(/ H(\d+)/)[1]);
    assert.ok(turn > 4 && turn < from.x);
    rails.add(turn);
  }
  assert.equal(rails.size, path.edges.length);
  assert.ok(narrow.stacks.every(stack => stack.left + stack.width <= narrow.width));
});
