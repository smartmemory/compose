// A fresh attempt requires fresh permission and admission. A lookup needs only the original identity.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startBound, recoverBound, boundClaims } from '../lib/launch-executor.js'
import { claimStart, launchReceipts, startStatus } from '../lib/roadmap-launch-receipts.js'
import { applyChange, readPlan } from '../lib/work-plan.js'
import { planDigest } from '../lib/work-execution.js'
import { executorReceiptDir, latestReceipt } from '../lib/work-recovery-receipts.js'
import { decideRecovery } from '../lib/work-recovery.js'
import { prepare, workspace } from './helpers/launch-executor.js'

test('a refusal read on exit zero requires a fresh request, issued attempt, grant and reservation', async t => {
  const w = workspace(t)
  assert.equal((await startBound(w.root, w.input, w.host('refuse-lost'))).state, 'pending')
  const no = await recoverBound(w.root, w.query, w.host())
  assert.equal(no.state, 'refused')
  assert.deepEqual(w.starts(), [])
  const fresh = () => prepare(w.root, false, w.request)
  await assert.rejects(startBound(w.root, prepare(w.root), w.host()), /previous/)
  for (const replace of [
    binding => { binding.attempt = no.binding.attempt },
    binding => { binding.allowEvent = no.binding.allowEvent },
    binding => { binding.admission.reservation = no.binding.admission.reservation },
  ]) {
    const next = fresh()
    replace(next.binding)
    await assert.rejects(startBound(w.root, next, w.host()), /fresh/)
  }
  assert.equal(launchReceipts(w.root).length, 1)
  assert.throws(() => claimStart(w.root, { ...w.input.summary, request: 'legacy' }), /previous/)
  const pair = await Promise.allSettled([startBound(w.root, fresh(), w.host()), startBound(w.root, fresh(), w.host())])
  assert.deepEqual(pair.map(result => result.status).sort(), ['fulfilled', 'rejected'])
  assert.equal(pair.find(result => result.status === 'fulfilled').value.state, 'accepted')
  assert.equal(w.starts().length, 1)
  assert.equal(w.launches().length, 2)
  assert.deepEqual(await recoverBound(w.root, w.query, w.host()), no)
})

test('a changed body cannot replay a key, but a byte-equivalent retry needs no new approval', async t => {
  const w = workspace(t)
  const upper = w.request.toUpperCase()
  w.input.binding.request = upper
  w.input.summary.request = upper
  const saved = await startBound(w.root, w.input, w.host())
  assert.equal(saved.request, w.request)
  assert.equal(saved.state, 'accepted')
  assert.equal(startStatus(w.root, w.subject.workspace, upper).receipt.request, w.request)
  const calls = w.calls()
  const host = { ...w.host(), authorize: () => { throw Error('grant expired') } }
  assert.deepEqual(await startBound(w.root, w.input, host), saved)
  assert.deepEqual(await recoverBound(w.root, { ...w.query, request: upper }, host), saved)
  for (const change of [
    x => x.binding.plan.base_version++, x => x.binding.attempt.revision++, x => { x.binding.allowEvent = randomUUID() },
    x => { x.binding.prerequisites = [] }, x => { x.entry.prerequisites = [{ id: 'new' }] },
    x => { x.summary.digest = 'd'.repeat(64) }, x => { x.binding.admission.proof.sha256 = '1'.repeat(64) },
    x => { x.binding.workflowRevision = 'different' }, x => { x.binding.executorInputs.locator = 'different' },
  ]) {
    const input = structuredClone(w.input)
    change(input)
    await assert.rejects(startBound(w.root, input, host), /request changed/)
  }
  assert.deepEqual(w.calls(), calls)
  assert.equal(w.starts().length, 1)
  const key = randomUUID().toUpperCase()
  claimStart(w.root, { workspace: w.subject.workspace, feature: 'Other', request: key, unit: 'legacy', digest: 'legacy' })
  assert.equal(startStatus(w.root, w.subject.workspace, key).state, 'pending')
  assert.equal(startStatus(w.root, w.subject.workspace, key.toLowerCase()).state, 'unknown')
  assert.equal(await recoverBound(w.root, { ...w.query, request: key }, host), null)
})

