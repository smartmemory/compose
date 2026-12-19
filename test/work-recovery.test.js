// COMP-WORK-RECOVERY-1. Disposable workspaces, real plan writer and local process receipts.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { applyChange, readPlan } from '../lib/work-plan.js'
import { decideRecovery, recoverDue, inspectionEvidence, executorReceiptDir, executorEvidence } from '../lib/work-recovery.js'

const stamp = n => new Date(Date.UTC(2026, 11, 1, 9, n)).toISOString()
const subject = { workspace: 'test_shop', project: 'site', work: 'audit' }
const attempt = { assignment: 'scope', revision: 1, attempt: 'first' }
const plan = { planId: 'site/build', step: 'preview', base_version: 1 }
const planHash = createHash('sha256').update('preview').digest('hex')
const current = {
  subject, attempt, request: 'R', version: 2, state: 'accepted', participant: 'worker',
  returnTo: 'lead', permission: 'execute', plan, planHash, lastProgress: null,
  checkAt: stamp(10), jobMark: null, responsible: 'worker', reason: null,
}

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'test_compose_recovery_'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const created = applyChange(root, { op: 'create', plan_id: plan.planId, by: 'lead', reason: 'prepare',
    base_version: 0, unit: 'site', steps: [{ step: plan.step, depends_on: [], state: 'READY' }] })
  assert.equal(created.status, 'accepted', created.reason)
  return root
}

function record(root, view, outcome, jobMark, sequence = 1) {
  const dir = join(root, executorReceiptDir(view))
  mkdirSync(dir, { recursive: true })
  const receipt = { subject, attempt, request: view.request, participant: view.participant,
    plan, planHash, jobMark, outcome, sequence }
  const file = join(dir, sequence + '.json')
  if (outcome === 'active') {
    // One disposable process emits its own receipt. Simulate losing the caller's reply.
    execFileSync(process.execPath, ['-e', `
      const fs = require('node:fs')
      fs.appendFileSync('starts', 'started\\n')
      fs.writeFileSync(process.argv[1], process.argv[2], {flag:'wx'})
    `, file, JSON.stringify(receipt)], { cwd: root })
  } else writeFileSync(file, JSON.stringify(receipt), { flag: 'wx' })
  return executorEvidence(root, view)
}

function link(root, mark) {
  const job = { id: 'preview', label: 'preview', session: 'worker', mark, engine: 'local', launched_at: stamp(3) }
  const result = applyChange(root, { op: 'link_job', plan_id: plan.planId, base_version: 1, step: plan.step,
    job, by: 'executor', reason: 'persist launch' })
  assert.equal(result.status, 'accepted', result.reason)
}

function decide(root, view, change, actor = 'compose') {
  return decideRecovery({ change, attempt }, view, { root, actor, controller: 'compose', now: stamp(10) })
}

test('a lost reply binds only the original mark after independent plan read-back', t => {
  const root = workspace(t)
  const runProof = record(root, current, 'active', 'preview:m')
  const bind = { op: 'bind_run', runProof, plan, planHash, jobMark: 'preview:m' }
  const pending = decide(root, current, bind)
  assert.equal(pending.state, 'uncertain')
  assert.equal(pending.jobMark, 'preview:m')
  assert.equal(readPlan(root, plan.planId).version, 1)
  link(root, 'preview:m')
  for (const patch of [{ jobMark: 'other' }, { planHash: '0'.repeat(64) },
    { plan: { ...plan, base_version: 2 } }, { runProof: { ...runProof, sha256: '0'.repeat(64) } }]) {
    assert.throws(() => decide(root, pending, { ...bind, ...patch }))
  }
  assert.throws(() => decide(root, pending, bind, 'worker'))
  const bound = decide(root, pending, bind)
  assert.equal(bound.state, 'active')
  assert.equal(bound.jobMark, 'preview:m')
  assert.equal(bound.lastProgress, null)
  const proof = record(root, bound, 'returned', 'preview:m', 2)
  assert.throws(() => decide(root, bound, bind))
  const change = { op: 'reconcile', outcome: 'returned', proof }
  const waiting = decide(root, bound, change)
  assert.equal(waiting.state, 'uncertain')
  finish(root, 'preview:m')
  const returned = decide(root, waiting, change)
  assert.equal(returned.responsible, 'worker')
  assert.match(returned.nextAction, /submit/i)
  assert.equal(readFileSync(join(root, 'starts'), 'utf8'), 'started\n')
})

