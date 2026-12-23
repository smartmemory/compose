// COMP-WORK-CONTROL-1 1.5. One permission, one claim, one push.
// The claim consumes the allow and the push starts under the same lock a stop needs, so a
// stop is either seen before the start or recorded after it. The reply is a receipt of what
// happened here. It is never something a caller can keep and push with later.
import { digest, fingerprint, validateExecution } from './work-contracts.js'
import { submitExecution } from './work-execution.js'
import { claimsOf, isOpen } from './work-execution-claims.js'
import { onRemote, requireIdentity } from './work-execution-evidence.js'
import { packageEvaluator, snapshotOf } from './work-execution-policy.js'
import { dropLaunch, prepareLaunch, PUSH_TIMEOUT_MS, readExit, refusalOf, startPush } from './work-execution-push.js'
import { isRequest } from './work-execution-records.js'
import { same } from './work-execution-review-rules.js'
import { dispatchSettings } from './work-execution-settings.js'
import { issuerOf, matchingStops, requireLane, targetOf } from './work-execution-stops.js'
import { localRemote, repository, tryGit } from './work-execution-targets.js'

export const isClaim = command => command?.change?.op === 'execution' && command.change.action?.op === 'claim_dispatch'
const eventsOf = (all, subject) => all.filter(e => same(e.receipt.subject, subject))
const originOf = (events, attempt) => events.find(e => isRequest(e) && same(e.issuedAttempt, attempt))

// ---------------------------------------------------------------- 1. may this start now?
/** Runs under the writer lock, directly before the claim is written. */
function checkClaim(command, events, origin, view, p, { launch, evaluator }) {
  const { change, context } = command, executor = checkExecutor(change, origin, view, p)
  const stops = matchingStops(p.all, targetOf(origin))
  if (stops.length) throw Error('A stop holds this work: ' + stops.map(s => s.event).join(', '))
  const claims = claimsOf(events)
  if (claims.some(isOpen)) throw Error('Conflict: an earlier dispatch of this work is still unresolved')
  if (claims.some(c => c.attempt === change.attempt.attempt && c.repository === change.action.repository))
    throw Error('Repository already claimed in this attempt: submit a fresh request')
  const decision = events.find(e => e.receipt.event === change.action.decisionEvent), entry = decision?.command.change.entry
  if (decision?.command.change.op !== 'execution_decision' || entry.verdict !== 'allow' || entry.requestEvent !== origin.receipt.event)
    throw Error('Claim names no allow for this attempt')
  if (decision.receipt.version !== context.baseVersion || snapshotOf(p.all, events, origin, p, evaluator) !== decision.detail.snapshot)
    throw Error('Stale permission: evaluate again')
  return { executor: issuerOf(executor), launch: launch.id, pinned: [] }
}

function checkExecutor({ step, action }, origin, view, p) {
  const settings = dispatchSettings(p), executor = requireIdentity(p, ['dispatch']), { lane } = origin.command.change.action
  if (executor.participant !== settings.executor || executor.participant !== view?.participant)
    throw Error('Wrong actor: only the bound executor may claim')
  requireLane(executor, lane)
  if (!settings.lanes.includes(lane)) throw Error('Lane is not open for dispatch: permission denied')
  if (step !== 'merge') throw Error('Only a merge step can be dispatched')
  if (!settings.repositories.includes(action.repository)) throw Error('Repository is not open for dispatch: permission denied')
  return executor
}

/** What the child will push. Read from the approved request and the host registry only. */
function planOf(p, origin, name) {
  const { targets, merge } = origin.command.change.action, { destination, expectedBase } = merge[name]
  return { commit: targets[name], destination, expectedBase, remote: localRemote(p, name) }
}

// ---------------------------------------------------------------- 2. claim and start
/** `locked(fn)` runs `fn(store, all, p)` under the writer lock. The push starts inside it and
 * is awaited outside it. Resolves to the claim's record once its result is stored or left open. */
export async function dispatchClaim(command, { locked, evaluator = packageEvaluator(), start = startPush }) {
  validateExecution('command', command)
  const source = locked((store, all, p) => sourceOf(command, all, p)), launch = source && prepareLaunch(source.root, source)
  let started
  try { started = locked((store, all, p) => claimAndStart(store, all, p, command, { launch, evaluator, start })) }
  finally { if (source && !started?.push) discard(source.root, launch, command, locked) }
  if (started.push) finish(locked, started.record, await started.push.done)
  return started.record
}

function sourceOf({ context, change: { attempt, action } }, all, p) {
  const events = eventsOf(all, context.subject)
  if (events.some(e => e.receipt.idempotencyKey === context.idempotencyKey)) return null
  dispatchSettings(p)
  if (!originOf(events, attempt)) throw Error('Unknown attempt for this work')
  return { root: p.root, ...repository(p, action.repository) }
}

