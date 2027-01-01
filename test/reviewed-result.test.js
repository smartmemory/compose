// Real disposable launch, work policy, executor receipt directory and plan.
// A numbered outcome belongs to one assignment and one execution attempt.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { latestReceipt } from '../lib/work-recovery-receipts.js'
import { evidence } from './helpers/reviewed-result.js'
import { recoverReviewed, startReviewed } from '../lib/reviewed-start.js'
import { reviewedInputs } from '../lib/replan-service.js'
import { localHost, reviewedProject } from './helpers/reviewed-start.js'
import { client } from './helpers/reviewed-http.js'
import { permit, plan, preview, startLinked, step } from './helpers/reviewed-execution.js'

test('only a confirmed terminal result can end the original job, and only on explicit recovery', async t=>{
  const p = await reviewedProject(t), {host,started} = await startLinked(p)
  const x = evidence(p)
  assert.equal(x.read().planLinkPending,false)
  assert.equal(x.read().jobResult,undefined)
  const routes = await client(t,p,host)
  const query = {workspace:p.w.name,request:x.row.request}
  assert.notEqual((await routes.post('recover',{...query,result:x.result})).status,200)
  for (const different of [{jobMark:'other:m'}, {result:undefined}, {outcome:'cancelled'},
    {request:'not-the-assignment'}, {result:{...x.result,at:'2020-01-01T00:00:00.000Z'}},
    {result:{...x.result,attempt:{...x.result.attempt,attempt:randomUUID()}}},
    {result:{...x.result,execution:{...x.row.execution,run:'wrong'}}}]) {
    x.write(different)
    assert.equal((await x.recover(host)).jobResultUnavailable,true)
    assert.equal(step(p).job.ended,undefined)
    unlinkSync(x.file)
  }
  x.write()
  assert.equal(x.read().jobResult.recorded,false)
  assert.equal(plan(p).version,2)
  await assert.rejects(x.recover({...host,machine:'other'}),/original executor/)
  const found = await routes.post('recover',query)
  assert.equal(found.status,200,JSON.stringify(found.body))
  assert.deepEqual(found.body.jobResult,{at:x.result.at,outcome:'succeeded',recorded:true,retired:false})
  assert.deepEqual(x.read().jobResult,found.body.jobResult)
  assert.equal(step(p).job.mark,started.mark)
  assert.equal(step(p).job.ended_at,x.result.at)
  assert.equal(step(p).state,'DONE')
  assert.equal(p.read('docs/features/GUIDE-1/feature.json').status,'PLANNED')
  await x.recover(host)
  assert.equal(plan(p).version,3)
  assert.equal(p.starts().length,1)
  const bytes=readFileSync(x.file)
  writeFileSync(x.file,Buffer.concat([bytes,Buffer.from(' ')]))
  assert.equal((await x.recover(host)).jobResultUnavailable,true)
  assert.equal(plan(p).version,3)
})

test('a checked producer can finish, be reviewed and supply verified outputs to its consumer', async t=>{
  const p = await reviewedProject(t,{parallel:true})
  const {host} = await startLinked(p)
  p.feature(p.work,{status:'IN_PROGRESS'})
  p.review()
  const x = evidence(p)
  x.write()
  await x.recover(host)
  assert.equal(step(p).job.ended,true)
  const done = step(p)
  assert.throws(()=>p.review(),/already done/)
  p.feature(p.work,{status:'COMPLETE'})
  p.feature('SIDE-1',{status:'COMPLETE'})
  const revision = p.review()
  assert.deepEqual(step(p),done)
  const q = await permit({...p,revision},'SHIP-1','unit-ship')
  const next = localHost(q)
  assert.throws(()=>preview(q,next),/prerequisite/i)
  const requires = q.asWorker().withBuildGrant(q.subject,grant=>reviewedInputs(p.root,grant).requires)
  assert.deepEqual(requires.map(r=>r.producer.work).sort(),['GUIDE-1','SIDE-1'])
  const accept = exact=>p.app.execution.acceptedOutputs=requires.map(required=>{
    const {producer,consumer} = required
    const output=p.w.source(producer.work+'.txt','Checked')
    const examples=[{kind:'positive',example:'Present',expected:'Checked',observed:'Checked'},
      {kind:'negative',example:'Missing',expected:'absent',observed:exact?'absent':'Checked'}]
    const checked={...required,outputs:[{name:producer.work,check:'dependency',output,examples}]}
    return {producer,consumer,reviewer:'lead',evidence:p.w.source(producer.work+'.json',JSON.stringify(checked))}
  })
  accept(false)
  assert.throws(()=>preview(q,next),/prerequisite/i)
  accept(true)
  const authorized = preview(q,next)
  const consumer = await startReviewed(q.root,authorized,next)
  assert.equal(consumer.state,'accepted')
  assert.equal(step(p,'SHIP-1').job.mark,consumer.mark)
  assert.deepEqual(step(p),done)
  assert.equal(p.starts().length,2)
})

