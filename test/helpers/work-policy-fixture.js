// COMP-WORK-CONTROL-1 slice 1.4 fixture, on top of the 1.3 workspace. A disposable execution
// policy, its bundle and the host settings that pin both. The stub answers let the mechanics
// run without Stratum. The end-to-end suite passes a real local Stratum build instead.
import { digest } from '../../lib/work-contracts.js'
import { soon } from './work-execution-fixture.js'
import { REVIEW_POLICY, reviewWorkspace } from './work-review-fixture.js'

// ---------------------------------------------------------------- 1. policy source
export const RULE = { class: 'ordinary', step: 'merge', exceptions: [], retryable: ['conflict'], retryLimit: 1,
  sticky: ['owner-word'], reviewPolicy: REVIEW_POLICY }
export const EMPTY_BUNDLE = { bundle_id: 'stub-bundle', workspace_id: 'ws', compiled_at: '2026-12-22T00:00:00.000Z',
  selector: { status: ['active'] }, rules: [] }

// ---------------------------------------------------------------- 2. workspace
/** The worker wrote every commit. `keeper` is a project owner and `relay` may only record. */
export function policyWorkspace(t, { rules = [RULE], bundle = EMPTY_BUNDLE, evaluator, filed } = {}) {
  const w = reviewWorkspace(t, { filed }), { app } = w.config, { execution } = app
  w.build('worker', { client: [w.A.client], corelib: [w.A.corelib, w.B.corelib] })
  for (const [name, roles] of Object.entries({ keeper: ['owner'], relay: ['record'] })) {
    app.participants[name] = { roles: [], routeRevision: 'r-' + name }
    execution.authority[name] = { roles, routeRevision: 'r-' + name }
    execution.sessions.push({ id: 's-' + name, participant: name, project: 'app', expires: soon(60) })
  }
  const pin = (value, name) => w.source(name, typeof value === 'string' ? value : JSON.stringify(value))
  const setPolicy = (next = rules, { from = bundle, source = {}, ...settings } = {}) => {
    execution.policy = { enabled: true, workflowRevision: 'r1', timeoutMs: 20000,
      source: pin({ workflow: 'release', workflowRevision: 'r1', workspace: 'ws', bundleId: from.bundle_id, rules: next, ...source }, 'policy-source.json'),
      bundle: pin(from, 'policy-bundle.json'), ...settings }
  }
  setPolicy()
  let count = 0
  const propose = (targets = w.B, action = {}) => w.request('ship-1', 'merge', 'merge-' + ++count, { targets, action: { merge: w.mergeOf(targets), ...action } })
  const evaluate = (origin, options = { evaluator }) =>
    w.system().evaluateExecution({ work: 'ship-1', attempt: origin.issuedAttempt.attempt }, options)
  const verdict = async (origin, options) => {
    const { entry } = await evaluate(origin, options)
    return entry.verdict + ':' + (entry.reasonCode ?? 'unavailable')
  }
  const outcome = (origin, status, code, repository = 'corelib', text = 'log ' + ++count) => {
    const evidence = w.source('outcome-' + digest(text).slice(0, 8) + '.txt', text)
    return w.follow('observer', 'ship-1', origin, 'outcome-' + ++count, { op: 'observe_outcome', requestEvent: origin.receipt.event, repository,
      result: { status, code, reason: status, evidence } })
  }
  const observe = (origin, answer, reasonCode) => w.follow('observer', 'ship-1', origin, 'observed-' + ++count, { op: 'observe_decision',
    requestEvent: origin.receipt.event, verdict: answer, reasonCode, tool: 'land_repo', toolVersion: '1', observedAt: '2026-12-22T00:00:00Z',
    evidence: w.source('tool-' + ++count + '.txt') })
  // One line of the trusted host list: what a proof file showed, for which work and commits.
  const check = (kind, status, targets = w.B, extra = {}) => {
    const file = w.source('check-' + ++count + '.txt')
    execution.checks = [...(execution.checks ?? []), { kind, status, proof: file.sha256, work: 'ship-1', project: 'app', targets, ...extra }]
    return file
  }
  const except = (actor, origin, action) => w.as(actor).submitExecution(w.command(actor, origin, action))
  const last = () => w.rows().at(-1)
  return { ...w, setPolicy, propose, evaluate, verdict, outcome, observe, check, except, last }
}

// ---------------------------------------------------------------- 3. stub answers
/** Bound to its input like the real one: a stop holds, anything else is allowed. */
export function answer({ evaluation }, change = {}) {
  const { requestEvent, evaluatedVersion, workflowRevision, bundleId, policy, facts } = evaluation
  const stops = facts.filter(f => f.entry.change.op === 'stop').map(f => f.receipt.event)
  return { requestEvent, evaluatedVersion, workflowRevision, bundleId, policy, reason: 'stub', ...(stops.length
    ? { verdict: 'hold', reasonCode: 'human_stop', evidenceEvents: [requestEvent, ...stops] }
    : { verdict: 'allow', reasonCode: 'requirements_met', evidenceEvents: facts.map(f => f.receipt.event) }), ...change }
}

/** `during` runs while Compose waits for the answer, outside its lock. */
export function stub({ during = () => {}, change } = {}) {
  const calls = []
  const evaluator = async (op, input) => {
    if (op === 'resolveExecutionRule') return JSON.parse(input.policyText).rules.find(r => r.class === input.class && r.step === input.step)
    calls.push(input)
    const reply = answer(input, typeof change === 'function' ? change(input) : change)
    await during(calls.length)
    return reply
  }
  return Object.assign(evaluator, { calls })
}
