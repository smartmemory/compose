// COMP-WORK-CONTROL-1 1.1. Execution rows in the existing work journal.
// A caller request is stored as its exact validated command beside the attempt
// Compose issued. Service facts (decision, unavailable hold, comparison) use a
// strictly tagged private envelope with the same context and change accessors,
// so every existing reader keeps working. Nothing here is a public command.
import { compileInternal, commandKind, fingerprint, validateExecution, validReceipt } from './work-contracts.js'
import { controlReplay, controlSubject, isControl } from './work-execution-stops.js'
import { admitException, admitReview, reviewLink } from './work-execution-review-rules.js'
import { admitClaim } from './work-execution-claims.js'
import { checkOverrideSignature } from './work-override.js'

// ---------------------------------------------------------------- 1. shapes
export const SERVICE_TAG = 'compose-execution-service-v1'
export const OVERRIDE_REJECTED = 'override_rejected'
export const SERVICE_OPS = { execution_decision: 'decision', execution_unavailable: 'unavailable', execution_comparison: 'comparison',
  [OVERRIDE_REJECTED]: 'overrideRejection' }
const LEGACY_KEYS = ['command', 'receipt', 'detail', 'view', 'previous', 'checksum']
const EXECUTION_KEYS = [...LEGACY_KEYS, 'issuedAttempt']

const validEnvelope = compileInternal({
  $id: 'urn:compose:execution-service:1', type: 'object', additionalProperties: false,
  required: ['service', 'context', 'change'],
  properties: {
    service: { const: SERVICE_TAG },
    context: { $ref: 'urn:compose:assignment:1#/definitions/context' },
    change: { oneOf: Object.entries(SERVICE_OPS).map(([op, name]) => ({
      type: 'object', additionalProperties: false, required: ['op', 'entry'],
      properties: { op: { const: op }, entry: { $ref: 'urn:compose:execution:1#/definitions/' + name } } })) },
  },
})

// ---------------------------------------------------------------- 2. classify and project
export function rowKind(row) {
  if (row?.command && Object.hasOwn(row.command, 'service')) return 'service'
  if (row?.command?.change?.op === 'execution' || isControl(row?.command?.change)) return 'execution'
  return 'legacy'
}

/** Validate a row's operation by its own kind. Legacy rows keep the public command check unchanged. */
export function checkOperation(row) {
  const kind = rowKind(row)
  const allowed = kind === 'execution' ? EXECUTION_KEYS : LEGACY_KEYS
  const extra = Object.keys(row).find(key => !allowed.includes(key))
  if (extra) throw Error('Unexpected journal field ' + extra)
  if (kind === 'legacy') commandKind(row.command)
  else if (kind === 'execution') validateExecution('command', row.command)
  else validEnvelope(row.command)
  if (!validReceipt(row.receipt) || row.receipt.operationDigest !== fingerprint(row.command)) throw Error('Receipt does not match operation')
  return kind
}

/** The wire record. Recomputed and validated on every replay. */
export function projectRecord(row) {
  const kind = rowKind(row)
  if (kind === 'legacy') return null
  const entry = kind === 'service' ? row.command.change.entry : row.command
  const record = { receipt: row.receipt, entry, ...(row.issuedAttempt ? { issuedAttempt: row.issuedAttempt } : {}) }
  return validateExecution('record', record)
}

export const isRequest = row => rowKind(row) === 'execution' && row.command.change.action?.op === 'request_execution'

// An event's type: the action of an execution row, the operation of a service row.
const OBSERVATIONS = ['observe_decision', 'observe_outcome']
function eventFacts(row, kind) {
  if (kind === 'legacy') return { type: 'legacy', requestEvent: null }
  if (kind === 'service') {
    const { requestEvent, verdict, reasonCode } = row.command.change.entry
    return { type: row.command.change.op, requestEvent, verdict, reasonCode }
  }
  const { action, attempt } = row.command.change
  if (!action) return { type: row.command.change.op, requestEvent: null }
  const refusal = (action.op === 'observe_decision' && action.verdict === 'refuse') || action.result?.status === 'refused'
  const claim = action.op === 'claim_dispatch'
    ? { repository: action.repository, actor: row.receipt.actor, status: 'unresolved', latest: row.receipt.event } : {}
  return { type: action.op, requestEvent: action.op === 'request_execution' ? row.receipt.event : action.requestEvent ?? null,
    verdict: action.verdict, reasonCode: action.reasonCode,
    attempt: fingerprint(action.op === 'request_execution' ? row.issuedAttempt : attempt), refusal, ...claim, ...reviewLink(row) }
}

// ---------------------------------------------------------------- 3. replay bindings
/** Incremental state shared by replay and the live append so both apply the same rules. */
export function replayState() {
  const tokens = new Set(), requests = new Map(), events = new Map(), keys = new Map(), control = controlReplay()
  return {
    // fresh: the row is being appended now. Legacy rows already on disk replay unchanged.
    admit(row, { fresh = false } = {}) {
      const kind = rowKind(row)
      if (kind !== 'legacy') projectRecord(row)
      const scope = fingerprint(row.receipt.subject)
      if (kind !== 'legacy' || fresh) checkReceiptContext(row)
      admitKey(row, kind, fresh, scope, keys)
      if (kind === 'execution' && isControl(row.command.change)) control(row)
      else if (kind === 'execution') admitExecution(row, scope, tokens, requests, events)
      if (kind === 'service' && row.command.change.op === OVERRIDE_REJECTED) admitRejection(row)
      else if (kind === 'service') admitService(row, scope, requests, events)
      if (kind !== 'legacy' && events.has(row.receipt.event)) throw Error('Duplicate event id')
      events.set(row.receipt.event, { scope, version: row.receipt.version, ...eventFacts(row, kind) })
    },
  }
}

