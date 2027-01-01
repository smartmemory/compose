// Shared steps for the checked-start diagnostics. Everything runs in a disposable project
// with the real approval, work journal, policy evaluation, ledger and local process adapter.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { soon } from './work-execution-fixture.js'
import { prepare } from './launch-executor.js'
import { localHost } from './reviewed-start.js'
import { reviewedPreview, startReviewed } from '../../lib/reviewed-start.js'
import { readPlan } from '../../lib/work-plan.js'

export const plan = p => readPlan(p.root, p.plan.planId)
export const step = (p, code = p.work) => plan(p).steps.find(s => s.step === code)

export function preview(p, host) {
  p.asWorker()
  return reviewedPreview(p.root, { entry: p.entry, summary: p.summary, subject: p.subject }, host)
}

export async function startLinked(p) {
  const host = localHost(p)
  const started = await startReviewed(p.root, preview(p, host), host)
  assert.equal(started.state, 'accepted', JSON.stringify(started))
  assert.equal(step(p).job?.mark, started.mark, 'fixture: the accepted start is linked to its plan step')
  return { host, started }
}

/** A separately authorized build permission for another item of the same approved plan version. */
export async function permit(p, work, unit, {assignment='compose-' + unit, revision=1}={}) {
  const subject = p.w.subject(work)
  const planRef = { planId: p.plan.planId, step: work, base_version: p.revision.version }
  const attempt = { assignment, revision, attempt: unit + '-offer-' + revision }
  const { entry, summary } = prepare(p.root, false, undefined, unit, 'fix-round')
  p.app.executionApprovals.push({ work, ...planRef, participant: 'worker', assignment: attempt.assignment,
    revision, planDigest: p.revision.planDigest, expires: soon(5) })
  const send = (actor, change) => p.w.as(actor).execute({
    context: p.w.context(work, actor, p.w.version(work), randomUUID()), attempt, change })
  send('lead', { op: 'offer', participant: 'worker', routeRevision: 'w', workflowRevision: p.workflowRevision,
    input: p.brief, plan: planRef, permission: 'execute', deliverable: 'Do the side task', criteria: ['Check it'],
    returnTo: 'lead', acceptBy: soon(10), policyRevision: '1' })
  send('worker', { op: 'accept', firstStep: 'Read it', firstEvidenceBy: soon(20) })
  const origin = p.w.as('worker').submitExecution({ context: p.w.context(work, 'worker', p.w.version(work), randomUUID()),
    change: { op: 'execution', assignment: attempt.assignment, revision, step: 'build',
      action: { op: 'request_execution', class: 'ordinary', lane: entry.lane, input: p.brief } } })
  const decision = await p.w.system().evaluateExecution({ work, attempt: origin.issuedAttempt.attempt })
  assert.equal(decision.entry.verdict, 'allow', JSON.stringify(decision.entry))
  p.asWorker()
  Object.assign(summary, { workspace: p.w.name, feature: 'app:' + work, revision: p.revision.scope.sourceRevision })
  return { ...p, work, subject, origin, decision, entry, summary, plan: planRef }
}

/** A new attempt and a new allow decision for the same assignment, after an earlier start. */
export async function permitAgain(p) {
  const { work } = p
  const origin = p.w.as('worker').submitExecution({ context: p.w.context(work, 'worker', p.w.version(work), randomUUID()),
    change: { op: 'execution', assignment: 'compose-guide', revision: 1, step: 'build',
      action: { op: 'request_execution', class: 'ordinary', lane: p.entry.lane, input: p.brief } } })
  const decision = await p.w.system().evaluateExecution({ work, attempt: origin.issuedAttempt.attempt })
  assert.equal(decision.entry.verdict, 'allow', JSON.stringify(decision.entry))
  p.asWorker()
  p.origin = origin
  p.decision = decision
  return p
}
