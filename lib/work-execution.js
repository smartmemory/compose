// COMP-WORK-CONTROL-1 1.1. Private execution requests and service facts.
// Compose allocates one attempt per real try under the journal lock. No policy
// and no dispatch here: a valid request is bound even when a later decision
// must hold. A client reaches this module only where the host enabled execution.
import { randomUUID } from 'node:crypto'
import { digest, fingerprint, validateExecution } from './work-contracts.js'
import { readPlan, readPlanRecords } from './work-plan.js'
import { SERVICE_TAG, SERVICE_OPS, OVERRIDE_REJECTED, isRequest, projectRecord, rowKind } from './work-execution-records.js'
import { checkControl, controlSubject, isControl } from './work-execution-stops.js'
import { DECISIONS, recordReview, verifyDecision } from './work-execution-review.js'
import { EXCEPTIONS } from './work-execution-review-rules.js'
import { verifyCorrection, verifyReconcile, verifyReport } from './work-execution-outcomes.js'
import { verifyException } from './work-execution-exceptions.js'
import { isRefusal, pinnedRefs, requireIdentity, verifyAuthorship, verifyObservation, verifyRefusalClearance } from './work-execution-evidence.js'

// ---------------------------------------------------------------- 1. plan binding
/** The immutable digest of a launch plan's stored records. */
export function planDigest(root, planId) {
  const records = readPlanRecords(root, planId)
  if (!records.length) throw Error('Missing launch plan')
  return fingerprint({ planId, records })
}

function checkPlan(view, p) {
  const root = p.projectRoot ?? p.root
  const actual = view.plan && readPlan(root, view.plan.planId)
  if (!view.planHash || !actual || actual.version !== view.plan.base_version ||
      !actual.ready.includes(view.plan.step) || planDigest(root, view.plan.planId) !== view.planHash)
    throw Error('Plan stale or step ineligible')
}

// ---------------------------------------------------------------- 2. caller requests
/** Authenticate and scope before any lock or allocation. A workspace stop or its
 * clearance is the only command that may name the workspace control subject. */
export function checkExecutionCommand(command, actor, inScope, workspace) {
  validateExecution('command', command)
  const { context, change } = command
  const control = isControl(change) && change.scope.workspace !== undefined &&
    fingerprint(context.subject) === fingerprint(controlSubject(workspace))
  if (context.actor !== actor || !(control || inScope(context.subject))) throw Error('Wrong actor or project scope')
}

/** Inside the writer lock: prior key first, then version, then mutable prerequisites. */
export function submitExecution(store, all, events, command, p) {
  const { context, change } = command
  const operationDigest = fingerprint(command)
  const previous = events.find(e => e.receipt.idempotencyKey === context.idempotencyKey)
  if (previous) {
    if (previous.receipt.operationDigest !== operationDigest) throw Error('Idempotency key conflict')
    return projectRecord(previous) ?? conflict()
  }
  if (context.baseVersion !== (events.at(-1)?.receipt.version ?? 0)) throw Error('Stale work version')
  // Disabled writes keep stop reads effective and still accept a new stop. Nothing else is written.
  if (p.execution?.writes === false && change.op !== 'stop') throw Error('Execution writes are disabled at this host')
  const current = events.at(-1)?.view ?? null
  if (isControl(change)) {
    const detail = checkControl(command, all, p, requireIdentity(p))
    const receipt = receiptFor(command, operationDigest, p, change.op)
    return commit(store, all, { command, receipt, detail, view: carry(current, receipt) })
  }
  if (change.action.op !== 'request_execution') {
    const detail = checkFollowUp(command, events, current, { ...p, all, cited: pinnedRefs(all) })
    if (DECISIONS.includes(change.action.op) && detail.previewDigest !== p.previewDigest)
      throw Error(p.previewDigest ? 'Stale preview: review the current facts again' : 'This decision needs its preview digest')
    const receipt = { ...receiptFor(command, operationDigest, p, change.action.op), ...(detail.rejected ? { outcome: 'rejected' } : {}) }
    return commit(store, all, { command, receipt, detail, view: carry(current, receipt) })
  }
  checkRequest(command, current, p)
  const issuedAttempt = { assignment: current.attempt.assignment, revision: current.attempt.revision, attempt: randomUUID() }
  const receipt = receiptFor(command, operationDigest, p, change.action.op)
  return commit(store, all, { command, receipt, detail: null, view: carry(current, receipt), issuedAttempt })
}

/** What a lead decision would be based on now. Nothing is written and no permission is given:
 * the submit runs the same checks again and needs this digest and its own authenticated lead. */
export function previewDecision(all, events, command, p) {
  const { context, change } = command
  if (!DECISIONS.includes(change.action?.op)) throw Error('Only a lead decision takes a preview')
  if (context.baseVersion !== (events.at(-1)?.receipt.version ?? 0)) throw Error('Stale work version')
  const { previewDigest } = checkFollowUp(command, events, events.at(-1)?.view ?? null, { ...p, all, cited: pinnedRefs(all) })
  return { command, previewDigest }
}

