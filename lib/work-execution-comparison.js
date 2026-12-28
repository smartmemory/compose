// COMP-WORK-CONTROL-1 1.4. A frozen decision beside what a tool was observed to decide.
// Only a pair judged on the same facts counts. What cannot be proved is reported as not
// eligible and is never counted as a match. Nothing here changes a decision.
import { fingerprint } from './work-contracts.js'
import { recordServiceFact } from './work-execution.js'
import { pinEvidence, pinnedRefs, readPinned, TERMINAL } from './work-execution-evidence.js'
import { trustedCheck } from './work-execution-exceptions.js'
import { isRequest, projectRecord } from './work-execution-records.js'
import { actionOf, same } from './work-execution-review-rules.js'
import { isControl, stopMatches, targetOf } from './work-execution-stops.js'

const flagged = new Set()

// ---------------------------------------------------------------- 1. compare
/** Service only, inside the writer lock. `correction` is a proof file that explains a
 * difference and counts only when the host lists it. `derived` is another copy of the
 * observation. The journal row stays the one that is used. */
export function compareObservation(store, all, { subject, observedEvent, correction, derived }, p) {
  if (p.actor !== p.controller) throw Error('Only the service compares decisions')
  if (p.execution?.writes === false) throw Error('Execution writes are disabled at this host')
  const events = all.filter(e => same(e.receipt.subject, subject))
  const observed = events.find(e => e.receipt.event === observedEvent && actionOf(e)?.op === 'observe_decision')
  if (!observed) throw Error('Unknown observed decision for this work')
  const origin = events.find(e => isRequest(e) && e.receipt.event === actionOf(observed).requestEvent)
  const decision = frozenDecision(events, origin, observed)
  const reason = ineligible(all, events, origin, observed, decision, p)
  if (reason) return { eligible: false, reason }
  if (derived) flagContradiction(observed, derived)
  return { eligible: true, record: record(store, all, events, { origin, observed, decision, correction }, p) }
}

// ---------------------------------------------------------------- 2. eligibility
// The latest service answer before the observation. An unavailable hold is not a decision.
function frozenDecision(events, origin, observed) {
  const last = events.slice(0, events.indexOf(observed)).filter(e => e.command.service && e.command.change.op !== 'execution_comparison' &&
    e.command.change.entry.requestEvent === origin.receipt.event).at(-1)
  return last?.command.change.op === 'execution_decision' ? last : null
}

function ineligible(all, events, origin, observed, decision, p) {
  if (!decision) return 'No frozen decision before this observation'
  const between = all.slice(all.indexOf(decision) + 1, all.indexOf(observed))
  if (between.some(row => relevant(row, origin))) return 'The facts changed between the decision and the observation'
  if (!decision.detail?.inputDigest || decision.detail.inputDigest !== observed.detail?.inputDigest)
    return 'No matching input snapshot for the decision and observation'
  const outcomes = events.filter(e => actionOf(e)?.op === 'observe_outcome' && actionOf(e).requestEvent === origin.receipt.event)
  if (actionOf(observed).verdict === 'allow') {
    const done = outcomes.filter(e => TERMINAL.includes(actionOf(e).result.status)).map(e => actionOf(e).repository)
    const missing = Object.keys(origin.command.change.action.targets ?? {}).sort().filter(name => !done.includes(name))
    if (missing.length || !done.length) return 'No recorded outcome for ' + (missing.join(', ') || 'this step')
  }
  try { for (const sha of pinnedRefs([decision, observed, ...outcomes])) readPinned(p.evidenceDir, sha) } catch (error) { return error.message }
  return null
}

// Another observation or service row judges facts and does not change them.
function relevant(row, origin) {
  if (isControl(row.command.change) && stopMatches(row.command.change.scope, targetOf(origin))) return true
  return same(row.receipt.subject, origin.receipt.subject) && !row.command.service && actionOf(row)?.op !== 'observe_decision'
}

// ---------------------------------------------------------------- 3. record
const answerOf = ({ verdict, reasonCode }) => ({ verdict, reasonCode })

function record(store, all, events, { origin, observed, decision, correction }, p) {
  const alike = same(answerOf(actionOf(observed)), answerOf(decision.command.change.entry))
  const explained = !alike && correction && verified(p, origin, observed, correction)
  const entry = { requestEvent: origin.receipt.event, observedEvent: observed.receipt.event, decisionEvent: decision.receipt.event,
    classification: alike ? 'match' : explained ? 'explained' : 'unexplained', ...(explained ? { correctionRef: correction } : {}) }
  const previous = events.filter(e => e.command.change.op === 'execution_comparison' &&
    e.command.change.entry.observedEvent === entry.observedEvent).at(-1)
  if (previous?.command.change.entry.classification === entry.classification) return projectRecord(previous)
  const pinned = explained ? [pinEvidence({ ...p, cited: pinnedRefs(all) }, correction)] : []
  return recordServiceFact(store, all, events, { subject: origin.receipt.subject, op: 'execution_comparison', entry, detail: { pinned },
    key: 'comparison-' + fingerprint({ entry, after: previous?.receipt.event ?? null }), baseVersion: events.at(-1).receipt.version }, p)
}

function verified(p, origin, observed, correction) {
  try { trustedCheck(p, origin, 'correction', 'verified', correction, { observation: observed.receipt.event }); return true } catch { return false }
}

// Once per process and observation, so a repeated reading does not flood the log.
function flagContradiction(observed, derived) {
  const { event } = observed.receipt
  if (same(answerOf(derived), answerOf(actionOf(observed))) || flagged.has(event)) return
  flagged.add(event)
  console.warn('[compose] A copy of observation ' + event + ' contradicts the journal. The journal row is used.')
}