test('a failed return is recorded without proving delivery or voiding independent work',async t=>{
  const p = await reviewedProject(t,{parallel:true})
  const side = await permit(p,'SIDE-1','unit-side')
  const {host} = await startLinked(p)
  const x = evidence(p,'failed')
  x.write()
  await x.recover(host)
  assert.equal(step(p).state,'FAILED')
  assert.equal(x.read().jobResult.outcome,'failed')
  const other = localHost(side)
  assert.equal((await startReviewed(p.root,preview(side,other),other)).state,'accepted')
  p.feature(p.work,{status:'COMPLETE'})
  p.review()
  assert.notEqual(step(p,'SHIP-1').state,'DONE')
  assert.equal(step(p).job.outcome,'failed')
  assert.match(step(p).state,/^HELD /)
})

test('the controller can reconcile and retire a cancelled job only after it is linked and ended',async t=>{
  const p = await reviewedProject(t)
  const {host} = await startLinked(p)
  const x = evidence(p,'cancelled')
  x.write()
  const controller = p.w.system()
  const proof = latestReceipt(p.root,x.view).proof
  const send = change=>controller.execute({context:p.w.context(p.work,'compose',p.w.version(p.work),randomUUID()),
    attempt:x.view.attempt,change})
  const retire = ()=>send({op:'retire',reason:'Original cancellation verified',proof})
  assert.equal(send({op:'reconcile',outcome:'cancelled',proof}).view.state,'held')
  assert.throws(retire,/plan job/)
  await x.recover(host)
  assert.equal(step(p).state,'FAILED')
  assert.equal(x.read().jobResult.retired,false)
  assert.equal(retire().view.state,'retired')
  assert.equal(x.read().jobResult.retired,true)
  assert.equal(p.starts().length,1)
  const before = await client(t,p,host)
  assert.notEqual((await before.post('preview',before.target)).status,200)
  const revision = p.review()
  assert.equal(step(p).state,'READY')
  const q = await permit({...p,revision},p.work,p.entry.id,{assignment:x.view.attempt.assignment,revision:2})
  const routes = await client(t,q,localHost(q))
  const offered = await routes.post('preview',routes.target)
  assert.equal(offered.status,200,JSON.stringify(offered.body))
  const {request,digest,expires,retryOf} = offered.body.summary
  assert.equal(retryOf,x.row.request)
  assert.equal(p.starts().length,1)
  const retry = await routes.post('start',{...routes.target,request,digest,expires})
  assert.equal(retry.status,200,JSON.stringify(retry.body))
  assert.equal(retry.body.state,'accepted')
  assert.notEqual(retry.body.mark,x.row.mark)
  assert.equal(step(p).job.mark,retry.body.mark)
  assert.equal(x.read().jobResult.retired,true)
  assert.equal(x.read().followed,request)
  assert.equal(p.starts().length,2)
})

test('a later approval can retain and reconnect only the unchanged original wait',async t=>{
  const p = await reviewedProject(t), host = localHost(p,'lost')
  const sent = await startReviewed(p.root,preview(p,host),host)
  assert.equal(sent.state,'pending')
  p.feature(p.work,{status:'IN_PROGRESS'})
  p.put('docs/features/GUIDE-1/report.md','Work in progress')
  p.review()
  assert.equal(step(p).state,'HELD Check the previous start')
  const found = await recoverReviewed(p.root,{subject:p.subject,request:sent.request},host)
  assert.equal(found.state,'accepted')
  assert.equal(step(p).job?.mark,found.mark)
  assert.equal(step(p).state,'RUNNING')
  assert.equal(p.starts().length,1)
})

test('a later revision with different requirements never inherits the earlier job',async t=>{
  const p = await reviewedProject(t), host = localHost(p,'lost')
  const sent = await startReviewed(p.root,preview(p,host),host)
  p.feature(p.work,{description:'Do different work'})
  p.review()
  const found = await recoverReviewed(p.root,{subject:p.subject,request:sent.request},host)
  assert.equal(found.planLinkPending,true)
  assert.equal(step(p).job,undefined)
  assert.match(step(p).state,/^HELD /)
  assert.equal(p.starts().length,1)
})

test('a manually completed dependency with a prior human stop still holds the consumer',async t=>{
  const p = await reviewedProject(t)
  const {host} = await startLinked(p)
  const x = evidence(p)
  x.write()
  await x.recover(host)
  p.feature(p.work,{status:'COMPLETE'})
  p.feature('SIDE-1',{status:'COMPLETE'})
  const revision = p.review()
  const q = await permit({...p,revision},'SHIP-1','unit-ship')
  assert.throws(()=>preview(q,localHost(q)),/changed or held/i)
  assert.equal(p.starts().length,1)
})
