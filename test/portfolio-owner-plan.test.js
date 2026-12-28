import test from 'node:test';
import assert from 'node:assert/strict';
import { combinedIndex, shortlistPlan, workKey } from '../src/components/roadmap/reader/shortlist.js';
import { ownerGroups, readOwnerPlan, saveOwnerPlan } from '../src/components/roadmap/reader/ownerPlan.js';

const feature = (id, depends_on = [], status = 'PLANNED') => ({ id, depends_on, status });
const parent = { id: 'parent', revision: 'r1', rows: [feature('GO',['LINK']), feature('TOP',['GO']), feature('OK')],
  links: [{ code: 'LINK', workspace: 'child' }] };
const child = { id: 'child', revision: 'r2', rows: [feature('LINK'),feature('OK'),feature('project:OK'),feature('WAIT', [], 'BLOCKED')], links: [] };
const family = {root: 'parent', workspaces:[parent,child]};
const index = combinedIndex(family);
const picks = [...index.byId.keys()].filter(k => k !== workKey('child','LINK'));
const groups = ownerGroups(family,index,picks,shortlistPlan(index,picks,3).holds);
const data = { workspace:'child', revision:'r2', features:child.rows };

test('take only eligible exact owner IDs, keeping holds and cross-owner paths in Portfolio', () => {
  assert.deepEqual(groups.map(g => [g.owner.id,g.ids]), [['parent',['OK']],['child',['OK','project:OK']]]);
  assert.deepEqual(groups[0].outside,['GO','TOP']);
  assert.equal(groups[1].ids.includes('WAIT'),false);
});

test('owner preview is private, exact, revision-bound and recoverable when a reading changes', () => {
  const records = new Map();
  const store = { setItem: records.set.bind(records), getItem: records.get.bind(records) };
  const fromInitiative = '?view=first&tab=plan&initiative=all&ipRevision=' + 'a'.repeat(32);
  const route = saveOwnerPlan(groups[1],{...family, fromInitiative},4,store);
  assert.equal(route.selection,'shortlist');
  assert.equal(route.width,'4');
  assert.ok(!JSON.stringify(route).includes('OK'));
  const read = overrides => readOwnerPlan(route.batch,{ ...data,...overrides },store);
  assert.deepEqual([...read().ids], ['OK','project:OK']);
  for (const overrides of [{workspace:'parent'},{revision:'r3'},{membershipRevision:'new-parent'},{features:[feature('OK')]},
    {features:[feature('OK'), {...feature('project:OK'),ownershipHold:'child pointer'}]}]) {
    assert.ok(!read(overrides).ids);
  }
  assert.equal(read().fromInitiative, fromInitiative);
  assert.equal(read({revision:'r3'}).fromInitiative, fromInitiative);
  assert.equal(read({revision:'r3'}).source,'parent');
  assert.equal(readOwnerPlan(route.batch,data,{ getItem: () => null }).ids,undefined);
  assert.throws(()=>saveOwnerPlan(groups[1],family,4,null));
  assert.throws(()=>saveOwnerPlan({...groups[1],owner:{...child,portfolioOnly:true}},family,4,store));
});
