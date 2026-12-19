// Real worker and controller processes, separate local profiles, disposable keys.
import { once } from 'node:events'
import test from 'node:test'
import assert from 'node:assert/strict'
import { realpathSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, userInfo } from 'node:os'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { workService } from '../lib/work-service.js'
import { digest } from '../lib/work-contracts.js'
import { openLocalWork } from '../lib/work-control-host.js'
import { wakeWork } from '../lib/work-handoff.js'

const due=()=>new Date(Date.now()+300000).toISOString()
const accept=()=>({op:'accept',firstStep:'Read notes',firstEvidenceBy:due()})

function setup(t) {
  const parent=realpathSync.native(mkdtempSync(join(tmpdir(),'test_work_handoff_')))
  t.after(()=>rmSync(parent,{force:true,recursive:true}))
  const host=join(parent,'host'),worker=join(parent,'worker'),mailbox=join(parent,'box')
  const store=join(host,'.compose/data/work-control')
  for(const dir of [store,worker,mailbox]) mkdirSync(dir,{recursive:true,mode:0o700})
  const save=(file,body)=>writeFileSync(file,JSON.stringify(body),{mode:0o600})
  const keys=generateKeyPairSync('ed25519')
  const participant='claude',workspace='local',project='app',routeRevision='a'
  const member={roles:['review'],reviewMailbox:mailbox,routeRevision,reviewPublicKey:keys.publicKey.export({type:'spki',format:'pem'})}
  const policy={workspace,project,controller:'compose',policyRevision:'1',maxMinutes:30,
    accounts:{[userInfo().username]:'lead'},participants:{lead:{roles:['request','verify'],routeRevision:'1'},claude:member}}
  const configure=()=>save(join(store,'policy.json'),policy)
  configure()
  save(join(host,'.compose/compose.json'),{workspaceId:workspace,project:{name:project,modules:[]}})
  save(join(worker,'reviewer.json'),{participant,workspace,project,routeRevision,mailbox})
  writeFileSync(join(worker,'reviewer.pem'),keys.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600})
  function proof(locator) {
    writeFileSync(join(host,locator),locator)
    return {locator,sha256:digest(locator)}
  }
  proof('notes')
  function cli(operation,data,root=worker) {
    const r=spawnSync(process.execPath,['bin/compose.js','work-control',operation,'--root',root],
      {env:{HOME:parent,PATH:process.env.PATH},encoding:'utf8',input:JSON.stringify(data)})
    if(r.status!==0) throw Error(r.stderr)
    return JSON.parse(r.stdout)
  }
  const offer=(work='W')=>{
    const {command,previewDigest}=workService(host,'prepare',{participant,work,input:'notes',description:'Check notes',criteria:['Cite lines']})
    return workService(host,'submit',{command,previewDigest})
  }
  const status=()=>workService(host,'status',{work:'W'})
  const tick=()=>cli('tick',undefined,host)
  const inbox=()=>cli('inbox')
  const respond=change=>{
    const {delivery,version}=inbox().items[0]
    return cli('respond',{delivery,baseVersion:version,change})
  }
  return {host,worker,mailbox,offer,status,tick,inbox,respond,proof,cli,policy,configure}
}

