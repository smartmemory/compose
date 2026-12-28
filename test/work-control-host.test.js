// Local CLI and HTTP share an isolated, explicit workspace. No external providers.
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { userInfo, tmpdir } from 'node:os'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import express from 'express'
import { digest, fingerprint } from '../lib/work-contracts.js'
import { attachWorkControlRoutes } from '../server/work-control-routes.js'

function makeWorkspace(t) {
  const root=mkdtempSync(join(tmpdir(),'compose-host-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const dir=join(root,'.compose/data/work-control')
  const workspace=root.split('/').at(-1)
  const policy={workspace,project:'app',controller:'compose',policyRevision:'1',maxMinutes:30,
    accounts:{[userInfo().username]:'lead'},participants:{
      lead:{roles:['request','verify','link'],routeRevision:'lead'},
      reader: { reviewPublicKey: generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}), roles: ['review'],routeRevision:'a'}}}
  function enable() {
    mkdirSync(dir,{recursive:true})
    writeFileSync(join(root,'.compose/compose.json'),JSON.stringify({project:{name:'app',lanes:[],modules:[]}}))
    writeFileSync(join(dir,'policy.json'),JSON.stringify(policy))
  }
  const cli=(action,body)=>spawnSync(process.execPath,['bin/compose.js','work-control',action,'--root',root],
    {encoding:'utf8',env:{PATH:process.env.PATH,HOME:root},input:JSON.stringify(body)})
  return {root,dir,workspace,enable,policy,cli}
}

test('CLI offer is readable by local Monitor, actor substitution and remote access are refused',async t=>{
  const {root,dir,workspace,enable,policy,cli}=makeWorkspace(t)
  const app=express()
  const close=attachWorkControlRoutes(app,{root,intervalMs:0})
  const server=app.listen(0,'127.0.0.1')
  t.after(()=>{close();server.close()})
  await once(server,'listening')
  const read=()=>fetch('http://127.0.0.1:'+server.address().port+'/api/work-control')
  const off=await read()
  assert.deepEqual([off.status,await off.json()],[200,{configured:false,reason:'Work control is off in this project.'}])
  assert.equal(existsSync(dir),false)
  enable()
  const input={locator:'brief',sha256:digest('Review example')}
  writeFileSync(join(root,'brief'),'Review example')
  const subject={workspace,project:'app',work:'check'}
  const context={actor:'lead',request:'R',idempotencyKey:'one',baseVersion:0,subject}
  const attempt={assignment:'A',revision:1,attempt:'T'}
  const change={op:'offer',participant:'reader',routeRevision:'a',workflowRevision:'w',
    input,plan:null,permission:'review',deliverable:'Review example',criteria:['verify proof'],
    returnTo:'lead',acceptBy:new Date(Date.now()+60000).toISOString(),policyRevision:'1'}
  assert.equal(cli('apply',{context,attempt,change}).status,1)
  const prepared=cli('prepare',{work:subject.work,description:change.deliverable,participant:change.participant,
    criteria:change.criteria,input:input.locator})
  assert.equal(prepared.status,0,prepared.stderr)
  const {command,previewDigest}=JSON.parse(prepared.stdout)
  const result=cli('submit',{command,previewDigest})
  assert.equal(result.status,0,result.stderr)
  assert.equal(JSON.parse(result.stdout).view.state,'offered')
  const response=await read()
  assert.equal(response.status,200)
  assert.equal(response.headers.get('cache-control'),'no-store')
  const {items}=await response.json()
  assert.deepEqual(items[0].subject,subject)
  assert.equal(items[0].history[0].op,'offer')
  assert.equal(items[0].input,undefined)
  assert.equal(cli('apply',{context:{...context,actor:'reader'},attempt,change}).status,1)
  policy.workspace='other'
  enable()
  assert.equal((await read()).status,503)
  const remote=express()
  attachWorkControlRoutes(remote,{root,remote:true})
  const other=remote.listen(0,'127.0.0.1')
  t.after(()=>other.close())
  await once(other,'listening')
  const far=await fetch('http://127.0.0.1:'+other.address().port+'/api/work-control')
  assert.deepEqual([far.status,(await far.json()).configured],[200,false])
})

