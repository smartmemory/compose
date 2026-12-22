// COMP-WORK-CONTROL-1 Phase 1 slice 1.4: one versioned decision from proved facts.
// Section 1 to 4 use stub answers, so they check what Compose itself guarantees. Section 5
// runs the real evaluator from a packed Stratum build named by STRATUM_POLICY_BUILD, or from
// the declared package once it ships one. Disposable workspaces only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { digest } from '../lib/work-contracts.js'
import { packageEvaluator } from '../lib/work-execution-policy.js'
import { policyWorkspace, RULE, stub } from './helpers/work-policy-fixture.js'
import { listed } from './helpers/work-review-fixture.js'

const service = w => w.rows().filter(row => row.command.service)
const quiet = t => t.mock.method(console, 'warn', () => {})

// ---------------------------------------------------------------- 1. the delayed answer
test('a stop recorded by another controller while the answer is computed discards the allow and holds', async t => {
  const w = policyWorkspace(t), origin = w.propose(), version = w.version('ship-1')
  let stop
  const evaluator = stub({ during: call => { if (call === 1) stop = w.stop('lead', { workspace: 'ws' }, 'kill') } })
  const held = await w.evaluate(origin, { evaluator })
  assert.equal(evaluator.calls.length, 2)
  assert.equal(held.entry.evaluatedVersion, version, 'the work version never moved')
  assert.equal(held.receipt.version, version + 1)
  assert.equal(held.entry.verdict, 'hold')
  assert.deepEqual([...held.entry.evidenceEvents].sort(), [origin.receipt.event, stop.receipt.event].sort())
  assert.equal(service(w).length, 1, 'the stale allow was never written')
  // A restarted reader replays a decision that cites a workspace stop.
  assert.deepEqual(w.as('lead').status('ship-1').executions.at(-1), held)
})

test('a policy replaced while the answer is computed discards the allow, and the new policy decides', async t => {
  const w = policyWorkspace(t), origin = w.propose(), before = w.config.app.execution.policy.source.sha256
  const evaluator = stub({ during: call => { if (call === 1) { w.setPolicy([{ ...RULE, retryLimit: 2 }]); w.system() } } })
  const { entry } = await w.evaluate(origin, { evaluator })
  assert.equal(evaluator.calls.length, 2)
  assert.notEqual(entry.policy.sha256, before)
  assert.equal(entry.policy.sha256, w.config.app.execution.policy.source.sha256)
  assert.equal(evaluator.calls[1].evaluation.rule.retryLimit, 2)
  assert.equal(service(w).length, 1)
})

test('inputs that never settle end in an unavailable hold, not an allow', async t => {
  const w = policyWorkspace(t), origin = w.propose()
  const evaluator = stub({ during: call => { w.stop('lead', { workspace: 'ws' }, 'kill-' + call) } })
  const { entry } = await w.evaluate(origin, { evaluator })
  assert.deepEqual([entry.verdict, 'failure' in entry, evaluator.calls.length], ['hold', true, 3])
  assert.equal(service(w).length, 1)
})

// ---------------------------------------------------------------- 2. one row per snapshot
test('the same facts give the same row; its own decision is not a change; a cleared stop gets a fresh one', async t => {
  const w = policyWorkspace(t), origin = w.propose(), evaluator = stub()
  const first = await w.evaluate(origin, { evaluator })
  assert.deepEqual(await w.evaluate(origin, { evaluator }), first)
  assert.deepEqual([evaluator.calls.length, service(w).length], [1, 1])
  // An observer's verdict is never an input to our own decision.
  w.observe(origin, 'refuse', 'missing-review')
  assert.deepEqual(await w.evaluate(origin, { evaluator }), first)
  const stop = w.stop('lead', { workspace: 'ws' }, 'kill')
  assert.equal((await w.evaluate(origin, { evaluator })).entry.verdict, 'hold')
  w.clear('lead', stop, 'resume')
  const again = await w.evaluate(origin, { evaluator })
  assert.equal(again.entry.verdict, 'allow')
  assert.notEqual(again.receipt.event, first.receipt.event)
  assert.equal(service(w).length, 3)
})

test('a stop for another lane or repository does not reach this request', async t => {
  const w = policyWorkspace(t), origin = w.propose({ client: w.B.client }), evaluator = stub()
  w.stop('lead', { workspace: 'ws', lane: 'fast' }, 'lane')
  w.stop('lead', { workspace: 'ws', repositories: ['corelib'] }, 'repo')
  assert.equal((await w.evaluate(origin, { evaluator })).entry.verdict, 'allow')
  assert.ok(evaluator.calls[0].evaluation.facts.every(f => f.entry.change.op !== 'stop'))
})