test('the worker sees one durable offer across restart, signed returns get one receipt each, verifier closes',t=>{
  const {offer,status,tick,inbox,respond,proof,host,mailbox}=setup(t)
  offer()
  assert.equal(inbox().items.length,0)
  tick()
  tick()
  const item=inbox().items[0]
  assert.equal(item.version,2)
  assert.equal(item.participant,'claude')
  assert.equal(status().view.state,'offered')
  assert.ok(status().view.deliveredAt)
  const change=accept()
  const sent=respond(change)
  assert.deepEqual(respond(change),sent)
  assert.equal(status().view.state,'offered')
  tick()
  assert.equal(status().view.state,'accepted')
  const ack=join(mailbox,'receipt-'+sent.key+'.json')
  const receipt=JSON.parse(readFileSync(ack))
  rmSync(ack)
  tick()
  assert.deepEqual(JSON.parse(readFileSync(ack)),receipt)
  assert.equal(status().version,3)
  respond({op:'progress',evidence:proof('finding'),checkAt:due()})
  tick()
  assert.equal(status().view.state,'active')
  const result=proof('report')
  respond({op:'submit',result,checkAt:due()})
  tick()
  assert.equal(status().view.state,'submitted')
  const {view}=status()
  assert.equal(view.responsible,'lead')
  const context={subject:view.subject,actor:'lead',request:view.request,baseVersion:view.version,idempotencyKey:'done'}
  const verify={op:'verify',result,decision:'accept',reason:'Confirmed',verification:proof('verification')}
  workService(host,'submit',{command:{context,attempt:view.attempt,change:verify}})
  tick()
  assert.equal(inbox().items.length,0)
  assert.deepEqual(status().view.history.map(e=>e.op),['offer','delivered','accept','progress','submit','verify'])
})

test('missing delivery folder recovers once, no acceptance by timeout, stale or tampered response',async t=>{
  const {host,offer,mailbox,status,inbox,respond,cli,worker}=setup(t)
  offer()
  rmSync(mailbox,{recursive:true})
  const wake=()=>wakeWork(openLocalWork(host,{system:true}))
  await assert.rejects(wake)
  assert.equal(status().version,1)
  mkdirSync(mailbox,{mode:0o700})
  await wake()
  const item=inbox().items[0]
  assert.throws(()=>cli('respond',{delivery:item.delivery,baseVersion:item.version,change:{op:'verify'}}))
  chmodSync(join(worker,'reviewer.pem'),0o644)
  assert.throws(()=>respond(accept()))
  chmodSync(join(worker,'reviewer.pem'),0o600)
  const sent=respond(accept())
  const file=join(mailbox,'reply-'+sent.key+'.json')
  const envelope=JSON.parse(readFileSync(file))
  envelope.command.change.firstStep='modified'
  writeFileSync(file,JSON.stringify(envelope))
  await assert.rejects(wake)
  assert.equal(status().view.state,'offered')
  assert.equal(readdirSync(mailbox).filter(f=>f.startsWith('receipt-')).length,0)
  rmSync(file)
  respond(accept())
  await wake()
  assert.equal(status().view.state,'accepted')
})

test('changed route prevents delivery and one failed mailbox cannot suppress a healthy sibling',async t=>{
  const {host,offer,mailbox,status,policy,configure,inbox}=setup(t)
  offer()
  policy.participants.claude.routeRevision='b'
  configure()
  await assert.rejects(wakeWork(openLocalWork(host,{system:true})))
  assert.equal(status().version,1)
  assert.equal(readdirSync(mailbox).length,0)
  policy.participants.claude.routeRevision='a'
  policy.participants.other={...policy.participants.claude,reviewMailbox:join(mailbox,'missing')}
  configure()
  await assert.rejects(wakeWork(openLocalWork(host,{system:true})))
  assert.equal(inbox().items.length,1)
  assert.equal(status().version,2)
})

test('a competing return is rejected as stale and never replays against the next version',async t=>{
  const {host,offer,inbox,cli,status}=setup(t)
  const wake=()=>wakeWork(openLocalWork(host,{system:true}))
  offer()
  await wake()
  const {delivery,version}=inbox().items[0]
  assert.throws(()=>cli('respond',{delivery,change:accept()}))
  const send=firstStep=>cli('respond',{delivery,baseVersion:version,change:{...accept(),firstStep}})
  send('Check facts')
  send('Review evidence')
  await wake()
  assert.equal(status().version,3)
  const report=inbox()
  assert.equal(report.rejected.length,1)
  assert.equal(report.receipts.length,1)
  assert.throws(()=>send('Late claim'))
  await wake()
  assert.equal(status().version,3)
})

