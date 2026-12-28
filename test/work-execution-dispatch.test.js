// COMP-WORK-CONTROL-1 Phase 1 slice 1.5: one permission, one claim, one push.
// Real local repositories and bare remotes. Two controllers are two processes. Every remote
// ref is read directly, so an answer is never taken from the code under test alone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from './helpers/work-execution-fixture.js'
import { claimer, dispatchWorkspace, gate } from './helpers/work-dispatch-fixture.js'
import { stub } from './helpers/work-policy-fixture.js'

const quiet = t => t.mock.method(console, 'warn', () => {})
const later = (t, minutes) => t.mock.timers.enable({ apis: ['Date'], now: Date.now() + minutes * 60000 })
const statuses = w => Object.fromEntries(w.state().claims.map(c => [c.repository, c.status]))

// ---------------------------------------------------------------- 1. one permission, one push
test('two controllers claim one allow: one push lands, the other is refused and starts nothing', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), decision = await w.allow(origin)
  const command = (repository, key) => w.claimOf(origin, decision, repository, { key })
  w.as('worker')
  const racers = [await claimer(w.root, command('client', 'k-1')), await claimer(w.root, command('client', 'k-2'))]
  const answers = await Promise.all(racers.map(r => r.go()))
  assert.equal(answers.filter(a => a.record).length, 1, JSON.stringify(answers))
  assert.match(answers.find(a => a.error).error, /Stale|used|unresolved|already claimed/)
  assert.deepEqual([w.tip('client'), w.tip('corelib')], [w.B.client, w.core.base])
  assert.deepEqual([w.actions('claim_dispatch').length, w.actions('report_outcome').length], [1, 1])
  assert.deepEqual(statuses(w), { client: 'succeeded' })
  assert.deepEqual(w.launchers(), [], 'a settled claim leaves no launcher behind')
})

test('a used allow covers neither a second push nor a second repository; the next one needs a fresh decision', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), first = await w.allow(origin)
  await w.dispatch(w.claimOf(origin, first, 'client'))
  const before = w.journal()
  await assert.rejects(w.dispatch(w.claimOf(origin, first, 'corelib')), /Stale/)
  await assert.rejects(w.dispatch({ ...w.claimOf(origin, first, 'corelib'), context: w.context('ship-1', 'worker', w.version('ship-1'), 'forced') }), /Stale permission|used or stale/)
  assert.equal(w.journal(), before)
  assert.equal(w.tip('corelib'), w.core.base)
  assert.deepEqual([w.state().attempts[0].state, w.state().attempts[0].repositories], ['partial', { client: 'succeeded', corelib: 'outstanding' }])
  const second = await w.allow(origin)
  assert.notEqual(second.receipt.event, first.receipt.event)
  await assert.rejects(w.dispatch(w.claimOf(origin, second, 'client')), /already claimed/)
  await w.dispatch(w.claimOf(origin, second, 'corelib'))
  assert.deepEqual([w.tip('client'), w.tip('corelib'), w.state().attempts[0].state], [w.B.client, w.B.corelib, 'landed'])
})

test('the landing names its branch, and a push to another branch than main is not called landed', async t => {
  const w = dispatchWorkspace(t)
  w.config.app.execution.repositories.client.destinations.push('refs/heads/preview')
  git(w.client.path, 'push', '-q', w.client.remote, w.client.base + ':refs/heads/preview')
  const result = () => w.actions('report_outcome').at(-1).command.change.action.result
  const targets = { client: w.B.client }
  const preview = w.propose(targets, { merge: w.mergeOf(targets, { client: { destination: 'refs/heads/preview' } }) })
  await w.dispatch(w.claimOf(preview, await w.allow(preview), 'client'))
  assert.deepEqual([w.tip('client'), git(w.client.remote, 'rev-parse', 'refs/heads/preview')], [w.client.base, w.B.client])
  assert.equal(result().code, 'pushed')
  assert.match(result().reason, /branch preview.*not merged into main/)
  assert.deepEqual([w.state().claims[0].branch, w.state().attempts[0].state, w.state().attempts[0].branches], ['preview', 'pushed', { client: 'preview' }])
  const main = w.propose(targets)
  await w.dispatch(w.claimOf(main, await w.allow(main), 'client'))
  assert.equal(w.tip('client'), w.B.client)
  assert.deepEqual([result().code, w.state().attempts[1].state, w.state().claims[1].branch], ['landed', 'landed', 'main'])
  assert.match(result().reason, /on the branch main$/)
})

