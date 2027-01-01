import test from 'node:test'
import assert from 'node:assert/strict'
import { localHost, reviewedProject } from './helpers/reviewed-start.js'
import { client } from './helpers/reviewed-http.js'
import { readPlan } from '../lib/work-plan.js'
import { privateLaunchReceipt } from '../lib/roadmap-launch-receipts.js'

test('HTTP preview and recovery carry one stable approval without disclosing host evidence',async t=>{
  const p=await reviewedProject(t), host=localHost(p,'lost')
  const {post,target}=await client(t,p,host)
  const preview=await post('preview',target)
  assert.equal(preview.status,200,JSON.stringify(preview.body))
  const {request,digest,expires}=preview.body.summary
  assert.equal(preview.body.words.capacity.afterNext,34)
  assert.deepEqual(p.starts(),[])
  const body={...target,request,digest,expires}
  assert.equal((await post('start',{...body,permission:true})).status,409)
  const first=await post('start',body)
  assert.equal(first.body.state,'pending',JSON.stringify(first.body))
  assert.equal(first.body.reviewedStart,true)
  assert.equal(first.body.executionVerified,false)
  assert.equal(privateLaunchReceipt(p.root,request).binding.allowEvent,p.decision.receipt.event)
  const query={workspace:target.workspace,request}
  assert.equal((await post('recover',query,'other')).status,403)
  assert.equal((await post('recover',{...query,subject:p.subject})).status,409)
  const found=await post('recover',query)
  assert.equal(found.body.state,'accepted',JSON.stringify(found.body))
  assert.equal(found.body.digest,digest)
  assert.equal(found.body.executionVerified,true)
  const retry=await post('start',body)
  assert.equal(retry.body.mark,found.body.mark)
  assert.equal((await post('start',{...body,digest:'a'.repeat(64)})).status,409)
  assert.equal(readPlan(p.root,p.plan.planId).steps.find(s=>s.step===p.work).job.mark,found.body.mark)
  assert.equal(p.starts().length,1)
  for (const reply of [preview,first,found,retry]) assert.doesNotMatch(JSON.stringify(reply.body),/reservation.json|allowEvent|assignment|dispatchSha256|executorInputs|providerAccount/)
})

test('enrolled work has no path to the older launcher when the reviewed host is unavailable',async t=>{
  const p=await reviewedProject(t)
  localHost(p)
  const {post,target}=await client(t,p)
  const reply=await post('preview',target)
  assert.equal(reply.status,409,JSON.stringify(reply.body))
  assert.match(reply.body.error,/reviewed|executor/i)
  assert.deepEqual(p.starts(),[])
})

test('an edit in the filed queue during the final check never launches or reuses consent',async t=>{
  const p=await reviewedProject(t), host=localHost(p)
  const {post,target,update}=await client(t,p,host)
  const preview=await post('preview',target)
  assert.equal(preview.status,200,JSON.stringify(preview.body))
  const {request,digest,expires}=preview.body.summary
  const execute=host.execute
  host.execute=async args=>{
    const result=await execute(args)
    if(args[2]==='capabilities') update('parked')
    return result
  }
  const answer=await post('start',{...target,request,digest,expires})
  assert.equal(answer.status,409)
  assert.match(answer.body.error,/list changed/i)
  assert.equal(answer.body.notSubmitted,true)
  assert.deepEqual(p.starts(),[])
})

test('the filed launcher identifies the verified request, not just a job label', async t => {
  const p = await reviewedProject(t)
  const {url,target} = await client(t,p,localHost(p))
  const headers = {'Content-Type':'application/json','X-Compose-Workspace-Id':target.workspace,'X-Test-Caller':'worker'}
  const address = new URL('/api/launch',url)
  const preview = await fetch(address+'/plan?kind=unit&id='+p.entry.id,{headers})
  const plan = await preview.json()
  assert.equal(preview.status,200,JSON.stringify(plan))
  const result = await fetch(address,{method:'POST',headers,body:JSON.stringify({kind:'unit',id:p.entry.id,planHash:plan.planHash})})
  const body = await result.json()
  assert.equal(result.status,200,JSON.stringify(body))
  assert.equal(body.unit,p.entry.id)
  assert.equal(body.feature,target.feature)
  assert.equal(body.workspace,target.workspace)
  assert.equal(body.request,plan.request)
  assert.equal(body.digest,plan.planHash)
  assert.equal(body.reviewedStart,true)
  assert.equal(body.executionVerified,true)
  assert.equal(body.job.mark,privateLaunchReceipt(p.root,plan.request).execution.mark)
  assert.doesNotMatch(JSON.stringify(body),/reservation.json|allowEvent|assignment|dispatchSha256|executorInputs|providerAccount/)
  assert.equal(p.starts().length,1)
})
