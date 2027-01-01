// A later review can retain the exact historical proof without reinstating its old selection.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {applyChange,readPlanRecords} from '../lib/work-plan.js'
import {cases,needs} from './helpers/replan-cases-common.js'

const link = {kind:'depends_on',to_project:'data',to_code:'READ-1'}
function chain(t) {
  const p = cases(t)
  p.write('app','BASE-1',{status:'COMPLETE'})
  p.write('app','API-1',needs('BASE-1'))
  p.write('app','SHIP-1',needs('API-1'))
  const first = p.approve('SHIP-1')
  return {...p,first,id:first.scope.planId}
}

test('completing a middle step retains earlier completed steps, even in the next revision', t=>{
  const p=chain(t)
  const bytes=p.bytes(p.id)
  const step=()=>readPlanRecords(p.root,p.id).at(-1).steps.find(s=>s.step==='BASE-1')
  const done=step()
  assert.equal(done.state,'DONE')
  assert.equal(p.row(p.look('SHIP-1'),'BASE-1').membership,'retained')
  p.write('app','API-1',{...needs('BASE-1'),status:'COMPLETE'})
  const row=p.row(p.look('SHIP-1'),'BASE-1')
  assert.equal(row.membership,'removed')
  assert.deepEqual(row.protections,['completed-evidence'])
  assert.ok(row.evidence.some(item=>item.locator==='feature/app:BASE-1'))
  for (const v of [2,3]) {
    assert.equal(p.approve('SHIP-1').version,v)
    assert.deepEqual(step(),done)
    assert.equal(p.states(p.id)['API-1'],'DONE')
    assert.ok(p.bytes(p.id).startsWith(bytes))
  }
  assert.deepEqual(p.history(p.review('app','SHIP-1'),1).revision,p.first)
  assert.deepEqual(p.history(p.review('app','SHIP-1')).pendingOwners,[])
})

for (const change of ['remove','finish','retain sibling']) test('another project leaves the dependency walk: '+change, t=>{
  const p=cases(t)
  const extra=change==='retain sibling' ? [{...link,to_code:'BASE-1'}] : []
  p.write('data','READ-1')
  p.write('app','API-1',{links:[link,...extra]})
  p.write('app','SHOW-1',needs('API-1'))
  const first=p.approve('SHOW-1')
  const bytes=p.bytes(first.scope.planId)
  p.write('app','API-1',change==='finish'?{links:[link],status:'COMPLETE'}:{links:extra})
  const row=p.row(p.look('SHOW-1'),'READ-1','data')
  assert.equal(row.membership,'removed')
  assert.equal(row.after.state,'absent')
  const saved=p.approve('SHOW-1')
  assert.equal(saved.version,2)
  assert.deepEqual(saved.pendingOwners.map(o=>o.project),change==='retain sibling'?['data']:[])
  assert.ok(p.bytes(first.scope.planId).startsWith(bytes))
  if (change==='finish') {
    // Reopening completed work is forbidden. Add the prerequisite back
    // directly on the open consumer instead of undoing that completion.
    const savedBytes=p.bytes(first.scope.planId)
    p.write('app','API-1',{links:[link]})
    assert.throws(()=>p.approve('SHOW-1'),/already done/)
    assert.equal(p.bytes(first.scope.planId),savedBytes)
    p.write('app','API-1',{links:[link],status:'COMPLETE'})
    p.write('app','SHOW-1',{links:[...needs('API-1').links,link]})
  } else p.write('app','API-1',{links:[link,...extra]})
  assert.equal(p.row(p.look('SHOW-1'),'READ-1','data').membership,'added')
  assert.equal(p.approve('SHOW-1').version,3)
})

for (const name of ['report.md','design.md']) test('review an updated '+name+' while retaining the original evidence',t=>{
  const p=chain(t)
  const bytes=p.bytes(p.id)
  const request=p.prepare(p.review('app','SHIP-1'))
  writeFileSync(join(dirname(p.file('app','BASE-1')),name),'Weekly totals\n')
  assert.throws(()=>p.apply(request), /preview changed/)
  assert.equal(p.bytes(p.id),bytes)
  assert.equal(p.row(p.look('SHIP-1'),'BASE-1').decision,'review')
  assert.equal(p.approve('SHIP-1').version,2)
  assert.equal(p.states(p.id)['BASE-1'],'DONE')
  assert.ok(p.bytes(p.id).startsWith(bytes))
  assert.deepEqual(p.history(p.review('app','SHIP-1'),1).revision,p.first)
  assert.equal(p.row(p.look('SHIP-1'),'BASE-1').decision,'keep')
})

test('changing requirements invalidates an open comparison and requires a new review',t=>{
  const p=chain(t)
  const request=p.prepare(p.review('app','SHIP-1'))
  const bytes=p.bytes(p.id)
  p.write('app','API-1',{...needs('BASE-1'),description:'New project requirements'})
  assert.throws(()=>p.apply(request),/preview changed/)
  assert.equal(p.bytes(p.id),bytes)
  assert.equal(p.row(p.look('SHIP-1'),'API-1').decision,'review')
  assert.equal(p.approve('SHIP-1').version,2)
})

test('unrelated host projects never invalidate this project’s receipt or release',t=>{
  const p=cases(t)
  const request=p.prepare(p.review())
  const first=p.apply(request)
  const change = (op,base_version)=>applyChange(p.root,{plan_id:first.scope.planId,op,base_version,steps:['BASE-1'],
    by:'reviewer',reason:'Separate owner decision'})
  const add=()=>p.authorize({...p.policy,projects:{...p.policy.projects,extra:{records:'extra/docs/features'}}})
  add()
  assert.deepEqual(p.history(request).pendingOwners,[])
  assert.deepEqual(p.apply(request),first)
  p.authorize(p.policy)
  assert.equal(change('hold',1).status,'accepted')
  add()
  assert.deepEqual(p.apply(request),first)
  assert.equal(change('release',2).status,'accepted')
  assert.equal(p.approve('SHOW-1').version,4)
})