test('replaying the key returns the stored receipt and starts nothing, also after the remote moved on', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), command = w.claimOf(origin, await w.allow(origin), 'client')
  const record = await w.dispatch(command), before = w.journal()
  w.client.land(w.client.base)
  const again = await w.dispatch(command, { start: () => assert.fail('a replay must not start') })
  assert.equal(again.receipt.event, record.receipt.event)
  assert.deepEqual([w.journal(), w.tip('client')], [before, w.client.base])
  await assert.rejects(w.dispatch({ ...command, change: { ...command.change, action: { ...command.change.action, repository: 'corelib' } } }), /Idempotency key conflict/)
})

// ---------------------------------------------------------------- 2. stops
test('a stop before the start prevents the push; a cleared stop does not revive the old permission', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), decision = await w.allow(origin)
  const held = await claimer(w.root, w.claimOf(origin, decision, 'client'))
  const stop = w.stop('lead', { workspace: 'ws' }, 'kill')
  w.as('worker')
  assert.match((await held.go()).error, /stop holds this work/)
  assert.deepEqual([w.tip('client'), w.actions('claim_dispatch').length, w.launchers()], [w.client.base, 0, []])
  w.clear('lead', stop, 'cleared')
  await assert.rejects(w.dispatch(w.claimOf(origin, decision, 'client')), /Stale permission/)
  assert.equal(w.tip('client'), w.client.base)
  await w.dispatch(w.claimOf(origin, await w.allow(origin), 'client'))
  assert.equal(w.tip('client'), w.B.client)
})

test('a stop during a push is recorded after the start: that push is reported, the next repository is held', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), hold = gate(w, w.client.remote)
  const running = await claimer(w.root, w.claimOf(origin, await w.allow(origin), 'client'))
  w.as('worker')
  const answer = running.go()
  await hold.reached()
  // The writer lock is free while the push runs, so a person can still stop the work.
  const stop = w.stop('lead', { work: w.subject('ship-1') }, 'mid')
  assert.deepEqual(w.state().claims.map(c => [c.status, c.open]), [['unresolved', true]])
  w.as('worker')
  hold.open()
  assert.ok((await answer).record)
  assert.deepEqual([w.tip('client'), statuses(w).client], [w.B.client, 'succeeded'])
  const { entry } = await w.evaluate(origin)
  assert.deepEqual([entry.verdict, entry.reasonCode, entry.evidenceEvents.includes(stop.receipt.event)], ['hold', 'human_stop', true])
  assert.equal(w.tip('corelib'), w.core.base)
})

// ---------------------------------------------------------------- 3. lost replies
test('killed before the effect: the claim stays uncertain, no second push starts, only a lead with evidence closes it', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), command = w.claimOf(origin, await w.allow(origin), 'client')
  w.as('worker')
  assert.equal((await (await claimer(w.root, command, { mode: 'die-before' })).go()).signal, 'SIGKILL')
  assert.equal(w.tip('client'), w.client.base)
  assert.deepEqual([w.state().attempts[0].state, w.state().claims[0].open], ['uncertain', true])
  const replay = await w.dispatch(command, { start: () => assert.fail('no second start') })
  assert.equal(replay.receipt.event, w.state().claims[0].event)
  later(t, 2)
  assert.deepEqual([w.wake().map(r => r?.receipt.event).length, w.state().claims[0].status], [1, 'unconfirmed'])
  const settled = w.journal()
  w.wake()
  assert.equal(w.journal(), settled, 'the same answer is not written twice')
  const claim = w.state().claims[0], action = { op: 'reconcile', claimEvent: claim.event, priorEvent: claim.latest, reason: 'The host log shows no push',
    result: { status: 'failed', code: 'never_started', reason: 'No push ran', evidence: w.source('host-log.txt') } }
  assert.throws(() => w.except('worker', origin, action), /authority|executor|role/i)
  assert.throws(() => w.except('second', origin, { ...action, priorEvent: claim.event }), /Stale result/)
  w.except('second', origin, action)
  assert.deepEqual([w.state().claims[0].status, w.state().attempts[0].state], ['failed', 'not_landed'])
})

