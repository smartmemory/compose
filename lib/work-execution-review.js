// COMP-WORK-CONTROL-1 1.3. Review records, explicit lead decisions and their live proof.
// A review covers exact commits. A lead who wrote none of the change may accept one exact
// difference, or named findings, and neither stands in for the other. Everything is proved
// again on each read, so nothing here is a permission to merge: the decision arrives in 1.4.
import { digest, fingerprint, validateExecution } from './work-contracts.js'
import { coveringBuilds, contributorsOf, pinEvidence, readPinned, requireIdentity } from './work-execution-evidence.js'
import { issuerOf, matchingStops, requireLane, targetOf } from './work-execution-stops.js'
import { landedIn } from './work-execution-claims.js'
import { registrationOf, sameKeys, treesOf, unlandedCommits, Unproven, verifyProposed, verifyReviewed } from './work-execution-targets.js'
import { actionOf, decisionsOn, RANK, rejectionsOf, reviewProblem, reviewsOf, same, wroteIt } from './work-execution-review-rules.js'

export const DECISIONS = ['accept_change', 'accept_findings']

// ---------------------------------------------------------------- 1. reviews
/** The reviewer submits on their own authenticated session. A submission that then fails a
 * check is kept as a rejected record, so it holds the attempt instead of disappearing. */
export function recordReview({ change }, origin, host) {
  const p = { ...host, seen: new Map() }
  const { action } = change, { targets, lane } = origin.command.change.action
  const identity = requireIdentity(p, ['review'])
  requireLane(identity, lane)
  if (!targets) throw Error('A review needs an attempt with exact targets')
  const { actor, session, job = null, model = null } = action.reviewer
  if (actor !== identity.participant || session !== identity.session || job !== (identity.job ?? null) || model !== (identity.model ?? null))
    throw Error('Reviewer does not match the authenticated session')
  const reviewer = { ...issuerOf(identity), ...(job ? { job } : {}), ...(model ? { model } : {}) }
  try {
    const problem = reviewProblem(action)
    if (problem) throw Error(problem)
    sameKeys('Reviewed and target repositories differ', targets, action.reviewed)
    const proof = verifyReviewed(p, action.reviewed, action.trees)
    return { reviewer, ...proof, pinned: [pinEvidence(p, action.report), pinEvidence(p, action.reviewer.source)] }
  } catch (error) { return { reviewer, rejected: error.message.slice(0, 500) } }
}

// The commits, trees, registration and report behind a review, all read again. The report is
// judged by its bytes alone: a touched file changes nothing, a replaced one is not relied on.
export function verifyReliance(p, row) {
  const { reviewed, report } = actionOf(row), { registration, trees, pinned } = row.detail
  try {
    if (!same(registrationOf(p, Object.keys(reviewed)), registration)) throw Error('Repository registration changed since the review')
    if (!same(treesOf(p, reviewed), trees)) throw Error('Reviewed trees cannot be reproduced')
    for (const sha of pinned) readPinned(p.evidenceDir, sha)
    if (digest(p.readEvidence(report)) !== report.sha256) throw Error('Review report changed')
  } catch (error) { throw new Unproven('review_unproven', error.message) }
}

// ---------------------------------------------------------------- 2. authors of a change
/** Every author of every unlanded commit behind the proposal and, when given, the reviewed
 * commits. The host build list is read as it is now and joined with everything the journal
 * recorded, so a late contributor counts and a removed build record does not erase one. */
export function changeContributors(p, subject, events, { targets, merge, reviewed }) {
  const recorded = [contributorsOf(events), ...events.filter(e => DECISIONS.includes(actionOf(e)?.op)).map(e => e.detail.contributors)]
  return Object.fromEntries(Object.keys(targets).sort().map(name => {
    const heads = [targets[name], reviewed?.[name]].filter(Boolean)
    return [name, Object.fromEntries(unlandedCommits(p, name, heads, merge[name].expectedBase).sort().map(commit => {
      const known = [...currentBuilds(p, subject, name, commit), ...recorded.flatMap(r => r[name]?.[commit] ?? [])]
      if (!known.length) throw new Unproven('authorship_unknown', 'Authorship is unknown for ' + commit + ' in ' + name)
      const distinct = new Map(known.map(a => [fingerprint(a), a]))
      return [commit, [...distinct.keys()].sort().map(k => distinct.get(k))]
    }))]
  }))
}

function currentBuilds(p, subject, name, commit) {
  try { return coveringBuilds(p, subject, name, commit) } catch (error) { throw new Unproven('authorship_unknown', error.message) }
}