test('a fabricated mailbox receipt cannot suppress a signed reply',async t=>{
  const {host,offer,mailbox,respond,status}=setup(t)
  const wake=()=>wakeWork(openLocalWork(host,{system:true}))
  offer()
  await wake()
  const sent=respond(accept())
  const file=join(mailbox,'receipt-'+sent.key+'.json')
  writeFileSync(file,'{}')
  await assert.rejects(wake)
  assert.equal(status().view.state,'accepted')
  rmSync(file)
  await wake()
  assert.equal(JSON.parse(readFileSync(file)).event,status().receipt.event)
})

test('duplicate recipient paths exclude both recipients while other deliveries and overdue checks continue',async t=>{
  const {host,offer,status,inbox,policy,configure,mailbox}=setup(t)
  const bad=join(mailbox,'duplicate')
  mkdirSync(bad)
  for (const name of ['one','two']) policy.participants[name]={...policy.participants.claude,reviewMailbox:bad}
  configure()
  offer()
  const {command,previewDigest}=workService(host,'prepare',{participant:'one',work:'OTHER',input:'notes',description:'Read',criteria:['Verify'],
    acceptBy:new Date(Date.now()+150).toISOString()})
  workService(host,'submit',{command,previewDigest})
  await new Promise(resolve=>setTimeout(resolve,180))
  await assert.rejects(wakeWork(openLocalWork(host,{system:true})),/duplicate/i)
  assert.equal(status().version,2)
  assert.equal(inbox().items.length,1)
  assert.equal(workService(host,'status',{work:'OTHER'}).view.state,'retired')
  assert.deepEqual(readdirSync(bad),[])
})

test('the reviewer can use a short work ID and wait for the exact controller receipt',async t=>{
  const {host,worker,offer,status}=setup(t)
  const {spawn}=await import('node:child_process')
  const {attachWorkControlRoutes}=await import('../server/work-control-routes.js')
  const {default:express}=await import('express')
  offer()
  await wakeWork(openLocalWork(host,{system:true}))
  const command=async(change,baseVersion,seconds)=>{
    const child=spawn(process.execPath,['bin/compose.js','work-control','respond','--root',worker,'--work','W','--wait',String(seconds)],
      {env:{HOME:worker,PATH:process.env.PATH}})
    let err='',out=''
    child.stderr.on('data',chunk=>{err+=chunk})
    child.stdout.on('data',chunk=>{out+=chunk})
    const done=once(child,'close')
    child.stdin.end(JSON.stringify({change,baseVersion}))
    const [code]=await done
    if (code) throw Error(err)
    return JSON.parse(out)
  }
  const change=accept()
  const queued=await command(change,2,0)
  assert.equal(queued.state,'queued')
  assert.match(queued.reference,/^rcpt-[A-Za-z0-9_-]{10}$/)
  assert.equal(queued.expectedVersion,3)
  const stop=attachWorkControlRoutes(express(),{root:host,intervalMs:40})
  t.after(stop)
  const answer=await command({op:'block',reason:'Missing citation',resumeWhen:'worker:evidence',checkAt:due()},3,5)
  assert.equal(answer.state,'applied')
  assert.equal(answer.item.state,'held')
  assert.equal(answer.receipt.event,status().receipt.event)
  assert.equal(answer.receipt.version,4)
  await assert.rejects(command(change,2,0),/version/i)
})

test('optional session wake reserves once per delivery and holds an uncertain send across restarts',async t=>{
  const {host,offer,mailbox,status}=setup(t)
  const {claimNotice,settleNotice}=await import('../lib/work-review-notice.js')
  offer()
  await wakeWork(openLocalWork(host,{system:true}))
  const view=status().view
  const config={root:host,mailbox,workspace:view.subject.workspace,project:view.subject.project,
    participant:view.participant,routeRevision:view.routeRevision,session:'example',from:'controller'}
  assert.equal(claimNotice(host,mailbox,view,{...config,workspace:'other'}),null)
  assert.equal(claimNotice(host,mailbox,view,{...config,routeRevision:'stale'}),null)
  const ticket=claimNotice(host,mailbox,view,config)
  assert.ok(ticket)
  assert.throws(()=>claimNotice(host,mailbox,view,config),/uncertain/i)
  settleNotice(ticket,'sent')
  assert.equal(claimNotice(host,mailbox,view,config),null)
  assert.equal(claimNotice(host,mailbox,{...view,state:'accepted'},config),null)
  assert.equal(status().version,2)
})

