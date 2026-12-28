// COMP-WORK-CONTROL-1 1.4. One versioned decision for one exact request.
// Compose proves the facts and checks the answer. The rules live in the declared Stratum
// package, never here. The answer is computed outside the journal lock and stored only when
// every input is still the same. A stored allow is evidence for dispatch (1.5), not permission
// to run anything offline.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { digest, fingerprint, validateExecution } from './work-contracts.js'
import { recordServiceFact } from './work-execution.js'
import { pinBytes, pinnedRefs } from './work-execution-evidence.js'
import { selectFacts } from './work-execution-facts.js'
import { isRequest, projectRecord } from './work-execution-records.js'
import { same } from './work-execution-review-rules.js'
import { isControl, stopMatches, targetOf } from './work-execution-stops.js'

const EVALUATOR = '@smartmemory/stratum/dist/policy/execution.js'
const TRIES = 3, DEFAULT_TIMEOUT_MS = 5000, MAX_TIMEOUT_MS = 60000

/** Why no decision could be made. Stored as evidence behind an unavailable hold. */
class PolicyFailure extends Error {
  constructor(code, message) { super(message); this.code = code }
}

// ---------------------------------------------------------------- 1. the packaged evaluator
/** Runs one exported function of the package in its own thread, stopped at the timeout. */
export function packageEvaluator({ entry = EVALUATOR } = {}) {
  const locate = () => { try { return createRequire(import.meta.url).resolve(entry) } catch { return null } }
  const run = (op, input, timeoutMs) => new Promise((resolve, reject) => {
    const path = locate()
    if (!path) return reject(new PolicyFailure('evaluator_missing', 'The Stratum package has no execution evaluator'))
    const worker = new Worker(new URL('./work-execution-policy-worker.js', import.meta.url), { workerData: { path, op, input }, env: {}, execArgv: [] })
    const finish = (settle, value) => { clearTimeout(timer); worker.terminate(); settle(value) }
    const failed = (code, message) => finish(reject, new PolicyFailure(code, message))
    const timer = setTimeout(() => failed('evaluator_timeout', 'No answer within ' + timeoutMs + ' ms'), timeoutMs)
    worker.once('message', ({ value, failure }) => failure ? failed(failure.code, failure.message) : finish(resolve, value))
    worker.once('error', error => failed('evaluator_failed', error.message))
    worker.once('exit', () => failed('evaluator_failed', 'The evaluator ended without an answer'))
  })
  // Part of the snapshot: other evaluator code decides again instead of repeating an old row.
  return Object.assign(run, { identity: () => { const path = locate(); return path && digest(readFileSync(path)) } })
}

// ---------------------------------------------------------------- 2. pinned policy
function readPolicy(p) {
  const { source, bundle, workflowRevision, timeoutMs = DEFAULT_TIMEOUT_MS } = p.execution.policy
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS || !workflowRevision || !source || !bundle)
    throw new PolicyFailure('policy_settings', 'The host policy settings are incomplete')
  const policyText = readPinnedInput(p, source, 'policy'), bundleText = readPinnedInput(p, bundle, 'bundle')
  try { return { policyText, bundle: JSON.parse(bundleText), policy: source, workflowRevision, timeoutMs } }
  catch { throw new PolicyFailure('bundle_unreadable', 'The policy bundle is not JSON') }
}

function readPinnedInput(p, source, name) {
  let bytes
  try { bytes = p.readEvidence(source) } catch (error) { throw new PolicyFailure(name + '_unreadable', error.message) }
  if (digest(bytes) !== source.sha256) throw new PolicyFailure(name + '_digest', 'The ' + name + ' does not match its pinned digest')
  return bytes.toString('utf8')
}

// ---------------------------------------------------------------- 3. the snapshot
/** Every input of one evaluation, read under the writer lock. The digest changes when any
 * relevant fact, proof or setting changes, also when the work version does not. */