function claimAndStart(store, all, p, command, { launch, evaluator, start }) {
  const { subject } = command.context, { attempt, action } = command.change, events = eventsOf(all, subject)
  const check = launch ? (...args) => checkClaim(...args, { launch, evaluator }) : undefined
  const record = submitExecution(store, all, events, command, { ...p, checkClaim: check })
  // A replayed key returns its old receipt. It never starts anything.
  if (all.some(e => e.receipt.event === record.receipt.event)) return { record }
  return { record, push: start(launch, planOf(p, originOf(events, attempt), action.repository)) }
}

// Nothing started from this launcher. Keep it only when a stored claim names it.
function discard(root, launch, { context }, locked) {
  const named = locked((store, all) => claimsOf(eventsOf(all, context.subject)).some(c => c.launch === launch.id))
  if (!named) dropLaunch(root, launch.id)
}

// ---------------------------------------------------------------- 3. record what happened
/** A result that cannot be stored leaves the claim open for reconciliation, never a guess. */
function finish(locked, { receipt }, exit) {
  try { locked((store, all, p) => settle(store, all, p, { subject: receipt.subject, claimEvent: receipt.event, exit, op: 'report_outcome' })) }
  catch (error) { console.warn('[compose] Dispatch result NOT recorded, the claim stays open: ' + error.message) }
}

/** Judge one open claim from the remote and the child's exit, and write that as its next result. */
function settle(store, all, p, { subject, claimEvent, exit, op, key = op + ':' + claimEvent }) {
  const { events, claim, row, origin } = sceneOf(all, subject, claimEvent), { result, produced } = judge(p, origin, claim, exit)
  const action = { op, claimEvent, ...(op === 'report_outcome' ? {} : { priorEvent: claim.latest, reason: result.reason }), result }
  const command = { context: { subject, request: row.command.context.request, actor: p.actor,
    baseVersion: events.at(-1).receipt.version, idempotencyKey: key },
  change: { op: 'execution', attempt: row.command.change.attempt, step: row.command.change.step, action } }
  const record = submitExecution(store, all, events, command, { ...p, produced })
  if (result.status !== 'unconfirmed') dropLaunch(p.root, claim.launch)
  return record
}

function sceneOf(all, subject, claimEvent) {
  const events = eventsOf(all, subject), claim = claimsOf(events).find(c => c.event === claimEvent)
  if (!claim) throw Error('Unknown claim for this work')
  const row = events.find(e => e.receipt.event === claimEvent)
  return { events, claim, row, origin: originOf(events, row.command.change.attempt) }
}

/** Only the remote proves success. Only the child's own refusal line proves failure. */
function judge(p, origin, claim, exit = readExit(p.root, claim.launch)) {
  const { targets, merge } = origin.command.change.action, name = claim.repository, { destination } = merge[name], produced = new Map()
  const keep = (locator, value) => {
    const bytes = Buffer.from(JSON.stringify(value)), sha256 = digest(bytes)
    produced.set(sha256, bytes)
    return { locator, sha256 }
  }
  const tip = tryGit(localRemote(p, name), ['show-ref', '--verify', '--hash', '--', destination])
  const remote = { repository: name, destination, tip }
  const evidence = keep('execution-dispatch:' + claim.event, { claim: claim.event, exit: exit ?? null, remote })
  if (onRemote(p, origin, name)) return { produced, result: { status: 'succeeded', code: 'landed', reason: 'The remote holds the approved commit',
    evidence, landed: targets[name], remoteEvidence: keep('execution-remote:' + claim.event, remote) } }
  const unknown = { status: 'unconfirmed', code: 'remote_unproven', reason: 'Nothing shows yet whether this push landed' }
  return { produced, result: { ...(refusalOf(exit) ?? unknown), evidence } }
}

// ---------------------------------------------------------------- 4. reconcile after a lost reply
/** One look at one open claim. An answer equal to the last one is not written again. */
export function reconcileClaim(store, all, p, { subject, claimEvent }) {
  const { claim, origin } = sceneOf(all, subject, claimEvent)
  if (!isOpen(claim)) return null
  const { result } = judge(p, origin, claim), last = claim.results.at(-1)
  if (last?.evidence === result.evidence.sha256) return null
  // A push still inside its own time limit is not worth an entry yet.
  if (result.status === 'unconfirmed' && !last && Date.parse(p.now) - Date.parse(claim.claimedAt) <= PUSH_TIMEOUT_MS) return null
  return settle(store, all, p, { subject, claimEvent, op: 'reconcile', key: 'reconcile:' + fingerprint([claim.latest, result.evidence.sha256]) })
}
