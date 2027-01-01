// One service for a target review, the host's decision and historical readback.
// The client can name records. Only the host can supply the reviewer, graph and checked facts.
import { lstatSync, realpathSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { roadmapScope } from './roadmap-host.js'
import { commitmentHold } from './roadmap-dispatch.js'
import { qualified } from './roadmap-execution.js'
import { completed } from './roadmap-reader/plan-projection.js'
import { checkApproval } from './replan-contract.js'
import { journal, locked } from './roadmap-journal.js'
import { readPortfolio } from './roadmap-reader/snapshot.js'
import { independentProgress } from './work-plan-permission.js'
import { restoreHold, withStartLedger } from './roadmap-launch-receipts.js'
import { recordsDataDir, withRecordsReadLock } from './records.js'
import { selectedSource } from './replan-source.js'
import { projectPreview, pendingProjects, reviewedSteps } from './replan-project.js'
import { foldRecords, planFile, plansDir, readPlanRecords, writeReviewedPlan } from './work-plan.js'
import { lastReview, ownerAuthority, reviewedRecord, revisionAt, reviewPlanId, same } from './replan-record.js'

const present = file => lstatSync(file,{throwIfNoEntry:false})
const name = value => typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(value)
const invalid = () => { throw Error('Invalid plan revision request') }

export function planRevisionService(path, mode, input, host) {
  const root = realpathSync(path)
  const ctx = parseRequest(root,mode,input,host)
  if (mode==='preview') {
    const log = journal(root)
    const current = trusted(ctx,log)
    const state = readOwner(root,ctx.owner,ctx.target)
    if (ctx.history) return history(ctx,current,state,log)
    return reconstruct(ctx,current,state,log).preview
  }
  return locked(root,log => {
    const commit = () => writeReviewedPlan(root,ctx.planId,(records,plan) =>
      approve(ctx,{records,plan},log))
    return withStartLedger(root,()=>ctx.values.proposal
      ? withRecordsReadLock(recordsDataDir({root}),commit) : commit())
  })
}

function parseRequest(root,mode,input,host) {
  const {workspace,project,code,values,request,reason,operation} = input
  const history = operation==='plan-history'
  const apply = mode==='apply'
  if ((!apply && mode!=='preview') || (apply && history)) invalid()
  host.fields(input,['workspace','project','code','operation','values',
    ...(history?[]:['request','reason']),...(apply?['scope','digest']:[])])
  host.fields(values,history?['targetProject','version']:['targetProject','proposal','proposalRevision'])
  const owner = {workspace,project}, target={workspace,project:values.targetProject,work:code}
  if (![workspace,project,code,values.targetProject].every(name)) invalid()
  if (history && 'version' in values && (!Number.isSafeInteger(values.version) || values.version<1)) invalid()
  if (!history && (typeof request!=='string' || typeof reason!=='string')) invalid()
  const planId = reviewPlanId(owner,target)
  const details = {operation,request:request?.toLowerCase(),reason}
  if (apply) {
    const command = checkApproval({...details,scope:input.scope,previewDigest:input.digest})
    const scope = command.scope
    if (!same(scope.owner,owner) || !same(scope.target,target) || scope.planId!==planId ||
        scope.proposal!==values.proposal || scope.proposalRevision!==values.proposalRevision) invalid()
    return {root,host,owner,target,values,planId,command}
  }
  return {root,host,owner,target,values,planId,history,details}
}

function trusted(ctx,log) {
  const {host,root,owner} = ctx
  const access = host.scope(root,owner)
  if (ctx.command && access.replan?.approve!==true) throw Error('Plan approval authority required')
  if (log.pending || restoreHold(root)) throw Error('Resolve pending roadmap changes before reviewing a plan')
  const catalog = readPortfolio(root)
  const project = catalog?.portfolio.projects.find(p=>p.id===owner.project)
  const product = project && catalog.portfolio.products.find(p=>p.id===project.product)
  if (!product) throw Error('Plan owner unavailable')
  const dir = join(root,product.root,project.records)
  if (relative(root,dir)!==access.records || realpathSync(dir)!==dir) throw Error('Project binding changed')
  const authority = ownerAuthority(root,owner,access)
  return { catalog, access, authority }
}

function readOwner(root,owner,target) {
  const planId = reviewPlanId(owner,target)
  const file = planFile(root,planId)
  const stat = present(file)
  if (stat && (!stat.size || !stat.isFile() || stat.nlink!==1 || realpathSync(file)!==file))
    throw Error('Plan history unreadable')
  const records = readPlanRecords(root,planId)
  const plan = foldRecords(records,planId)
  if (records.length && !records[0].review) throw Error('Missing plan approval history')
  return {records,plan}
}

function readGroup(ctx,current,state,log) {
  const {root,owner,target,values} = ctx
  const source = selectedSource(root,current.catalog,target,values,log)
  const plans = new Map(source.owners.map(project=>[project.project,project.project===owner.project
    ? state : readOwner(root,project,target)]))
  if (!plans.has(owner.project)) throw Error('This owner has no work in the selected plan')
  for (const row of source.byId.values())
    if (row.project===owner.project) current.access.assertOwned(row.code)
  for (const {workspace,project} of source.owners) {
    const subject = {workspace,project}
    const state = plans.get(project)
    // An inaccessible owner cannot be counted as current. Keep its original receipt intact.
    try {
      const access = project===owner.project ? current.access : ctx.host.scope(root,subject)
      if (access.replan?.approve===true) state.authority = ownerAuthority(root,subject,access,lastReview(state.records)?.review.authority)
    } catch {
      state.authority = null
    }
  }
  return { source, plans }
}

function reconstruct(ctx,current,state,log) {
  const {owner,target,values,details} = ctx
  const {source,plans} = readGroup(ctx,current,state,log)
  const result = projectPreview(owner,target,source,plans,values,current.authority)
  if (details) checkApproval({...details,scope:result.preview.scope,previewDigest:result.preview.digest})
  return {...result,pendingOwners:pendingProjects(source,plans,owner.project)}
}

function history(ctx,current,state,log) {
  const {records} = state
  const version = ctx.values.version
  const found = version ? records.find(row=>row.review && row.version===version) : lastReview(records)
  if (!found) throw Error('That reviewed revision is unavailable')
  const revision = revisionAt(records,found)
  const revisions = records.filter(r=>r.review).map(r=>({version:r.version,at:r.ts,reason:r.reason,actor:r.by}))
  const result = {revision,revisions,preview:found.review.preview}
  // A superseded proposal may no longer be comparable. Keep its original receipt readable.
  try {
    const {source,plans} = readGroup({...ctx,values:revision.scope},current,state,log)
    return {...result,pendingOwners:pendingProjects(source,plans)}
  } catch (error) {
    console.warn('[plan review] WARNING current owner state unknown:',error.message)
    return {...result,pendingOwners:null,notice:'Current owner approvals are unavailable. Showing recorded history.'}
  }
}

function ensureUnused(ctx,log) {
  if (log.events.some(row=>row.request===ctx.command.request)) throw Error('Request conflict')
  const dir = plansDir(ctx.root)
  for (const file of readdirSync(dir)) {
    if (!/^reviewed__[a-f0-9]{64}\.jsonl$/.test(file)) continue
    const id = file.replace('__','/').slice(0,-6)
    if (id===ctx.planId) continue
    if (realpathSync(join(dir,file))!==join(dir,file)) throw Error('Plan binding changed')
    const rows = readPlanRecords(ctx.root,id)
    if (rows.some(r=>r.review?.receipt.request===ctx.command.request)) throw Error('Request conflict')
  }
}

function approve(ctx,state,log) {
  const { command } = ctx
  const current = trusted(ctx,log)
  const {actor} = current.access
  const previous = state.records.find(row=>row.review?.receipt.request===command.request)
  if (previous) {
    const {receipt,authority} = previous.review
    if (actor!==receipt.actor || authority!==ownerAuthority(ctx.root,ctx.owner,current.access,authority) || !same(command,previous.review.command))
      throw Error('Plan request conflict')
    return {result:revisionAt(state.records,previous)}
  }
  ensureUnused(ctx,log)
  if (command.scope.baseVersion!==state.records.length) throw Error('Plan changed. Review the new revision.')
  const result = reconstruct(ctx,current,state,log)
  const {preview,pins,pendingOwners} = result
  if (!same(preview.scope,command.scope) || command.previewDigest!==preview.digest)
    throw Error('Plan preview changed. Review the new comparison.')
  const steps = reviewedSteps(preview,pins,state.plan)
  const record = reviewedRecord({command,preview,pins,steps,pendingOwners,actor,authority:current.authority})
  const verify = () => {
    const checked = reconstruct(ctx,trusted(ctx,log),state,log)
    if (checked.preview.digest!==preview.digest || !same(checked.pendingOwners,pendingOwners))
      throw Error('Plan or owner changed before approval')
  }
  return { record, verify, result:revisionAt([...state.records,record],record) }
}

// Read-only preview and final locked handoff use the same qualified inputs. An
// unrelated branch may be waiting without cancelling an independent permission.
export function reviewedInputs(root, grant, log = journal(root)) {
  const {subject, plan, planHash} = grant
  const {workspace, project, work} = subject, owner = {workspace, project}
  if (work !== plan.step || !/^reviewed\/[a-f0-9]{64}$/.test(plan.planId)) throw Error('Wrong work or plan scope')
  const head = lastReview(readPlanRecords(root,plan.planId))
  if (!head || head.version !== plan.base_version) throw Error('Current reviewed revision required')
  const {target} = head.review.command.scope
  if (plan.planId !== reviewPlanId(owner,target)) throw Error('Wrong plan owner or target')
  const state = readOwner(root,owner,target)
  const accepted = revisionAt(state.records,lastReview(state.records))
  if (accepted.planDigest !== planHash || !independentProgress(root,state.records,accepted.version,work))
    throw Error('Plan revision stale')
  const ctx = {root,owner,target,values:accepted.scope,host:{scope:roadmapScope}}
  const current = trusted(ctx,log)
  if (current.access.replan?.start !== true) throw Error('Project start permission required')
  const {source,plans} = readGroup(ctx,current,state,log)
  const row = source.byId.get(qualified(project,work))
  const hold = commitmentHold(row)
  if (hold) throw Error(hold)
  const reviews = new Map()
  function verified(item, expected) {
    const state = plans.get(item.project)
    const record = state && lastReview(state.records)
    if (!record || !independentProgress(root,state.records,record.version,item.work) || state.authority !== record.review.authority ||
        !same(record.review.preview.filings,source.filings))
      throw Error('Review the current owner and plan first')
    if (!reviews.has(item.project)) {
      const {scope} = record.review.command
      const live = projectPreview(scope.owner,target,source,plans,scope,state.authority)
      reviews.set(item.project,live.preview.items)
    }
    const delta = reviews.get(item.project).find(i=>same(item,i.work))
    if (delta?.decision !== 'keep' || delta.after.state !== expected ||
        delta.protections.some(p=>p!=='completed-evidence')) throw Error('Work changed or held. Review the current plan.')
    return record
  }
  const review = verified(subject,'placed')
  const requires = row.depends_on.map(id=>{
    const dep = source.byId.get(id)
    if (!dep || !completed(dep) || dep.invalidRecord || dep.linkFaults?.length)
      throw Error('The prerequisite has not finished')
    const producer = {workspace,project:dep.project,work:dep.code}
    const record = verified(producer,'complete')
    const original = record.review.pins.constraints.after.find(i=>same(i.work,producer))
    const outputs = source.outputs.filter(o=>same(o.consumer,subject) && same(o.producer,producer))
    return {producer,consumer:subject,revisionEvent:record.review.receipt.event,inputs:original.obligations,outputs}
  })
  return {target,revisionEvent:review.review.receipt.event,requires,forecast:review.review.pins.forecast.after}
}