test('uncertainty never retires accepted work, stale or unrelated evidence cannot release it', t => {
  const root = workspace(t)
  const proof = inspectionEvidence(current)
  const unknown = decide(root, current, { op: 'reconcile', outcome: 'unknown', proof })
  assert.equal(unknown.state, 'uncertain')
  const retire = { op: 'retire', reason: 'refused', proof }
  assert.throws(() => decide(root, unknown, retire))
  const refused = record(root, unknown, 'refused', null)
  const change = { op: 'reconcile', outcome: 'refused', proof: refused }
  assert.throws(() => decide(root, { ...unknown, request: 'unrelated' }, change))
  const held = decide(root, unknown, change)
  assert.equal(held.state, 'held')
  const retired = decide(root, held, { ...retire, proof: refused })
  assert.equal(retired.state, 'retired')
  assert.equal(retired.checkAt, null)
})

test('inspections respect time, identity, holds and verifier ownership', t => {
  const root = workspace(t)
  const inspect = v => ({ op: 'inspect', dueAt: v.checkAt, observation: inspectionEvidence(v) })
  const early = { ...current, checkAt: stamp(11) }
  assert.throws(() => decide(root, early, inspect(early)))
  assert.throws(() => decide(root, current, inspect(early)))
  for (const state of ['held', 'submitted']) {
    const view = { ...current, state, reason: 'wait for owner', responsible: 'lead', nextAction: 'Check approval' }
    const result = decide(root, view, inspect(view))
    assert.equal(result.state, state)
    assert.equal(result.reason, view.reason)
    assert.equal(result.responsible, view.responsible)
    assert.ok(Date.parse(result.checkAt) > Date.parse(view.checkAt))
  }
})

async function scenario(t, execute = false, attached = execute) {
  const { createWorkController } = await import('../lib/work-control.js')
  const root = workspace(t)
  const worker = execute ? 'worker' : 'editor'
  const permission = execute ? 'execute' : 'review'
  const policy = { controller: 'compose', workspace: subject.workspace, project: subject.project, policyRevision: 'v1',
    participants: { lead: { routeRevision: 'a', roles: ['request', 'verify'] },
      [worker]: { routeRevision: 'b', roles: [permission] } }, maxMinutes: 30, recheckMs: 300000,
    approveExecution: () => ({ planHash }) }
  function source(locator) {
    writeFileSync(join(root, locator), locator)
    return { locator, sha256: createHash('sha256').update(locator).digest('hex') }
  }
  const open = (n, actor = 'compose') => createWorkController({ root, policy, actor, clock: () => new Date(stamp(n)) })
  const command = (actor, baseVersion, change) => ({ attempt, change,
    context: { subject, request: 'R', actor, baseVersion, idempotencyKey: change.op } })
  const offer = { op: 'offer', participant: worker, permission, returnTo: 'lead', acceptBy: stamp(5),
    criteria: ['evidence'], deliverable: 'preview', input: source('brief'), plan: attached ? plan : null,
    routeRevision: 'b', policyRevision: 'v1', workflowRevision: execute ? 'build' : 'edit' }
  open(0, 'lead').execute(command('lead', 0, offer))
  const accept = () => open(1, worker).execute(command(worker, 1, {
    op: 'accept', firstStep: 'Read scope', firstEvidenceBy: stamp(10) }))
  const wake = n => recoverDue(open(n), { now: stamp(n) })
  return { root, command, source, worker, accept, wake, open, policy }
}

test('a fresh controller reclaims the check once and a delayed review still returns to the verifier', async t => {
  const { command, source, worker, accept, wake, open } = await scenario(t)
  accept()
  assert.deepEqual(await wake(9), [])
  const [overdue] = await wake(10)
  assert.equal(overdue.view.state, 'accepted')
  assert.equal(overdue.view.responsible, 'compose')
  assert.equal(overdue.view.lastProgress, null)
  assert.deepEqual(await wake(10), [])
  const result = source('result')
  open(11, worker).execute(command(worker, 3, { op: 'submit', result, checkAt: stamp(12) }))
  await wake(12)
  const [view] = open(13).list()
  assert.equal(view.state, 'submitted')
  assert.equal(view.responsible, 'lead')
  assert.deepEqual(view.result, result)
  assert.equal(view.version, 5)
})