function capture(all, { subject, attempt }, p, evaluator) {
  if (p.actor !== p.controller) throw Error('Only the service evaluates an execution request')
  if (p.execution?.policy?.enabled !== true) throw Error('Policy evaluation is not enabled at this host')
  if (p.execution.writes === false) throw Error('Execution writes are disabled at this host')
  const events = all.filter(e => same(e.receipt.subject, subject))
  const origin = events.find(e => isRequest(e) && e.issuedAttempt.attempt === attempt)
  if (!origin) throw Error('Unknown attempt for this work')
  const inputs = readInputs(all, events, origin, p)
  const snapshot = fingerprint({ inputs: inputs.inputDigest, evaluator: evaluator.identity?.() ?? null })
  const last = events.filter(e => e.command.service && e.command.change.entry.requestEvent === origin.receipt.event &&
    e.command.change.op !== 'execution_comparison').at(-1) ?? null
  return { all, events, origin, ...inputs, snapshot, last, version: events.at(-1).receipt.version, p }
}

/** The digest a decision must still have when its permission is used. Same reads as `capture`. */
export function snapshotOf(all, events, origin, p, evaluator) {
  const { inputDigest } = readInputs(all, events, origin, { ...p, actor: p.controller })
  return fingerprint({ inputs: inputDigest, evaluator: evaluator.identity?.() ?? null })
}

/** Compare what the two systems judged. Only the service decision cache also depends on evaluator code. */
function readInputs(all, events, origin, p) {
  const { rows, proof } = selectFacts(all, events, origin, p)
  let policy = null, failure = null
  try { policy = readPolicy(p) } catch (error) { failure = asFailure(error) }
  const names = Object.keys(origin.command.change.action.targets ?? {}), { repositories = {} } = p.execution
  // A stop that came and went leaves no fact, but it does end the decision made before it.
  const controls = all.filter(e => isControl(e.command.change) && stopMatches(e.command.change.scope, targetOf(origin))).map(e => e.receipt.event)
  const inputDigest = fingerprint({ request: origin.receipt.event, facts: rows.map(e => e.receipt.event), controls, proof, failure,
    settings: p.execution.policy, reviewPolicy: p.execution.reviewPolicy ?? null, revision: p.policyRevision,
    repositories: names.map(name => repositories[name] ?? null) })
  return { rows, proof, policy, failure, inputDigest }
}

/** Freeze the observer's inputs under the same lock as its row. Unpaired observations still belong in history. */
export function observationInputs(events, origin, p) {
  if (!p.execution?.policy?.enabled || !events.some(e => e.command.change.op === 'execution_decision' &&
    e.command.change.entry.requestEvent === origin.receipt.event)) return null
  const inputs = readInputs(p.all, events, origin, p)
  return inputs.failure ? null : inputs.inputDigest
}

const asFailure = error => ({ code: typeof error?.code === 'string' ? error.code : 'evaluator_failed', message: String(error?.message ?? error).slice(0, 500) })

// ---------------------------------------------------------------- 4. the answer
async function decide(scene, evaluator) {
  const { origin, rows, proof, policy, failure, version } = scene
  if (failure) return { failure }
  const { policyText, bundle, workflowRevision, timeoutMs } = policy, { subject } = origin.receipt, { step, action } = origin.command.change
  const input = { policyText, policy: policy.policy, workflowRevision, bundle }
  try {
    const rule = await evaluator('resolveExecutionRule', { ...input, workspace: subject.workspace, class: action.class, step }, timeoutMs)
    const evaluation = validateExecution('evaluation', { subject, requestEvent: origin.receipt.event, evaluatedVersion: version, workflowRevision,
      bundleId: bundle?.bundle_id, policy: policy.policy, rule, facts: rows.map(projectRecord) })
    if (rule.class !== action.class || rule.step !== step) throw new PolicyFailure('answer_unbound', 'The resolved rule is for other work')
    // No service of ours proves bundle rules yet. The evaluator holds when one applies.
    const decision = await evaluator('evaluateExecution', { evaluation, bundle, policyText, proof, ruleVerdicts: [] }, timeoutMs)
    return { decision: checkAnswer(decision, evaluation, proof) }
  } catch (error) { return { failure: asFailure(error) } }
}