test('only the service evaluates, only when the host enables it, and nothing is written otherwise', async t => {
  const w = policyWorkspace(t), origin = w.propose(), before = w.journal(), evaluator = stub()
  const ask = { work: 'ship-1', attempt: origin.issuedAttempt.attempt }
  await assert.rejects(w.as('worker').evaluateExecution(ask, { evaluator }), /Only the service/)
  await assert.rejects(w.system().evaluateExecution({ ...ask, attempt: 'guess' }, { evaluator }), /Unknown attempt/)
  w.config.app.execution.policy.enabled = false
  await assert.rejects(w.evaluate(origin, { evaluator }), /not enabled/)
  delete w.config.app.execution.policy
  await assert.rejects(w.evaluate(origin, { evaluator }), /not enabled/)
  w.setPolicy()
  w.config.app.execution.writes = false
  await assert.rejects(w.evaluate(origin, { evaluator }), /Execution writes are disabled/)
  assert.equal(w.journal(), before)
})

// ---------------------------------------------------------------- 3. unavailable
test('a policy that cannot be resolved is a hold with its failure kept; a repaired one decides', async t => {
  const w = policyWorkspace(t), origin = w.propose(), evaluator = stub(), good = w.config.app.execution.policy
  const failure = async (policy, evaluate = evaluator) => {
    w.config.app.execution.policy = policy
    const { entry, receipt } = await w.evaluate(origin, { evaluator: evaluate })
    assert.equal(entry.verdict, 'hold')
    const kept = readFileSync(join(w.dir, 'evidence', entry.failure.sha256))
    assert.equal(digest(kept), entry.failure.sha256)
    return { code: JSON.parse(kept).code, event: receipt.event }
  }
  const wrong = { locator: good.source.locator, sha256: 'f'.repeat(64) }
  assert.equal((await failure({ ...good, source: wrong })).code, 'policy_digest')
  assert.equal((await failure({ ...good, bundle: { ...good.bundle, sha256: 'f'.repeat(64) } })).code, 'bundle_digest')
  assert.equal((await failure({ ...good, bundle: w.source('broken.json', '{') })).code, 'bundle_unreadable')
  assert.equal((await failure({ ...good, timeoutMs: 0 })).code, 'policy_settings')
  const missing = packageEvaluator({ entry: '@smartmemory/not-a-package/execution.js' })
  const absent = await failure(good, missing)
  assert.equal(absent.code, 'evaluator_missing')
  // The same failure on the same facts is one row, and it never blocks a later attempt.
  assert.equal((await failure(good, missing)).event, absent.event)
  assert.equal(w.system().verifyEvidence() > 0, true)
  assert.equal((await w.evaluate(origin, { evaluator })).entry.verdict, 'allow')
})

test('the packaged evaluator runs in its own thread: a module without it, a crash and a loop all hold', async t => {
  const w = policyWorkspace(t), origin = w.propose()
  const module = (name, text) => { const path = join(w.parent, name + '.mjs'); writeFileSync(path, text); return packageEvaluator({ entry: path }) }
  const code = async evaluator => JSON.parse(readFileSync(join(w.dir, 'evidence', (await w.evaluate(origin, { evaluator })).entry.failure.sha256))).code
  assert.equal(await code(module('empty', 'export const other = 1')), 'evaluator_missing')
  assert.equal(await code(module('crash', 'export function resolveExecutionRule() { throw Object.assign(Error("two rules"), { code: "rule_ambiguous" }) }')), 'rule_ambiguous')
  w.config.app.execution.policy.timeoutMs = 300
  assert.equal(await code(module('loop', 'export function resolveExecutionRule() { for (;;); }')), 'evaluator_timeout')
})

