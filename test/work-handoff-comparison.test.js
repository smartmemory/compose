import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import express from 'express'
import Ajv from 'ajv'
import { digest } from '../lib/work-contracts.js'
import { createWorkController } from '../lib/work-control.js'
import { recoverDue } from '../lib/work-recovery.js'
import { compareHandoffs } from '../lib/work-handoff-comparison.js'
import { attachWorkControlRoutes } from '../server/work-control-routes.js'

const contract=JSON.parse(readFileSync(new URL('../docs/features/COMP-ROOM-LEARNING/handoff-comparison-contract.json',import.meta.url),'utf8'))
const fits=new Ajv({strict:false}).compile({...contract,$ref:'#/$defs/comparison'})
const at=minute=>new Date(Date.UTC(2026,11,21,9,minute)).toISOString()

/** A disposable workspace with the real journal. `run` plays one review from its offer on. */
function workspace(t) {
  const root=mkdtempSync(join(tmpdir(),'compose-handoffs-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const policy={controller:'compose',workspace:'shop',project:'site',policyRevision:'v1',maxMinutes:60,recheckMs:300000,
    participants:{lead:{routeRevision:'a',roles:['request','verify']},editor:{routeRevision:'b',roles:['review']}}}
  const open=(minute,actor='compose')=>createWorkController({root,policy,actor,clock:()=>new Date(at(minute))})
  const source=name=>{writeFileSync(join(root,name),name); return {locator:name,sha256:digest(name)}}
  const review=(work,{assignment='A',revision=1}={})=>{
    const attempt={assignment,revision,attempt:work+'-'+assignment+revision}
    const subject={workspace:'shop',project:'site',work}
    const step=(minute,actor,change)=>{
      const seen=open(minute).status(work).version
      return open(minute,actor).execute({attempt,change,context:{subject,request:'R-'+work,actor,baseVersion:seen,idempotencyKey:attempt.attempt+change.op+minute}})
    }
    return {
      offer:(minute,by=10)=>step(minute,'lead',{op:'offer',participant:'editor',permission:'review',returnTo:'lead',acceptBy:at(minute+by),
        criteria:['evidence'],deliverable:'Check '+work,input:source('brief'),plan:null,routeRevision:'b',policyRevision:'v1',workflowRevision:'w'}),
      delivered:minute=>step(minute,'compose',{op:'delivered',transportReceipt:'sent'}),
      accept:(minute,by=10)=>step(minute,'editor',{op:'accept',firstStep:'Read',firstEvidenceBy:at(minute+by)}),
      progress:(minute,by=10)=>step(minute,'editor',{op:'progress',evidence:source('found-'+attempt.attempt+minute),checkAt:at(minute+by)}),
      submit:(minute,by=20)=>step(minute,'editor',{op:'submit',result:source('result-'+attempt.attempt),checkAt:at(minute+by)}),
      verify:minute=>step(minute,'lead',{op:'verify',decision:'accept',reason:'read it',result:source('result-'+attempt.attempt),verification:source('proof-'+attempt.attempt)}),
    }
  }
  const compare=(minute,range={from:'2026-12-21',through:'2026-12-21'})=>open(minute).handoffComparison(range)
  const wake=minute=>recoverDue(open(minute),{now:at(minute)})
  return {root,policy,review,compare,wake,open}
}

test('on time, late and recovered attempts stand apart over the same days, with what is unknown',async t=>{
  const {review,compare,wake,root}=workspace(t)
  const good=review('GOOD')
  good.offer(0); good.delivered(1); good.accept(4); good.progress(9); good.submit(12); good.verify(20)
  const silent=review('SILENT')
  silent.offer(0); silent.accept(2)
  const back=review('BACK')
  back.offer(0); back.delivered(1); back.accept(3)
  await wake(13)
  back.progress(15); back.submit(16)
  const before=readFileSync(join(root,'.compose/data/work-control/events.jsonl'),'utf8')
  const whole=compare(17)
  assert.ok(fits({asOf:at(17),workspace:'shop',...whole}),JSON.stringify(fits.errors))
  const {groups,items,count,minKnown}=whole
  assert.equal(count,3)
  assert.equal(minKnown,5)
  const names=group=>items.filter(i=>i.group===group).map(i=>i.work)
  assert.deepEqual([names('onTime'),names('late'),names('recovered')],[['GOOD'],['SILENT'],['BACK']])
  assert.deepEqual(groups.onTime.times.acceptance,{known:1,none:0,unreadable:0,total:3,typical:null,least:3,most:3})
  assert.equal(groups.onTime.times.firstEvidence.total,5)
  assert.equal(groups.onTime.times.verification.total,8)
  assert.deepEqual([groups.onTime.verified,groups.late.open,groups.recovered.open],[1,1,1])
  assert.deepEqual(groups.late.times.acceptance,{known:0,none:1,unreadable:0,total:null,typical:null,least:null,most:null},'no delivery was recorded')
  assert.equal(groups.recovered.times.firstEvidence.total,12)
  assert.equal(groups.recovered.times.verification.none,1,'returned, not verified yet')
  const missed=items.find(i=>i.work==='BACK').missed
  assert.deepEqual(missed,[{waitingIn:'accepted',dueAt:at(13),foundAt:at(13)}])
  assert.deepEqual(items.find(i=>i.work==='GOOD').steps.map(s=>[s.op,s.evidence]),
    [['offer',true],['delivered',false],['accept',false],['progress',true],['submit',true],['verify',true]])
  assert.ok(!JSON.stringify(items).includes('result-'),'which file the evidence is stays out')
  assert.equal(readFileSync(join(root,'.compose/data/work-control/events.jsonl'),'utf8'),before,'reading writes nothing')
})

test('an attempt that takes over from an expired one is a recovered one, the expired one stays late',async t=>{
  const {review,compare,wake}=workspace(t)
  review('TAKEN').offer(0)
  await wake(10)
  const again=review('TAKEN',{revision:2})
  again.offer(20)
  assert.deepEqual(compare(21).items.map(i=>[i.group,i.replaces]),[['onTime',false],['late',false]],'an offer alone recovers nothing')
  again.accept(22)
  const {items}=compare(23)
  assert.deepEqual(items.map(i=>[i.group,i.replaces]),[['recovered',true],['late',false]])
})

test('a check that has passed since the last step counts as late before anything looked',t=>{
  const {review,compare}=workspace(t)
  const one=review('OPEN')
  one.offer(0); one.accept(1)
  assert.equal(compare(11).items[0].group,'onTime')
  assert.deepEqual(compare(12).items[0].missed,[{waitingIn:'accepted',dueAt:at(11),foundAt:null}])
})

test('the period is the UTC day of the offer, and an impossible one is refused',t=>{
  const {review,compare}=workspace(t)
  review('ONE').offer(0)
  assert.equal(compare(1,{from:'2026-12-20',through:'2026-12-20'}).count,0)
  const empty=compare(1,{from:'2026-12-22',through:'2026-12-23'})
  assert.equal(empty.groups.late.times.acceptance.total,null)
  for (const range of [{from:'2026-12-22',through:'2026-12-21'},{from:'2026-02-30',through:'2026-12-21'},{from:'2026-12-21'},{}])
    assert.throws(()=>compare(1,range),/date range/)
})

const event=(op,minute,view,more={})=>({command:{attempt:{assignment:'A',revision:1,attempt:'T'},change:{op,...more}},
  receipt:{at:minute===null?'soon':at(minute),actor:'x'},view:{subject:{work:'W'},attempt:{assignment:'A',revision:1},title:'W',checkAt:null,deliveredAt:null,...view}})
const only=events=>compareHandoffs([events],{from:'2026-12-21',through:'2026-12-21',now:at(59)})

test('a planned look at a run is not a missed check, a run nobody can find is',()=>{
  const start=[event('offer',0,{state:'offered',checkAt:at(5)}),event('accept',1,{state:'active',checkAt:at(10)})]
  assert.equal(only([...start,event('reconcile',10,{state:'active',checkAt:at(60)})]).items[0].group,'onTime')
  assert.equal(only([...start,event('reconcile',10,{state:'uncertain',checkAt:at(60)})]).items[0].group,'late')
  assert.equal(only([...start,event('block',4,{state:'held',checkAt:at(20)}),event('inspect',20,{state:'held',checkAt:at(60)})]).items[0].group,'onTime','a hold waits for somebody else')
})

test('reversed times are unreadable, an offer without a readable time is counted and left out',()=>{
  const {groups}=only([event('offer',0,{state:'offered'}),event('accept',3,{state:'accepted',deliveredAt:at(9)})])
  assert.equal(groups.onTime.times.acceptance.unreadable,1)
  const undated=only([event('offer',null,{state:'offered'})])
  assert.deepEqual([undated.count,undated.undated],[0,1])
})

test('the local route answers one workspace, takes dates only and does not exist remotely',async t=>{
  const {root,review}=workspace(t)
  review('ELSEWHERE').offer(0)
  const serve=async options=>{
    const app=express()
    app.use((req,_res,next)=>{req.workspace={id:req.get('X-Test-Workspace')}; next()})
    const close=attachWorkControlRoutes(app,{root,intervalMs:0,...options})
    const server=app.listen(0,'127.0.0.1')
    t.after(()=>{close();server.close()})
    await once(server,'listening')
    return (query,id='shop')=>fetch('http://127.0.0.1:'+server.address().port+'/api/work-control/comparison?'+new URLSearchParams(query),{headers:{'X-Test-Workspace':id}})
  }
  const range={from:'2026-12-21',through:'2026-12-21'}
  const get=await serve({})
  assert.equal((await get({...range,from:'x'})).status,400)
  assert.equal((await get({...range,root})).status,400)
  assert.equal((await (await get(range)).json()).configured,false,'work control is off in this folder')
  assert.equal((await (await (await serve({remote:true}))(range)).json()).configured,false)

  const id=root.split('/').at(-1)
  writeFileSync(join(root,'.compose/compose.json'),JSON.stringify({project:{name:'app',lanes:[],modules:[]}}))
  writeFileSync(join(root,'.compose/data/work-control/policy.json'),JSON.stringify({workspace:id,project:'app',controller:'compose',
    policyRevision:'1',maxMinutes:30,participants:{lead:{roles:['request'],routeRevision:'a'}}}))
  const own=await get(range,id)
  assert.equal(own.status,200)
  assert.equal(own.headers.get('cache-control'),'no-store')
  const body=await own.json()
  assert.ok(fits(body),JSON.stringify(fits.errors))
  assert.deepEqual([body.workspace,body.count,body.from],[id,0,'2026-12-21'],'the review of the workspace shop is not in it')
  assert.equal((await get(range,'another')).status,409)
})