test('unaccepted review expires, an execution offer with unresolved effects cannot be reassigned', async t => {
  const review = await scenario(t)
  const [expired] = await review.wake(5)
  assert.equal(expired.view.state, 'retired')
  assert.deepEqual(review.open(6).pending(), [])
  assert.throws(review.accept)
  const execution = await scenario(t, true)
  const [missing] = await execution.wake(5)
  assert.equal(missing.view.state, 'uncertain')
  assert.deepEqual(await execution.wake(5), [])
})

test('restart discovers a delayed executor receipt and never retries a launch on a plan conflict', async t => {
  const { root, accept, wake, open } = await scenario(t, true)
  const accepted = accept().view
  const [unknown] = await wake(10)
  assert.equal(unknown.view.state, 'uncertain')
  record(root, accepted, 'active', 'preview:unique')
  const [pending] = await wake(15)
  assert.equal(pending.view.state, 'uncertain')
  assert.equal(pending.view.jobMark, 'preview:unique')
  link(root, 'preview:unique')
  const [bound] = await wake(20)
  assert.equal(bound.view.state, 'active')
  assert.equal(open(21).list()[0].jobMark, 'preview:unique')
  assert.deepEqual(await wake(21), [])
  assert.equal(readFileSync(join(root, 'starts'), 'utf8'), 'started\n')
  assert.equal(readPlan(root, plan.planId).version, 2)
})

test('a cancellation cannot release an attempt while the launch is still open in the plan', t => {
  const root = workspace(t)
  link(root, 'preview:live')
  const proof = record(root, current, 'cancelled', 'preview:live')
  const held = decide(root, current, { op: 'reconcile', outcome: 'cancelled', proof })
  assert.throws(() => decide(root, held, { op: 'retire', reason: 'cancelled', proof }), /plan/i)
  const end = { label: 'preview', mark: 'preview:live', state: 'FAILED', at: stamp(8) }
  assert.equal(applyChange(root, { op: 'link_job', plan_id: plan.planId, base_version: 2,
    step: plan.step, end, by: 'executor', reason: 'cancelled' }).status, 'accepted')
  assert.equal(decide(root, held, { op: 'retire', reason: 'cancelled', proof }).state, 'retired')
})

test('receipt tampering keeps the original run visible and freezes progress across restarts', async t => {
  const { root, accept, wake, open } = await scenario(t, true)
  const accepted = accept().view
  const proof = record(root, accepted, 'active', 'preview:real')
  link(root, 'preview:real')
  await wake(10)
  writeFileSync(join(root, proof.locator), '{}')
  const [conflict] = await wake(15)
  assert.equal(conflict.view.state, 'uncertain')
  assert.match(conflict.view.reason, /receipt/i)
  assert.equal(open(16).list()[0].jobMark, 'preview:real')
  assert.deepEqual(await wake(16), [])
})

function finish(root, mark, state = 'DONE') {
  const end = { label: 'preview', mark, state, at: stamp(14) }
  const changed = applyChange(root, { op: 'link_job', plan_id: plan.planId, step: plan.step, base_version: 2,
    by: 'executor', reason: 'report terminal state', end })
  assert.equal(changed.status, 'accepted', changed.reason)
}

test('both submission and disposition require an independently confirmed terminal run', async t => {
  const { root, accept, command, open, wake, source, worker } = await scenario(t, true)
  const accepted = accept().view
  record(root, accepted, 'active', 'preview:run')
  link(root, 'preview:run')
  await wake(10)
  const result = source('result')
  const submit = (version, n) => open(n, worker).execute(command(worker, version, { op: 'submit', result, checkAt: stamp(25) }))
  assert.throws(() => submit(3, 11), /return|terminal/i)
  const proof = record(root, accepted, 'returned', 'preview:run', 2)
  assert.throws(() => submit(3, 12), /return|terminal/i)
  assert.equal((await wake(15))[0].view.state, 'uncertain')
  assert.throws(() => submit(4, 16))
  finish(root, 'preview:run')
  const [reconciled] = await wake(20)
  assert.equal(reconciled.view.state, 'active')
  assert.equal(submit(5, 21).view.state, 'submitted')
  const verification = source('independent')
  const verify = decision => open(22, 'lead').execute(command('lead', 6, {
    op: 'verify', result, verification, reason: 'compared', decision }))
  const file = join(root, proof.locator)
  const saved = readFileSync(file)
  writeFileSync(file, '{}')
  assert.throws(() => verify('accept'), /receipt/i)
  assert.throws(() => verify('correct'), /receipt/i)
  writeFileSync(file, saved)
  assert.equal(verify('accept').view.state, 'verified')
})