test('an answer that is not bound to its own input is never stored as a decision', async t => {
  const w = policyWorkspace(t), origin = w.propose(), other = w.propose(w.A)
  const answers = { foreign: { evidenceEvents: [origin.receipt.event, 'invented'] }, unread: { evidenceEvents: [origin.receipt.event, other.receipt.event] },
    norequest: { verdict: 'hold', evidenceEvents: ['invented'] }, version: { evaluatedVersion: 1 }, bundle: { bundleId: 'other' },
    workflow: { workflowRevision: 'r2' }, policy: { policy: { locator: 'x', sha256: 'e'.repeat(64) } }, request: { requestEvent: other.receipt.event },
    extra: { note: 'trust me' }, partial: { evidenceEvents: [origin.receipt.event] } }
  w.review(origin, w.B)
  for (const [name, change] of Object.entries(answers))
    assert.equal('failure' in (await w.evaluate(origin, { evaluator: stub({ change }) })).entry, true, name)
  // An allow over an active stop is refused whatever the evaluator says.
  w.stop('lead', { work: w.subject('ship-1') }, 'mine')
  const allow = ({ evaluation }) => ({ verdict: 'allow', evidenceEvents: evaluation.facts.map(f => f.receipt.event) })
  assert.equal('failure' in (await w.evaluate(origin, { evaluator: stub({ change: allow }) })).entry, true)
  assert.ok(service(w).every(row => row.command.change.op === 'execution_unavailable'))
})

test('a result that cannot be stored is an error with one warning, never an answer', async t => {
  const w = policyWorkspace(t), origin = w.propose(), file = join(w.dir, 'events.jsonl'), warn = quiet(t), before = w.journal()
  const evaluator = stub({ during: () => chmodSync(file, 0o400) })
  await assert.rejects(w.evaluate(origin, { evaluator }), /EACCES/)
  chmodSync(file, 0o600)
  assert.equal(warn.mock.callCount(), 1)
  assert.match(warn.mock.calls[0].arguments[0], /Policy result NOT recorded/)
  assert.equal(w.journal(), before)
})

test('what Compose could not prove reaches the evaluator as unproven, with no invented contributors', async t => {
  const w = policyWorkspace(t), origin = w.propose(), evaluator = stub()
  const codes = async () => { await w.evaluate(origin, { evaluator }); return evaluator.calls.at(-1).proof.unproven.map(u => u.code) }
  assert.deepEqual(await codes(), [])
  assert.deepEqual(evaluator.calls[0].proof.contributors.corelib[w.B.corelib].map(a => a.actor), ['worker'])
  const builds = w.config.app.execution.builds.splice(0)
  assert.deepEqual(await codes(), ['authorship_unknown'])
  w.config.app.execution.builds.push(...builds)
  const { executionApprovals } = w.config.app
  w.config.app.executionApprovals = []
  assert.deepEqual(await codes(), ['request_unproven'])
  w.config.app.executionApprovals = executionApprovals
  const landed = w.review(origin, w.B)
  rmSync(join(w.dir, 'evidence', landed.entry.change.action.report.sha256))
  assert.deepEqual(await codes(), ['review_unproven', 'evidence_unproven'])
})

// ---------------------------------------------------------------- 4. observation is not permission
test('A13: compare the policy and facts at observation time, even after they change back', async t => {
  const w = policyWorkspace(t), origin = w.propose(), evaluator = stub()
  const original = w.config.app.execution.policy.source.sha256
  await w.evaluate(origin, { evaluator })
  w.setPolicy([{ ...RULE, retryLimit: 4 }])
  assert.notEqual(w.config.app.execution.policy.source.sha256, original)
  const changed = w.observe(origin, 'allow', 'requirements_met')
  w.setPolicy()
  w.build('second', { client: [w.B.client] })
  const differentAuthors = w.observe(origin, 'allow', 'requirements_met')
  w.config.app.execution.builds.pop()
  const unchanged = w.observe(origin, 'allow', 'requirements_met')
  for (const repo of ['client', 'corelib']) w.outcome(origin, 'failed', 'conflict', repo)
  const compare = row => w.system().compareExecution({ work: 'ship-1', observedEvent: row.receipt.event })
  const before = w.journal()
  for (const row of [changed, differentAuthors]) assert.equal(compare(row).eligible, false)
  assert.equal(w.journal(), before)
  w.setPolicy([{ ...RULE, retryLimit: 2 }])
  assert.equal(compare(unchanged).record.entry.classification, 'match')
})

