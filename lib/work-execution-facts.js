// COMP-WORK-CONTROL-1 1.4. The verified facts one policy evaluation may read.
// Everything is proved again here on each capture. What cannot be proved is passed on as
// unproven, which always holds. An observer's verdict is never one of these facts.
import { checkRequest } from './work-execution.js'
import { contributorsOf, coveringBuilds, readPinned } from './work-execution-evidence.js'
import { standingException } from './work-execution-exceptions.js'
import { changeContributors, openRejections, reviewFacts, verifyReliance } from './work-execution-review.js'
import { actionOf, EXCEPTIONS, reviewsOf, same } from './work-execution-review-rules.js'
import { isRequest } from './work-execution-records.js'
import { matchingStops, targetOf } from './work-execution-stops.js'

// ---------------------------------------------------------------- 1. selection
const RESULTS = ['observe_outcome', 'claim_dispatch', 'report_outcome', 'correct_outcome']
// Review holds that are missing proof. The others are for the policy to decide.
const NOT_PROVED = ['policy_unavailable', 'targets_unproven', 'base_moved', 'authorship_unknown', 'review_unproven']

/** Journal rows and live proof for one request, in journal order. */
export function selectFacts(all, events, origin, host) {
  const p = { ...host, seen: new Map() }, unproven = []
  const view = events.at(-1).view, prove = (code, fn) => { try { fn() } catch (error) { unproven.push({ code, reason: error.message }) } }
  prove('request_unproven', () => checkRequest(origin.command, view, { ...p, actor: origin.receipt.actor }))
  const change = origin.command.change.step === 'merge'
    ? mergeProof(events, origin, p, unproven) : stepProof(events, origin, p, prove)
  const results = events.filter(e => RESULTS.includes(actionOf(e)?.op))
  const tried = new Set(results.map(e => e.command.change.attempt.attempt)), known = new Set(results.map(e => e.receipt.event))
  const keep = new Set([origin.receipt.event, ...known, ...change.reviews,
    ...matchingStops(all, targetOf(origin)).map(s => s.event),
    ...events.filter(e => isRequest(e) && tried.has(e.issuedAttempt.attempt)).map(e => e.receipt.event),
    ...events.filter(e => actionOf(e)?.op === 'clear_refusal' && known.has(actionOf(e).refusalEvent)).map(e => e.receipt.event),
    ...events.filter(e => actionOf(e)?.op === 'record_authorship').map(e => e.receipt.event),
    ...events.filter(e => EXCEPTIONS.includes(actionOf(e)?.op) && inAttempt(e, origin) && standingException(e, events, origin, p)).map(e => e.receipt.event)])
  const rows = all.filter(e => keep.has(e.receipt.event))
  prove('evidence_unproven', () => { for (const sha of new Set(rows.flatMap(e => e.detail?.pinned ?? []))) readPinned(p.evidenceDir, sha) })
  return { rows, proof: { contributors: change.contributors, executor: view?.participant ?? origin.receipt.actor, unproven } }
}

const inAttempt = (row, origin) => same(row.command.change.attempt, origin.issuedAttempt)

// ---------------------------------------------------------------- 2. merge requests
// The 1.3 facts decide what still stands. Authors of a reviewed commit that is no longer
// proposed count too, so nobody becomes independent by rewriting the change.
function mergeProof(events, origin, p, unproven) {
  const { targets, merge } = origin.command.change.action, facts = reviewFacts(events, origin, p)
  for (const { code, reason } of facts.holds) if (NOT_PROVED.includes(code)) unproven.push({ code, reason })
  const active = facts.reviews.filter(r => !r.superseded)
  const reviews = [...active.flatMap(r => [r.event, ...(r.acceptance ? [r.acceptance] : [])]), ...openRejections(events, origin.issuedAttempt).map(e => e.receipt.event),
    ...events.filter(e => actionOf(e)?.op === 'accept_findings' && inAttempt(e, origin) && stands(actionOf(e), active)).map(e => e.receipt.event)]
  const authors = unproven.length ? facts.contributors ?? {}
    : active.map(r => changeContributors(p, origin.receipt.subject, events, { targets, merge, reviewed: r.reviewed })).reduce(join, facts.contributors ?? {})
  return { reviews, contributors: authors }
}

function stands({ reviewEvent, findings }, active) {
  const accepted = active.find(r => r.event === reviewEvent)?.accepted.map(f => f.id) ?? []
  return findings.every(id => accepted.includes(id))
}

function join(into, more) {
  const out = structuredClone(into)
  for (const [name, commits] of Object.entries(more)) out[name] = { ...out[name], ...commits }
  return out
}

// ---------------------------------------------------------------- 3. every other step
function stepProof(events, origin, p, prove) {
  const { targets = {} } = origin.command.change.action, { subject } = origin.receipt, recorded = contributorsOf(events), contributors = {}
  prove('authorship_unknown', () => {
    for (const [name, commit] of Object.entries(targets)) {
      const known = [...coveringBuilds(p, subject, name, commit), ...(recorded[name]?.[commit] ?? [])]
      if (known.length) contributors[name] = { [commit]: known.filter((a, i) => known.findIndex(b => same(a, b)) === i) }
    }
  })
  // The same reviewer replaces an earlier review by reviewing the current commits.
  const valid = reviewsOf(events, origin.issuedAttempt), newer = (row, later) => same(actionOf(later).reviewed, targets) &&
    later.detail.reviewer.participant === row.detail.reviewer.participant
  const active = valid.filter((row, i) => !valid.slice(i + 1).some(later => newer(row, later)))
  for (const row of active) prove('review_unproven', () => verifyReliance(p, row))
  return { reviews: [...active, ...openRejections(events, origin.issuedAttempt)].map(e => e.receipt.event), contributors }
}
