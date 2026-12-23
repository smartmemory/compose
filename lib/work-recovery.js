// COMP-WORK-RECOVERY-1. No launch, retry, delivery or plan writes here.
// Every decision is rechecked inside the controller's versioned journal lock.
import { isDeepStrictEqual as same } from 'node:util'
import { fingerprint } from './work-contracts.js'
import { readPlan } from './work-plan.js'
import { latestReceipt } from './work-recovery-receipts.js'
export { executorEvidence, executorReceiptDir } from './work-recovery-receipts.js'

export function inspectionEvidence({ subject, request, attempt, version, state, checkAt, jobMark }) {
  const sha256 = fingerprint({ subject, request, attempt, version, state, checkAt, jobMark })
  return { locator: 'work-journal:' + version, sha256 }
}

// Reclaim due checks independently. Identical concurrent observations replay the same receipt.
export async function recoverDue(controller, { now = new Date().toISOString(), actor = controller.actor } = {}) {
  if (!Number.isFinite(Date.parse(now))) throw Error('Invalid wake time')
  const results = [], errors = []
  for (const view of controller.list()) {
    if (!view.checkAt || Date.parse(view.checkAt) > Date.parse(now)) continue
    // An assignment with execution requests is watched by work-execution-recovery.js. It has
    // no launch mark by design, so this check would call it uncertain.
    if (controller.executionBound?.(view)) continue
    try {
      const { subject, request, attempt, version: baseVersion } = view
      const change = dueChange(controller.root, view)
      const idempotencyKey = 'wake:' + fingerprint({ subject, request, attempt, baseVersion, change })
      const context = { subject, request, actor, baseVersion, idempotencyKey }
      results.push(controller.execute({ context, attempt, change }))
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length) throw Object.assign(new AggregateError(errors, 'Work checks failed: ' +
    errors.map(e => e.message).join(', ')), { results })
  return results
}

export function decideRecovery({ change }, view, policy) {
  if (change.op==='retire' && view.permission==='review') {
    const actor=policy.actor
    if (!['offered','accepted','active','held','submitted'].includes(view.state) ||
        actor!==view.returnTo || actor===view.participant || !policy.participants?.[actor]?.roles.includes('verify'))
      throw Error('Only the designated verifier can retire an open review')
    if ([view.input,view.result,...view.findings].some(item=>item?.sha256===change.proof.sha256))
      throw Error('Independent disposition evidence required')
    policy.readSource(change.proof,{subject:view.subject})
    return {...view,state:'retired',responsible:actor,reason:change.reason,
      nextAction:'Prepare a fresh review if needed',checkAt:null}
  }
  if (!policy.controller || policy.actor !== policy.controller) throw Error('Recovery requires the controller')
  if (['verified', 'retired'].includes(view.state)) throw Error('Closed attempt')
  const interval = policy.recheckMs ?? 300000
  if (!Number.isSafeInteger(interval) || interval <= 0) throw Error('Invalid recheck interval')
  const checkAt = new Date(Date.parse(policy.now) + interval).toISOString()
  const next = { ...view, checkAt }
  if (change.op === 'inspect') {
    if (!view.checkAt || change.dueAt !== view.checkAt || Date.parse(view.checkAt) > Date.parse(policy.now)
        || !same(inspectionEvidence(view), change.observation)) throw Error('Invalid or premature inspection')
    return inspect(view, next, policy)
  }
  if (view.state === 'submitted') throw Error('Independent verification required')
  if (view.permission !== 'execute' || !view.plan || !view.planHash) throw Error('Execution scope required')
  if (change.op === 'reconcile' && change.outcome === 'unknown' && same(change.proof, inspectionEvidence(view)))
    return uncertain(next, policy, 'Executor receipt missing or inconsistent')
  const receipt = latestReceipt(policy.root, view)
  if (!receipt || !same(receipt.proof, change.runProof ?? change.proof)) throw Error('Need current executor proof')
  if (view.jobMark && receipt.jobMark !== view.jobMark) throw Error('Launch mark conflict')
  return reconcile(change, next, receipt, policy)
}

function dueChange(root, view) {
  if (view.permission === 'execute' && !['offered', 'submitted', 'held'].includes(view.state)) {
    let receipt
    try { receipt = latestReceipt(root, view) }
    catch {
      // The journal inspection can still record the uncertainty if the executor store is unavailable.
      return { op: 'reconcile', outcome: 'unknown', proof: inspectionEvidence(view) }
    }
    if (receipt && (!same(view.executorProof, receipt.proof) || view.state === 'uncertain')) {
      const { outcome, jobMark, proof } = receipt
      if (jobMark && (!view.jobMark || view.state === 'uncertain') && ['active', 'returned'].includes(outcome))
        return { op: 'bind_run', jobMark, runProof: proof, plan: view.plan, planHash: view.planHash }
      return { op: 'reconcile', outcome, proof }
    }
  }
  return { op: 'inspect', dueAt: view.checkAt, observation: inspectionEvidence(view) }
}

function inspect(view, next, policy) {
  if (['held', 'submitted', 'uncertain'].includes(view.state)) return next
  if (view.state === 'offered') {
    if (view.permission === 'execute' || view.jobMark) return uncertain(next, policy, 'Check for an outstanding start')
    if (Date.parse(view.acceptBy ?? view.checkAt) > Date.parse(policy.now)) throw Error('Offer still open')
    return retire(next, 'Offer expired without acceptance')
  }
  if (view.permission === 'execute') {
    if (!view.jobMark) return uncertain(next, policy, 'Missing launch confirmation')
    if (!matchesRun(policy, view))
      return uncertain(next, policy, 'Reconcile the original plan job and outcome')
  }
  if (policy.participants && (policy.participants[view.participant]?.routeRevision !== view.routeRevision
      || policy.policyRevision !== view.policyRevision))
    return { ...next, responsible: policy.controller, reason: 'Route or policy changed',
      nextAction: 'Revalidate the participant and assignment scope' }
  return { ...next, responsible: policy.controller, reason: 'Progress overdue',
    nextAction: 'Check the original attempt with ' + view.participant + ' before taking further action' }
}

function uncertain(next, policy, reason) {
  if (next.state === 'held') return next
  return { ...next, state: 'uncertain', responsible: policy.controller, reason,
    nextAction: 'Reconcile the original attempt without starting another' }
}

function retire(next, reason) {
  return { ...next, state: 'retired', responsible: next.returnTo, reason,
    checkAt: null, nextAction: 'Review the disposition before offering a new revision' }
}

function reconcile(change, next, receipt, policy) {
  const { outcome, jobMark, proof: executorProof, sequence: executorSequence } = receipt
  const saved = { ...next, executorProof, executorSequence, executorOutcome: outcome, jobMark }
  if (change.op === 'retire') {
    if (!['refused', 'cancelled'].includes(outcome) || next.state !== 'held' || !same(next.executorProof, executorProof))
      throw Error('Reconcile a conclusive refusal or cancellation before retirement')
    const step = planStep(policy, next)
    if (!step || step.state_kind === 'running' || (step.job && (!step.job.ended || step.job.mark !== jobMark)))
      throw Error('Reconcile the plan job before retirement')
    return retire(saved, change.reason)
  }
  if (change.op === 'bind_run') {
    if (!['active', 'returned'].includes(outcome) || change.jobMark !== jobMark ||
        !same(change.plan, next.plan) || change.planHash !== next.planHash) throw Error('Run proof or plan mismatch')
  } else if (change.op !== 'reconcile' || change.outcome !== outcome) throw Error('Executor outcome mismatch')
  if (outcome === 'unknown') return uncertain(saved, policy, 'Executor outcome unknown')
  if (['refused', 'cancelled'].includes(outcome)) {
    return { ...saved, state: 'held', responsible: policy.controller, reason: 'Executor ' + outcome,
      nextAction: 'Inspect the executor proof and retire this attempt explicitly' }
  }
  if (next.state === 'offered' || (next.acceptBy && !next.acceptedAt))
    return uncertain(saved, policy, 'Run discovered without acceptance')
  if (!matchesRun(policy, saved))
    return uncertain(saved, policy, 'Reconcile the original launch mark and status with the plan step')
  if (next.state === 'held') return saved
  return { ...saved, state: 'active', responsible: next.participant, reason: null,
    nextAction: outcome === 'returned' ? 'Submit the result for independent verification' : 'Report progress on the original run' }
}

// Read both sources again before submission and before accepting or correcting a result.
export function requireReturnedRun(view, policy) {
  const receipt = latestReceipt(policy.root, view)
  if (receipt?.outcome !== 'returned' || view.executorOutcome !== 'returned' ||
      !same(receipt.proof, view.executorProof) || receipt.jobMark !== view.jobMark ||
      !matchesRun(policy, view)) throw Error('Reconcile the returned receipt and terminal plan job')
}

function matchesRun(policy, view) {
  const step = planStep(policy, view)
  if (!view.jobMark || step?.job?.mark !== view.jobMark) return false
  if (view.executorOutcome === 'active') return !step.job.ended && step.state_kind === 'running'
  return view.executorOutcome === 'returned' && step.job.ended === true &&
    step.state === step.job.ended_state && ['done', 'failed'].includes(step.state_kind)
}

function planStep(policy, view) {
  return readPlan(policy.projectRoot ?? policy.root, view.plan.planId)?.steps.find(step => step.step === view.plan.step)
}
