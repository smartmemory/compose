import test from 'node:test';
import assert from 'node:assert/strict';
import { combinedIndex, shortlistPlan, workKey } from '../src/components/roadmap/reader/shortlist.js';

const row = (id, deps = [], extra = {}) => ({ id, title: id, status: 'PLANNED', depends_on: deps, ...extra });
const link = (workspace, code) => ({ workspace, code, status: 'PLANNED' });
const workspace = (id, rows, links = []) => ({ id, rows, links, children: links.map(l => l.workspace) });
const key = workKey;

test('two parent goals share one prerequisite and independent equal codes survive a private selection', () => {
  const family = { workspaces: [
    workspace('app', [row('SHIP', ['WEB', 'TOOL'])], [link('web', 'WEB'), link('cli', 'TOOL')]),
    workspace('web', [row('WEB', ['HELP', 'A']) , row('A')], [link('docs', 'HELP')]),
    workspace('cli', [row('TOOL', ['HELP', 'A']), row('A')], [link('docs', 'HELP')]),
    workspace('docs', [row('HELP')]),
  ] };
  const index = combinedIndex(family);
  const draft = shortlistPlan(index, [key('app','SHIP'), key('cli','A')], 4);
  assert.deepEqual(draft.path.columns.map(c => c.length), [3, 2, 1]);
  assert.equal(draft.path.outside, 4);
  assert.equal(draft.path.critical.size, 6);
  assert.equal(draft.path.tied, true);
  assert.equal(draft.path.edges.length, 6);
  assert.deepEqual(draft.waves.map(w => w.items.length), [3, 2, 1]);
  assert.equal(shortlistPlan(index, [key('cli', 'A')], 4).path.columns.length, 1);
  assert.deepEqual(shortlistPlan(index, [key('app','SHIP')], 1).waves.map(w => w.items.length), [1,1,1,1,1,1]);
});

test('owner holds, missing links and cycles are explicit and do not erase the independent selection', () => {
  const index = combinedIndex({workspaces:[
    workspace('suite', [row('GO',['WAIT']), row('GAP',['A']), row('LOOP',['LOOP']), row('OK'), row('OLD',[],{status:'COMPLETE'})],
      [link('docs','WAIT')]),
    workspace('docs', [row('WAIT',[],{ status:'BLOCKED' }), row('A')]),
  ]});
  const draft = shortlistPlan(index, ['GO','GAP','LOOP','OK','OLD','LOST'].map(id => key('suite',id)), 3);
  assert.deepEqual(draft.waves.flatMap(w=>w.items.map(i=>i.row.localId)), ['OK']);
  const reason = id => draft.holds.get(key('suite',id));
  assert.match(reason('GO'), /docs.*WAIT.*blocked/i);
  assert.match(reason('GAP'), /suite.*A.*missing/i);
  assert.match(reason('LOOP'), /cycle/i);
  assert.match(reason('OLD'), /complete/i);
  assert.match(reason('LOST'), /unavailable/i);
});

test('shared people defer parallel work while files remain scoped to their product and release holds propagate', () => {
  const group = (id, person) => workspace(id, [row('A', [], { planningFactors: { version: 1, people:[person], files:['index.js'] } })]);
  const index = combinedIndex({workspaces:[group('a','R'),group('b','r'),group('c','Y'),
    workspace('d',[row('B',['C']),row('C',[],{planningFactors:{version:1,release:'hold'}})])]});
  const draft = shortlistPlan(index, [...index.byId.keys()], 4);
  assert.deepEqual(draft.waves.map(w => w.items.length), [2,1]);
  assert.deepEqual(draft.waves[1].items[0].conflicts,['person r']);
  assert.match(draft.holds.get(key('d','B')), /release/i);
});
