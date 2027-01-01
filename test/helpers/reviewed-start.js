// Real local owner approval, work journal, Stratum evaluation and process adapter.
// Each project is disposable and lives entirely beneath the isolated test directory.
import assert from 'node:assert/strict'
import { writeFileSync, mkdirSync, copyFileSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { soon, workspace } from './work-execution-fixture.js'
import { prepare, host } from './launch-executor.js'
import { roadmapService } from '../../lib/roadmap-service.js'
import { fingerprint } from '../../lib/work-contracts.js'

export async function reviewedProject(t, {prerequisite=false,parallel=false,workflowRevision='guide-r1'}={}) {
  const w = workspace(t,{launcher:true})
  const { root, name: workspaceId, config: { app } } = w
  const previous = process.env.COMPOSE_ROADMAP_POLICY
  t.after(() => {
    if (previous === undefined) delete process.env.COMPOSE_ROADMAP_POLICY
    else process.env.COMPOSE_ROADMAP_POLICY = previous
  })
  const put = (file, value) => {
    const path = join(root,file)
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path,typeof value==='string'?value:JSON.stringify(value),{mode:0o600})
  }
  const read = file => JSON.parse(readFileSync(join(root,file),'utf8'))
  const authority={workspace:workspaceId,root,actor:'reviewer',projects:{app:{records:'docs/features',replan:{approve:true,start:true}}}}
  process.env.COMPOSE_ROADMAP_POLICY=JSON.stringify(authority)
  put('.compose/roadmap-portfolio.json',{version:1,products:[{id:'app',root:'.'}]})
  const feature = (code, data={}) => put('docs/features/'+code+'/feature.json',{
    code,level:'feature',description:code,status:'PLANNED',commitment:'active',links:[],...data})
  const work='GUIDE-1', subject=w.subject(work)
  if(prerequisite) feature('BASE-1',{status:'COMPLETE'})
  feature(work,prerequisite?{links:[{kind:'depends_on',to_code:'BASE-1'}]}:{})
  feature('SIDE-1',{status:parallel?'PLANNED':'PARKED'})
  feature('SHIP-1',{links:[work,'SIDE-1'].map(to_code=>({kind:'depends_on',to_code}))})
  const review = () => {
    const command={operation:'approve-revision',workspace:workspaceId,project:'app',code:'SHIP-1',
      request:randomUUID(),reason:'Write the guide while the side task is held',values:{targetProject:'app'}}
    const {digest,scope}=roadmapService(root,'preview',command)
    return roadmapService(root,'apply',{...command,scope,digest})
  }
  const revision = review()
  const cfg=host(root).cfg
  for (const dir of [cfg.scriptsDir,cfg.unitsDir,cfg.queuesDir]) mkdirSync(dir,{recursive:true})
  for (const name of ['detach_job.py','wave_plan.py'])
    copyFileSync(new URL('../fixtures/launch-executor.py',import.meta.url),join(cfg.scriptsDir,name))
  const {entry, summary}=prepare(root,false,undefined,'unit-guide','fix-round')
  const brief = w.source('brief.md',readFileSync(join(cfg.unitsDir,entry.id,'brief.md'),'utf8'))
  const plan={planId:revision.scope.planId,step:work,base_version:revision.version}
  const step='build', lane=entry.lane, workflow='local-guide'
  const attempt = {assignment:'compose-guide',revision:1,attempt:'guide-offer'}
  const execution=app.execution
  const evaluator=createRequire(import.meta.url).resolve('@smartmemory/stratum/dist/policy/execution.js')
  const {bundleIdForRules}=await import(pathToFileURL(join(evaluator,'../bundle.js')).href)
  const bundle = {bundle_id:bundleIdForRules([]),workspace_id:workspaceId,compiled_at:new Date().toISOString(),selector:{status:['active']},rules:[]}
  const policy = {workflow,workflowRevision,workspace:workspaceId,bundleId:bundle.bundle_id,
    rules:[{class:'ordinary',step,exceptions:[],retryable:[],retryLimit:0,sticky:[],
      reviewPolicy:{timing:'none',blockingSeverities:[],leadAcceptsUpTo:'LOW',reviewerConstraints:[]}}]}
  Object.assign(execution,{enabled:true,writes:true,mode:'authoritative_test',workflow,lanes:[lane],steps:[step],
    clientSessions:{worker:'s-worker'},
    policy:{enabled:true, workflowRevision, source:w.source('policy.json',JSON.stringify(policy)),
      bundle:w.source('bundle.json',JSON.stringify(bundle))}})
  execution.authority.worker.roles=['dispatch']
  app.executionApprovals.push({work,...plan,participant:'worker',assignment:attempt.assignment,revision:attempt.revision,
    planDigest:revision.planDigest,expires:soon(5)})
  const send=(actor,change)=>w.as(actor).execute({context:w.context(work,actor,w.version(work),randomUUID()),attempt,change})
  send('lead',{op:'offer',participant:'worker',routeRevision:'w',workflowRevision,input:brief,plan,permission:'execute',
    deliverable:'Write the guide',criteria:['Check examples'],returnTo:'lead',acceptBy:soon(10),policyRevision:'1'})
  send('worker',{op:'accept',firstStep:'Review examples',firstEvidenceBy:soon(20)})
  const origin = w.as('worker').submitExecution({context:w.context(work,'worker',w.version(work),randomUUID()),
    change:{op:'execution',assignment:attempt.assignment,revision:1,step,
      action:{op:'request_execution',class:'ordinary',lane,input:brief}}})
  const decide=()=>w.system().evaluateExecution({work,attempt:origin.issuedAttempt.attempt})
  const decision=await decide()
  assert.equal(decision.entry.verdict,'allow',JSON.stringify(decision.entry))
  const asWorker=()=>w.as('worker')
  asWorker()
  Object.assign(summary,{workspace:workspaceId,feature:'app:'+work,revision:revision.scope.sourceRevision})
  const starts=()=>existsSync(join(root,'starts'))?readFileSync(join(root,'starts'),'utf8').trim().split('\n'):[]
  return {w,root,cfg,put,read,feature,authority,subject,work,origin,decision,app,review,asWorker,decide,
    revision,entry,summary,starts,brief,plan,workflowRevision,proof:fingerprint({subject,plan})}
}

export function reservation(p) {
  const {machine, account}=host(p.root)
  const who={machine,account,providerAccount:'local-provider',requested:1}
  const seat={...who,subject:p.subject,attempt:p.origin.issuedAttempt,unit:p.entry.id,model:p.entry.model,
    worker:'worker',lane:p.entry.lane,state:'reserved',online:true,reservation:randomUUID(),used:1,slots:2,
    evaluatedAt:soon(-1),nextEvaluationAt:soon(1),expiresAt:soon(2),
    quota:{remaining:40,manualReserve:25,nextCharge:6}}
  return {seat,who}
}

export function localHost(p,mode='normal') {
  const {who,seat}=reservation(p)
  const file='reservation.json'
  p.put(file,seat)
  return {...host(p.root,mode),...who,seatFile:join(p.root,file),
    canRead:({root,subject})=>root===p.root && subject.workspace===p.w.name && subject.project==='app'}
}