/** Every live prerequisite of a request. 1.4 runs the same checks again for each decision. */
export function checkRequest({ context, change }, view, p) {
  const { action } = change
  if (view?.permission !== 'execute') throw Error('Execution requires an execute assignment')
  if (!['accepted', 'active'].includes(view.state)) throw Error('Execution assignment is not active')
  if (view.request !== context.request || view.attempt.assignment !== change.assignment ||
      view.attempt.revision !== change.revision) throw Error('Wrong request, assignment or revision')
  checkRequester(view, p)
  if (!p.execution?.lanes?.includes(action.lane)) throw Error('Lane not registered at the host')
  if (!p.execution.steps?.includes(change.step)) throw Error('Step not configured for execution')
  if (change.step === 'merge' &&
      fingerprint(Object.keys(action.targets).sort()) !== fingerprint(Object.keys(action.merge).sort()))
    throw Error('Merge and target repositories differ')
  checkPlan(view, p)
  checkInput(view, change, context, checkApproval(view, p), p)
}

// The trusted host approval is read again at allocation, so a revoked, expired or
// moved approval refuses a fresh request. A committed key never reaches this point.
function checkApproval(view, p) {
  if (typeof p.approveExecution !== 'function') throw Error('Execution approval missing')
  const approval = p.approveExecution({ context: { subject: view.subject }, attempt: view.attempt,
    change: { plan: view.plan, participant: view.participant } })
  if (approval?.planHash !== view.planHash) throw Error('Execution approval does not match the assignment')
  return approval
}

// The approved brief must still be the one on disk. A different step input needs
// its own binding in the same trusted approval, then must itself be readable.
function checkInput(view, { step, action }, context, approval, p) {
  p.readSource(view.input, { subject: context.subject })
  if (fingerprint(action.input) !== fingerprint(view.input) &&
      fingerprint(approval.inputs?.[step] ?? null) !== fingerprint(action.input))
    throw Error('Step input is not bound to the approved assignment')
  p.readSource(action.input, { subject: context.subject })
}

function checkRequester(view, p) {
  if (view.policyRevision !== p.policyRevision) throw Error('Changed policy')
  if (p.actor === p.controller) return
  const route = p.participants[p.actor]
  if (p.actor !== view.participant || !route?.roles.includes('execute') || route.routeRevision !== view.routeRevision)
    throw Error('Only the assigned executor or controller may request execution')
}

// Evidence follow-ups (1.2), review records with lead decisions (1.3), policy exceptions (1.4) and live results (1.5). Every reference resolves through the bound
// subject, request, assignment revision, issued attempt and step first.
const FOLLOW_UPS = {
  record_authorship: (command, events, origin, view, p) => verifyAuthorship(command, p),
  observe_outcome: (command, events, origin, view, p) => verifyObservation(command, events, origin, p),
  observe_decision: (command, events, origin, view, p) => ({
    ...verifyObservation(command, events, origin, p), inputDigest: p.observationInputs(events, origin, p) }),
  clear_refusal: (command, events, origin, view, p) => verifyRefusalClearance(command, events, origin, view, p),
  // A claim and its push are one step: only the dispatcher supplies the check that may write it.
  claim_dispatch: (command, events, origin, view, p) => {
    if (typeof p.checkClaim !== 'function') throw Error('A claim starts only through dispatch')
    return p.checkClaim(command, events, origin, view, p)
  },
  report_outcome: verifyReport,
  reconcile: verifyReconcile,
  correct_outcome: verifyCorrection,
  record_review: (command, events, origin, view, p) => recordReview(command, origin, p),
  accept_change: verifyDecision,
  accept_findings: verifyDecision,
  ...Object.fromEntries(EXCEPTIONS.map(op => [op, verifyException])),
}

function checkFollowUp(command, events, view, p) {
  const { context, change } = command
  const origin = events.find(e => isRequest(e) && fingerprint(e.issuedAttempt) === fingerprint(change.attempt))
  if (!origin || origin.command.change.step !== change.step || origin.command.context.request !== context.request)
    throw Error('Follow-up needs an issued attempt and its original step')
  const handler = Object.hasOwn(FOLLOW_UPS, change.action.op) && FOLLOW_UPS[change.action.op]
  if (!handler) throw Error('Execution action ' + change.action.op + ' is not enabled in this slice')
  return handler(command, events, origin, view, p)
}

