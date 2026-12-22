// COMP-WORK-CONTROL-1 1.3. Review rules that need only the journal.
// The same checks run at append and on replay. Findings belong to one review event, a
// decision names a review of its own attempt, and no row changes an earlier one.
import { fingerprint } from './work-contracts.js'

// ---------------------------------------------------------------- 1. rows
export const same = (a, b) => fingerprint(a) === fingerprint(b)
export const actionOf = row => row.command?.change?.op === 'execution' ? row.command.change.action : null
const isRejected = row => row.receipt.outcome === 'rejected'
const inAttempt = (row, attempt) => same(row.command.change.attempt ?? null, attempt)

/** Verified reviews of one issued attempt, in journal order. */
export const reviewsOf = (events, attempt) =>
  events.filter(e => actionOf(e)?.op === 'record_review' && !isRejected(e) && inAttempt(e, attempt))

/** Submissions by an authenticated reviewer that failed a check. They hold, and nothing else. */
export const rejectionsOf = (events, attempt) =>
  events.filter(e => actionOf(e)?.op === 'record_review' && isRejected(e) && inAttempt(e, attempt))

export const decisionsOn = (events, reviewEvent, op) =>
  events.filter(e => actionOf(e)?.op === op && actionOf(e).reviewEvent === reviewEvent)

/** Another name on an author's session is still that author. Every authorship check asks here. */
export const isAmong = (who, authors) => authors.some(a => a.actor === who.participant || a.session === who.session)

/** The executor and anyone named by actor or session in the contributor proof count as authors. */
export const wroteIt = (who, contributors, executor) => who.participant === executor ||
  Object.values(contributors).some(commits => Object.values(commits).some(authors => isAmong(who, authors)))

// ---------------------------------------------------------------- 2. findings
export const RANK = { none: 0, LOW: 1, MEDIUM: 2, HIGH: 3 }

/** Why a structured review contradicts itself, or null. Counts are recomputed from the items. */
export function reviewProblem({ verdict, findings }) {
  const { items } = findings
  if (new Set(items.map(i => i.id)).size !== items.length) return 'Finding ids are not unique in this review'
  for (const severity of ['HIGH', 'MEDIUM', 'LOW'])
    if (items.filter(i => i.severity === severity).length !== findings[severity]) return 'Finding counts do not match the list'
  if (verdict === 'pass' && items.length) return 'A pass cannot carry open findings'
  if (verdict === 'findings' && !items.length) return 'A findings verdict needs findings'
  return null
}

// ---------------------------------------------------------------- 3. replay rules
const named = who => typeof who?.participant === 'string' && typeof who.project === 'string'

/** What later rows may link to. Only a verified review can be named by a decision. */
export function reviewLink(row) {
  const action = actionOf(row)
  if (action?.op !== 'record_review' || isRejected(row)) return {}
  return { review: { reviewed: action.reviewed, findings: new Map(action.findings.items.map(i => [i.id, i.severity])), accepted: new Map() } }
}

export function admitReview(row, targets, scope, events) {
  const action = actionOf(row)
  if (action.op === 'record_review') return admitRecord(row, action)
  if (action.op !== 'accept_change' && action.op !== 'accept_findings') return
  const { detail, command: { context, change } } = row, link = events.get(action.reviewEvent)
  if (link?.scope !== scope || !link.review || link.attempt !== fingerprint(change.attempt)) throw Error('Decision names no review of this attempt')
  if (!named(detail?.acceptedBy) || detail.acceptedBy.participant !== context.actor || !detail.previewDigest) throw Error('Decision without its verified approver')
  const authors = Object.values(detail.contributors ?? {}).flatMap(commits => Object.values(commits).flat())
  if (!authors.length || wroteIt(detail.acceptedBy, detail.contributors, row.view?.participant)) throw Error('Decision by an author of the change')
  if (!same(action.op === 'accept_change' ? action.accepted : action.targets, targets ?? null)) throw Error('Decision is not on the exact targets of its attempt')
  if (action.op === 'accept_change') return admitChange(action, link.review)
  admitFindings(action, link.review, detail, row.view?.participant)
}

