// A local executor emits one numbered assignment receipt. Only a terminal
// receipt for this exact approved launch can also end its projected plan job.
// Callers of /recover supply the request ID, never the outcome or its path.
import { fingerprint } from './work-contracts.js'
import { isDeepStrictEqual as same } from 'node:util'
import { latestReceipt } from './work-recovery-receipts.js'
import { workJournal } from './work-journal.js'
import { machineId } from './roadmap-launch-receipts.js'
import { executionProof } from './launch-executor-proof.js'

function assignment(row) {
  const {subject,participant,plan,planHash,attempt} = row.binding
  const original = row.placement.assignment
  if (!original?.request || !original.attempt?.attempt ||
      original.attempt.assignment !== attempt.assignment || original.attempt.revision !== attempt.revision)
    throw Error('Missing original job assignment')
  return {subject,participant,plan,planHash,request:original.request,attempt:original.attempt}
}

// The assignment and execution have distinct request and attempt identities.
// A bare returned receipt proves neither success nor failure. Older receipts
// remain readable by the assignment controller without gaining new authority.
export function reviewedResult(root, row) {
  if (!row?.bound || !row.placement || row.state !== 'accepted') return null
  if (row.executor.root!==root || row.executor.local!==machineId() ||
      row.executor.machine!==row.binding.admission.machine) throw Error('Check the original executor')
  const original = assignment(row)
  const receipt = latestReceipt(root, original)
  if (!receipt || !['returned','cancelled'].includes(receipt.outcome)) return null
  const {state,at,attempt,execution} = receipt.result ?? {}
  const expected = receipt.outcome === 'cancelled' ? ['cancelled'] : ['succeeded','failed']
  if (!expected.includes(state) || receipt.jobMark !== row.mark ||
      !same(receipt.result,{state,at,attempt,execution}) || !same(attempt,row.binding.attempt) ||
      !same(execution,row.execution) || !executionProof(row.binding,row.mark,execution) ||
      typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at ||
      Date.parse(at) < Date.parse(row.at) || Date.parse(at) > Date.now())
    throw Error('Job outcome does not confirm this start')
  const {planId:plan_id,step} = original.plan
  const end = {label:row.job,mark:row.mark,state:state==='succeeded'?'DONE':'FAILED',at,outcome:state}
  const req = {plan_id,op:'link_job',step,by:original.participant,
    reason:'Verified end '+row.request+' '+receipt.proof.sha256,end}
  return {req,proof:receipt.proof,sequence:receipt.sequence}
}

// Retirement is a separate controller decision. It must be the final view
// of this assignment, even when a newer revision has already been offered.
export function retiredCancellation(root,row,verified) {
  if (verified?.req.end.outcome !== 'cancelled') return false
  const original = assignment(row)
  const view = workJournal(root).read().findLast(event=>
    same(event.receipt.subject,original.subject) && same(event.view?.attempt,original.attempt))?.view
  return !!view && view.state==='retired' && view.permission==='execute' &&
    view.executorOutcome==='cancelled' && view.executorSequence===verified.sequence &&
    same(view.executorProof,verified.proof) && view.jobMark===row.mark &&
    Object.keys(original).every(key=>same(view[key],original[key]))
}

export function matchingEvent(event, req) {
  const {version,base_version,ts,summary,effect,...command} = event
  return same(command,req)
}

// Only an exact saved pending input may acquire its response. A later mark,
// answer or observation must not obscure a change to the approved claim.
export function originalClaim(row,state) {
  const {observation,...claim} = row
  if (state === row.state) return fingerprint(claim)
  if (state !== 'pending') return null
  const {answeredAt,job,session,verifiedBrief,mark,execution,reason,code,account,...base} = claim
  return fingerprint({...base,state:'pending'})
}
