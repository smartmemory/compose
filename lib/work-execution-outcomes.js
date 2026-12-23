// COMP-WORK-CONTROL-1 1.5. Results of a live dispatch, proved before they are stored.
// Success is read from the registered remote. Failure needs the finished push's own exit
// record, or an authenticated lead with evidence. A commit that is merely absent proves
// nothing: the push may still be running, or may have landed and been replaced.
import { claimsOf } from './work-execution-claims.js'
import { issuerOf, requireLane } from './work-execution-stops.js'
import { onRemote, pinEvidence, requireIdentity, verifyLanding } from './work-execution-evidence.js'
import { PUSH_TIMEOUT_MS, readExit, refusalOf } from './work-execution-push.js'

// ---------------------------------------------------------------- 1. shared proof
function claimOf(events, { action, attempt }) {
  const claim = claimsOf(events).find(c => c.event === action.claimEvent && c.attempt === attempt.attempt)
  if (!claim) throw Error('Result needs a live claim of this attempt')
  return claim
}

/** `mayAttest`: this caller's evidence may stand in for a missing exit record. */
function prove({ change: { action } }, claim, origin, p, mayAttest = false) {
  const { result } = action, { repository: name } = claim, pinned = [pinEvidence(p, result.evidence)]
  if (result.status === 'succeeded') return [...pinned, verifyLanding(p, origin, { repository: name, result })]
  if (result.status === 'unconfirmed') return pinned
  if (onRemote(p, origin, name)) throw Error('The remote holds the approved commit: this did not fail')
  const exit = readExit(p.root, claim.launch)
  if (!refusalOf(exit) && !(mayAttest && exit?.code !== 0 && ended(claim, p))) throw Error('Nothing proves that the push failed: it stays unconfirmed')
  return pinned
}

const ended = (claim, p) => Date.parse(p.now) - Date.parse(claim.claimedAt) > PUSH_TIMEOUT_MS

function lead(p, origin, roles) {
  const identity = requireIdentity(p, roles)
  requireLane(identity, origin.command.change.action.lane)
  return identity
}

// ---------------------------------------------------------------- 2. handlers
/** Only the executor and session that claimed may report. */
export function verifyReport(command, events, origin, view, p) {
  const claim = claimOf(events, command.change), executor = requireIdentity(p, ['dispatch'])
  if (executor.participant !== claim.executor || executor.session !== claim.session) throw Error('Wrong actor: another executor holds this claim')
  return { reporter: issuerOf(executor), pinned: prove(command, claim, origin, p) }
}

/** The service reconciles on its own proof. A lead who did not run it may add evidence. */
export function verifyReconcile(command, events, origin, view, p) {
  const claim = claimOf(events, command.change)
  if (p.actor === p.controller) return { reconciler: { participant: p.actor }, pinned: prove(command, claim, origin, p) }
  const who = lead(p, origin, ['lead', 'owner'])
  if (who.participant === claim.executor) throw Error('Wrong actor: the executor reports, it does not reconcile')
  return { reconciler: issuerOf(who), pinned: prove(command, claim, origin, p, true) }
}

/** New proof about a closed claim. It grants no retry and clears no stop or refusal. */
export function verifyCorrection(command, events, origin, view, p) {
  const claim = claimOf(events, command.change), who = lead(p, origin, ['lead', 'owner'])
  if (who.participant === claim.executor) throw Error('Wrong actor: the executor cannot correct its own result')
  if (claim.results.some(r => r.evidence === command.change.action.result.evidence.sha256)) throw Error('A correction needs new evidence')
  return { corrector: issuerOf(who), pinned: prove(command, claim, origin, p, true) }
}