test('A13: a frozen decision is compared with a later observation; only a verified correction explains a difference', async t => {
  const w = policyWorkspace(t), evaluator = stub()
  const pair = async (verdict, code) => {
    const origin = w.propose(), decision = await w.evaluate(origin, { evaluator })
    return { origin, decision, observed: w.observe(origin, verdict, code) }
  }
  const compare = (observed, extra = {}) => w.system().compareExecution({ work: 'ship-1', observedEvent: observed.receipt.event, ...extra })
  const same = await pair('allow', 'requirements_met')
  assert.deepEqual(compare(same.observed), { eligible: false, reason: 'No recorded outcome for client, corelib' })
  for (const repository of ['client', 'corelib']) w.outcome(same.origin, 'failed', 'conflict', repository)
  const matched = compare(same.observed)
  assert.deepEqual([matched.record.entry.classification, matched.record.entry.decisionEvent], ['match', same.decision.receipt.event])
  assert.deepEqual(compare(same.observed), matched)

  const differs = await pair('refuse', 'missing-review')
  assert.equal(compare(differs.observed).record.entry.classification, 'unexplained')
  const claim = w.source('claim.txt')
  assert.equal(compare(differs.observed, { correction: claim }).record.entry.classification, 'unexplained', 'nobody verified this correction')
  const checked = w.check('correction', 'verified', w.B, { observation: differs.observed.receipt.event })
  const explained = compare(differs.observed, { correction: checked }).record
  assert.deepEqual([explained.entry.classification, explained.entry.correctionRef], ['explained', checked])
  assert.throws(() => w.as('worker').compareExecution({ work: 'ship-1', observedEvent: differs.observed.receipt.event }), /Only the service/)
})

test('A13: a pair that cannot be proved is not counted, and a contradicting copy is flagged once', async t => {
  const w = policyWorkspace(t), evaluator = stub(), warn = quiet(t)
  const compare = (observed, extra = {}) => w.system().compareExecution({ work: 'ship-1', observedEvent: observed.receipt.event, ...extra })
  const origin = w.propose(), early = w.observe(origin, 'refuse', 'x')
  assert.match(compare(early).reason, /No frozen decision/)
  await w.evaluate(origin, { evaluator })
  assert.match(compare(early).reason, /No frozen decision/)
  // A stop between the decision and the observation means they judged different facts.
  const stop = w.stop('lead', { workspace: 'ws' }, 'kill')
  assert.match(compare(w.observe(origin, 'refuse', 'x')).reason, /changed between/)
  w.clear('lead', stop, 'resume')
  await w.evaluate(origin, { evaluator })
  const late = w.observe(origin, 'refuse', 'x')
  rmSync(join(w.dir, 'evidence', late.entry.change.action.evidence.sha256))
  assert.match(compare(late).reason, /Pinned evidence missing/)
  const good = w.observe(origin, 'refuse', 'x'), derived = { verdict: 'allow', reasonCode: 'requirements_met' }
  assert.equal(compare(good, { derived }).record.entry.classification, 'unexplained')
  compare(good, { derived })
  assert.equal(warn.mock.callCount(), 1)
  assert.throws(() => w.system().recordServiceFact({ work: 'ship-1', key: 'forced', baseVersion: w.version('ship-1'), op: 'execution_comparison',
    entry: { requestEvent: origin.receipt.event, observedEvent: good.receipt.event, decisionEvent: compare(good).record.entry.decisionEvent, classification: 'match' } }),
  /does not match/)
})

// ---------------------------------------------------------------- 5. the real evaluator
const DECLARED = '@smartmemory/stratum/dist/policy/execution.js'
function build() {
  for (const entry of [process.env.STRATUM_POLICY_BUILD, DECLARED].filter(Boolean)) {
    try { return createRequire(import.meta.url).resolve(entry) } catch { /* next */ }
  }
  return null
}
const ENTRY = build()
const skip = ENTRY ? false : 'No Stratum build with the execution evaluator. Set STRATUM_POLICY_BUILD to its dist/policy/execution.js.'
async function real(t, options = {}) {
  const { bundleIdForRules } = await import(pathToFileURL(join(ENTRY, '../bundle.js')).href)
  const bundle = { bundle_id: bundleIdForRules([]), workspace_id: 'ws', compiled_at: '2026-12-22T00:00:00.000Z', selector: { status: ['active'] }, rules: [] }
  return policyWorkspace(t, { bundle, evaluator: packageEvaluator({ entry: ENTRY }), ...options })
}

