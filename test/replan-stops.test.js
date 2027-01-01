import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applyChange,readPlan} from '../lib/work-plan.js'
import {claimStart,finishStart} from '../lib/roadmap-launch-receipts.js'
import {workspace} from './helpers/filing-project.js'
import {cases,needs} from './helpers/replan-cases-common.js'

function action(p,plan_id,op,step='BASE-1') {
  return applyChange(p.root,{op,plan_id,base_version:readPlan(p.root,plan_id).version,steps:[step],
    by:'reviewer',reason:'Wait for the owner decision'})
}
const decision = (p,code)=>p.row(p.look(code),'BASE-1')

test('a separate approval sees a stop even if that approval predates the stop',t=>{
  const p=cases(t)
  p.write('app','SHIP-1',needs('BASE-1'))
  const show=p.approve('SHOW-1').scope.planId
  const ship=p.approve('SHIP-1').scope.planId
  const other=p.approve('BASE-1','data','data').scope.planId
  const before=p.bytes(ship)
  const request=p.prepare(p.review('app','SHIP-1'))
  assert.equal(action(p,show,'hold').status,'accepted')
  assert.throws(()=>p.apply(request),/preview changed/)
  assert.equal(decision(p,'SHIP-1').after.state,'held')
  assert.ok(decision(p,'SHIP-1').protections.includes('human-stop'))
  assert.deepEqual(readPlan(p.root,ship).ready,[])
  assert.deepEqual(readPlan(p.root,other).ready,['BASE-1'])
  assert.equal(p.bytes(ship),before)
  p.approve('SHIP-1')
  assert.match(p.states(ship)['BASE-1'],/^HELD/)
  assert.equal(action(p,ship,'release').status,'refused')
  p.approve('SHOW-1')
  assert.equal(action(p,show,'release').status,'accepted')
  const after=decision(p,'SHIP-1')
  assert.equal(after.after.state,'placed')
  assert.ok(after.evidence.some(r=>r.locator.startsWith('plan/release/')))
  p.approve('SHIP-1')
  assert.equal(p.states(ship)['BASE-1'],'READY')
})

test('each original stop must be released and a release never crosses a project',t=>{
  const p=cases(t)
  for (const id of ['SHIP-1','DOC-1']) p.write('app',id,needs('BASE-1'))
  const show=p.approve('SHOW-1').scope.planId
  assert.equal(action(p,show,'hold').status,'accepted')
  const ship=p.approve('SHIP-1').scope.planId
  assert.equal(action(p,ship,'hold').status,'accepted')
  const doc=p.approve('DOC-1').scope.planId
  assert.deepEqual(readPlan(p.root,doc).ready,[])
  assert.equal(action(p,show,'release').status,'accepted')
  assert.equal(decision(p,'DOC-1').after.state,'held')
  p.approve('DOC-1')
  assert.equal(action(p,ship,'release').status,'accepted')
  assert.equal(decision(p,'DOC-1').after.state,'placed')
  p.approve('DOC-1')
  assert.equal(p.states(doc)['BASE-1'],'READY')
})

test('a hold placed while another project is awaited outlasts completion of that prerequisite',t=>{
  const p=cases(t)
  p.write('data','READ-1')
  p.write('app','SHOW-1',{links:[{kind:'depends_on',to_project:'data',to_code:'READ-1'}]})
  const plan=p.approve('SHOW-1').scope.planId
  assert.equal(p.states(plan)['SHOW-1'],'HELD Awaiting another project')
  assert.equal(action(p,plan,'hold','SHOW-1').status,'accepted')
  p.write('data','READ-1',{status:'COMPLETE'})
  p.approve('SHOW-1')
  assert.match(p.states(plan)['SHOW-1'],/^HELD Wait for the owner/)
  assert.equal(action(p,plan,'release','SHOW-1').status,'accepted')
  assert.equal(p.states(plan)['SHOW-1'],'HELD Awaiting another project')
  p.approve('SHOW-1')
  assert.equal(p.states(plan)['SHOW-1'],'READY')
})

test('a conclusive start refusal clears only that wait on the next approval',t=>{
  const p=cases(t)
  const request=randomUUID()
  claimStart(p.root,{workspace,feature:'app:BASE-1',unit:'base',digest:'checked',request})
  const plan=p.approve('SHOW-1').scope.planId
  assert.match(p.states(plan)['BASE-1'],/^HELD/)
  assert.deepEqual(decision(p,'SHOW-1').protections,['pending-result'])
  finishStart(p.root,request,{state:'refused',reason:'no work started'})
  const next=decision(p,'SHOW-1')
  assert.deepEqual(next.protections,[])
  assert.equal(next.after.state,'placed')
  assert.ok(next.evidence.some(r=>r.locator.includes(request)))
  p.approve('SHOW-1')
  assert.equal(p.states(plan)['BASE-1'],'READY')
  assert.equal(decision(p,'SHOW-1').decision,'keep')
})
