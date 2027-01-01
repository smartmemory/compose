// Real workspace and independent controller instances. Never read a user's data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { createWorkController } from '../lib/work-control.js'

const subject = {workspace:'shop',project:'site',work:'review-1'}
const attempt = {assignment:'design',revision:1,attempt:'r1'}
const hash = x => createHash('sha256').update(x).digest('hex')
const stamp = n => new Date(Date.UTC(2026,1,1,8,n)).toISOString()

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(),'compose-work-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const file = (locator, text) => {
    writeFileSync(join(root,locator),text)
    return {locator,sha256:hash(text)}
  }
  const input=file('brief','review this'), result=file('report','one finding')
  const offer={op:'offer',participant:'worker',routeRevision:'a',workflowRevision:'first',input,
    plan:null,permission:'review',deliverable:'Inspect build',criteria:['return sources'],
    returnTo:'lead',acceptBy:stamp(5),policyRevision:'v1'}
  const accept={op:'accept',firstStep:'Read diff',firstEvidenceBy:stamp(10)}
  const policy={controller:'compose',workspace:'shop',project:'site',policyRevision:'v1',
    participants:{lead:{routeRevision:'l',roles:['request','verify','link']},
      worker:{routeRevision:'a',roles:['review']}},maxMinutes:30}
  const open=(actor='lead',n=0)=>createWorkController({root,policy,actor,clock:()=>new Date(stamp(n))})
  const cmd=(actor,baseVersion,change,key=change.op)=>({attempt,change,
    context:{subject,actor,request:'R1',baseVersion,idempotencyKey:key}})
  return {root,file,input,result,offer,accept,policy,open,cmd}
}

test('review survives restart, delivery and first progress have independent clocks',t=>{
  const {open,cmd,offer,accept,result,file}=fixture(t)
  const sent=cmd('lead',0,offer)
  const a=open().execute(sent)
  assert.equal(a.view.state,'offered')
  assert.equal(a.view.responsible,'compose')
  assert.equal(open().pending().length,1)
  const d=open('compose').execute(cmd('compose',1,{op:'delivered',transportReceipt:'sent'}))
  assert.equal(d.view.state,'offered')
  assert.equal(d.view.checkAt,offer.acceptBy)
  assert.equal(open().pending().length,0)
  assert.deepEqual(open().execute(sent).receipt,a.receipt)
  const claimed=open('worker',2).execute(cmd('worker',2,accept))
  assert.equal(claimed.view.state,'accepted')
  assert.equal(claimed.view.lastProgress,null)
  assert.equal(claimed.view.checkAt,stamp(10))
  const progress=open('worker',3).execute(cmd('worker',3,{op:'progress',evidence:result,checkAt:stamp(12)}))
  assert.equal(progress.view.state,'active')
  assert.equal(progress.view.lastProgress,stamp(3))
  const returned=open('worker',4).execute(cmd('worker',4,{op:'submit',result,checkAt:stamp(13)}))
  assert.equal(returned.view.responsible,'lead')
  const verify={op:'verify',result,verification:file('check','compared all lines'),decision:'accept',reason:'verified'}
  assert.throws(()=>open('worker').execute(cmd('worker',5,verify)))
  assert.equal(open('lead',5).execute(cmd('lead',5,verify)).view.state,'verified')
  assert.equal(open().list()[0].history.length,6)
  assert.equal(open().list()[0].checkAt,null)
})

test('stale claims, route changes, actor mismatch and content drift do not advance work',t=>{
  const {open,cmd,offer,accept,policy,file}=fixture(t)
  open().execute(cmd('lead',0,offer))
  assert.throws(()=>open().execute(cmd('lead',0,{...offer,deliverable:'other'})),/key/i)
  assert.throws(()=>open('worker').execute(cmd('worker',0,accept)),/version/i)
  assert.throws(()=>open().execute(cmd('worker',1,accept)),/actor/i)
  assert.throws(()=>open('worker',6).execute(cmd('worker',1,accept)),/expir/i)
  const stale=cmd('worker',1,accept)
  stale.attempt={...attempt,revision:2}
  assert.throws(()=>open('worker').execute(stale),/attempt/i)
  policy.participants.worker.routeRevision='new'
  assert.throws(()=>open('worker').execute(cmd('worker',1,accept)),/route/i)
  policy.participants.worker.routeRevision='a'
  file('brief','changed')
  assert.throws(()=>open('worker').execute(cmd('worker',1,accept)),/digest/i)
  assert.equal(open().list()[0].version,1)
})

