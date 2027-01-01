import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { applyChange, planFile, readPlan } from '../lib/work-plan.js'
import { claimStart, finishStart } from '../lib/roadmap-launch-receipts.js'
import { roadmapPermissions } from '../lib/roadmap-service.js'
import { capture } from '../lib/roadmap-reader/snapshot.js'
import { replanProject } from './helpers/replan-project.js'

function change(p, plan_id, base_version, op, body) {
  return applyChange(p.root,{plan_id,base_version,op,by:'reviewer',reason:'Separate owner decision',...body})
}
const compare = p => p.preview(p.review()).items.find(item=>item.work.work==='BASE-1')
const approve = p => p.apply(p.prepare(p.review()))

test('a by-line cannot link a worker or release a reviewed hold after permission changes',t=>{
  const p = replanProject(t), {planId} = approve(p).scope
  const file = planFile(p.root,planId), initial = readFileSync(file)
  const job = {id:'job',label:'unit',session:'primary',mark:'mark',engine:'stratum',launched_at:new Date().toISOString()}
  assert.equal(change(p,planId,1,'link_job',{step:'BASE-1',job}).status,'refused')
  assert.deepEqual(readFileSync(file),initial)
  const steps = ['BASE-1']
  assert.equal(change(p,planId,1,'hold',{steps}).status,'accepted')
  approve(p)
  const held = readFileSync(file)
  p.authorize({...p.policy,actor:'another'})
  assert.equal(change(p,planId,3,'release',{steps}).status,'refused')
  p.authorize({...p.policy,projects:{app:{...p.policy.projects.app,replan:{approve:false}}}})
  assert.equal(change(p,planId,3,'release',{steps}).status,'refused')
  assert.deepEqual(readFileSync(file),held)
  p.authorize(p.policy)
  assert.equal(change(p,planId,3,'release',{steps}).status,'accepted')
  assert.equal(compare(p).after.state,'placed')
  approve(p)
  assert.deepEqual(readPlan(p.root,planId).ready,steps)
  assert.equal(compare(p).decision,'keep')
})

test('current owners include a new unresolved or accepted launch without a verified end, even on a later read',t=>{
  const p = replanProject(t), cmd = p.review(), saved = approve(p)
  const launch = {workspace:cmd.workspace,feature:'app:BASE-1',unit:'base',digest:'checked',request:randomUUID()}
  claimStart(p.root,launch)
  assert.equal(compare(p).after.state,'held')
  assert.deepEqual(p.history(cmd).pendingOwners,[saved.scope.owner])
  assert.deepEqual(p.history(cmd).revision,saved)
  finishStart(p.root,launch.request,{state:'accepted',session:'local',job:'base',mark:'base:one',answeredAt:new Date().toISOString()})
  assert.deepEqual(p.history(cmd).pendingOwners,[saved.scope.owner])
  assert.equal(compare(p).after.state,'held')
  const next = approve(p)
  assert.deepEqual(readPlan(p.root,next.scope.planId).ready,[])
  assert.equal(compare(p).after.state,'held')
})

test('a changed approval policy leaves the receipt readable and does not assert current approval',t=>{
  const p = replanProject(t), cmd = p.review(), saved = approve(p)
  p.policy.projects.app.replan.approve = false
  p.authorize(p.policy)
  const history = p.history(cmd)
  assert.deepEqual(history.revision,saved)
  assert.deepEqual(history.pendingOwners,[saved.scope.owner])
})

test('a feature release hold survives an unrecorded edit but a separately recorded release can be reviewed',t=>{
  const p = replanProject(t)
  const factors = {version:1, release:'hold',remainingMinutes:5}
  p.write('app','BASE-1',{planningFactors:factors})
  assert.equal(compare(p).after.state,'held')
  const {planId} = approve(p).scope
  p.write('app','BASE-1')
  assert.equal(compare(p).after.state,'held')
  p.write('app','BASE-1',{planningFactors:factors})
  const cmd={...p.review('app','BASE-1'),operation:'edit',values:{planningFactors:{version:1,remainingMinutes:5}}}
  p.apply({...cmd,digest:p.preview(cmd).digest})
  assert.equal(compare(p).after.state,'placed')
  assert.equal(readPlan(p.root,planId).ready.length,0)
  approve(p)
  assert.deepEqual(readPlan(p.root,planId).ready,['BASE-1'])
  assert.equal(compare(p).decision,'keep')
})

test('completed work keeps its source, cannot be replaced with an open record',t=>{
  const p = replanProject(t)
  p.write('app','BASE-1',{status:'COMPLETE'})
  const {planId}=approve(p).scope
  assert.equal(readPlan(p.root,planId).steps.find(x=>x.step==='BASE-1').state_kind,'done')
  const file = planFile(p.root,planId), original = readFileSync(file)
  p.write('app','BASE-1')
  assert.throws(()=>approve(p),/Protected|done/)
  assert.deepEqual(readFileSync(file),original)
})

test('only owners with explicit authority are offered approval in the planning view',t=>{
  const p = replanProject(t)
  delete p.policy.projects.app.replan
  p.authorize(p.policy)
  const {data} = capture(p.root)
  assert.deepEqual(roadmapPermissions(p.root,data), {writableProjects:['app','data'],revisionApprovers:['data']})
  const preview = p.prepare(p.review())
  assert.throws(()=>p.apply(preview),/authority/)
})
