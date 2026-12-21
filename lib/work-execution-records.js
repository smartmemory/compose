// COMP-WORK-CONTROL-1 1.1. Execution rows in the existing work journal.
// A caller request is stored as its exact validated command beside the attempt
// Compose issued. Service facts (decision, unavailable hold, comparison) use a
// strictly tagged private envelope with the same context and change accessors,
// so every existing reader keeps working. Nothing here is a public command.
import { compileInternal, commandKind, fingerprint, validateExecution, validReceipt } from './work-contracts.js'

// ---------------------------------------------------------------- 1. shapes
export const SERVICE_TAG = 'compose-execution-service-v1'
export const SERVICE_OPS = { execution_decision: 'decision', execution_unavailable: 'unavailable', execution_comparison: 'comparison' }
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
  if (row?.command?.change?.op === 'execution') return 'execution'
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

export const isRequest = row => rowKind(row) === 'execution' && row.command.change.action.op === 'request_execution'

// ---------------------------------------------------------------- 3. replay bindings
/** Incremental state shared by replay and the live append so both apply the same rules. */
export function replayState() {
  const tokens = new Set(), requests = new Map(), events = new Map()
  return {
    admit(row) {
      const kind = rowKind(row)
      if (kind !== 'legacy') projectRecord(row)
      const scope = fingerprint(row.receipt.subject)
      if (kind === 'execution') admitExecution(row, scope, tokens, requests)
      if (kind === 'service') admitService(row, scope, requests, events)
      if (kind !== 'legacy' && events.has(row.receipt.event)) throw Error('Duplicate event id')
      events.set(row.receipt.event, { scope, version: row.receipt.version })
    },
  }
}

function admitExecution(row, scope, tokens, requests) {
  const { change, context } = row.command
  if (isRequest(row)) {
    const issued = row.issuedAttempt
    if (issued.assignment !== change.assignment || issued.revision !== change.revision) throw Error('Issued attempt does not match the request')
    if (tokens.has(issued.attempt)) throw Error('Issued attempt reused')
    tokens.add(issued.attempt)
    requests.set(row.receipt.event, { scope, request: context.request, version: row.receipt.version,
      attempt: issued, step: change.step })
    return
  }
  const origin = [...requests.values()].find(r => r.scope === scope && fingerprint(r.attempt) === fingerprint(change.attempt))
  if (!origin || origin.step !== change.step || origin.request !== context.request) throw Error('Follow-up is not bound to an issued attempt')
}

function admitService(row, scope, requests, events) {
  const { context, change: { entry } } = row.command
  const origin = requests.get(entry.requestEvent)
  if (!origin || origin.scope !== scope || origin.request !== context.request) throw Error('Service fact names no request in scope')
  const inputVersion = entry.evaluatedVersion ?? context.baseVersion
  if (inputVersion < origin.version || inputVersion > context.baseVersion) throw Error('Service fact input version out of range')
  for (const id of [entry.observedEvent, entry.decisionEvent].filter(Boolean)) {
    if (events.get(id)?.scope !== scope) throw Error('Service fact links outside its subject')
  }
}