test('killed after the effect: the wake finds the landed commit on the remote and pushes nothing', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B)
  w.as('worker')
  const dead = await claimer(w.root, w.claimOf(origin, await w.allow(origin), 'client'), { mode: 'die-after' })
  w.as('worker')
  assert.equal((await dead.go()).signal, 'SIGKILL')
  assert.deepEqual([w.tip('client'), statuses(w)], [w.B.client, { client: 'unresolved' }])
  const [found] = w.wake()
  assert.equal(found.receipt.actor, 'compose')
  assert.deepEqual([statuses(w), w.actions('claim_dispatch').length, w.launchers()], [{ client: 'succeeded' }, 1, []])
  // The remaining repository was never covered. It needs its own check of the policy.
  await w.dispatch(w.claimOf(origin, await w.allow(origin), 'corelib'))
  assert.equal(w.tip('corelib'), w.B.corelib)
})

test('dispatcher killed while its push runs: unknown until the remote shows it, and nothing else may start', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), hold = gate(w, w.client.remote)
  const running = await claimer(w.root, w.claimOf(origin, await w.allow(origin), 'client'))
  w.as('worker')
  running.go()
  await hold.reached()
  await running.kill()
  later(t, 2)
  w.wake()
  assert.deepEqual(statuses(w), { client: 'unconfirmed' })
  const { entry } = await w.evaluate(origin)
  await assert.rejects(w.dispatch(w.claimOf(origin, { receipt: w.last().receipt, entry }, 'corelib')), /unresolved|no allow/)
  assert.equal(w.tip('corelib'), w.core.base)
  // The orphan finishes. The hook answers, the ref moves, and only then does the wake say so.
  hold.open()
  while (w.tip('client') !== w.B.client) await new Promise(setImmediate)
  w.wake()
  assert.deepEqual([statuses(w), w.actions('claim_dispatch').length], [{ client: 'succeeded' }, 1])
})

test('a result that cannot be stored leaves the claim open for the wake', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), warned = quiet(t), file = join(w.dir, 'policy.json')
  const command = w.claimOf(origin, await w.allow(origin), 'client'), { startPush } = await import('../lib/work-execution-push.js')
  const start = (...args) => ({ done: startPush(...args).done.then(exit => { writeFileSync(file, 'not json'); return exit }) })
  const record = await w.dispatch(command, { start })
  assert.ok(record.receipt.event)
  assert.match(warned.mock.calls[0].arguments[0], /NOT recorded, the claim stays open/)
  assert.deepEqual(statuses(w), { client: 'unresolved' })
  w.wake()
  assert.deepEqual(statuses(w), { client: 'succeeded' })
})

// ---------------------------------------------------------------- 4. partial success and refusals
test('a base that moves after the allow is not overwritten: failed with proof, and the first landing stays', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B)
  await w.dispatch(w.claimOf(origin, await w.allow(origin), 'client'))
  const decision = await w.allow(origin), { startPush } = await import('../lib/work-execution-push.js')
  w.core.checkout(w.core.base)
  const other = w.core.commit('other.txt', 'someone else\n')
  // The move lands between the last check and the child, the only gap a lease has to cover.
  const record = await w.dispatch(w.claimOf(origin, decision, 'corelib'), { start: (...args) => { w.core.land(other); return startPush(...args) } })
  assert.equal(w.tip('corelib'), other)
  const claim = w.state().claims.find(c => c.event === record.receipt.event)
  assert.deepEqual([claim.status, claim.results[0].code], ['failed', 'base_moved'])
  assert.deepEqual(w.state().attempts[0].repositories, { client: 'succeeded', corelib: 'failed' })
  assert.equal(w.state().attempts[0].state, 'partial')
})

test('a remote that refuses gives a refusal; it is not success and not cleared by another evaluation', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), hold = gate(w, w.client.remote)
  const running = w.dispatch(w.claimOf(origin, await w.allow(origin), 'client'))
  await hold.reached()
  hold.open('no')
  await running
  assert.deepEqual([w.tip('client'), statuses(w)], [w.client.base, { client: 'refused' }])
  assert.equal(w.as('lead').status('ship-1').controls.refusals.length, 1)
  await assert.rejects(w.allow(origin).then(d => w.dispatch(w.claimOf(origin, d, 'client'))), /already claimed|expected an allow/)
})

