// COMP-WORK-CONTROL-1. Disposable projects with actual catalogs and a real journal.
import {openLocalWork} from '../lib/work-control-host.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, userInfo } from 'node:os'
import { generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import express from 'express'
import { workService } from '../lib/work-service.js'
import { attachWorkControlRoutes } from '../server/work-control-routes.js'
import { digest, fingerprint } from '../lib/work-contracts.js'

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'test_compose_intake_'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  function write(path,value) {
    const file=join(root,path)
    mkdirSync(join(file,'..'),{recursive:true})
    writeFileSync(file,JSON.stringify(value))
  }
  write('.compose/compose.json',{workspaceId:'local',project:{name:'desk',modules:[{name:'web',path:'web'}]}})
  const policy={workspace:'local',project:'desk',controller:'compose',policyRevision:'1',maxMinutes:15,
    accounts:{[userInfo().username]:'lead'},participants:{
      lead:{roles:['file','request','verify'],routeRevision:'1'},
      reader:{roles:['review'],routeRevision:'a',reviewPublicKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'})}}}
  const configure=()=>write('.compose/data/work-control/policy.json',policy)
  configure()
  write('web/brief','check contrast')
  write('docs/features/APP-1/feature.json',{code:'APP-1',description:'Improve navigation',status:'PLANNED'})
  const draft={mode:'intake',work:'W1',description:'Improve contrast',deliverable:'Updated styles',criteria:['check labels'],
    folder:'web',input:'web/brief',features:[{code:'APP-1'}],dependencies:[]}
  const service=(op,data)=>workService(root,op,data)
  const prepare=(body=draft)=>service('prepare',body)
  const submit=({command,previewDigest})=>service('submit',{command,previewDigest})
  const journal=join(root,'.compose/data/work-control/events.jsonl')
  return {root,write,service,prepare,submit,journal,draft,policy,configure}
}

test('draft retains original words, asks for missing fields, resolves ambiguity and avoids implicit filing',t=>{
  const {prepare,write,journal,draft,root}=fixture(t)
  const partial=prepare({mode:'intake',description:'Improve contrast'})
  assert.equal(partial.description,'Improve contrast')
  assert.equal(partial.command,null)
  assert.ok(partial.missing.includes('deliverable'))
  assert.ok(partial.missing.includes('criteria'))
  assert.ok(partial.missing.includes('features or standaloneReason'))
  write('web/docs/features/APP-1/feature.json',{code:'APP-1',description:'UI',status:'PLANNED'})
  const ambiguous=prepare()
  assert.equal(ambiguous.command,null)
  assert.deepEqual(ambiguous.issues[0].candidates.map(c=>c.module).sort(),[null,'web'])
  const scoped=prepare({...draft,features:[{code:'APP-1',module:null}]})
  assert.equal(scoped.command.change.module,'web')
  assert.equal(scoped.command.change.features[0].module,null)
  assert.equal(prepare({...draft,features:[{code:'UNKNOWN-1'}]}).command,null)
  assert.equal(prepare({...draft,dependencies:['missing']}).command,null)
  assert.equal(existsSync(journal),false)
  assert.equal(existsSync(join(root,'ROADMAP.md')),false)
})

test('filing is separate from assignment, captures references and preserves request on later review',t=>{
  const {service,prepare,submit,draft,journal}=fixture(t)
  const prepared=prepare()
  const saved=submit(prepared)
  assert.equal(saved.view,null)
  assert.deepEqual(submit(prepared).receipt,saved.receipt)
  const record=service('status',{work:'W1'})
  assert.equal(record.intake.deliverable,draft.deliverable)
  assert.equal(record.intake.features[0].code,'APP-1')
  assert.equal(record.intake.module,'web')
  assert.equal(prepare().existing.work,'W1')
  assert.equal(service('status',{query:'CONTRAST'}).matches[0].work,'W1')
  assert.equal(service('status',{query:'APP-1'}).matches.length,1)
  const follow=prepare({...draft,work:'W2',description:'Check touch target size',dependencies:['W1'],features:[],standaloneReason:'Audit'})
  assert.deepEqual(follow.command.change.dependencies,['W1'])
  submit(follow)
  const review={work:'W1',participant:'reader',criteria:['review lines'],description:'Check changes',input:'web/brief'}
  const offer=prepare(review)
  assert.equal(offer.command.context.request,prepared.command.context.request)
  assert.equal(submit(offer).view.state,'offered')
  assert.equal(service('status',{work:'W1'}).intake.description,draft.description)
  assert.equal(readFileSync(journal,'utf8').trim().split('\n').length,3)
})

test('concurrent duplicate proposals recheck under lock, exact retry survives catalog drift',t=>{
  const {prepare,submit,write,journal,draft}=fixture(t)
  const first=prepare()
  const race=prepare({...draft,work:'W2',description:' improve   CONTRAST '})
  const saved=submit(first)
  assert.throws(()=>submit(race),/duplicate|already/i)
  assert.equal(prepare({...draft,work:'W2'}).existing.work,'W1')
  assert.equal(prepare({...draft,work:'W2',description:'another',request:first.command.context.request}).existing.work,'W1')
  write('docs/features/APP-1/feature.json',{code:'APP-1',description:'changed'})
  assert.deepEqual(submit(first).receipt,saved.receipt)
  assert.equal(readFileSync(journal,'utf8').trim().split('\n').length,1)
})

test('submit rejects changed catalog, inputs, scope, permission and fabricated references without partial writes',t=>{
  const {prepare,submit,write,journal,draft,policy,configure,root}=fixture(t)
  for (const bad of [{folder:'..'},{module:'other'},{project:'other'},{actor:'lead'},{participant:'reader'},
    {features:[{code:'../APP-1'}]},{standaloneReason:'no'},{dependencies:['W1']},{work:' W1'}])
    assert.throws(()=>prepare({...draft,...bad}))
  const first=prepare()
  assert.throws(()=>submit({...first,previewDigest:'wrong'}))
  const forged=structuredClone(first.command)
  forged.change.features[0].sha256='0'.repeat(64)
  assert.throws(()=>submit({command:forged,previewDigest:fingerprint(forged)}),/feature|catalog/i)
  write('docs/features/APP-1/feature.json',{code:'APP-1',description:'different'})
  assert.throws(()=>submit(first),/feature|catalog/i)
  const second=prepare()
  write('web/brief','updated')
  assert.throws(()=>submit(second),/digest|changed/i)
  const third=prepare()
  policy.participants.lead.roles=['request','verify']
  configure()
  assert.throws(()=>submit(third),/role|permission/i)
  policy.participants.lead.roles.push('file')
  configure()
  symlinkSync(join(root,'docs/features/APP-1'),join(root,'docs/features/APP-2'))
  assert.throws(()=>prepare({...draft,features:[{code:'APP-2'}]}))
  assert.equal(existsSync(journal),false)
})

test('guarded HTTP intake uses the same receipt and search as local service',async t=>{
  const {root,draft,service}=fixture(t)
  const prior=process.env.COMPOSE_API_TOKEN
  const token=crypto.randomUUID()
  process.env.COMPOSE_API_TOKEN=token
  t.after(()=>{if (prior===undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN=prior})
  const app=express()
  app.use(express.json())
  const stop=attachWorkControlRoutes(app,{root,intervalMs:0})
  const server=app.listen(0,'127.0.0.1')
  t.after(()=>{stop();server.close()})
  await once(server,'listening')
  const send=(op,data)=>fetch('http://127.0.0.1:'+server.address().port+'/api/work-control/'+op,
    {method:'POST',headers:{'content-type':'application/json','x-compose-token':token},body:JSON.stringify(data)})
  const {command,previewDigest}=await (await send('prepare',draft)).json()
  const response=await send('submit',{command,previewDigest})
  assert.equal(response.status,200)
  assert.deepEqual((await response.json()).receipt,service('status',{work:'W1'}).receipt)
  assert.equal((await (await send('status',{query:'contrast'})).json()).matches.length,1)
})

test('an existing versioned feature is cited exactly without renaming it or relaxing new feature codes',async t=>{
  const {prepare,submit,write,draft,root}=fixture(t)
  const {isFeatureCode}=await import('../lib/feature-code.js')
  const code='WEB-2.0.1-COPY-1'
  const entry='docs/features/'+code+'/feature.json'
  write(entry,{code,description:'Maintain existing release notes'})
  assert.equal(isFeatureCode(code),false)
  const record=submit(prepare({...draft,features:[{code}]}))
  assert.equal(record.detail.intake.features[0].code,code)
  assert.equal(JSON.parse(readFileSync(join(root,entry))).code,code)
  assert.equal(existsSync(join(root,'docs/features/WEB-2-0-1-COPY-1')),false)
  for(const invalid of ['WEB-2..0','WEB-.ENV','../APP-1']) {
    assert.throws(()=>prepare({...draft,features:[{code:invalid}]}),/invalid feature/i)
  }
})

test('two CLI processes can race on a new filing without creating two records',async t=>{
  const {spawn}=await import('node:child_process')
  const {root,draft,prepare,journal}=fixture(t)
  const first=prepare(),other=prepare({...draft,work:'W2'})
  async function file({command,previewDigest}) {
    const child=spawn(process.execPath,['bin/compose.js','work-control','submit','--root',root],
      {env:{PATH:process.env.PATH,HOME:root}})
    let err=''
    child.stderr.on('data',chunk=>{err+=chunk})
    child.stdout.resume()
    const done=once(child,'close')
    child.stdin.end(JSON.stringify({command,previewDigest}))
    return {status:(await done)[0],err}
  }
  const outcomes=await Promise.all([file(first),file(other)])
  assert.deepEqual(outcomes.map(x=>x.status).sort(),[0,1])
  assert.match(outcomes.find(x=>x.status).err,/duplicate/i)
  assert.equal(readFileSync(journal,'utf8').trim().split('\n').length,1)
})

test('distinct feature scopes with common wording can be filed independently',t=>{
  const {draft,prepare,submit,write}=fixture(t)
  submit(prepare())
  write('docs/features/APP-2/feature.json',{code:'APP-2',description:'Different feature'})
  const another=prepare({...draft,work:'W2',features:[{code:'APP-2'}]})
  assert.ok(another.command)
  assert.equal(submit(another).receipt.subject.work,'W2')
})

test('a pre-existing link gets an explicit conflict before any filing command is issued',t=>{
  const {service,policy,configure,write,prepare}=fixture(t)
  policy.participants.lead.roles.push('link')
  configure()
  const subject={workspace:'local',project:'desk',work:'W1'}
  const context={subject,actor:'lead',request:'link',baseVersion:0,idempotencyKey:'link1'}
  write('origin',subject)
  const source={locator:'origin',sha256:digest(JSON.stringify(subject))}
  const value={kind:'standalone',reason:'maintenance'}
  const proposal={edits:[{op:'add',value}],reason:'capture',source}
  const {detail}=service('submit',{command:{context,change:{op:'preview',proposal}}})
  const {previewDigest}=detail
  policy.grants=[{id:'allow',actor:'lead',operation:'apply',previewDigest,expires:new Date(Date.now()+60000).toISOString()}]
  configure()
  service('submit',{command:{context,change:{op:'apply',previewDigest,authorization:'allow'}}})
  const result=prepare()
  assert.equal(result.command,null)
  assert.equal(result.issues[0].reason,'existing relationships')
  assert.equal(service('status',{work:'W1'}).version,1)
})

test('filing binds the request and module for a follow-up offer through prepare and submit',t=>{
  const {prepare,submit,service,draft,write}=fixture(t)
  const first=prepare()
  submit(first)
  assert.throws(()=>prepare({...draft,request:'different'}),/mismatch|conflict/i)
  write('elsewhere','other')
  const ask={work:'W1',description:'Read',criteria:['Check'],participant:'reader',input:'elsewhere'}
  assert.throws(()=>prepare(ask),/module/i)
  const {command,scope}=prepare({...ask,input:'web/brief'})
  const other=prepare({...ask,work:'W2'})
  command.change.input=other.command.change.input
  assert.notEqual(scope.module,other.scope.module)
  assert.throws(()=>submit({command,previewDigest:fingerprint({command,scope:other.scope})}),/module/i)
  assert.equal(service('status',{work:'W1'}).version,1)
})

test('filed work can preview, authorize, replace and reverse links with independent journal read-back',t=>{
  const {prepare,submit,service,policy,configure,root,journal}=fixture(t)
  submit(prepare())
  const status=()=>service('status',{work:'W1'})
  const add=value=>({op:'add',value})
  const feature=feature=>({kind:'contributes',target:{project:'desk',feature,catalogRevision:'r1'}})
  const preview=(body,version=status().version)=>service('submit',{relationship:{work:'W1',baseVersion:version,reason:'Check scope',...body}})
  const changes={edits:[add(feature('APP-1')),add(feature('APP-2'))]}
  assert.throws(()=>preview(changes),/role/i)
  policy.participants.lead.roles.push('link')
  policy.catalogs={desk:{revision:'r1',localRevision:'local',features:['APP-1','APP-2','APP-3'],localFeatures:['APP-1']}}
  configure()
  const initial=preview(changes)
  assert.deepEqual(initial.detail.before,[])
  assert.deepEqual(initial.detail.catalogs[0].missingLocally,['APP-2','APP-3'])
  assert.equal(initial.detail.previewDigest,preview(changes).detail.previewDigest)
  assert.equal(status().version,1)
  assert.equal(initial.command.change.op,'apply')
  const apply=review=>service('submit',{command:{...review.command,change:{...review.command.change,authorization:'grant'}}})
  function grant(review) {
    policy.grants=[{id:'grant',actor:'lead',operation:review.command.change.op,previewDigest:review.detail.previewDigest,
      expires:new Date(Date.now()+60000).toISOString()}]
    configure()
  }
  assert.throws(()=>apply(initial),/authorization/)
  grant(initial)
  policy.catalogs.desk.localFeatures.push('APP-2')
  configure()
  assert.throws(()=>apply(initial),/drift|changed/)
  const fresh=preview(changes)
  grant(fresh)
  const saved=apply(fresh)
  assert.equal(saved.readBack.canonical,'verified')
  assert.deepEqual(apply(fresh).receipt,saved.receipt)
  assert.equal(status().relationships.links.length,2)
  assert.throws(()=>preview(changes,1),/stale/i)
  const conflict=preview({edits:[add({kind:'standalone',reason:'Independent'})]})
  assert.equal(conflict.command,null)
  assert.ok(conflict.detail.unresolved.length)
  const patch=preview({edits:[{op:'replace',previous:feature('APP-1'),previousEvent:saved.receipt.event,value:feature('APP-3')}]})
  grant(patch)
  const changed=apply(patch)
  const search=query=>service('status',{query}).total
  assert.equal(search('APP-1'),0)
  assert.equal(search('APP-3'),1)
  assert.throws(()=>preview({reverseEvent:saved.receipt.event}),/changed/)
  const undo=preview({reverseEvent:changed.receipt.event})
  assert.equal(undo.command.change.op,'reverse')
  grant(undo)
  apply(undo)
  const {links,history}=status().relationships
  assert.deepEqual(links.map(x=>x.value.target.feature).sort(),['APP-1','APP-2'])
  assert.equal(history.length,3)
  assert.equal(history.at(-1).reverses,changed.receipt.event)
  assert.equal(history.at(-1).actor,'lead')
  assert.equal(search('APP-1'),1)
  assert.equal(search('APP-3'),0)
  assert.equal(status().intake.features.length,1)
  assert.equal(readFileSync(journal,'utf8').trim().split('\n').length,4)
  assert.equal(existsSync(join(root,'ROADMAP.md')),false)
  const clear=preview({edits:links.map(({value,previousEvent})=>({op:'remove',previous:value,previousEvent}))})
  grant(clear)
  apply(clear)
  assert.equal(search('APP-1'),0)
  assert.equal(search('APP-2'),0)
  assert.equal(status().intake.features[0].code,'APP-1')
})

test('editor lists only scoped filings and unique approved choices, never grants or signer settings',t=>{
  const {root,policy,configure,prepare,submit}=fixture(t)
  submit(prepare())
  const read=()=>openLocalWork(root).editorOptions()
  assert.throws(read,/role required/i)
  policy.participants.lead.roles.push('link')
  policy.grants=[{id:'private-grant'}]
  policy.catalogs={desk:{revision:'stable',features:['APP-1','DUP','DUP'],localFeatures:['APP-1','DRAFT']}}
  policy.targets=[{kind:'depends_on',target:{workspace:'local',project:'desk',work:'W2'}}]
  configure()
  const options=read()
  assert.equal(options.workspace,'local')
  assert.equal(options.project,'desk')
  assert.deepEqual(options.filings.map(f=>f.work),['W1'])
  assert.deepEqual(options.features,['APP-1'])
  assert.equal(options.revision,'stable')
  assert.deepEqual(options.targets,policy.targets)
  assert.doesNotMatch(JSON.stringify(options),/private-grant|PUBLIC KEY/)
})