// ---------------------------------------------------------------- 3. host review policy
/** The host pins which severities block and how far a lead may accept. Missing or
 * contradictory settings refuse. No default is assumed. */
export function reviewPolicyOf(p) {
  const policy = p.execution?.reviewPolicy
  if (!policy) throw new Unproven('policy_unavailable', 'No review policy at this host')
  try { validateExecution('reviewPolicy', policy) } catch (error) { throw new Unproven('policy_unavailable', error.message) }
  if (policy.blockingSeverities.some(s => RANK[s] <= RANK[policy.leadAcceptsUpTo]))
    throw new Unproven('policy_unavailable', 'Review policy lets a lead accept a blocking severity')
  return policy
}

const mayAccept = (severity, policy) => severity !== 'HIGH' && RANK[severity] <= RANK[policy.leadAcceptsUpTo]
const holdsOpen = (severity, policy) => RANK[severity] >= RANK.MEDIUM || policy.blockingSeverities.includes(severity)

// ---------------------------------------------------------------- 4. lead decisions
/** One verifier for the preview and the submit. The digest covers all it read. */
export function verifyDecision(command, events, origin, view, host) {
  const p = { ...host, seen: new Map() }
  const { context, change: { action, attempt } } = command, { targets, merge, lane } = origin.command.change.action
  const lead = requireIdentity(p, ['lead'])
  requireLane(lead, lane)
  const review = reviewsOf(events, attempt).find(e => e.receipt.event === action.reviewEvent)
  if (!review) throw Error('Decision names no review of this attempt')
  const policy = reviewPolicyOf(p), reviewed = actionOf(review).reviewed
  if (action.op === 'accept_change') checkChange(action, reviewed, targets)
  const proof = verifyProposed(p, targets, merge, landedIn(events, attempt))
  verifyReliance(p, review)
  const contributors = changeContributors(p, context.subject, events, { targets, merge, reviewed })
  if (wroteIt(lead, contributors, view?.participant)) throw Error('Only a non-author lead may accept this change')
  if (action.op === 'accept_findings')
    checkFindings(action, review, targets, policy, findingDecisions(events, review, proof, contributors, view?.participant))
  const detail = { acceptedBy: issuerOf(lead), ...proof, contributors, pinned: review.detail.pinned }
  return { ...detail, previewDigest: fingerprint({ command, detail, targets, merge, roles: lead.roles, lanes: lead.lanes,
    review: { event: review.receipt.event, detail: review.detail }, request: origin.receipt.event,
    stops: matchingStops(p.all, targetOf(origin)).map(s => s.event), policy: { revision: p.policyRevision, review: policy } }) }
}

function checkChange(action, reviewed, targets) {
  if (!same(action.reviewed, reviewed)) throw Error('Decision names other commits than its review')
  if (!same(action.accepted, targets)) throw Error('Decision is not on the exact targets of its attempt')
  if (same(action.reviewed, action.accepted)) throw Error('No difference to accept')
}

/** Preview, submission and readback use the same current contributor evidence. */
function findingDecisions(events, review, proposal, contributors, executor) {
  return decisionsOn(events, review.receipt.event, 'accept_findings')
    .filter(e => same(e.detail.registration, proposal.registration) && !wroteIt(e.detail.acceptedBy, contributors, executor))
}

function checkFindings(action, review, targets, policy, decisions) {
  if (!same(action.targets, targets)) throw Error('Decision is not on the exact targets of its attempt')
  const open = new Map(actionOf(review).findings.items.map(i => [i.id, i.severity]))
  for (const decision of decisions) for (const id of actionOf(decision).findings) open.delete(id)
  for (const id of action.findings) {
    if (!open.has(id)) throw Error('Finding ' + id + ' is not open in this review')
    if (!mayAccept(open.get(id), policy)) throw Error('A lead may not accept a ' + open.get(id) + ' finding')
  }
}

// ---------------------------------------------------------------- 5. live facts for one attempt
const attempted = fn => { try { return { value: fn() } } catch (error) { return { error } } }

/** What is proved now about one attempt, and what still holds it. An empty list of holds is
 * evidence for the 1.4 decision, never an allow. Stops and refusals are reported elsewhere. */