test('a live unqualified legacy start still protects its work after binding a different unit', async t => {
  const w = workspace(t)
  claimStart(w.root, { request: 'old', unit: 'another-unit', lane: 'other', workspace: w.subject.workspace,
    digest: 'legacy', feature: w.subject.work })
  await assert.rejects(startBound(w.root, w.input, w.host()), /previous/)
  assert.deepEqual(w.launches(), [])
})

test('no worker or claim on invalid authority, bad time, detached inputs or a changed executor', async t => {
  const w = workspace(t)
  const host = w.host()
  await assert.rejects(startBound(w.root, w.input, w.host('unsupported')), /support/)
  for (const patch of [{ canRead: () => false }, { authorize: () => Promise.resolve(true) }, { evidence: undefined },
    { account: 'elsewhere' }, { machine: 'other' }])
    await assert.rejects(startBound(w.root, w.input, { ...host, ...patch }))
  for (const change of [
    x => { x.binding.step = 'merge' }, x => { x.binding.request = 'legacy' },
    x => { x.binding.request = x.binding.attempt.attempt }, x => { x.binding.allowEvent = x.binding.revisionEvent },
    x => { x.summary.feature = 'other:DOCS-1' }, x => { x.summary.workspace = 'Test-Suite' },
    x => { x.summary.expires = Date.now() - 1 }, x => { x.entry.model = 'different' },
    x => { x.binding.brief.sha256 = '0'.repeat(64) }, x => { x.binding.executorInputs.sha256 = '0'.repeat(64) },
    x => { x.binding.admission.evaluatedAt = new Date(Date.now() + 40000).toISOString() },
    x => { x.binding.admission.expiresAt = new Date(Date.now() - 1).toISOString() },
    x => { x.binding.dispatchToken = 'do-not-record' },
  ]) {
    const input = structuredClone(w.input)
    change(input)
    await assert.rejects(startBound(w.root, input, host))
  }
  writeFileSync(join(w.root, 'stop'), 'owner stopped')
  await assert.rejects(startBound(w.root, w.input, host), /authorization denied/)
  assert.deepEqual(w.launches(), [])
  assert.deepEqual(launchReceipts(w.root), [])
})

test('a cancellation authorizes no retry until the exact assignment receipt is retired', async t => {
  const w = workspace(t), { root, input } = w
  const { subject, participant, plan, attempt } = input.binding
  plan.base_version = 1
  const create = applyChange(root, { op: 'create', plan_id: plan.planId, base_version: 0, unit: 'shop',
    steps: [{ step: plan.step, depends_on: [], state: 'READY' }], by: 'lead', reason: 'prepare' })
  assert.equal(create.status, 'accepted', create.reason)
  const planHash = input.binding.planHash = planDigest(root, plan.planId)
  const row = await startBound(root, input, w.host())
  assert.equal(row.state, 'accepted')
  const view = { subject, participant, request: 'assignment-request', attempt: { ...attempt, attempt: 'assignment' },
    plan, planHash, permission: 'execute', returnTo: 'lead', state: 'active', jobMark: row.mark }
  const dir = join(root, executorReceiptDir(view))
  mkdirSync(dir, { recursive: true })
  const policy = { actor: 'controller', controller: 'controller', root, now: new Date().toISOString() }
  const retry = prepare(root, false, w.request)
  retry.binding.attempt.revision++
  const adapter = w.host()
  const tryAgain = current => startBound(root, retry, { ...adapter, retiredAssignment: () => current })
  await assert.rejects(tryAgain(null), /previous/)
  writeFileSync(join(dir, '1.json'), JSON.stringify({ ...view, sequence: 1, outcome: 'cancelled' }), { flag: 'wx' })
  const proof = latestReceipt(root, view).proof
  const held = decideRecovery({ change: { op: 'reconcile', outcome: 'cancelled', proof } }, view, policy)
  await assert.rejects(tryAgain(held), /previous/)
  const retired = decideRecovery({ change: { op: 'retire', reason: 'confirmed', proof } }, held, policy)
  await assert.rejects(tryAgain({ ...retired, jobMark: 'another:mark' }), /previous/)
  await assert.rejects(tryAgain({ ...retired, executorSequence: 2 }), /outcomes/)
  assert.equal(w.starts().length, 1)
  assert.equal((await tryAgain(retired)).state, 'accepted')
  assert.equal(w.starts().length, 2)
  assert.equal(boundClaims(root, subject).length, 2)
  assert.equal(readPlan(root, plan.planId).version, 1)
})
