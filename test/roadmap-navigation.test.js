import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUrl } from '../lib/url-state.js';
import { catalog } from '../src/components/roadmap/reader/model.js';
import {
  ancestors,
  readSelection,
  changeSelection,
  parallelAddress,
  pickedIds,
  focusAddress,
} from '../src/components/roadmap/reader/navigation.js';

const row = (id, itemParent, aliases = []) => ({
  id,
  itemParent,
  aliases,
  project: 'app',
  parent: 'group',
  depends_on: [],
});
const index = catalog([row('goal'), row('parent', 'goal'), row('step', 'parent', ['old']), row('other')]);

test('selection travels from a legacy watch address through history and work, clearing with scope', () => {
  const read = (r) => readSelection(r, index);
  const move = (r, changes) => read({ ...r, ...changeSelection(r, changes, index, 'default') });
  const watching = read({ tab: 'activity', watch: 'old', item: 'other', project: 'lib' });
  const history = move(watching, { tab: 'history' });
  assert.equal(history.feature, 'step');
  assert.equal(history.item, 'step');
  const work = move(history, { tab: 'work' });
  assert.equal(work.watch, 'step');
  assert.equal(work.project, 'app');
  const cleared = move(work, { watch: '', project: 'lib' });
  assert.equal(cleared.item, '');
  assert.equal(move(cleared, { tab: 'history' }).feature, '');
  assert.equal(move(history, { feature: 'other' }).item, 'other');
});
test('following a lane keeps the target and exposes the actual hierarchy, even with a damaged parent cycle', () => {
  const r = parallelAddress('goal', 'group');
  const inspect = changeSelection(r, { item: 'old' }, index);
  assert.equal(inspect.item, 'step');
  assert.equal({ ...r, ...inspect }.target, 'goal');
  const step = index.resolve(inspect.item);
  assert.deepEqual(
    ancestors(index, step).map((r) => r.id),
    ['goal', 'parent'],
  );
  assert.equal(focusAddress(step).center, 'step');
  const cyclic = catalog([row('a', 'b'), row('b', 'a')]);
  assert.deepEqual(
    ancestors(cyclic, cyclic.resolve('a')).map((r) => r.id),
    ['b'],
  );
});
test('switching room carries watch-only and history-only links into the roadmap', () => {
  for (const query of [
    'work&rm_watch=step',
    'history&rm_feature=step',
    'lanes&rm_item=step&rm_target=goal',
  ]) {
    const search = '?view=first&rm=X&rm_tab=' + query + '&rm_find=stale';
    const params = new URLSearchParams(buildUrl({ view: 'graph' }, search));
    assert.equal(params.get('rm_item'), 'step');
    assert.equal(params.has('rm_tab'), false);
    assert.equal(params.has('rm_find'), false);
  }
});

test('a grooming link keeps exact identities and rejects truncated or oversized drafts', () => {
  assert.deepEqual(pickedIds('["client:FLOW-1","engine:FLOW-1"]'), new Set(['client:FLOW-1','engine:FLOW-1']));
  for (const value of ['[', '{}', '["one",null]', JSON.stringify(Array(101).fill('item'))])
    assert.equal(pickedIds(value).size, 0);
  assert.equal(parallelAddress().cohort, '');
});
