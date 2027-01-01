import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directDependents } from '../src/overview/monitor/impact.js';
import { pathUrl } from '../src/components/roadmap/reader/historyLinks.js';

const item = (id, depends_on = [], values = {}) => ({ id, status: 'PLANNED', depends_on, title: id, ...values });
const a = item('one:A');
const other = item('one:B');
const target = item('one:NOTES', [a.id, other.id]);

test('only confirmed direct prerequisites connect a hold to its roadmap targets', () => {
  const rows = [a, other, target, item('two:A'), item('two:NOTES', ['two:A']),
    item('one:RELEASE', [target.id]), item('one:SAME', [], { title: target.title, target_release: '2.1' }),
    item('one:LATER', [], { prerequisites: [a.id], related: [a.id], build_requirements: [a.id] })];
  assert.deepEqual(directDependents(rows, a), [{ target, others: [other] }]);
  assert.deepEqual(directDependents(rows, { ...a, id: 'A' }), []);
  assert.deepEqual(directDependents(rows, target).map(d => d.target.id), ['one:RELEASE']);
});

test('closed, disputed or missing prerequisites and duplicate identities cannot become current path claims', () => {
  const rows = [a, other, target];
  for (const extra of [{ status: 'COMPLETE' }, { status: 'PARKED' }, { review: ['dispute'] },
    { ownerSays: { status: 'UNCONFIRMED' } }, { status: 'PLANNED', ownerSays: { status: 'SHIPPED' } },
    { ambiguous: true }, { invalidRecord: true }]) {
    const source = { ...a, ...extra };
    assert.deepEqual(directDependents([source, other, target], source), []);
    assert.deepEqual(directDependents([a, other, { ...target, ...extra }], a), []);
  }
  assert.deepEqual(directDependents([a, { ...other, status: 'COMPLETE' }, target], a), [{ target, others: [] }]);
  for (const bad of [[...rows, { ...a }], [...rows, { ...target }], [a, target],
    [a, other, { ...target, depends_on: null }], [a, { ...other, invalidRecord: true }, target],
    [a, item(a.id, [a.id])], [item(a.id, [target.id]), other, target]]) assert.deepEqual(directDependents(bad, a), []);
  assert.deepEqual(directDependents(null, a), []);
});

test('opening a path targets the selected qualified ID with no leftover filters or previous workspace', () => {
  const url = pathUrl('?rm=two&rm_tab=history&rm_project=two&rm_feature=two:A&rm_cluster=old&rm_cohort=picked&rm_picks=A', 'one', 'one:NOTES');
  const params = new URLSearchParams(url);
  assert.equal(params.get('view'), 'roadmap-map');
  assert.deepEqual(Object.fromEntries([...params].filter(([key]) => key.startsWith('rm'))),
    { rm: 'one', rm_tab: 'lanes', rm_target: 'one:NOTES', rm_item: 'one:NOTES' });
});
