// Monitor reads the same work as dispatch. Kill a disposable controller before the push.
// All repositories, their bare remotes, the host policy and the journal are local fixtures.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PUSH_TIMEOUT_MS } from '../lib/work-execution-push.js'
import { executorEvidence, executorReceiptDir } from '../lib/work-recovery-receipts.js'
import { clientWorkspace, ENTRY, skip } from './helpers/work-client-fixture.js'
import { claimer } from './helpers/work-dispatch-fixture.js'

const work = 'ship-1'
const monitor = w => w.be('lead').monitoring().items.find(item => item.subject.work === work)

test('an earlier open merge claim survives a handoff until its own result, without moving old tool warnings', { skip }, async t => {
  const w = await clientWorkspace(t)
  const origin = w.propose(w.B)
  w.review(origin, w.B)
  const command = w.claimOf(origin, await w.allow(origin), 'client')
  w.be('worker')
  const controller = await claimer(w.root, command, { mode: 'die-before', entry: ENTRY })
  assert.equal((await controller.go()).signal, 'SIGKILL')
  assert.equal(w.tip('client'), w.client.base)
  assert.equal(monitor(w).executionHolds.unconfirmed, 1)

  // A tool observation in shadow mode cannot settle the controller's earlier claim.
  w.config.app.execution.mode = 'shadow'
  w.observe(origin, 'refuse', 'missing-review')
  assert.equal(monitor(w).executionHolds.toolRefusals, 1)
  w.seed('ship-2')
  assert.equal(w.be('lead').monitoring().items.find(x => x.subject.work === 'ship-2').executionHolds, undefined)
  retireAssignment(w)
  const retired = monitor(w)
  assert.equal(retired.state, 'retired')
  assert.equal(retired.executionHolds?.unconfirmed, 1)
  reassign(w)
  const journal = w.journal()
  const current = monitor(w)
  assert.equal(current.attempt.revision, 2)
  assert.equal(current.state, 'accepted')
  assert.equal(current.nextAction, 'Check the original execution result')
  assert.deepEqual(current.executionHolds, { humanStops: 0, unconfirmed: 1, toolRefusals: 0 })
  assert.equal(w.journal(), journal)

  const stop = w.stop('lead', { workspace: w.name, step: 'merge', lane: 'example' }, 'stop-original')
  assert.equal(monitor(w).nextAction, 'Wait for human clearance')
  w.clear('lead', stop, 'clear-original')
  assert.equal(monitor(w).nextAction, 'Check the original execution result')

  const [original] = w.state().claims
  assert.equal(original.status, 'unresolved')
  // The controller still cannot infer a failed push from an unchanged remote after its timeout.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(original.claimedAt) + PUSH_TIMEOUT_MS + 1 })
  w.system().reconcileExecution({ work, claimEvent: original.event })
  const [claim] = w.state().claims
  assert.equal(claim.status, 'unconfirmed')
  assert.equal(monitor(w).executionHolds.unconfirmed, 1)
  w.except('second', origin, { op: 'reconcile', claimEvent: claim.event, priorEvent: claim.latest,
    reason: 'The controller exited before the push', result: { status: 'failed', code: 'never_started',
      reason: 'No push ran', evidence: w.source('host-log.txt', 'Exit at die-before. Local branch still at ' + w.tip('client')) } })
  assert.equal(w.state().claims[0].open, false)
  assert.equal(monitor(w).executionHolds, undefined)
  assert.equal(monitor(w).nextAction, 'Start')
  assert.deepEqual([w.tip('client'), w.tip('corelib')], [w.client.base, w.core.base])
})

test('an open merge claim stays visible under a review-only assignment until the original settles', { skip }, async t => {
  const w = await clientWorkspace(t)
  const origin = w.propose(w.B)
  w.review(origin, w.B)
  const command = w.claimOf(origin, await w.allow(origin), 'client')
  w.be('worker')
  const controller = await claimer(w.root, command, { mode: 'die-before', entry: ENTRY })
  assert.equal((await controller.go()).signal, 'SIGKILL')
  // An old tool warning belongs to the execute assignment and must not follow the review.
  w.config.app.execution.mode = 'shadow'
  w.observe(origin, 'refuse', 'missing-review')
  retireAssignment(w)
  w.config.app.participants.worker.roles.push('review')
  reassign(w, { permission: 'review', plan: null })

  const journal = w.journal()
  const current = monitor(w)
  assert.equal(current.attempt.revision, 2)
  assert.equal(current.permission, 'review')
  assert.equal(current.state, 'accepted')
  assert.equal(current.planHash, null)
  assert.deepEqual(current.executionHolds, { humanStops: 0, unconfirmed: 1, toolRefusals: 0 })
  assert.equal(current.nextAction, 'Check the original execution result')
  assert.equal(w.journal(), journal)

  const stop = w.stop('lead', { workspace: w.name, step: 'merge', lane: 'example' }, 'stop-original')
  assert.equal(monitor(w).executionHolds.humanStops, 1)
  assert.equal(monitor(w).nextAction, 'Wait for human clearance')
  w.clear('lead', stop, 'clear-original')

  const [original] = w.state().claims
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(original.claimedAt) + PUSH_TIMEOUT_MS + 1 })
  w.system().reconcileExecution({ work, claimEvent: original.event })
  const [claim] = w.state().claims
  assert.equal(monitor(w).executionHolds.unconfirmed, 1)
  w.except('second', origin, { op: 'reconcile', claimEvent: claim.event, priorEvent: claim.latest,
    reason: 'The controller exited before the push', result: { status: 'failed', code: 'never_started',
      reason: 'No push ran', evidence: w.source('host-log.txt', 'Exit at die-before.') } })
  assert.equal(w.state().claims[0].open, false)
  assert.equal(monitor(w).executionHolds, undefined)
  // Settled: a stop on the old merge says nothing about the review.
  w.stop('lead', { workspace: w.name, step: 'merge', lane: 'example' }, 'stop-settled')
  assert.equal(monitor(w).executionHolds, undefined)
  assert.equal(w.tip('client'), w.client.base)
})

function retireAssignment(w) {
  // A cancellation receipt belongs to the assignment. It cannot answer the separate merge claim.
  const view = monitor(w)
  const { subject, attempt, request, participant, plan, planHash } = view
  const dir = join(w.root, executorReceiptDir(view))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '1.json'), JSON.stringify({ subject, attempt, request, participant, plan, planHash,
    sequence: 1, jobMark: null, outcome: 'cancelled' }), { flag: 'wx' })
  const proof = executorEvidence(w.root, view)
  for (const change of [{ op: 'reconcile', outcome: 'cancelled', proof }, { op: 'retire', reason: 'Assignment canceled', proof }]) {
    w.system().execute({ context: w.context(work, 'compose', w.version(work), change.op), attempt, change })
  }
}

function reassign(w, changes = {}) {
  const offer = w.entries('offer')[0].command
  const accept = w.entries('accept')[0].command
  const attempt = { ...offer.attempt, revision: 2, attempt: 'second-assignment' }
  const approvals = w.config.app.executionApprovals
  approvals.push({ ...approvals.find(a => a.work === work), revision: 2 })
  for (const [actor, { change }] of [['lead', offer], ['worker', accept]]) {
    const next = change.op === 'offer' ? { ...change, ...changes } : change
    w.be(actor).execute({ context: w.context(work, actor, w.version(work), 'second-' + change.op), attempt, change: next })
  }
}
