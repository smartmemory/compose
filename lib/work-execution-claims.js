// COMP-WORK-CONTROL-1 1.5. What the journal says about live dispatches.
// Pure readers over journal rows: no Git, no host settings and no decision. A claim stays
// open until a result names it, and only a result that says how it ended closes it.
import { fingerprint } from './work-contracts.js'
import { isRequest, rowKind } from './work-execution-records.js'

// ---------------------------------------------------------------- 1. claims
export const SETTLED = ['succeeded', 'failed', 'refused']
export const isOpen = claim => !SETTLED.includes(claim.status)

/** Every claim of one work in journal order, with its latest result. */
export function claimsOf(events) {
  const claims = new Map()
  for (const { command: { change }, receipt, detail } of events) {
    const action = change.op === 'execution' ? change.action : null
    if (action?.op === 'claim_dispatch') claims.set(receipt.event, { event: receipt.event, attempt: change.attempt.attempt,
      step: change.step, repository: action.repository, decisionEvent: action.decisionEvent, executor: receipt.actor,
      session: detail?.executor?.session ?? null, launch: detail?.launch ?? null, claimedAt: receipt.at,
      status: 'unresolved', latest: receipt.event, results: [] })
    const claim = action?.claimEvent && claims.get(action.claimEvent)
    if (!claim) continue
    const { status, code, landed = null, evidence } = action.result
    claim.results.push({ event: receipt.event, op: action.op, status, code, landed, evidence: evidence.sha256, at: receipt.at })
    Object.assign(claim, { status, code, landed, latest: receipt.event })
  }
  return [...claims.values()]
}

/** Repositories of one attempt whose push is confirmed on its remote: name -> landed commit. */
export function landedIn(events, attempt) {
  return Object.fromEntries(claimsOf(events).filter(c => c.attempt === attempt.attempt && c.status === 'succeeded')
    .map(c => [c.repository, c.landed]))
}

// ---------------------------------------------------------------- 2. read model
const viewOf = ({ session, launch, results, ...claim }) => ({ ...claim, open: isOpen(claim),
  results: results.map(({ evidence, ...result }) => result) })

/** Claims and the per-repository state of each merge request. Partial success is derived here,
 * from individual results, and never stored. An observation settles none of it. */
export function dispatchState(events) {
  const claims = claimsOf(events)
  const attempts = events.filter(e => isRequest(e) && e.command.change.step === 'merge').map(e => {
    const { attempt } = e.issuedAttempt, repositories = {}
    for (const name of Object.keys(e.command.change.action.targets).sort())
      repositories[name] = claims.find(c => c.attempt === attempt && c.repository === name)?.status ?? 'outstanding'
    return { attempt, requestEvent: e.receipt.event, repositories, state: overall(Object.values(repositories)) }
  })
  return { claims: claims.map(viewOf), attempts }
}

function overall(states) {
  if (states.some(s => s === 'unresolved' || s === 'unconfirmed')) return 'uncertain'
  if (states.every(s => s === 'succeeded')) return 'landed'
  if (states.includes('succeeded')) return 'partial'
  return states.every(s => s === 'outstanding') ? 'not_started' : 'not_landed'
}

/** Work that holds an execution request has one recovery path: reconciliation of its claims. */
export const isExecutionBound = (events, view) => events.some(e => rowKind(e) === 'execution' && isRequest(e) &&
  e.issuedAttempt.assignment === view.attempt.assignment && e.issuedAttempt.revision === view.attempt.revision)

// ---------------------------------------------------------------- 3. replay rules
/** The same links at append and on replay. `events` holds what each earlier event was. */
export function admitClaim({ command, receipt }, origin, requestEvent, scope, events) {
  const { action, attempt } = command.change
  if (action.op === 'claim_dispatch') return admitDispatch({ action, attempt, receipt }, origin, requestEvent, scope, events)
  if (action.claimEvent === undefined) return
  const claim = events.get(action.claimEvent), { result } = action
  if (claim?.scope !== scope || claim.type !== 'claim_dispatch' || claim.attempt !== fingerprint(attempt))
    throw Error('Result names no claim of this attempt')
  const closed = SETTLED.includes(claim.status)
  if (action.op === 'report_outcome' && (claim.actor !== receipt.actor || claim.latest !== action.claimEvent))
    throw Error('A report answers its own claim once: reconcile or correct what is recorded')
  if (action.op !== 'report_outcome' && claim.latest !== action.priorEvent) throw Error('Stale result: name the latest event of this claim')
  if (action.op === 'reconcile' && closed) throw Error('This claim already has a result: correct it instead')
  if (action.op === 'correct_outcome' && !closed) throw Error('This claim is still open: reconcile it instead')
  if (claim.status === 'succeeded' && (result.status !== 'succeeded' || result.landed !== claim.landed))
    throw Error('A confirmed landing cannot be corrected away')
  if (result.status === 'succeeded' && result.landed !== origin.targets[claim.repository])
    throw Error('Landed commit is not the approved commit')
  Object.assign(claim, { status: result.status, landed: result.landed, latest: receipt.event })
}

function admitDispatch({ action, attempt, receipt }, origin, requestEvent, scope, events) {
  const decision = events.get(action.decisionEvent)
  if (decision?.scope !== scope || decision.type !== 'execution_decision' || decision.verdict !== 'allow' || decision.requestEvent !== requestEvent)
    throw Error('Claim names no allow for this attempt')
  if (decision.version !== receipt.version - 1) throw Error('This permission is used or stale: evaluate again')
  if (!Object.hasOwn(origin.targets ?? {}, action.repository)) throw Error('Repository is not part of the request')
  const claims = [...events.values()].filter(e => e.scope === scope && e.type === 'claim_dispatch')
  if (claims.some(c => !SETTLED.includes(c.status))) throw Error('An earlier dispatch of this work is still unresolved')
  if (claims.some(c => c.attempt === fingerprint(attempt) && c.repository === action.repository))
    throw Error('Repository already claimed in this attempt: submit a fresh request')
}