test('a correction needs a lead with new evidence and cannot turn a confirmed landing into a failure', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B)
  await w.dispatch(w.claimOf(origin, await w.allow(origin), 'client'))
  const claim = w.state().claims[0]
  const correct = (actor, result, key) => w.except(actor, origin, { op: 'correct_outcome', claimEvent: claim.event, priorEvent: claim.latest,
    reason: 'Checked again', result: { code: 'c', reason: 'r', evidence: w.source(key + '.txt'), ...result } })
  const before = w.journal()
  assert.throws(() => correct('worker', { status: 'failed' }, 'c-1'), /authority|executor|role/i)
  assert.throws(() => correct('second', { status: 'failed' }, 'c-2'), /did not fail|corrected away/)
  assert.equal(w.journal(), before)
})

// ---------------------------------------------------------------- 5. who and where
test('only the bound executor in the isolated test mode may claim; everything else refuses and pushes nothing', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), decision = await w.allow(origin), { execution } = w.config.app
  const command = w.claimOf(origin, decision, 'client'), refuses = (pattern, body = command) => assert.rejects(w.dispatch(body), pattern)
  const saved = structuredClone(execution)
  const cases = [[() => { execution.mode = 'shadow' }, /isolated test mode/], [() => { execution.mode = 'production' }, /Unknown execution mode/],
    [() => { execution.enabled = false }, /not enabled/], [() => { delete execution.dispatch }, /Dispatch is not enabled/],
    [() => { execution.dispatch.lanes = ['fast'] }, /Lane is not open/], [() => { execution.dispatch.repositories = ['corelib'] }, /Repository is not open/],
    [() => { execution.dispatch.executor = 'lead' }, /one bound executor/], [() => { execution.authority.lead.roles.push('dispatch') }, /one bound executor/],
    [() => { execution.repositories.client.remote = 'https://example.invalid/x.git' }, /registered local remote/],
    [() => { execution.sessions = execution.sessions.filter(s => s.participant !== 'worker') }, /session/]]
  for (const [change, pattern] of cases) {
    change()
    await refuses(pattern)
    for (const key of Object.keys(execution)) delete execution[key]
    Object.assign(execution, structuredClone(saved))
  }
  // The assignment, its approval and its brief are proved again too, not only the review.
  const approvals = w.config.app.executionApprovals
  w.config.app.executionApprovals = []
  await refuses(/Stale permission/)
  w.config.app.executionApprovals = approvals
  const brief = readFileSync(join(w.root, 'brief'))
  writeFileSync(join(w.root, 'brief'), 'another brief')
  await refuses(/Stale permission/)
  writeFileSync(join(w.root, 'brief'), brief)
  await assert.rejects(w.as('lead').dispatchExecution({ ...command, context: { ...command.context, actor: 'lead' } }, { evaluator: {} }), /authority|executor|role/i)
  assert.throws(() => w.as('worker').submitExecution(command), /only through dispatch/)
  assert.deepEqual([w.tip('client'), w.actions('claim_dispatch').length, w.launchers()], [w.client.base, 0, []])
})

test('a worker hook, remote or config in the source repository cannot redirect the push', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), marker = join(w.parent, 'hook-ran')
  writeFileSync(join(w.client.path, '.git/hooks/pre-push'), '#!/bin/sh\ntouch "' + marker + '"\nexit 1\n', { mode: 0o755 })
  git(w.client.path, 'config', 'url.' + w.core.remote + '.insteadOf', w.client.remote)
  await w.dispatch(w.claimOf(origin, await w.allow(origin), 'client'))
  assert.deepEqual([w.tip('client'), w.tip('corelib')], [w.B.client, w.core.base])
  assert.throws(() => readFileSync(marker), /ENOENT/)
})

test('history is append only and a restarted reader sees the same claims', async t => {
  const w = dispatchWorkspace(t), origin = w.propose(w.B), before = w.journal()
  await w.dispatch(w.claimOf(origin, await w.allow(origin), 'client'))
  assert.ok(w.journal().startsWith(before))
  const seen = w.state()
  assert.deepEqual(w.as('observer').status('ship-1').controls.dispatch, seen)
  // A claim row edited to name another repository no longer replays.
  const rows = w.rows(), claim = rows.find(r => r.command.change?.action?.op === 'claim_dispatch')
  claim.command.change.action.repository = 'corelib'
  writeFileSync(join(w.dir, 'events.jsonl'), rows.map(r => JSON.stringify(r) + '\n').join(''))
  assert.throws(() => w.as('lead').status('ship-1'))
})