test('real: an exact independent review is allowed at N and recorded at N+1; other reviews hold', { skip }, async t => {
  const w = await real(t), origin = w.propose()
  assert.equal(await w.verdict(origin), 'hold:review_missing')
  w.review(origin, w.A)
  assert.equal(await w.verdict(origin), 'hold:review_missing')
  w.review(origin, w.B)
  const version = w.version('ship-1'), allowed = await w.evaluate(origin)
  assert.deepEqual([allowed.entry.verdict, allowed.entry.reasonCode, allowed.entry.evaluatedVersion, allowed.receipt.version],
    ['allow', 'requirements_met', version, version + 1])
  t.diagnostic(JSON.stringify({ profile: allowed.entry.policy.sha256, bundle: allowed.entry.bundleId, input: version, receipt: allowed.receipt.version }))
  w.stop('lead', { workspace: 'ws' }, 'kill')
  assert.equal(await w.verdict(origin), 'hold:human_stop')
  assert.deepEqual(w.as('lead').status('ship-1').executions.filter(e => e.entry.verdict).map(e => e.entry.verdict), ['hold', 'hold', 'allow', 'hold'])
})

test('real: an accepted difference allows; a HIGH holds; a MEDIUM holds until a lead accepts it', { skip }, async t => {
  const w = await real(t), first = w.propose(), other = w.review(first, w.A)
  w.decide('second', first, w.change(w.A, w.B, other))
  assert.equal(await w.verdict(first), 'allow:requirements_met')
  const second = w.propose(), medium = w.review(second, w.B, { verdict: 'findings', findings: listed({ id: 'M1', severity: 'MEDIUM' }) })
  assert.equal(await w.verdict(second), 'hold:findings_open')
  w.decide('second', second, w.findings(w.B, ['M1'], medium))
  assert.equal(await w.verdict(second), 'allow:requirements_met')
  const third = w.propose()
  w.review(third, w.B, { verdict: 'findings', findings: listed({ id: 'H1', severity: 'HIGH' }) })
  assert.equal(await w.verdict(third), 'hold:findings_open')
})

test('real: a replacement finding acceptance preserves history but only the current decision is cited', { skip }, async t => {
  const w = await real(t), origin = w.propose()
  const review = w.review(origin, w.B, { actor: 'plain', verdict: 'findings', findings: listed({ id: 'M1', severity: 'MEDIUM' }) })
  const accept = w.findings(w.B, ['M1'], review)
  const first = w.decide('second', origin, accept)
  w.build('second', { client: [w.B.client] })
  assert.equal(await w.verdict(origin), 'hold:findings_open')
  const replacement = w.decide('reviewer', origin, accept)
  const { entry } = await w.evaluate(origin)
  assert.equal(entry.verdict, 'allow')
  assert.ok(entry.evidenceEvents.includes(replacement.receipt.event))
  assert.ok(!entry.evidenceEvents.includes(first.receipt.event))
  assert.deepEqual(w.as('lead').status('ship-1').controls.acceptances.map(a => a.event),
    [first.receipt.event, replacement.receipt.event])
})

test('real: an author who reviews and a same-model review are not independent', { skip }, async t => {
  const w = await real(t), origin = w.propose()
  w.review(origin, w.B)
  w.build('reviewer', { corelib: [w.B.corelib] })
  assert.equal(await w.verdict(origin), 'hold:review_not_independent')
  w.config.app.execution.builds.pop()
  w.setPolicy([{ ...RULE, reviewPolicy: { ...RULE.reviewPolicy, reviewerConstraints: ['non_author', 'different_model'] } }])
  assert.equal(await w.verdict(origin), 'allow:requirements_met')
  for (const build of w.config.app.execution.builds) build.model = 'model-reviewer'
  assert.equal(await w.verdict(origin), 'hold:review_not_independent')
})

test('real: another name on an author session is not an independent reviewer', { skip }, async t => {
  const w = await real(t), origin = w.propose()
  w.review(origin, w.B)
  assert.equal(await w.verdict(origin), 'allow:requirements_met')
  w.build('someone-else', { corelib: [w.B.corelib] }, { session: 's-reviewer' })
  assert.equal(await w.verdict(origin), 'hold:review_not_independent')
})