/** The answer must be about exactly this input. An allow must have read every fact. */
function checkAnswer(decision, evaluation, proof) {
  const refuse = message => { throw new PolicyFailure('answer_unbound', message) }
  validateExecution('decision', decision)
  for (const key of ['requestEvent', 'evaluatedVersion', 'workflowRevision', 'bundleId', 'policy'])
    if (!same(decision[key], evaluation[key])) refuse('The answer has another ' + key)
  const given = evaluation.facts.map(f => f.receipt.event), cited = decision.evidenceEvents
  if (!cited.includes(evaluation.requestEvent) || cited.some(event => !given.includes(event))) refuse('The answer cites evidence it was not given')
  if (decision.verdict !== 'allow') return decision
  if (given.some(event => !cited.includes(event))) refuse('The allow does not cite every fact')
  if (proof.unproven.length || evaluation.facts.some(f => f.entry.change.op === 'stop')) refuse('The allow ignores a stop or a missing proof')
  return decision
}

// ---------------------------------------------------------------- 5. recording
// The key covers the snapshot and the previous result, so a stop that comes and goes gets
// a new row while a repeated question does not.
function record(store, { all, events, origin, snapshot, inputDigest, last, version, p }, { decision, failure }) {
  const { event } = origin.receipt, pinned = []
  const entry = decision ?? unavailable({ event, snapshot, version, failure }, p, all, pinned)
  if (last?.detail?.snapshot === snapshot && same(outcomeOf(last.command.change.entry), outcomeOf(entry))) return projectRecord(last)
  const key = 'policy-' + fingerprint({ event, snapshot, version, after: last?.receipt.event ?? null, outcome: outcomeOf(entry) })
  return recordServiceFact(store, all, events, { subject: origin.receipt.subject, key, baseVersion: version,
    op: decision ? 'execution_decision' : 'execution_unavailable', entry, detail: { snapshot, inputDigest, pinned } }, p)
}

const outcomeOf = ({ evaluatedVersion, ...rest }) => rest

function unavailable({ event, snapshot, version, failure }, p, all, pinned) {
  const bytes = Buffer.from(JSON.stringify({ requestEvent: event, snapshot, ...failure }))
  pinned.push(pinBytes({ ...p, cited: pinnedRefs(all) }, bytes))
  return { requestEvent: event, evaluatedVersion: version, verdict: 'hold', reason: 'No policy decision: ' + failure.code,
    failure: { locator: 'policy-failure:' + failure.code, sha256: pinned[0] } }
}

// ---------------------------------------------------------------- 6. evaluate
const decided = ({ last, snapshot }) => last?.command.change.op === 'execution_decision' && last.detail?.snapshot === snapshot
const moved = (before, now) => before.version !== now.version || before.snapshot !== now.snapshot

/** `locked(fn)` runs `fn(store, all, p)` under the writer lock. The answer is awaited outside
 * it. An input that changed meanwhile discards the answer and starts over, at most TRIES times. */
export async function evaluateAttempt(target, { locked, evaluator = packageEvaluator() }) {
  let scene = locked((store, all, p) => capture(all, target, p, evaluator))
  for (let attempt = 1; ; attempt++) {
    if (decided(scene)) return projectRecord(scene.last)
    const result = await decide(scene, evaluator)
    const { row, now } = settle(locked, target, evaluator, scene, result, attempt === TRIES)
    if (row) return row
    scene = now
  }
}

// A result that could not be stored is an error with one warning, never an answer.
function settle(locked, target, evaluator, scene, result, final) {
  try {
    return locked((store, all, p) => {
      const now = capture(all, target, p, evaluator)
      if (!moved(scene, now)) return { row: record(store, now, result) }
      if (!final) return { now }
      return { row: record(store, now, { failure: { code: 'unstable_inputs', message: 'The facts changed during every evaluation' } }) }
    })
  } catch (error) {
    console.warn('[compose] Policy result NOT recorded: ' + error.message)
    throw error
  }
}