function admitRecord({ detail, receipt, command: { context } }, action) {
  if (!named(detail?.reviewer) || detail.reviewer.participant !== context.actor || action.reviewer.actor !== context.actor)
    throw Error('Review without its verified reviewer')
  if ((receipt.outcome === 'rejected') !== (typeof detail.rejected === 'string')) throw Error('Rejected review and its reason do not belong together')
  if (detail.rejected !== undefined) return
  const problem = reviewProblem(action)
  if (problem) throw Error(problem)
  if (!same(detail.trees, action.trees) || !detail.registration || !detail.pinned?.includes(action.report.sha256)) throw Error('Review without its verified contents')
}

function admitChange(action, review) {
  if (!same(action.reviewed, review.reviewed)) throw Error('Decision names other commits than its review')
  if (same(action.reviewed, action.accepted)) throw Error('No difference to accept')
}

/** Replay a replacement only when its recorded proof disqualifies the previous approver. */
function admitFindings(action, review, detail, executor) {
  for (const id of action.findings) {
    const previous = review.accepted.get(id)
    if (!review.findings.has(id) || (previous && !wroteIt(previous, detail.contributors, executor)))
      throw Error('Finding ' + id + ' is not open in this review')
    if (review.findings.get(id) === 'HIGH') throw Error('A HIGH finding cannot be accepted by a lead')
    review.accepted.set(id, detail.acceptedBy)
  }
}

// ---------------------------------------------------------------- 4. exceptions (1.4)
export const EXCEPTIONS = ['owner_instruction', 'paperwork_due', 'urgent_security']

/** The proof files an exception names. Each one is pinned when the exception is recorded. */
export const exceptionProof = a => a.op === 'owner_instruction' ? [a.instruction, a.mergedTests, a.provenance.source]
  : a.op === 'urgent_security' ? [a.toolFailure, a.localPass] : []

/** An exception keeps its verified recorder, its proofs and the exact targets of its attempt. */
export function admitException({ detail, command: { context, change: { action } } }, targets) {
  if (!EXCEPTIONS.includes(action.op)) return
  if (!named(detail?.by) || detail.by.participant !== context.actor) throw Error('Exception without its verified recorder')
  if (!same(action.targets, targets ?? null)) throw Error('Exception is not on the exact targets of its attempt')
  if (exceptionProof(action).some(source => !detail.pinned?.includes(source.sha256))) throw Error('Exception without its pinned proof')
}

/** Paperwork somebody still owes. Nothing closes one yet, so every one stays listed. */
export const obligationsOf = events => events.filter(e => actionOf(e)?.op === 'paperwork_due').map(e => {
  const { owed, responsible, findings = [] } = actionOf(e), { attempt, step } = e.command.change
  return { event: e.receipt.event, attempt: attempt.attempt, step, owed, responsible, findings, by: e.detail.by.participant, at: e.receipt.at, resolved: null }
})

// ---------------------------------------------------------------- 5. read model
/** Every review and decision of one work as recorded. Never a statement that it still holds. */
export function reviewHistory(events) {
  const reviews = [], acceptances = []
  for (const e of events) {
    const action = actionOf(e), base = { event: e.receipt.event, attempt: e.command.change.attempt?.attempt, step: e.command.change.step, at: e.receipt.at }
    if (action?.op === 'record_review') {
      const { participant, job, model } = e.detail.reviewer
      reviews.push({ ...base, reviewer: { participant, ...(job ? { job } : {}), ...(model ? { model } : {}) }, verdict: action.verdict,
        reviewed: action.reviewed, trees: action.trees, report: action.report.sha256, findings: action.findings, rejected: e.detail.rejected ?? null })
    }
    if (action?.op === 'accept_change' || action?.op === 'accept_findings') {
      const { op, reviewEvent, reason, reviewed, accepted, findings, targets } = action
      acceptances.push({ ...base, op, reviewEvent, reason, by: e.detail.acceptedBy.participant, trees: e.detail.trees,
        ...(op === 'accept_change' ? { reviewed, accepted } : { findings, targets }) })
    }
  }
  return { reviews, acceptances }
}