test('real: a failed check, a refusal and an unknown result follow their commit into any target set', { skip }, async t => {
  const both = w => w.B, core = w => ({ corelib: w.B.corelib }), older = w => w.A
  const answer = async (step, status, code, recorded, asked, times = 1) => {
    const w = await real(t)
    for (let i = 0; i < times; i++)
      w.outcome(step === 'merge' ? w.propose(recorded(w)) : w.request('ship-1', step, 'before-' + i, recorded ? { action: { targets: recorded(w) } } : {}), status, code)
    const origin = w.propose(asked(w))
    w.review(origin, asked(w))
    return w.verdict(origin)
  }
  assert.equal(await answer('test', 'failed', 'red-tests', both, both), 'refuse:mandatory_check_failed')
  assert.equal(await answer('test', 'failed', 'red-tests', core, both), 'refuse:mandatory_check_failed')
  assert.equal(await answer('test', 'failed', 'red-tests', both, core), 'refuse:mandatory_check_failed')
  assert.equal(await answer('test', 'failed', 'red-tests', null, both), 'hold:check_unbound')
  assert.equal(await answer('merge', 'refused', 'owner-word', both, core), 'hold:sticky_refusal')
  assert.equal(await answer('merge', 'failed', 'odd', both, core), 'hold:unknown_outcome')
  // Retries are counted per exact target set, and a failure on other commits stays with them.
  assert.equal(await answer('merge', 'failed', 'conflict', both, both, 2), 'hold:retry_limit')
  assert.equal(await answer('merge', 'failed', 'conflict', both, core, 2), 'allow:requirements_met')
  assert.equal(await answer('test', 'failed', 'red-tests', older, w => ({ corelib: w.B.corelib })), 'allow:requirements_met')
})

test('real: a bundle rule that names no step of the policy, or another domain, holds', { skip }, async t => {
  const { bundleIdForRules } = await import(pathToFileURL(join(ENTRY, '../bundle.js')).href)
  const source = { record_id: 'd', memory_type: 'decision', version: 1, content_hash: 'a'.repeat(64), chain_hash: 'b'.repeat(64), workspace_id: 'ws' }
  const rules = [{ rule_id: 'd#0', source, bind: { kind: 'ensure', step_selector: 'Merge' }, predicate: { expr: 'true' }, on_fail: 'refuse' }]
  const bundle = { workspace_id: 'ws', compiled_at: '2026-12-22T00:00:00.000Z', selector: { status: ['active'] } }
  for (const [change, failure] of [[{ rules, bundle_id: bundleIdForRules(rules) }, 'selector_unknown'],
    [{ rules: [], bundle_id: bundleIdForRules([]), selector: { domain: 'other', status: ['active'] } }, 'domain']]) {
    const w = await real(t, { bundle: { ...bundle, ...change } }), origin = w.propose()
    w.review(origin, w.B)
    const { entry } = await w.evaluate(origin)
    assert.equal(entry.verdict, 'hold')
    assert.match(JSON.stringify(entry.failure), new RegExp(failure))
  }
})

test('real: unconfirmed, sticky, unknown, transient and failed results each get their own answer', { skip }, async t => {
  const w = await real(t), ready = () => { const o = w.propose(); w.review(o, w.B); return o }
  const first = ready()
  w.outcome(first, 'unconfirmed', 'timeout')
  assert.equal(await w.verdict(first), 'hold:unresolved_outcome')
  w.outcome(first, 'failed', 'conflict')
  assert.equal(await w.verdict(first), 'retry:transient_failure')
  const second = ready()
  assert.equal(await w.verdict(second), 'allow:requirements_met')
  w.outcome(second, 'failed', 'conflict')
  assert.equal(await w.verdict(second), 'hold:retry_limit')
  const tested = w.request('ship-1', 'test', 'tests', { action: { targets: w.B } })
  w.outcome(tested, 'failed', 'red-tests')
  assert.equal(await w.verdict(second), 'refuse:mandatory_check_failed')
})

test('real: a sticky refusal needs its own clearance; five refused attempts survive a restart', { skip }, async t => {
  const w = await real(t), origins = []
  for (let i = 0; i < 5; i++) { const o = w.propose(); w.outcome(o, 'refused', i ? 'odd-' + i : 'owner-word'); origins.push(o) }
  const last = origins.at(-1)
  w.review(last, w.B)
  assert.equal(await w.verdict(last), 'hold:sticky_refusal')
  const refusals = w.as('lead').status('ship-1').controls.refusals
  assert.equal(refusals.length, 5)
  origins.forEach((o, i) => w.except('second', o, { op: 'clear_refusal', refusalEvent: refusals[i].event, reason: 'checked' }))
  assert.equal(await w.verdict(last), 'allow:requirements_met')
  const after = await w.child('status', { session: 's-lead', work: 'ship-1' })
  assert.equal(after.ok.controls.refusals.length, 5)
})