test('scope mappings bind exact observations, never a lane or changed source',t=>{
  const {workspace,root,dir,policy,enable,cli}=makeWorkspace(t)
  const source={locator:'row',sha256:digest('work')}
  writeFileSync(join(root,'row'),'work')
  const row={workspace,project:null,lane:'shared',unit:'F',attempt:'a',jobMark:'m',field:'contributes',value:'F',
    basis:'declared',source,unresolvedReason:'project: missing'}
  policy.catalogs={app:{revision:'x',features:['F'],localRevision:'x',localFeatures:['F']}}
  policy.mappings={[fingerprint(row)]:{project:'app',reason:'verified',jobMark:'m'}}
  enable()
  const review=()=>JSON.parse(cli('observe',{observations:[row]}).stdout)
  const known=review()
  assert.equal(known.declared.length,1)
  assert.equal(known.originals[0].project,null)
  writeFileSync(join(root,'row'),'changed')
  assert.equal(review().unresolved.length,1)
  assert.equal(existsSync(join(dir,'events.jsonl')),false)
})

test('folder proposals require matching launch provenance and exclude shared storage',async t=>{
  const { root,workspace,policy,enable }=makeWorkspace(t)
  const { adoptObservations }=await import('../lib/work-adoption.js')
  const { buildWorkScope }=await import('../lib/work-scope.js')
  enable()
  const ops=join(root,'shared')
  const repo=join(root,'app')
  mkdirSync(repo)
  const jobs=join(ops,'units','F')
  mkdirSync(jobs,{recursive:true})
  const mark='r:1'
  const job=JSON.stringify({cwd:repo,label:'r',mark})
  writeFileSync(join(jobs,'r.job.json'),job)
  const source={locator:'units/F/r.job.json#/feature',sha256:digest(job)}
  const row={workspace,project:null,lane:'worker',unit:'F',attempt:'r',jobMark:mark,field:'contributes',value:'F',
    basis:'declared',source,unresolvedReason:'project: missing'}
  const suggest=()=>adoptObservations({observations:[row]},{...policy,scope:buildWorkScope(root),sourceRoot:ops})
  const report=suggest()
  assert.equal(report.proposals[0].project,'app')
  assert.equal(row.project,null)
  row.jobMark='other'
  assert.equal(suggest().proposals.length,0)
  row.jobMark=mark
  const shared=JSON.stringify({cwd:ops,label:'r',mark})
  writeFileSync(join(jobs,'r.job.json'),shared)
  assert.equal(suggest().proposals.length,0)
  row.source.sha256=digest(shared)
  assert.equal(suggest().proposals.length,0)
})

test('service preserves text in an incomplete draft, validates folder, then returns one receipt across transports',async t=>{
  const {workService}=await import('../lib/work-service.js')
  const {root,dir,enable,cli}=makeWorkspace(t)
  enable()
  writeFileSync(join(root,'brief'),'scope')
  const draft={work:'W',folder:'.',description:'Check the release notes'}
  const incomplete=workService(root,'prepare',draft)
  assert.equal(incomplete.command,null)
  assert.ok(incomplete.missing.includes('input'))
  assert.equal(existsSync(join(dir,'events.jsonl')),false)
  Object.assign(draft,{participant:'reader',criteria:['cite lines'],input:'brief'})
  assert.throws(()=>workService(root,'prepare',{...draft,folder:'../'}))
  const {command,previewDigest}=workService(root,'prepare',draft)
  assert.throws(()=>workService(root,'submit',{command:{...command,change:{...command.change,participant:'lead'}},previewDigest}))
  const {receipt}=workService(root,'submit',{command,previewDigest})
  assert.deepEqual(workService(root,'submit',{command,previewDigest}).receipt,receipt)
  const result=cli('status',{work:'W',idempotencyKey:command.context.idempotencyKey})
  assert.equal(result.status,0,result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).receipt,receipt)
})

test('host refuses relationship evidence identifying another subject or outside the project',async t=>{
  const {root,workspace,enable}=makeWorkspace(t)
  const {openLocalWork}=await import('../lib/work-control-host.js')
  enable()
  const data=JSON.stringify({project:'unrelated',work:'else'})
  writeFileSync(join(root,'foreign.json'),data)
  const context={actor:'lead',request:'R',idempotencyKey:'one',baseVersion:0,subject:{workspace,project:'app',work:'W'}}
  const change={op:'preview',proposal:{source:{locator:'foreign.json',sha256:digest(data)},reason:'check',
    edits:[{op:'add',value:{kind:'standalone',reason:'independent'}}]}}
  assert.throws(()=>openLocalWork(root).execute({context,change}),/identity|scope/i)
})

