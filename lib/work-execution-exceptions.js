// COMP-WORK-CONTROL-1 1.4. Exceptions a policy rule may enable: an owner's instruction,
// paperwork that is owed and an urgent security change. Recording one gives no permission.
// Only the resolved rule can make it count, and no exception reaches a stop, a missing review
// or a failed check. Every proof is checked again each time a decision is made.
import { authorsAtClearance, pinEvidence, readPinned, requireIdentity } from './work-execution-evidence.js'
import { changeContributors } from './work-execution-review.js'
import { actionOf, exceptionProof, isAmong, reviewsOf, same, wroteIt } from './work-execution-review-rules.js'
import { isRequest } from './work-execution-records.js'
import { issuerOf, requireLane } from './work-execution-stops.js'

const OWNERS = ['owner', 'workspace_owner'], LEADS = ['lead', ...OWNERS]
const rolesFor = ({ op, provenance }) => op !== 'owner_instruction' ? LEADS : provenance.channel === 'compose-ui' ? OWNERS : ['record']

// ---------------------------------------------------------------- 1. recording
/** Runs inside the writer lock. The recorder may not be the executor or any author. */
export function verifyException({ context, change: { action } }, events, origin, view, p) {
  const identity = requireIdentity(p, rolesFor(action))
  requireLane(identity, origin.command.change.action.lane)
  if (!same(action.targets, origin.command.change.action.targets ?? null)) throw Error('Exception is not on the exact targets of its attempt')
  if (isAuthor(identity, events, origin, view, p)) throw Error('An author or the executor cannot record an exception for their own work')
  CHECKS[action.op](action, events, origin, p)
  return { by: issuerOf(identity), pinned: exceptionProof(action).map(source => pinEvidence(p, source)) }
}

function isAuthor(identity, events, origin, view, p) {
  const { subject } = origin.receipt, { targets, merge } = origin.command.change.action
  if (identity.participant === view?.participant || isAmong(identity, authorsAtClearance(p, subject, events, origin))) return true
  return Boolean(merge) && wroteIt(identity, changeContributors(p, subject, events, { targets, merge }), view?.participant)
}

// ---------------------------------------------------------------- 2. proofs
const CHECKS = {
  owner_instruction(action, events, origin, p) {
    if (action.provenance.recorder !== p.actor) throw Error('The instruction names another person than its actual recorder')
    for (const id of action.findings) findingOf(id, events, origin)
    const said = p.readEvidence(action.instruction).toString('utf8').trim()
    if (!said || !p.readEvidence(action.provenance.source).toString('utf8').includes(said))
      throw Error('The source does not contain the exact words of the instruction')
    trustedCheck(p, origin, 'merged_tests', 'passed', action.mergedTests)
  },
  paperwork_due(action, events, origin, p) {
    if (!Object.hasOwn(p.participants, action.responsible)) throw Error('The responsible party is not a registered participant')
    for (const id of action.findings ?? [])
      if (findingOf(id, events, origin).severity !== 'LOW') throw Error('Paperwork may cover only a LOW finding, not ' + id)
  },
  urgent_security(action, events, origin, p) {
    trustedCheck(p, origin, 'tool_failure', 'failed', action.toolFailure)
    trustedCheck(p, origin, 'local_pass', 'passed', action.localPass)
    if (!failedHere(action.toolFailure, events, origin)) throw Error('No recorded result of this step and these commits has that tool failure')
    const review = reviewsOf(events, origin.issuedAttempt).find(e => e.receipt.event === action.securityReviewEvent)
    if (!review) throw Error('The security review is not a review of this attempt')
  },
}

// Finding ids belong to one review. An id two reviews use names neither.
function findingOf(id, events, origin) {
  const found = reviewsOf(events, origin.issuedAttempt).flatMap(e => actionOf(e).findings.items).filter(i => i.id === id)
  if (found.length !== 1) throw Error((found.length ? 'More than one review has finding ' : 'No review of this attempt has finding ') + id)
  return found[0]
}

function failedHere(evidence, events, origin) {
  const { step, action: { targets } } = origin.command.change
  const alike = events.filter(e => isRequest(e) && e.command.change.step === step && same(e.command.change.action.targets ?? null, targets ?? null))
  return events.some(e => actionOf(e)?.op === 'observe_outcome' && ['failed', 'refused'].includes(actionOf(e).result.status) &&
    actionOf(e).result.evidence.sha256 === evidence.sha256 && alike.some(r => same(r.issuedAttempt, e.command.change.attempt)))
}

/** A line of the host's own check list. A file or a sentence claiming a result proves nothing. */
export function trustedCheck(p, origin, kind, status, source, extra = {}) {
  const { work, project } = origin.receipt.subject, { targets } = origin.command.change.action
  const found = (p.execution?.checks ?? []).filter(c => c.kind === kind && c.status === status && c.proof === source.sha256 && c.work === work &&
    c.project === project && same(c.targets ?? null, targets ?? null) && Object.entries(extra).every(([key, value]) => c[key] === value))
  if (found.length !== 1) throw Error('No trusted ' + status + ' ' + kind + ' record for these commits')
}

// ---------------------------------------------------------------- 3. standing
/** Whether a recorded exception still holds, judged on its pinned proofs. A recorder who lost
 * the role or turned out to be an author, a proof the host no longer lists or a finding id
 * that became ambiguous all end it. The row itself stays. */
export function standingException(row, events, origin, host) {
  const action = actionOf(row), { by } = row.detail
  const p = { ...host, actor: by.participant, readEvidence: source => readPinned(host.evidenceDir, source.sha256) }
  const { roles = [], lanes, routeRevision } = p.execution?.authority?.[by.participant] ?? {}
  if (routeRevision !== by.routeRevision || !rolesFor(action).some(role => roles.includes(role))) return false
  try {
    requireLane({ lanes }, origin.command.change.action.lane)
    if (isAuthor(by, events, origin, events.at(-1).view, p)) return false
    CHECKS[action.op](action, events, origin, p)
    return true
  } catch { return false }
}
