// Local host boundary. Workspaces opt in with a private deployment policy.
// No actor, project authority or executable is taken from an adapter payload.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, resolve, isAbsolute, relative, dirname, sep } from 'node:path'
import { createPublicKey, verify } from 'node:crypto'
import { userInfo } from 'node:os'
import { capture } from './roadmap-reader/snapshot.js'
import { deriveId } from './discover-workspaces.js'
import { fingerprint, digest } from './work-contracts.js'
import { createWorkController } from './work-control.js'
import { buildWorkScope, resolveWorkScope } from './work-scope.js'
import { readPlan } from './work-plan.js'
import { planDigest } from './work-execution.js'
import { clientSession } from './work-execution-settings.js'

// Trusted host evidence for an execute offer: exactly one approval in the private
// workspace policy for this work, plan version, step, participant, assignment and
// revision, whose digest matches the plan on disk now. A caller-supplied hash is never read.
// Its optional `inputs` map (step -> evidence) is the only binding for a step input
// that differs from the assignment's approved brief.
export function verifyExecutionApproval(approvals,projectRoot,{context,attempt,change},now=Date.now()) {
  const plan=change.plan
  const actual=plan && readPlan(projectRoot,plan.planId)
  if (!actual || actual.version!==plan.base_version || !actual.ready.includes(plan.step))
    throw Error('Execution approval: plan stale or step ineligible')
  const found=(Array.isArray(approvals)?approvals:[]).filter(a=>a.work===context.subject.work &&
    a.planId===plan.planId && a.step===plan.step && a.base_version===plan.base_version &&
    a.participant===change.participant && a.assignment===attempt.assignment && a.revision===attempt.revision)
  if (found.length!==1) throw Error(found.length?'Execution approval is ambiguous':'Execution approval missing')
  if (found[0].planDigest!==planDigest(projectRoot,plan.planId)) throw Error('Execution approval does not match the plan')
  if (!(Date.parse(found[0].expires)>now)) throw Error('Execution approval expired')
  return {planHash:found[0].planDigest,inputs:found[0].inputs ?? {}}
}

// Execution authority comes only from the private host policy and an authenticated
// session: the OS account maps to a participant, the participant holds an execution
// authority entry on its current route revision, and the named session belongs to that
// participant and project and has not expired. A role in a payload, a lane or a path
// confers nothing. The project registry is re-read, so a moved or unregistered root refuses.
export function executionIdentity(cfg,{root,project,account,session,projectRoot},now) {
  if (!account) throw Error('No execution authority: no authenticated account')
  const authority=cfg.execution?.authority ?? {}
  const entry=Object.hasOwn(authority,account) && authority[account]
  const route=Object.hasOwn(cfg.participants??{},account) && cfg.participants[account]
  if (!entry || !route || !Array.isArray(entry.roles)) throw Error('No execution authority for this account')
  if (entry.routeRevision!==route.routeRevision) throw Error('Unrecognized execution route')
  const found=(cfg.execution?.sessions ?? []).filter(s=>s.id===session)
  if (!session || found.length!==1 || found[0].participant!==account || found[0].project!==project)
    throw Error('No authenticated execution session')
  if (!(Date.parse(found[0].expires)>Date.parse(now ?? new Date().toISOString()))) throw Error('Execution session expired')
  const owners=buildWorkScope(root).entries.filter(e=>e.project===project && e.module===null)
  if (realpathSync(root)!==root || owners.length!==1 || owners[0].conflict || owners[0].root!==projectRoot)
    throw Error('Unregistered or moved project root')
  return {participant:account,project,session,routeRevision:route.routeRevision,roles:[...entry.roles],
    lanes:Array.isArray(entry.lanes)?[...entry.lanes]:null,
    ...(found[0].job?{job:found[0].job}:{}),...(found[0].model?{model:found[0].model}:{})}
}