test('only a conclusive non-send can be retried with the same notice id',async t=>{
  const {host,offer,mailbox,status}=setup(t)
  const {claimNotice,settleNotice}=await import('../lib/work-review-notice.js')
  offer()
  await wakeWork(openLocalWork(host,{system:true}))
  const view=status().view
  const config={root:host,mailbox,workspace:view.subject.workspace,project:view.subject.project,
    participant:view.participant,routeRevision:view.routeRevision,session:'example',from:'controller'}
  const first=claimNotice(host,mailbox,view,config)
  settleNotice(first,'not-sent')
  const retry=claimNotice(host,mailbox,view,config)
  assert.equal(retry.id,first.id)
  settleNotice(retry,'uncertain')
  assert.throws(()=>claimNotice(host,mailbox,view,config),/uncertain/i)
})

test('acceptance returned after expiry stays refused across retirement and later checks',async t=>{
  const {host,status,worker}=setup(t)
  const {reviewClient}=await import('../lib/work-reviewer.js')
  const wake=()=>wakeWork(openLocalWork(host,{system:true}))
  const {command,previewDigest}=workService(host,'prepare',{participant:'claude',work:'W',input:'notes',description:'Read',criteria:['Verify'],
    acceptBy:new Date(Date.now()+450).toISOString()})
  workService(host,'submit',{command,previewDigest})
  await wake()
  const [item]=(await reviewClient(worker)).items
  await reviewClient(worker,{delivery:item.delivery,baseVersion:item.version,change:accept()})
  await new Promise(resolve=>setTimeout(resolve,500))
  await wake()
  assert.equal(status().view.state,'retired')
  await wake()
  assert.equal((await reviewClient(worker)).rejected.length,1)
})

test('multi-project notices require a pinned project directory and direct the reviewer to the actual brief',async t=>{
  const {host,policy,configure}=setup(t)
  const {noticeText}=await import('../lib/work-review-notice.js')
  const project=join(host,'nested')
  mkdirSync(join(project,'.compose'),{recursive:true})
  writeFileSync(join(project,'.compose/compose.json'),JSON.stringify({project:{name:'app',modules:[]}}))
  writeFileSync(join(host,'.compose/compose.json'),JSON.stringify({workspaceId:policy.workspace,projects:{roots:[project]}}))
  configure()
  const controller=openLocalWork(host,{system:true})
  assert.equal(controller.projectRoot,project)
  const config={profile:'/profile',root:host}
  assert.throws(()=>noticeText(controller.projectRoot,config),/project root/i)
  const message=noticeText(controller.projectRoot,{...config,projectRoot:project})
  assert.ok(message.includes(JSON.stringify(project)))
  assert.match(message,/verify.*digest/i)
})

test('reviewer help shows each response shape and errors identify only the attempted operation',async t=>{
  const {host,worker,offer,respond}=setup(t)
  offer()
  await wakeWork(openLocalWork(host,{system:true}))
  assert.throws(()=>respond({...accept(),checkAt:due()}),error=>{
    assert.match(error.message,/accept.*checkAt/i)
    assert.doesNotMatch(error.message,/transportReceipt|participant|oneOf/)
    return true
  })
  assert.throws(()=>respond({op:'submit',evidence:{locator:'report',sha256:digest('report')},checkAt:due()}),/submit.*result/i)
  const help=spawnSync(process.execPath,['bin/compose.js','work-control','respond','--help'],
    {env:{HOME:worker,PATH:process.env.PATH},encoding:'utf8'})
  assert.equal(help.status,0,help.stderr)
  for(const field of ['firstEvidenceBy','progress','evidence','result','resumeWhen','receipt.version'])
    assert.ok(help.stdout.includes(field))
})