test('HTTP writes require local guard and same reviewed payload as CLI, one receipt',async t=>{
  const {root,enable,cli,workspace}=makeWorkspace(t)
  enable()
  const prior=process.env.COMPOSE_API_TOKEN
  const token=crypto.randomUUID()
  process.env.COMPOSE_API_TOKEN=token
  t.after(()=>{ if (prior===undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN=prior })
  writeFileSync(join(root,'brief'),'scope')
  const app=express()
  app.use(express.json())
  const stop=attachWorkControlRoutes(app,{root,intervalMs:0})
  const server=app.listen(0,'127.0.0.1')
  t.after(()=>{stop();server.close()})
  await once(server,'listening')
  const send=(name,data,auth=token)=>fetch('http://127.0.0.1:'+server.address().port+'/api/work-control/'+name,
    {method:'POST',headers:{'content-type':'application/json','x-compose-token':auth},body:JSON.stringify(data)})
  const draft={work:'W',description:'Review the brief',participant:'reader',input:'brief',criteria:['verify sources']}
  assert.equal((await send('editor',{workspace},'')).status,401)
  assert.equal((await send('editor',{workspace:'elsewhere'})).status,409)
  assert.equal((await (await send('editor',{workspace})).json()).workspace,workspace)
  assert.equal((await send('prepare',draft,'')).status,401)
  const first=await send('prepare',draft)
  assert.equal(first.status,200)
  const {command,previewDigest}=await first.json()
  assert.equal((await send('submit',{command,previewDigest:'changed'})).status,409)
  const submitted=await send('submit',{command,previewDigest})
  assert.equal(submitted.status,200)
  const {receipt}=await submitted.json()
  assert.deepEqual((await (await send('status',{work:'W'})).json()).receipt,receipt)
  assert.deepEqual(JSON.parse(cli('submit',{command,previewDigest}).stdout).receipt,receipt)
})

test('one journal owner can relay signed reviewer commands with fixed policy, never impersonate a reviewer',async t=>{
  const {root,policy,enable,cli}=makeWorkspace(t)
  const {workService}=await import('../lib/work-service.js')
  const {generateKeyPairSync,sign}=await import('node:crypto')
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const draft={work:'W',description:'Check brief',participant:'reader',criteria:['cite lines'],input:'brief'}
  for (const file of ['brief','report','audit']) writeFileSync(join(root,file),file)
  delete policy.participants.reader.reviewPublicKey
  enable()
  assert.throws(()=>workService(root,'prepare',draft),/route/i)
  policy.participants.reader.reviewPublicKey=publicKey.export({type:'spki',format:'pem'})
  enable()
  const {command,previewDigest}=workService(root,'prepare',draft)
  const {context,attempt}=command
  workService(root,'submit',{command,previewDigest})
  const due=new Date(Date.now()+60000).toISOString()
  const proof=locator=>({locator,sha256:digest(locator)})
  const signed=(change,baseVersion)=>{
    const command={context:{...context,actor:'reader',baseVersion,idempotencyKey:change.op},attempt,change}
    const signature=sign(null,Buffer.from('compose-review-v1:'+fingerprint(command)),privateKey).toString('base64')
    return {command,signature}
  }
  const accepted=signed({op:'accept',firstStep:'Read',firstEvidenceBy:due},1)
  assert.throws(()=>workService(root,'submit',{command:accepted.command}))
  const altered=structuredClone(accepted)
  altered.command.change.firstStep='Altered'
  assert.throws(()=>workService(root,'submit',altered),/signature/i)
  const sent=cli('submit',accepted)
  assert.equal(sent.status,0,sent.stderr)
  assert.equal(JSON.parse(sent.stdout).view.state,'accepted')
  const result=proof('report')
  const submitted=signed({op:'submit',result,checkAt:due},2)
  assert.equal(workService(root,'submit',submitted).view.state,'submitted')
  const verify={op:'verify',result,verification:proof('audit'),reason:'checked lines',decision:'accept'}
  assert.throws(()=>workService(root,'submit',signed(verify,3)))
  const approved=cli('apply',{context:{...context,baseVersion:3,idempotencyKey:'check'},attempt,change:verify})
  assert.equal(approved.status,0,approved.stderr)
  assert.equal(JSON.parse(approved.stdout).view.state,'verified')
})

test('enrolled portfolio supplies authorized link choices and a fresh revision after an edit',async t=>{
  const {root,enable,policy}=makeWorkspace(t)
  policy.catalogs={app:{features:['OBSOLETE-1'],revision:'old'}}
  enable()
  const {openLocalWork}=await import('../lib/work-control-host.js')
  const work=openLocalWork(root)
  const dir=join(root,'docs/features/NEW-1')
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(root,'.compose/roadmap-portfolio.json'),JSON.stringify({version:1,products:[{id:'app',root:'.'}]}))
  const write=description=>writeFileSync(join(dir,'feature.json'),JSON.stringify({code:'NEW-1',status:'PLANNED',level:'feature',description,links:[]}))
  write('First')
  const first=work.editorOptions()
  assert.deepEqual(first.features,['NEW-1'])
  write('Second')
  assert.notEqual(work.editorOptions().revision,first.revision)
})