test('real: contradictory or missing rules are an unavailable hold', { skip }, async t => {
  const w = await real(t), origin = w.propose()
  w.review(origin, w.B)
  const bad = { twice: [[RULE, RULE]], none: [[{ ...RULE, class: 'other' }]], overlap: [[{ ...RULE, sticky: ['conflict'] }]],
    workspace: [[RULE], { source: { workspace: 'other' } }], bundle: [[RULE], { source: { bundleId: 'other' } }], revision: [[RULE], { workflowRevision: 'r9' }],
    ceiling: [[{ ...RULE, reviewPolicy: { ...RULE.reviewPolicy, blockingSeverities: ['HIGH', 'MEDIUM'] } }]] }
  for (const [name, args] of Object.entries(bad)) {
    w.setPolicy(...args)
    assert.equal(await w.verdict(origin), 'hold:unavailable', name)
  }
  w.setPolicy()
  assert.equal(await w.verdict(origin), 'allow:requirements_met')
})

// ---------------------------------------------------------------- 6. exceptions
const words = 'Land it with H1 open, I accept the risk.'
function ownerWord(w, change = {}) {
  return { op: 'owner_instruction', targets: w.B, findings: ['H1'], instruction: w.source('words.txt', words),
    mergedTests: w.check('merged_tests', 'passed'),
    provenance: { channel: 'compose-ui', recorder: 'keeper', source: w.source('message.txt', 'From the owner: "' + words + '"') }, ...change }
}
const enabled = op => [{ ...RULE, exceptions: [op] }]

test('another name on an author session cannot record an exception, on a step without a merge', t => {
  const w = policyWorkspace(t), tested = w.request('ship-1', 'test', 'tests', { action: { targets: w.B } })
  const due = { op: 'paperwork_due', targets: w.B, owed: 'Receipt', responsible: 'worker' }
  const record = () => {
    const body = w.command('second', tested, due)
    return w.as('second').submitExecution({ ...body, change: { ...body.change, step: 'test' } })
  }
  w.build('someone-else', { corelib: [w.B.corelib] }, { session: 's-second' })
  assert.throws(record, /author or the executor/)
  w.config.app.execution.builds.pop()
  assert.ok(record())
})

test('A8 owner_instruction: only the owner, their exact words, the named finding and tests of these commits', { skip }, async t => {
  const w = await real(t), origin = w.propose()
  w.review(origin, w.B, { verdict: 'findings', findings: listed({ id: 'H1', severity: 'HIGH' }) })
  const before = w.journal(), refuse = (actor, change, why) => assert.throws(() => w.except(actor, origin, ownerWord(w, change)), why)
  refuse('second', { provenance: { ...ownerWord(w).provenance, recorder: 'second' } }, /role required/)
  refuse('keeper', { provenance: { ...ownerWord(w).provenance, recorder: 'boss' } }, /actual recorder/)
  refuse('keeper', { targets: w.A }, /exact targets/)
  refuse('keeper', { findings: ['H9'] }, /H9/)
  refuse('keeper', { mergedTests: w.check('merged_tests', 'failed') }, /No trusted passed merged_tests/)
  refuse('keeper', { mergedTests: w.check('merged_tests', 'passed', w.A) }, /No trusted passed merged_tests/)
  refuse('keeper', { provenance: { ...ownerWord(w).provenance, source: w.source('other.txt', 'something else') } }, /exact words/)
  assert.equal(w.journal(), before)
  w.except('keeper', origin, ownerWord(w))
  assert.equal(await w.verdict(origin), 'hold:findings_open', 'disabled by the rule')
  w.setPolicy(enabled('owner_instruction'))
  assert.equal(await w.verdict(origin), 'allow:requirements_met')
  const unrelated = w.stop('lead', { workspace: 'ws', lane: 'fast' }, 'lane')
  assert.equal(await w.verdict(origin), 'allow:requirements_met')
  assert.ok(unrelated)
  const stop = w.stop('lead', { work: w.subject('ship-1') }, 'mine')
  assert.equal(await w.verdict(origin), 'hold:human_stop')
  w.clear('lead', stop, 'resume')
  // The host no longer vouches for the tests, or the owner lost the role: the instruction stops counting.
  const { checks, authority } = w.config.app.execution
  w.config.app.execution.checks = []
  assert.equal(await w.verdict(origin), 'hold:findings_open')
  w.config.app.execution.checks = checks
  authority.keeper.roles = ['record']
  assert.equal(await w.verdict(origin), 'hold:findings_open')
})