export function openLocalWork(root,{system=false,session=null}={}) {
  root=realpathSync(root)
  const file=join(root,'.compose','data','work-control','policy.json')
  let config
  try { config=JSON.parse(readFileSync(file,'utf8')) }
  catch (err) { if (err.code==='ENOENT') return null; throw err }
  const {workspace,project,participants,controller,policyRevision,maxMinutes,recheckMs}=config
  if (deriveId({root}).id!==workspace) throw Error('Work policy does not match workspace')
  const registry=buildWorkScope(root)
  const owners=registry.entries.filter(e=>e.project===project && e.module===null)
  if (owners.length!==1 || owners[0].conflict) throw Error('Unregistered or ambiguous work project')
  if (!participants || !controller || !policyRevision || !(Number.isFinite(maxMinutes)&&maxMinutes>0))
    throw Error('Incomplete work policy')
  // An explicit, root-bound host mapping preserves old work subjects and journal keys.
  const roadmapProject=config.roadmapProject ?? project
  if (roadmapProject!==project) {
    const manifest=JSON.parse(readFileSync(join(root,'.compose','roadmap-portfolio.json'),'utf8'))
    const enrolled=manifest.enrollment
    if (owners[0].root!==root || enrolled?.workspace!==workspace || enrolled.project!==roadmapProject ||
        manifest.products?.length!==1 || manifest.products[0].root!=='.' ||
        manifest.products[0].projects?.length!==1 || manifest.products[0].projects[0].id!==roadmapProject)
      throw Error('Work policy does not match the enrolled project')
  }
  const username=userInfo().username
  const account=Object.hasOwn(config.accounts??{},username) && config.accounts[username]
  const actor=system ? controller : account
  // The binding is fixed when the handle opens. reload() re-reads the policy file inside
  // the journal lock, so approvals, grants, routes and revisions are never older than the
  // write they authorize. A missing, unreadable or rebound file refuses; nothing is written.
  const binding={workspace,project,controller,roadmapProject,sourceRoot:config.sourceRoot??root,account:system?null:account}
  const policy={...policyFrom(config),reload:()=>policyFrom(reread())}
  function reread() {
    let fresh
    try { fresh=JSON.parse(readFileSync(file,'utf8')) }
    catch (err) { throw Error(err.code==='ENOENT'?'Work policy missing':'Unreadable work policy') }
    if (!fresh || typeof fresh!=='object') throw Error('Unreadable work policy')
    const now={workspace:fresh.workspace,project:fresh.project,controller:fresh.controller,
      roadmapProject:fresh.roadmapProject??fresh.project,sourceRoot:fresh.sourceRoot??root,
      account:system?null:(Object.hasOwn(fresh.accounts??{},username) && fresh.accounts[username])}
    if (fingerprint(now)!==fingerprint(binding)) throw Error('Changed host binding')
    if (!fresh.participants || typeof fresh.participants!=='object' || !fresh.policyRevision ||
        !(Number.isFinite(fresh.maxMinutes)&&fresh.maxMinutes>0)) throw Error('Incomplete work policy')
    return fresh
  }
  function policyFrom(cfg) {
    return {workspace,project,participants:cfg.participants,controller,policyRevision:cfg.policyRevision,
      maxMinutes:cfg.maxMinutes,recheckMs:cfg.recheckMs,
      scopeFor,evidence,readSource,projectRoot:owners[0].root, mappings:cfg.mappings,scope:registry,
      sourceRoot:binding.sourceRoot,
      execution:cfg.execution,
      approveExecution:request=>verifyExecutionApproval(cfg.executionApprovals,owners[0].root,request),
      executionIdentity:now=>executionIdentity(cfg,{root,project,account:system?null:account,
        // An adapter holds no session. The host names the one this account's clients use.
        session:session??(system?null:clientSession(cfg.execution,account)),
        projectRoot:owners[0].root},now),
      readEvidence:source=>readFileSync(locate(evidence(source.locator).locator)),
      canonicalFeature(ref) {
        if (!existsSync(join(root,'.compose','roadmap-portfolio.json'))) return null
        if (ref.module!=null) return []
        const {data}=capture(root)
        const row=data.features.find(item=>item.project===roadmapProject && item.code===ref.code)
        return row?[{code:row.code,module:null,sha256:row.files['feature.json']}]:[]
      },
      readCatalog(name) {
        if (!Object.hasOwn(cfg.catalogs??{},name)) throw Error('No authorized catalog')
        if (!existsSync(join(root,'.compose','roadmap-portfolio.json'))) return cfg.catalogs[name]
        // A policy authorizes the project. Its feature IDs and current revision
        // must come from the enrolled plan, including after a preview.
        const {data}=capture(root)
        const id=name===project ? roadmapProject : name
        if (!data.portfolio?.projects.some(p=>p.id===id)) throw Error('Missing roadmap project')
        const features=data.features.filter(row=>row.project===id).map(row=>row.code)
        return {revision:data.revision,features,localRevision:data.revision,localFeatures:features}
      },
      allowTarget(edge) {
        return cfg.targets?.some(allowed=>fingerprint(allowed)===fingerprint(edge))===true
      },
      authorizeRelationship({context,change}) {
        const grant=cfg.grants?.find(g=>g.id===change.authorization)
        return Boolean(grant && grant.actor===context.actor && grant.operation===change.op &&
          grant.previewDigest===change.previewDigest && Date.parse(grant.expires)>Date.now())
      },
    }
  }
  const work=createWorkController({root,policy,actor})
  const mayWake=()=>actor===controller || participants[actor]?.roles.includes('request')
  const canEdit=()=>Boolean(account && participants[account]?.roles.includes('link'))
  const mayRequest = ()=>['request','verify'].every(role=>account && participants[account]?.roles.includes(role))
  return Object.assign(work,{workspace,project,roadmapProject,mayRequest,canFile:()=>Boolean(account && participants[account]?.roles.includes('file')),canEdit,projectRoot:policy.projectRoot,editorOptions,mayWake,scopeFor,evidence,routeFor,relay,reviewRoutes,currentReviewRoute,evidenceForDelivery})

  // Never serialize the policy, actor configuration, or approval records to the browser.
  function editorOptions() {
    if (!canEdit()) throw Error('Relationship role required')
    const catalog=Object.hasOwn(config.catalogs??{},project) ? policy.readCatalog(project) : null
    const counts=new Map()
    for (const code of catalog?.features??[]) counts.set(code,(counts.get(code)??0)+1)
    const features=[...counts.keys()].filter(code=>counts.get(code)===1).sort()
    const targets=(config.targets??[]).filter(edge=>!edge.target?.workspace || edge.target.workspace===workspace)
    return {workspace,project,features,revision:catalog?.revision,targets,filings:work.filings()}
  }

  function reviewRoutes() {
    if (!system) throw Error('Controller required for mailbox checks')
    const routes=Object.entries(participants).filter(([,v])=>v.roles.includes('review') && v.reviewMailbox)
      .map(([name,v])=>[name,v.reviewMailbox])
    return routes
  }

  function currentReviewRoute(view) {
    const live=reread()
    return live.participants[view.participant]?.routeRevision===view.routeRevision && live.policyRevision===view.policyRevision
  }

  function evidenceForDelivery(view) {
    if (!system || !currentReviewRoute(view)) throw Error('Stale review route')
    reviewerKey(view.participant)
    readSource(view.input,{subject:view.subject})
  }

  function reviewerKey(participant) {
    const current=reread().participants
    const pem=Object.hasOwn(current,participant) && current[participant].reviewPublicKey
    if (typeof pem==='string' && pem.startsWith('-----BEGIN PUBLIC KEY-----')) {
      const key=createPublicKey(pem)
      if (key.asymmetricKeyType==='ed25519') return key
    }
    throw Error('Missing authenticated reviewer route')
  }

  // The host writes the journal. Reviewers sign one exact operation and never need file access.
  function relay(command,signature) {
    const reviewer=command.context.actor
    if (system) {
      if (!reread().participants[reviewer]?.roles.includes('review')) throw Error('Review role required')
    } else routeFor(reviewer)
    if (!['accept','progress','block','submit'].includes(command.change.op) ||
        typeof signature!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature) ||
        !verify(null,Buffer.from('compose-review-v1:'+fingerprint(command)),reviewerKey(reviewer),Buffer.from(signature,'base64')))
      throw Error('Unauthorized reviewer signature')
    return createWorkController({root,policy:{...policy,relayed:true},actor:reviewer}).execute(command)
  }

  function routeFor(participant) {
    const roles=participants[actor]?.roles??[]
    if (!roles.includes('request') || !roles.includes('verify') || participant===actor ||
        !Object.hasOwn(participants,participant) || !participants[participant].roles.includes('review'))
      throw Error('Unauthorized participant')
    reviewerKey(participant)
    return {workspace,project,policyRevision,maxMinutes,routeRevision:participants[participant].routeRevision}
  }

  function locate(name) {
    if (typeof name!=='string'||!name.trim()||isAbsolute(name)||name.split(sep).includes('..')) throw Error('Expected a project-relative locator')
    const file=resolve(policy.projectRoot,name)
    if (realpathSync.native(file)!==file || relative(policy.projectRoot,file).split(sep)[0]==='.compose') throw Error('Invalid evidence scope')
    return file
  }

  function scopeFor(name,isFolder=false) {
    const file=locate(name)
    const folder=isFolder?file:dirname(file)
    const owner=resolveWorkScope(registry,{folder,project})
    if (owner.status!=='resolved') throw Error('Folder outside work scope')
    return owner
  }

  function evidence(locator) {
    scopeFor(locator)
    const file=locate(locator)
    const meta=statSync(file)
    if (!meta.isFile() || meta.size>16777216) throw Error('Invalid evidence file')
    return {locator,sha256:digest(readFileSync(file))}
  }

  function readSource(source,context) {
    if (evidence(source.locator).sha256!==source.sha256) throw Error('Evidence digest mismatch')
    if (!context.relationship) return source
    const data=JSON.parse(readFileSync(locate(source.locator),'utf8'))
    const identity=data.subject??data
    if (!['workspace','project','work'].every(k=>identity[k]===context.subject[k]) ||
        (identity.lane && !identity.attempt)) throw Error('Source identity mismatch')
    return {...source,identity:{...context.subject,...(identity.lane?{lane:identity.lane,attempt:identity.attempt}:{})}}
  }
}