function holdReview(ctx, resumeWhen = 'worker:evidence') {
  const { accept, open, worker, command, source } = ctx
  accept()
  open(2, worker).execute(command(worker, 2, { op: 'block', reason: 'waiting for evidence', resumeWhen, checkAt: stamp(6) }))
  const finding = source('finding')
  return (evidence = finding) => open(3, worker).execute(command(worker, 3, { op: 'progress', evidence, checkAt: stamp(8) }))
}

test('a worker can resume their review with new evidence after scope and plan revalidation', async t => {
  const ctx = await scenario(t, false, true)
  const resume = holdReview(ctx)
  const { policy, root, source } = ctx
  policy.policyRevision = 'changed'
  assert.throws(() => resume(), /policy/i)
  policy.policyRevision = 'v1'
  policy.participants.editor.routeRevision = 'changed'
  assert.throws(() => resume(), /route/i)
  policy.participants.editor.routeRevision = 'b'
  writeFileSync(join(root, 'brief'), 'drift')
  assert.throws(() => resume(), /digest/i)
  assert.throws(() => resume(source('brief')), /new progress/i)
  const resumed = resume().view
  assert.equal(resumed.state, 'active')
  assert.equal(resumed.responsible, 'editor')
  assert.equal(resumed.reason, null)
  assert.equal(resumed.findings.length, 1)
})

test('a review cannot resume past a changed plan or approval hold', async t => {
  const ctx = await scenario(t, false, true)
  const resume = holdReview(ctx)
  link(ctx.root, 'unrelated')
  assert.throws(() => resume(), /plan/i)
  const approval = await scenario(t)
  const blocked = holdReview(approval, 'owner approval')
  assert.throws(() => blocked())
  assert.equal(approval.open(3).list()[0].state, 'held')
})

test('a replacement launch in the project plan blocks verification of an earlier submission', async t => {
  const { root, policy, open, command, source, accept, wake, worker } = await scenario(t, true)
  // The workspace has a same-named plan. Only the configured project's plan is authoritative.
  const project = workspace(t)
  policy.projectRoot = project
  const accepted = accept().view
  link(project, 'preview:first')
  finish(project, 'preview:first', 'FAILED')
  record(root, accepted, 'returned', 'preview:first')
  const [returned] = await wake(15)
  assert.equal(returned.view.state, 'active')
  const result = source('diagnostic')
  open(16, worker).execute(command(worker, 3, { op: 'submit', result, checkAt: stamp(20) }))
  const job = { id: 'other', label: 'preview', mark: 'preview:other', session: worker, engine: 'local', launched_at: stamp(17) }
  const newRun = applyChange(project, { op: 'link_job', plan_id: plan.planId, step: plan.step,
    base_version: 3, job, by: 'external', reason: 'replacement process' })
  assert.equal(newRun.status, 'accepted', newRun.reason)
  const verification = source('second-opinion')
  for (const decision of ['accept', 'correct']) {
    assert.throws(() => open(18, 'lead').execute(command('lead', 4, {
      op: 'verify', result, verification, reason: 'inspected', decision })), /terminal plan job/i)
  }
  assert.equal(open(19).list()[0].state, 'submitted')
})

test('alternate work names cannot reserve the same execution step twice',async t=>{
  const {open}=await scenario(t,true)
  const ctrl=open(0,'lead')
  const {command}=JSON.parse(readFileSync(ctrl.journal,'utf8').trim())
  command.context.subject.work='renamed'
  assert.throws(()=>ctrl.execute(command),/already bound/)
  command.context.request='other'
  command.attempt={...command.attempt,attempt:'other',assignment:'other'}
  assert.throws(()=>ctrl.execute(command),/already assigned/)
  assert.equal(ctrl.list().length,1)
})
