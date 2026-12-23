// COMP-WORK-CONTROL-1 1.5. What the three clients may ask of execution, behind work-service.js.
// The host derives actor, subject, version, key and attempt. A caller proposes an action and
// gets back the exact command to submit. Preparing writes nothing and permits nothing.
import { randomUUID } from 'node:crypto'
import { fingerprint, requiredExecution, validateExecution } from './work-contracts.js'
import { isOverrideSubmit } from './work-execution.js'
import { isClaim } from './work-execution-dispatch.js'
import { DECISIONS } from './work-execution-review.js'
import { controlSubject } from './work-execution-stops.js'

const text = value => typeof value === 'string' && value.trim().length > 0
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const only = (input, keys) => {
  if (!plain(input) || Object.keys(input).some(key => !keys.includes(key))) throw Error('Invalid work request fields')
}

// ---------------------------------------------------------------- 1. prepare
export function prepareExecution(work, input) {
  only(input, ['mode', 'work', 'change'])
  work.authenticateExecution()
  if (!plain(input.change)) return draft(null, ['change'])
  const { change } = input, control = ['stop', 'clear_stop'].includes(change.op)
  if (!control && change.op !== 'execution') throw Error('Unknown execution operation')
  const home = control && change.scope?.workspace !== undefined
  if (!home && !text(input.work)) return draft(null, ['work'])
  const { missing, ...parts } = control ? prepareControl(work, input, home) : prepareAction(work, input)
  if (missing.length) return draft(null, missing, parts.holds)
  const command = { context: { actor: work.actor, idempotencyKey: randomUUID(), ...parts.context }, change: parts.change }
  validateExecution('command', command)
  // A lead decision is proved now, and its digest covers the facts it was proved on.
  const previewDigest = DECISIONS.includes(command.change.action?.op) ? work.previewExecution(command).previewDigest : fingerprint({ command })
  return { mode: 'execution', command, missing: [], previewDigest }
}

const draft = (command, missing, holds) => ({ mode: 'execution', command, missing, ...(holds ? { holds } : {}) })
const lacking = (value, required, prefix = '') => required.filter(key => value[key] === undefined).map(key => prefix + key)
const subjectOf = (work, id) => ({ workspace: work.workspace, project: work.project, work: id })

function prepareControl(work, { work: id, change }, home) {
  const subject = home ? controlSubject(work.workspace) : subjectOf(work, id)
  const known = plain(change.scope) ? { ...change, scope: { ...(home ? {} : { work: subject }), ...change.scope } } : change
  const { version, request } = home ? { version: work.controlVersion() } : boundWork(work, id)
  return { missing: lacking(known, requiredExecution(change.op)), change: known,
    context: { subject, request: request ?? 'control', baseVersion: version } }
}

function boundWork(work, id) {
  const { view, version, request, executions } = work.status(id)
  if (!view && !request) throw Error('Unknown work: file or assign it first')
  return { view, version, executions, request: view?.request ?? request }
}

function prepareAction(work, { work: id, change }) {
  only(change, ['op', 'step', 'attempt', 'action'])
  const { view, version, request, executions } = boundWork(work, id), context = { subject: subjectOf(work, id), request, baseVersion: version }
  const action = plain(change.action) ? { ...change.action } : {}
  if (!text(action.op)) return { missing: ['action.op'] }
  if (action.op === 'request_execution') {
    const required = [...requiredExecution(action.op), ...(change.step === 'merge' ? ['targets', 'merge'] : [])]
    const missing = [...lacking(change, ['step']), ...lacking(action, required, 'action.'), ...(view ? [] : ['assignment'])]
    return { missing, context, change: { op: 'execution', assignment: view?.attempt.assignment, revision: view?.attempt.revision, step: change.step, action } }
  }
  const origin = executions.find(e => e.issuedAttempt?.attempt === change.attempt)
  if (!origin) return { missing: ['attempt'] }
  const next = { context, change: { op: 'execution', attempt: origin.issuedAttempt, step: origin.entry.change.step, action } }
  if (action.op === 'claim_dispatch') return prepareClaim(work, id, executions, origin, next)
  return { ...next, missing: lacking(action, requiredExecution(action.op), 'action.') }
}

// A claim uses the newest answer about its own attempt, and only while nothing followed it.
function prepareClaim(work, id, executions, origin, next) {
  const { action } = next.change, decision = executions.filter(e => e.entry.requestEvent === origin.receipt.event && e.entry.verdict).at(-1)
  const allowed = decision?.entry.verdict === 'allow' && decision.receipt.version === next.context.baseVersion
  if (!allowed) return { missing: ['allow'], holds: origin.entry.change.action.targets ? work.reviewFacts(id, origin.issuedAttempt.attempt).holds : [] }
  action.decisionEvent ??= decision.receipt.event
  return { ...next, missing: lacking(action, requiredExecution(action.op), 'action.') }
}

// ---------------------------------------------------------------- 2. submit
/** Identity first, then an exact replay, then the digest the caller saw. A claim answers with
 * a promise. Its reply says how the push ended, or that this is still open. */
export function submitPrepared(work, { command, previewDigest, signature }) {
  if (signature !== undefined) throw Error('Invalid work request fields')
  // Every refused override is journaled, so it goes to the one path that records refusals.
  const override = isOverrideSubmit(command)
  work.authenticateExecution({ identity: !override })
  const { op } = command.change.action ?? {}
  if (!override && !DECISIONS.includes(op) && !work.executionRecord(command.context) && previewDigest !== fingerprint({ command }))
    throw Error('Draft changed. Prepare again.')
  if (!isClaim(command)) return work.submitExecution(command, { previewDigest })
  return work.dispatchExecution(command).then(record => ({ ...record, dispatch: claimState(work, record) }))
}

const claimState = (work, { receipt }) => work.status(receipt.subject.work).controls.dispatch.claims.find(c => c.event === receipt.event)

// ---------------------------------------------------------------- 3. how a failure is reported
/** 403 denied, 409 conflict, 503 unavailable or unknown, null when the message is no execution error. */
export function executionStatus(error) {
  if (error.code === 'EXECUTION_DISABLED') return 403
  if (/^(Unconfirmed write|Execution writes are disabled)/.test(error.message)) return 503
  if (/execution (authority|session|route)|^Only the (issuer|assigned|bound|service)|^Only a non-author|cannot correct its own|does not reconcile/i.test(error.message)) return 403
  if (/^(A stop holds|Repository already|An earlier dispatch|A result is already|A report answers|This claim|This permission)/.test(error.message)) return 409
  return null
}