// A receipt answers exactly the command it stores: same key, actor and request.
function checkReceiptContext({ command: { context }, receipt }) {
  if (receipt.idempotencyKey !== context.idempotencyKey || receipt.actor !== context.actor || receipt.request !== context.request)
    throw Error('Receipt does not match its command context')
}

// One key names one operation per subject. Two legacy rows already on disk are left as found.
function admitKey(row, kind, fresh, scope, keys) {
  const seen = keys.get(scope) ?? new Map()
  keys.set(scope, seen)
  const key = row.receipt.idempotencyKey, earlier = seen.get(key)
  if (earlier && (kind !== 'legacy' || fresh || earlier !== 'legacy')) throw Error('Idempotency key reused in this subject')
  if (!earlier) seen.set(key, kind)
}

function admitExecution(row, scope, tokens, requests, events) {
  const { change, context } = row.command
  if (isRequest(row)) {
    const issued = row.issuedAttempt
    if (issued.assignment !== change.assignment || issued.revision !== change.revision) throw Error('Issued attempt does not match the request')
    if (tokens.has(issued.attempt)) throw Error('Issued attempt reused')
    tokens.add(issued.attempt)
    requests.set(row.receipt.event, { scope, request: context.request, version: row.receipt.version,
      attempt: issued, step: change.step, targets: change.action.targets })
    return
  }
  const [requestEvent, origin] = [...requests].find(([, r]) => r.scope === scope && fingerprint(r.attempt) === fingerprint(change.attempt)) ?? []
  if (!origin || origin.step !== change.step || origin.request !== context.request) throw Error('Follow-up is not bound to an issued attempt')
  admitLinks(change, scope, events)
  admitClaim(row, origin, requestEvent, scope, events)
  admitReview(row, origin.targets, scope, events)
  admitException(row, origin.targets)
  admitOverride(row, origin.targets)
}

// An override keeps its approved text and proof together. Whether that key was the enrolled
// one is checked live only, so old records restore on another machine.
function admitOverride({ command, detail }, targets) {
  const override = command.change.action.override, signer = detail?.signer
  if (!override !== (signer === undefined)) throw Error('Override and its proof do not belong together')
  if (override) checkOverrideSignature(command, targets, signer)
}

// 1.2: an observation names its own attempt's request; a refusal clearance names a
// tool refusal of the same attempt, once.
function admitLinks({ action, attempt }, scope, events) {
  const own = fingerprint(attempt)
  if (action.requestEvent !== undefined) {
    const request = events.get(action.requestEvent)
    if (request?.scope !== scope || request.type !== 'request_execution' || request.attempt !== own)
      throw Error('Observation names a request of another attempt')
  }
  if (action.op === 'clear_refusal') {
    const refusal = events.get(action.refusalEvent)
    if (refusal?.scope !== scope || !refusal.refusal || refusal.attempt !== own || refusal.cleared)
      throw Error('Clearance names no open tool refusal of this attempt')
    refusal.cleared = true
  }
}

// A rejected override is audit only. It names whatever refusal the submit claimed, which may
// not exist, so it links to nothing and never clears. Its submitter is its own actor.
function admitRejection({ command: { context, change } }) {
  if (change.entry.submitter !== context.actor) throw Error('Rejection record names another submitter')
}

// Same rules at append and on replay: the fact names a request of its own subject,
// was evaluated on the exact snapshot it is applied to, and links only to events
// of the right type in that subject.
function admitService(row, scope, requests, events) {
  const { context, change: { op, entry } } = row.command
  const origin = requests.get(entry.requestEvent)
  if (!origin || origin.scope !== scope || origin.request !== context.request) throw Error('Service fact names no request in scope')
  if (op !== 'execution_comparison' && entry.evaluatedVersion !== context.baseVersion)
    throw Error('Service fact input version must equal its base version')
  if (op === 'execution_decision') {
    for (const id of entry.evidenceEvents) {
      const cited = events.get(id)
      // A workspace stop lives on its own control record with its own versions.
      if (cited?.type === 'stop' && cited.scope === fingerprint(controlSubject(context.subject.workspace))) continue
      if (cited?.scope !== scope || cited.version > entry.evaluatedVersion) throw Error('Decision evidence is outside its subject or snapshot')
    }
  }
  if (op === 'execution_comparison') checkComparison(entry, scope, events)
}

// A comparison is provable only against a recorded observation of the same request
// and the decision for that request, made before it. Match means the same answer.
function checkComparison(entry, scope, events) {
  const decision = events.get(entry.decisionEvent), observed = events.get(entry.observedEvent)
  if (decision?.scope !== scope || observed?.scope !== scope) throw Error('Service fact links outside its subject')
  if (decision.type !== 'execution_decision' || decision.requestEvent !== entry.requestEvent)
    throw Error('Comparison needs the decision recorded for its request')
  if (!OBSERVATIONS.includes(observed.type) || observed.requestEvent !== entry.requestEvent)
    throw Error('Comparison needs a recorded observation of its request')
  if (decision.version >= observed.version) throw Error('Comparison needs a decision made before its observation')
  const alike = decision.verdict === observed.verdict && decision.reasonCode === observed.reasonCode
  if ((entry.classification === 'match') !== alike) throw Error('Comparison does not match its recorded decision and observation')
}