test('A8 owner_instruction: a relayed quote is stored but proves nothing without a trusted relay', { skip }, async t => {
  const w = await real(t, { rules: enabled('owner_instruction') }), origin = w.propose()
  w.review(origin, w.B, { verdict: 'findings', findings: listed({ id: 'H1', severity: 'HIGH' }) })
  const source = w.source('relayed.txt', 'I was told: ' + words)
  w.except('relay', origin, ownerWord(w, { provenance: { channel: 'relayed', recorder: 'relay', source } }))
  assert.equal(await w.verdict(origin), 'hold:findings_open')
  w.setPolicy([{ ...enabled('owner_instruction')[0], trustedOwnerRelays: ['relay'] }])
  assert.equal(await w.verdict(origin), 'allow:requirements_met')
})

test('A8 paperwork_due: covers a named LOW, stays owed across a restart, never a MEDIUM or an author', { skip }, async t => {
  const blocksLow = { ...RULE, exceptions: ['paperwork_due'], reviewPolicy: { ...RULE.reviewPolicy, blockingSeverities: ['HIGH', 'LOW'], leadAcceptsUpTo: 'none' } }
  const w = await real(t, { rules: [blocksLow] }), origin = w.propose()
  const due = { op: 'paperwork_due', targets: w.B, owed: 'Write the changelog', responsible: 'worker', findings: ['L1'] }
  w.review(origin, w.B, { verdict: 'findings', findings: listed({ id: 'L1', severity: 'LOW' }) })
  assert.equal(await w.verdict(origin), 'hold:findings_open')
  assert.throws(() => w.except('worker', origin, due), /author or the executor/)
  assert.throws(() => w.except('second', origin, { ...due, responsible: 'nobody' }), /registered/)
  w.except('second', origin, due)
  assert.equal(await w.verdict(origin), 'allow:requirements_met_followup_owed')
  const { ok } = await w.child('status', { session: 's-lead', work: 'ship-1' })
  assert.deepEqual(ok.controls.obligations.map(o => [o.owed, o.responsible, o.by]), [['Write the changelog', 'worker', 'second']])
  const next = w.propose()
  w.review(next, w.B, { verdict: 'findings', findings: listed({ id: 'M1', severity: 'MEDIUM' }) })
  assert.throws(() => w.except('second', next, { ...due, findings: ['M1'] }), /only a LOW/)
  w.except('second', next, { op: 'paperwork_due', targets: w.B, owed: 'Later', responsible: 'worker' })
  assert.equal(await w.verdict(next), 'hold:findings_open')
})

test('A8 urgent_security: one proved tool failure after the last retry, a local pass and a security review', { skip }, async t => {
  const rule = { ...RULE, class: 'security', retryLimit: 0, exceptions: ['urgent_security'] }
  const w = await real(t, { rules: [rule] }), origin = w.propose(w.B, { class: 'security' })
  const review = w.review(origin, w.B)
  const failed = w.outcome(origin, 'failed', 'conflict', 'corelib', 'runner died'), { evidence } = failed.entry.change.action.result
  assert.equal(await w.verdict(origin), 'hold:retry_limit')
  const urgent = change => ({ op: 'urgent_security', targets: w.B, toolFailure: evidence, localPass: w.check('local_pass', 'passed'),
    securityReviewEvent: review.receipt.event, ...change })
  assert.throws(() => w.except('second', origin, urgent()), /No trusted failed tool_failure/)
  w.config.app.execution.checks.push({ kind: 'tool_failure', status: 'failed', proof: evidence.sha256, work: 'ship-1', project: 'app', targets: w.B })
  assert.throws(() => w.except('second', origin, urgent({ localPass: w.source('claimed.txt') })), /No trusted passed local_pass/)
  assert.throws(() => w.except('second', origin, urgent({ securityReviewEvent: origin.receipt.event })), /security review/)
  assert.throws(() => w.except('worker', origin, urgent()), /author or the executor/)
  w.except('second', origin, urgent())
  assert.equal(await w.verdict(origin), 'allow:requirements_met')
  w.setPolicy([{ ...rule, exceptions: [] }])
  assert.equal(await w.verdict(origin), 'hold:retry_limit')
  w.setPolicy([rule])
  w.stop('lead', { workspace: 'ws', class: 'security' }, 'kill')
  assert.equal(await w.verdict(origin), 'hold:human_stop')
})