export function reviewFacts(events, origin, host) {
  const p = { ...host, seen: new Map() }
  const { targets, merge } = origin.command.change.action, attempt = origin.issuedAttempt, holds = []
  const hold = (code, reason, review) => holds.push({ code, reason, ...(review ? { review } : {}) })
  const failed = ({ error }, code, review) => error && hold(error instanceof Unproven ? error.code : code, error.message, review)
  const policy = attempted(() => reviewPolicyOf(p)), proposal = attempted(() => verifyProposed(p, targets, merge, landedIn(events, attempt)))
  failed(policy, 'policy_unavailable')
  failed(proposal, 'targets_unproven')
  const scene = { events, p, targets, merge, subject: origin.receipt.subject, executor: events.at(-1).view?.participant,
    policy: policy.value, proposal: proposal.value }
  const own = scene.proposal ? attempted(() => changeContributors(p, scene.subject, events, scene)) : {}
  const reviews = supersede(reviewsOf(events, attempt).map(row => reviewFact(row, scene)))
  const active = reviews.filter(r => !r.superseded)
  failed([own, ...active.map(r => r.authorship)].find(r => r.error) ?? {}, 'authorship_unknown')
  for (const r of active) {
    failed(r.reliance, 'review_unproven', r.event)
    if (r.verdict === 'changes_requested') hold('changes_requested', 'The reviewer asked for changes', r.event)
    if (r.open.some(f => !policy.value || holdsOpen(f.severity, policy.value))) hold('findings_open', 'Unresolved findings', r.event)
  }
  for (const row of openRejections(events, attempt)) hold('review_rejected', row.detail.rejected, row.receipt.event)
  if (scene.proposal && !active.some(r => r.basis)) hold('review_missing', 'No review covers these exact commits')
  const facts = { attempt, requestEvent: origin.receipt.event, targets, trees: scene.proposal?.trees ?? null,
    registration: scene.proposal?.registration ?? null, contributors: own.value ?? null,
    reviews: reviews.map(({ authorship, reliance, ...r }) => r), holds }
  return { ...facts, digest: fingerprint(facts) }
}

// A rejected submission holds until the same reviewer records a valid review of this attempt.
export function openRejections(events, attempt) {
  const valid = reviewsOf(events, attempt)
  return rejectionsOf(events, attempt).filter(bad => !valid.some(ok => ok.receipt.version > bad.receipt.version &&
    ok.detail.reviewer.participant === bad.detail.reviewer.participant))
}

function reviewFact(row, scene) {
  const { p, events, targets, merge, subject, executor, proposal } = scene, action = actionOf(row), { reviewer } = row.detail
  const reliance = attempted(() => verifyReliance(p, row))
  const authorship = proposal ? attempted(() => changeContributors(p, subject, events, { targets, merge, reviewed: action.reviewed })) : {}
  const contributors = authorship.value
  // A decision stands only while its approver is still known to have written none of the change.
  const stands = e => Boolean(contributors && !reliance.error && same(e.detail.registration, proposal.registration) &&
    !wroteIt(e.detail.acceptedBy, contributors, executor))
  const acceptance = decisionsOn(events, row.receipt.event, 'accept_change').filter(stands).at(-1)?.receipt.event ?? null
  const decisions = contributors && !reliance.error ? findingDecisions(events, row, proposal, contributors, executor) : []
  const accepted = new Set(decisions.flatMap(e => actionOf(e).findings))
  const taken = ({ id, severity }) => accepted.has(id) && Boolean(scene.policy) && mayAccept(severity, scene.policy)
  // A replacement can name exactly the same findings. Keep the event that actually stands.
  const allowed = new Set(action.findings.items.filter(taken).map(f => f.id))
  const findingEvents = decisions.filter(e => actionOf(e).findings.every(id => allowed.has(id))).map(e => e.receipt.event)
  return { event: row.receipt.event, reviewer: { participant: reviewer.participant, model: reviewer.model ?? null },
    reviewerWroteChange: contributors ? wroteIt(reviewer, contributors, executor) : null, verdict: action.verdict, reviewed: action.reviewed,
    report: action.report.sha256, basis: reliance.error || !proposal ? null : basisOf(row, scene, acceptance), acceptance, findingEvents,
    open: action.findings.items.filter(i => !taken(i)), accepted: action.findings.items.filter(taken), superseded: false, authorship, reliance }
}

// Same commits, a verified replay whose recomputed trees are all identical on the current
// base, or one accepted difference. A matching message, patch or single tree is none of these.
function basisOf(row, { targets, proposal }, acceptance) {
  if (same(actionOf(row).reviewed, targets)) return 'exact'
  if (same(row.detail.registration, proposal.registration) && same(row.detail.trees, proposal.trees)) return 'replay'
  return acceptance ? 'accepted_change' : null
}

// Only the same reviewer replaces their own earlier review, by reviewing the current contents.
function supersede(reviews) {
  return reviews.map((r, i) => ({ ...r, superseded: reviews.slice(i + 1).some(later =>
    later.reviewer.participant === r.reviewer.participant && ['exact', 'replay'].includes(later.basis)) }))
}