// ---------------------------------------------------------------- 3. service facts
/** Only the service appends a decision, unavailable hold or comparison. */
export function recordServiceFact(store, all, events, { subject, key, baseVersion, op, entry, detail = null }, p) {
  if (p.actor !== p.controller) throw Error('Only the service records execution facts')
  if (!Object.hasOwn(SERVICE_OPS, op)) throw Error('Unknown service fact')
  const origin = events.find(e => isRequest(e) && e.receipt.event === entry?.requestEvent)
  if (!origin) throw Error('Service fact names no request for this work')
  const command = { service: SERVICE_TAG, change: { op, entry },
    context: { subject, request: origin.command.context.request, actor: p.actor, baseVersion, idempotencyKey: key } }
  const operationDigest = fingerprint(command)
  const previous = events.find(e => e.receipt.idempotencyKey === key)
  if (previous) {
    if (previous.receipt.operationDigest !== operationDigest) throw Error('Idempotency key conflict')
    return projectRecord(previous) ?? conflict()
  }
  if (baseVersion !== (events.at(-1)?.receipt.version ?? 0)) throw Error('Stale work version')
  const receipt = receiptFor(command, operationDigest, p, op)
  return commit(store, all, { command, receipt, detail, view: carry(events.at(-1)?.view ?? null, receipt) })
}

// ---------------------------------------------------------------- 4. rejected overrides
export const isOverrideSubmit = command => command?.change?.action?.override !== undefined

/** Run one override submit inside the writer lock. A refusal is written to the journal before
 * it is thrown again. The record never clears anything and never changes the refusal. */
export function auditOverride(store, all, command, inScope, p, submit) {
  try { return submit() } catch (error) {
    try { recordRejection(store, all, command, error, inScope, p) } catch (failure) {
      console.warn('[compose] Rejected override NOT recorded: ' + failure.message)
    }
    throw error
  }
}

function recordRejection(store, all, command, error, inScope, p) {
  if (p.execution?.writes === false) throw Error('execution writes are disabled at this host')
  // The write itself failed after appending: the clearance may be stored, so claim nothing.
  if (store.read().length !== all.length) throw Error('the journal moved during this submit')
  const events = rejectionHome(all, command, inScope)
  if (!events.length) throw Error('it names no refusal or work of this project')
  const { receipt: last, view } = events.at(-1)
  const context = { subject: last.subject, request: last.request, actor: p.actor, baseVersion: last.version,
    idempotencyKey: 'override-rejected:' + randomUUID() }
  const row = { service: SERVICE_TAG, context,
    change: { op: OVERRIDE_REJECTED, entry: rejectionEntry(command, error, p.actor) } }
  const receipt = { ...receiptFor(row, fingerprint(row), p, OVERRIDE_REJECTED), outcome: 'rejected' }
  commit(store, all, { command: row, receipt, detail: null, view: carry(view, receipt) })
}

// The work that owns the named refusal, so an altered subject still shows where it was aimed.
// Otherwise the claimed work. Never a work of another project, and never a new one.
function rejectionHome(all, command, inScope) {
  const named = command.change.action.refusalEvent
  const mine = all.filter(e => inScope(e.receipt.subject))
  const subject = mine.find(e => e.receipt.event === named && isRefusal(e))?.receipt.subject ?? command.context?.subject
  return subject ? mine.filter(e => fingerprint(e.receipt.subject) === fingerprint(subject)) : []
}

// Everything but the submitter is the caller's claim: bounded text, never trusted. The nonce
// sits here and not in a command, so a forged copy cannot use up the genuine approval.
function rejectionEntry(command, error, submitter) {
  const claim = value => typeof value === 'string' ? value.slice(0, 200) : null
  const { refusalEvent, override } = command.change.action
  const { subject, actor, idempotencyKey } = command.context ?? {}
  return { refusalEvent: claim(refusalEvent), rejection: String(error.message).slice(0, 500) || 'refused', submitter,
    submission: { operationDigest: fingerprint(command), idempotencyKey: claim(idempotencyKey), claimedActor: claim(actor),
      claimedSubject: subject ? claim([subject.workspace, subject.project, subject.work].join('/')) : null,
      nonce: claim(override?.nonce), approvedAt: claim(override?.approvedAt),
      signatureDigest: typeof override?.signature === 'string' ? digest(override.signature) : null } }
}

// ---------------------------------------------------------------- 5. read and helpers
/** Execution history for one subject, in journal version order. */
export function executionHistory(events) {
  return events.filter(e => rowKind(e) !== 'legacy').map(projectRecord)
}

function receiptFor({ context }, operationDigest, p, reason) {
  return { subject: context.subject, actor: context.actor, at: p.now, request: context.request,
    idempotencyKey: context.idempotencyKey, operationDigest, event: randomUUID(),
    version: context.baseVersion + 1, outcome: 'applied', reason }
}

// The assignment view rides along with its version only. No state, clock or progress changes.
function carry(view, receipt) {
  return view && { ...view, version: receipt.version }
}

// Flush, reread and confirm the event before any reply. Nothing survives only in memory.
function commit(store, all, row) {
  store.append(all, row)
  const saved = store.read().at(-1)
  if (saved.receipt.event !== row.receipt.event) throw Error('Unconfirmed write. Reconcile by original key.')
  return projectRecord(saved)
}

function conflict() { throw Error('Idempotency key conflict') }
