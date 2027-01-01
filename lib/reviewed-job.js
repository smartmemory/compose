// A plan link is a projection of a verified executor result. The caller can
// supply only the original request ID. A late result never replaces a hold.
import { lstatSync, realpathSync } from 'node:fs'
import { foldRecords, planFile, readPlanRecords } from './work-plan.js'
import { projectStops } from './replan-holds.js'
import { checkBinding } from './replan-contract.js'
import { same, prefixDigest, ownerAuthority, sameRunningInputs } from './replan-record.js'
import { roadmapScope } from './roadmap-host.js'
import { restoreHold, privateLaunchReceipt } from './roadmap-launch-receipts.js'
import { executionProof } from './launch-executor-proof.js'
import { matchingEvent, reviewedResult, retiredCancellation, originalClaim } from './reviewed-result.js'

export function reviewedJob(root, request) {
  if (restoreHold(root)) throw Error('Start history unavailable')
  const row = privateLaunchReceipt(root,request)
  if (!row?.bound || !row.placement || row.state!=='accepted' || !row.mark ||
      !executionProof(row.binding,row.mark,row.execution)) throw Error('Verified launch required')
  const binding = checkBinding(row.binding)
  const {plan,subject} = binding
  if (!/^reviewed\/[a-f0-9]{64}$/.test(plan.planId) || plan.step!==subject.work ||
      request!==binding.request || row.workspace!==subject.workspace || row.feature!==subject.project+':'+subject.work)
    throw Error('Launch scope changed')
  return {req:startCommand(row),binding,row}
}

function startCommand(row) {
  const {plan,participant,request,admission} = row.binding
  return {plan_id:plan.planId,op:'link_job',step:plan.step,by:participant,reason:'Verified start '+request,
    job:{id:row.job,label:row.job,mark:row.mark,session:row.session,engine:row.placement.engine,
      host:admission.machine,launched_at:row.at}}
}

export function checkReviewedJob(root, records, req, binding) {
  const {subject,plan,planHash,target,revisionEvent} = binding
  const record = records[plan.base_version-1]
  const owner = {workspace:subject.workspace,project:subject.project}
  const authority = roadmapScope(root,owner)
  authority.assertOwned(subject.work)
  if (authority.replan?.start!==true || !record?.review ||
      ownerAuthority(root,owner,authority,record.review.authority)!==record.review.authority ||
      record.review.receipt.event!==revisionEvent || !same(record.review.command.scope.owner,owner) ||
      !same(record.review.command.scope.target,target) || prefixDigest(plan.planId,records.slice(0,plan.base_version))!==planHash)
    throw Error('Original reviewed plan unavailable')
  const after = records.slice(plan.base_version)
  const jobs = after.filter(r=>r.op==='link_job' && r.step===plan.step)
  const {base_version,...command} = req
  if (jobs.some(r=>matchingEvent(r,command))) return 'unchanged'
  if (req.end) {
    // Only linkReviewedStart can supply this host-derived command. Do not
    // attach an old end to a replacement worker or end a different launch.
    const job = jobs.at(-1)
    if (!job?.job || job.reason!=='Verified start '+binding.request ||
        job.job.label!==req.end.label || job.job.mark!==req.end.mark)
      throw Error('Original job unavailable')
    return 'end'
  }
  // An explicitly released, unchanged hold may bracket a lost response.
  // This projects the old worker only. It never restores the old permission.
  const touched = after.filter(r=>!r.review && (r.step===plan.step || r.steps?.includes(plan.step)))
  const revisions = after.filter(r=>r.review)
  const row = revisions.length && privateLaunchReceipt(root,binding.request)
  if (revisions.some(r=>!keptPending(record,r,row)) || touched.length%2 ||
      touched.some((event,i)=>event.op!==(i%2 ? 'release' : 'hold')) ||
      projectStops(root).current(subject).length)
    throw Error('Step changed after dispatch')
  return revisions.length ? 'reconnect' : 'link'
}

// Only a generated wait for this exact request can be completed by a late
// receipt. Never treat a user hold or an approval for changed work as a wait.
function keptPending(previous,current,row) {
  const {binding} = row
  const {subject,request,plan} = binding
  const facts = record => record.review.pins.constraints.after.find(r=>same(r.work,subject))
  const before = facts(previous), now = facts(current)
  const step = current.steps.find(r=>r.step===plan.step)
  return same(current.review.command.scope.owner,previous.review.command.scope.owner) &&
    same(current.review.command.scope.target,binding.target) &&
    current.review.authority===previous.review.authority &&
    step?.state==='HELD Check the previous start' && !step.job && !step.held_from &&
    now?.claims?.length===1 && now.claims[0].request===request &&
    now.claims[0].proof===originalClaim(row,now.claims[0].state) &&
    now.protections.length===1 && now.protections[0]==='pending-result' &&
    sameRunningInputs(before.obligations,now.obligations) && same(before.outputs,now.outputs)
}

// Status is read-only. Never turn a missing or unreadable projection into
// another start. Check the historical event even after a later job ended.
export function linkStatus(root, row, cache = new Map()) {
  if (!row.bound || !row.placement || row.state !== 'accepted') return {}
  const {plan,revisionEvent,planHash} = row.binding
  try {
    const id = plan.planId
    if (!cache.has(id)) {
      const file = planFile(root,id)
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.nlink!==1 || realpathSync(file)!==file) throw Error('Plan unavailable')
      const records = readPlanRecords(root,id)
      foldRecords(records,id)
      cache.set(id,records)
    }
    const records = cache.get(id)
    const base = records[plan.base_version-1]
    const start = startCommand(row)
    const later = records.slice(plan.base_version)
    const index = later.findIndex(event=>event.op==='link_job' && matchingEvent(event,start))
    if (base?.review?.receipt.event!==revisionEvent || index===-1 ||
        prefixDigest(id,records.slice(0,plan.base_version))!==planHash) return {planLinkPending:true}
    const ends = later.slice(index+1).filter(r=>r.op==='link_job' && r.step===plan.step && r.end?.mark===row.mark)
    return {planLinkPending:false,...resultStatus(root,row,ends)}
  } catch {
    return {planLinkPending:true}
  }
}

function resultStatus(root,row,ends) {
  try {
    const result = reviewedResult(root,row)
    if (!result && !ends.length) return {}
    if (!result || ends.length>1 || ends.length && !matchingEvent(ends[0],result.req))
      throw Error('Check the recorded job end')
    const {at,outcome} = result.req.end
    return {jobResult:{at,outcome,recorded:ends.length===1,
      retired:ends.length===1 && retiredCancellation(root,row,result)}}
  } catch {
    return {jobResultUnavailable:true}
  }
}
