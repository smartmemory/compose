import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUrl, recordsList, showRecords } from '../lib/url-state.js';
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

test('history and room changes keep records scoped to the chosen owner and group', () => {
  const scoped = catalog(['app', 'lib'].map((project) => ({
    ...row(project + ':ONE'), project, code: 'ONE', parent: 'release',
  })));
  const move = (r, changes) => readSelection({ ...r, ...changeSelection(r, changes, scoped) }, scoped);
  const start = { tab: 'list', item: 'lib:ONE', group: 'release', status: 'PLANNED', recordType: 'task', q: 'one' };
  assert.equal(scoped.resolve('ONE'), undefined);
  const history = move(start, { tab: 'history' });
  assert.equal(history.group, '');
  assert.equal(history.feature, start.item);
  const changed = move(history, { group: 'past' });
  const returned = move(move(changed, { tab: 'network' }), { tab: 'list' });
  for (const key of Object.keys(start)) assert.equal(returned[key], start[key]);
  const address = buildUrl({ view: 'graph' },
    '?view=roadmap-map&rm=X&rm_tab=history&rm_group=past&rm_recordGroup=release&rm_feature=lib%3AONE');
  const params = new URLSearchParams(address);
  assert.equal(params.get('rm_group'), 'release');
  assert.equal(params.get('rm_item'), start.item);
  assert.equal(params.has('rm_recordGroup'), false);
  assert.equal(move(start, { group: '', status: '', q: '' }).recordType, '');
});

test('the shell distinguishes reader List from tracker links and never rebinds a foreign record', () => {
  const start = '?view=graph&rm=parent&rm_item=lib:ONE&rm_recordType=task&rm_branch=child&rm_record=ONE';
  const list = new URLSearchParams(buildUrl({ view: 'tree' }, start));
  assert.equal(recordsList(list), true);
  assert.equal(list.get('rm_tab'), 'list');
  const back = new URLSearchParams(buildUrl({ view: 'roadmap-map' }, '?' + list));
  assert.equal(back.get('rm_item'), 'lib:ONE');
  assert.equal(back.get('rm_recordType'), 'task');
  assert.equal(back.get('rm_record'), 'ONE');
  assert.equal(back.get('rm_branch'), 'child');
  assert.equal(back.has('rmTools'), false);
  for (const address of ['?view=tree', start + '&rmTools=graph', start + '&node=task:ONE', '?view=day&rm=parent']) {
    const url = buildUrl({ view: 'tree' }, address);
    assert.equal(recordsList(new URLSearchParams(url)), false);
  }
  list.set('foreign', 'keep');
  showRecords(list, 'other');
  assert.deepEqual(Object.fromEntries(list), {
    view: 'tree', rm: 'other', rmTools: 'records', rm_tab: 'list', foreign: 'keep',
  });
});

test('a saved target never follows an alias to a different owner or broadens an expired selection', async () => {
  const { waveAddress, waveScope } = await import('../src/components/roadmap/reader/navigation.js');
  const before = waveAddress('old');
  const route = readSelection(before, index);
  assert.equal(index.resolve('old').id, 'step');
  assert.equal(route.target, 'old');
  assert.deepEqual([...waveScope(route)], ['old']);
  assert.deepEqual([...waveScope({ ...route, selection: 'shortlist' })], []);
  assert.deepEqual([...waveScope({ ...route, selection: 'picked', picks: '[' })], []);
  assert.equal(route.watch, '');
  assert.equal(route.simulation, '');
});

test('the proposal keeps its exact target without overriding other roadmap and research links', () => {
  const editing = { tab: 'drafts', proposal: 'new', target: 'old' };
  assert.equal(readSelection(editing, index).target, 'old');
  assert.equal(readSelection({ ...editing, tab: 'network' }, index).target, 'step');
  const saved = { ...editing, proposal: 'saved', proposalRevision: 'earlier', against: 'later', forecast: 'waves' };
  for (const change of [{ tab: 'work' }, { tab: 'drafts', draft: 'idea' }]) {
    const next = { ...saved, ...changeSelection(saved, change, index) };
    assert.equal(next.proposal, '');
    assert.equal(next.proposalRevision, '');
    assert.equal(next.against, '');
    assert.equal(next.forecast, '');
  }
  assert.equal(changeSelection(saved, { tab: 'drafts', draft: 'idea', proposal: 'new' }, index).proposal, 'new');
});

test('a new Map or Graph opens List on records even before a pick, without inventing a workspace', () => {
  for (const view of ['roadmap-map', 'graph']) {
    const from = '?view=' + view;
    const list = new URLSearchParams(buildUrl({ view: 'tree' }, from));
    assert.equal(recordsList(list), true);
    assert.equal(list.has('rm'), false);
    assert.equal(list.get('rm_tab'), 'list');
    for (const extra of ['&node=one', '&open=one', '&rmTools=map', '&rm_item=OTHER']) {
      assert.equal(recordsList(new URLSearchParams(buildUrl({ view: 'tree' }, from + extra))), false);
    }
  }
});