test('contract boundaries refuse scope confusion, unauthorized execution and corrupted history',t=>{
  const {open,cmd,offer,root}=fixture(t)
  assert.throws(()=>open().execute(cmd('lead',0,{...offer,permission:'execute'})))
  assert.throws(()=>open().execute(cmd('lead',0,{...offer,input:{...offer.input,locator:'../file'}})))
  const changed=cmd('lead',0,offer)
  changed.context.subject={...subject,project:'other'}
  assert.throws(()=>open().execute(changed))
  assert.throws(()=>open().execute({observations:[]}))
  const c=open()
  c.execute(cmd('lead',0,offer))
  const text=readFileSync(c.journal,'utf8')
  writeFileSync(c.journal,text.replace('Inspect build','unrelated'))
  assert.throws(()=>open().list(),/corrupt/i)
  appendFileSync(c.journal,'{')
  assert.throws(()=>open().execute(cmd('lead',1,offer,'new')),/corrupt/i)
})

test('changed brief or a hold can be retired with independent proof, never accepted on drift',t=>{
  const {open,cmd,offer,accept,result,file}=fixture(t)
  open().execute(cmd('lead',0,offer))
  open('worker').execute(cmd('worker',1,accept))
  file('brief','changed after acceptance')
  assert.throws(()=>open('worker').execute(cmd('worker',2,{op:'submit',result,checkAt:stamp(11)})),/digest/i)
  const end={op:'retire',proof:file('decision','require fresh review of changed brief'),reason:'brief changed'}
  assert.throws(()=>open('worker').execute(cmd('worker',2,end)))
  assert.throws(()=>open().execute(cmd('lead',2,{...end,proof:{...end.proof,sha256:result.sha256}})))
  assert.equal(open().execute(cmd('lead',2,end)).view.state,'retired')
  const correction=cmd('lead',3,{...offer,input:file('brief','updated')},'second')
  correction.attempt={...attempt,revision:2,attempt:'r2'}
  open().execute(correction)
  const next=(actor,n,change)=>({...cmd(actor,n,change,'second-'+n),attempt:correction.attempt})
  open('worker').execute(next('worker',4,accept))
  open('worker').execute(next('worker',5,{op:'block',reason:'approval',resumeWhen:'owner decision',checkAt:stamp(11)}))
  const closed=open().execute(next('lead',6,{...end,proof:file('hold','cancel blocked review')}))
  assert.equal(closed.view.state,'retired')
  assert.equal(open().list()[0].history.length,7)
})

test('each handoff progress version survives a later report using the same name without projecting file text', t => {
  const {open,cmd,offer,accept,file}=fixture(t)
  open().execute(cmd('lead',0,offer))
  open('compose').execute(cmd('compose',1,{op:'delivered',transportReceipt:'sent'}))
  open('worker',2).execute(cmd('worker',2,accept))
  const send=(n,text)=>{
    const evidence=file('progress.md',text)
    open('worker',n).execute(cmd('worker',n,{op:'progress',evidence,checkAt:stamp(12)},'note-'+n))
    return evidence.sha256
  }
  const v1=send(3,'First draft from the review')
  const v2=send(4,'Second draft from the review')
  const events=open().monitoring().items[0].history
  assert.deepEqual(events.filter(e=>'progressVersion' in e).map(e=>[e.op,e.evidence,e.progressVersion]),
    [['progress','progress.md',v1],['progress','progress.md',v2]])
  assert.doesNotMatch(JSON.stringify(events),/draft from the review/)
})
