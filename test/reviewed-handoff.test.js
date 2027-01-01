import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { localHost, reviewedProject } from './helpers/reviewed-start.js'
import { launchReceipts, privateLaunchReceipt, startStatus } from '../lib/roadmap-launch-receipts.js'
import { readPlan } from '../lib/work-plan.js'
import { reviewedPreview, startReviewed, recoverReviewed } from '../lib/reviewed-start.js'

function prepared(p,host) {
  p.asWorker()
  return reviewedPreview(p.root,{entry:p.entry,summary:p.summary,subject:p.subject},host)
}

test('one real worker after a lost reply, authenticated recovery links exactly one mark without reauthorizing',async t=>{
  const p=await reviewedProject(t)
  const host=localHost(p,'lost'), approved=prepared(p,host)
  const {request}=p.summary
  assert.deepEqual(p.starts(),[])
  assert.equal(approved.summary.request,request)
  assert.notEqual(approved.summary.digest,p.summary.digest)
  assert.equal(approved.binding.allowEvent,p.decision.receipt.event)
  assert.equal(approved.binding.revisionEvent,p.revision.receipt.event)
  const plan=()=>readPlan(p.root,p.plan.planId)
  const started=await startReviewed(p.root,approved,host)
  assert.equal(started.state,'pending')
  assert.equal(plan().version,1)
  assert.equal(p.starts().length,1)
  const query={request,subject:p.subject}
  assert.equal(await recoverReviewed(p.root,{...query,subject:{...p.subject,work:'SIDE-1'}},host),null)
  const stop=p.w.stop('lead',{workspace:p.w.name,step:'build'},randomUUID())
  p.asWorker()
  p.put('reservation.json',{})
  const recovered=await recoverReviewed(p.root,query,host)
  assert.equal(recovered.state,'accepted')
  assert.equal(recovered.mark,privateLaunchReceipt(p.root,request).execution.mark)
  const step=plan().steps.find(s=>s.step===p.work)
  assert.equal(step.job.mark,recovered.mark)
  assert.equal(step.state,'RUNNING')
  assert.equal(plan().version,2)
  assert.equal(plan().log.at(-1).op,'link_job')
  const historical=privateLaunchReceipt(p.root,request)
  assert.equal(historical.execution.run,'real-test-run')
  assert.equal(historical.placement.estimate.nextCharge,6)
  assert.ok(historical.placement.forecast.at)
  assert.equal(historical.binding.planHash,p.revision.planDigest)
  assert.equal(p.asWorker().status(p.work).controls.stops[0].event,stop.receipt.event)
  assert.equal((await startReviewed(p.root,approved,host)).mark,step.job.mark)
  assert.equal((await recoverReviewed(p.root,query,host)).mark,step.job.mark)
  assert.equal(plan().version,2)
  assert.equal(p.starts().length,1)
  for (const row of [recovered,...launchReceipts(p.root),startStatus(p.root,p.w.name,request).receipt]) {
    assert.equal(row.reviewedStart,true)
    assert.equal(row.executionVerified,true)
    for (const name of ['binding','execution','observation','executor','placement']) assert.ok(!(name in row))
  }
})

test('a changed reservation, approval, input or stop during the executor check wins before handoff',async t=>{
  for(const [name,edit,expected] of [
    ['quota',p=>{const r=p.read('reservation.json');r.quota.remaining=27;p.put('reservation.json',r)},/quota/i],
    ['resource',p=>p.put('reservation.json',{...p.read('reservation.json'),online:false}),/capacity/i],
    ['worker',p=>{p.app.execution.authority.lead.roles.push('dispatch');p.asWorker()},/one assigned worker/i],
    ['plan',p=>p.feature(p.work,{commitment:'backlog'}),/active/i],
    ['approval',p=>{p.app.executionApprovals=[];p.asWorker()},/approval/i],
    ['stop',p=>{p.w.stop('lead',{workspace:p.w.name,step:'build'},randomUUID());p.asWorker()},/stop/i],
  ]) await t.test(name,async t=>{
    const p=await reviewedProject(t), host=localHost(p), approved=prepared(p,host)
    const {execute}=host
    host.execute=async args=>{
      const result=await execute(args)
      if(args[2]==='capabilities') edit(p)
      return result
    }
    await assert.rejects(startReviewed(p.root,approved,host),expected)
    assert.equal(privateLaunchReceipt(p.root,p.summary.request),null)
    assert.deepEqual(p.starts(),[])
    assert.ok(!existsSync(join(p.root,'reservation.json.lock')))
  })
})
