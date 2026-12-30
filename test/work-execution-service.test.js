// not tree-wide: copies the installed Stratum package, not a folder of this repository
// COMP-WORK-CONTROL-1 Phase 1 slice 1.5, end to end: the real CLI, a local HTTP listener on an
// ephemeral port and the real stdio MCP server share one service. Every client is a separate
// process of a disposable installation with the locally packed Stratum evaluator.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { generateKeyPairSync } from 'node:crypto'
import { join } from 'node:path'
import { wakeWork } from '../lib/work-handoff.js'
import { workService } from '../lib/work-service.js'
import { fingerprint } from '../lib/work-contracts.js'
import { claimer, dispatchWorkspace } from './helpers/work-dispatch-fixture.js'
import { ENTRY, backup, clientWorkspace, clients, installation, refsOf, skip, written } from './helpers/work-client-fixture.js'

const installs = {}
const install = (name, options) => installs[name] ??= installation(options)
after(() => Object.values(installs).forEach(i => i.remove()))

async function served(t, name = 'full', options) {
  const w = await clientWorkspace(t)
  return { ...w, ...clients(t, install(name, options), w.parent) }
}
const ok = ({ body, error, err, status }) => { assert.ok(body && !error, error ?? err ?? String(status)); return body }
const submission = ({ command, previewDigest }) => ({ command, previewDigest })
const claims = view => view.controls.dispatch.claims.map(c => [c.repository, c.status])
const landed = w => [w.tip('client') === w.B.client, w.tip('corelib') === w.B.corelib]

/** An approved request. The wake, not a client, turns the review into a decision. */
async function allowed(w) {
  const origin = w.propose(w.B)
  w.review(origin, w.B)
  w.be('lead')
  ok(await w.cli('tick', w.root))
  assert.equal(w.entries('execution_decision').at(-1).command.change.entry.verdict, 'allow')
  w.be('worker')
  return origin
}

// ---------------------------------------------------------------- 1. one service, three clients
test('A10 A12: prepared over MCP, submitted by CLI, read over HTTP; a replay in reverse returns the same receipt', { skip }, async t => {
  const w = await served(t)
  w.be('worker')
  const first = await w.mcp(w.root), web = await w.http(w.root), before = w.journal()
  const partial = ok(await first.call('work_prepare', { mode: 'execution', work: 'ship-1', change: { op: 'execution', action: { op: 'request_execution' } } }))
  assert.equal(partial.command, null)
  assert.ok(partial.missing.includes('step') && partial.missing.includes('action.class'), String(partial.missing))
  const draft = ok(await first.call('work_prepare', w.ask()))
  assert.deepEqual([draft.missing, w.journal() === before], [[], true], 'preparing writes nothing')
  const sent = submission(draft), query = { work: 'ship-1', idempotencyKey: draft.command.context.idempotencyKey }
  assert.match((await w.cli('submit', w.root, { ...sent, previewDigest: '0'.repeat(64) })).err, /Draft changed/)
  const stored = ok(await w.cli('submit', w.root, sent)), once = w.journal()
  assert.deepEqual(ok(await web.post('status', query)).receipt, stored.receipt)
  await Promise.all([first.close(), web.close()])

  const web2 = await w.http(w.root), again = await w.mcp(w.root)
  assert.deepEqual(ok(await web2.post('submit', sent)), stored)
  assert.deepEqual(ok(await w.cli('submit', w.root, sent)), stored)
  assert.deepEqual(ok(await again.call('work_submit', sent)), stored)
  const views = [ok(await web2.post('status', query)), ok(await w.cli('status', w.root, query)), ok(await again.call('work_status', query))]
  assert.deepEqual(views[1], views[0])
  assert.deepEqual(views[2], views[0])
  assert.deepEqual(views[0].executions[0].issuedAttempt, stored.issuedAttempt)
  const { command } = sent, altered = { ...sent, command: { ...command, change: { ...command.change, action: { ...command.change.action, lane: 'fast' } } } }
  assert.equal((await web2.post('submit', altered)).status, 409)
  assert.match((await w.cli('submit', w.root, altered)).err, /conflict/i)
  assert.match((await again.call('work_submit', altered)).error, /conflict/i)
  assert.equal(w.journal(), once)
})

test('A10 A12: a stale draft is refused before any write; an unknown outcome is reported as unknown', { skip }, async t => {
  const w = await served(t), web = await w.http(w.root)
  w.be('worker')
  const draft = ok(await web.post('prepare', w.ask()))
  w.stop('lead', { work: w.subject('ship-1') }, 'moves-the-version')
  w.be('worker')
  const before = w.journal(), stale = await web.post('submit', submission(draft))
  assert.deepEqual([stale.status, stale.body.uncertain], [409, undefined])
  const fresh = submission(ok(await web.post('prepare', w.ask())))
  assert.equal((await web.post('submit', fresh, {})).status, 401)
  w.config.app.execution.writes = false
  w.be('worker')
  const off = await web.post('submit', fresh)
  assert.deepEqual([off.status, off.body.uncertain, w.journal() === before], [503, undefined, true], 'switched off is a refusal')
  delete w.config.app.execution.writes
  w.be('worker')
  // The write happened, the reply was lost and the last line cannot be read back.
  const stored = ok(await web.post('submit', fresh)), journal = join(w.dir, 'events.jsonl'), whole = w.journal()
  writeFileSync(journal, whole.slice(0, -40))
  const unknown = await web.post('submit', fresh)
  assert.deepEqual([unknown.status, unknown.body.uncertain], [503, true])
  assert.equal(w.journal(), whole.slice(0, -40), 'nothing is written behind a damaged line')
  writeFileSync(journal, whole)
  assert.deepEqual([ok(await web.post('submit', fresh)).receipt, w.journal()], [stored.receipt, whole])
})

test('A7 A11: two clients race one permission; one push starts, and the next repository needs a new decision', { skip }, async t => {
  const w = await served(t), origin = await allowed(w), web = await w.http(w.root), agent = await w.mcp(w.root)
  const [one, two] = [ok(await web.post('prepare', w.claim(origin, 'client'))), ok(await agent.call('work_prepare', w.claim(origin, 'client')))]
  const [viaCli, viaHttp] = await Promise.all([w.cli('submit', w.root, submission(one)), web.post('submit', submission(two))])
  const won = viaCli.body ?? viaHttp.body, sent = viaCli.body ? one : two
  assert.equal([viaCli.status === 0, viaHttp.status === 200].filter(Boolean).length, 1, viaCli.err + JSON.stringify(viaHttp.body))
  assert.equal(viaCli.body ? viaHttp.status : 409, 409)
  assert.deepEqual([won.dispatch.status, landed(w), w.entries('claim_dispatch').length], ['succeeded', [true, false], 1])
  // The reply was lost. The same key answers from the journal and starts nothing.
  const after = w.journal(), replay = ok(await agent.call('work_submit', submission(sent)))
  assert.deepEqual([replay.receipt, w.journal()], [won.receipt, after])
  const early = ok(await web.post('prepare', w.claim(origin, 'corelib')))
  assert.deepEqual([early.command, early.missing], [null, ['allow']])
  w.be('lead')
  ok(await w.cli('tick', w.root))
  w.be('worker')
  ok(await agent.call('work_submit', submission(ok(await w.cli('prepare', w.root, w.claim(origin, 'corelib'))))))
  assert.deepEqual([landed(w), w.entries('claim_dispatch').length], [[true, true], 2])
  assert.deepEqual(claims(ok(await web.post('status', { work: 'ship-1' }))), [['client', 'succeeded'], ['corelib', 'succeeded']])
})

test('A10: with every client closed the local server alone decides and reconciles, and never pushes', { skip }, async t => {
  const w = await served(t), origin = w.propose(w.B)
  w.review(origin, w.B)
  w.be('lead')
  const first = await w.http(w.root, { intervalMs: 3600000 })
  await written(w, r => r.command.change.op === 'execution_decision')
  await first.close()
  const command = ok({ body: (w.be('worker'), workService(w.root, 'prepare', w.claim(origin, 'client'))) }).command
  assert.equal((await (await claimer(w.root, command, { mode: 'die-after', entry: ENTRY })).go()).signal, 'SIGKILL')
  assert.deepEqual(claims(w.be('lead').status('ship-1')), [['client', 'unresolved']])
  const second = await w.http(w.root, { intervalMs: 3600000 })
  await written(w, r => r.command.change?.action?.op === 'reconcile')
  // Reconciled first, then decided again on what is left. No request reached the server.
  await written(w, r => r.command.change.op === 'execution_decision' && r.receipt.version > command.context.baseVersion + 2)
  await second.close()
  assert.deepEqual([claims(w.be('lead').status('ship-1')), landed(w), w.entries('claim_dispatch').length], [[['client', 'succeeded']], [true, false], 1])
})

// ---------------------------------------------------------------- 2. missing service, shadow, forged callbacks
test('A6: without the evaluator the work is held with one warning per incident and nothing starts', { skip }, async t => {
  const w = await served(t, 'without', { stratum: false }), origin = w.propose(w.B)
  w.review(origin, w.B)
  w.be('lead')
  const ticks = [await w.cli('tick', w.root), await w.cli('tick', w.root)]
  ticks.forEach(ok)
  assert.deepEqual(ticks.map(r => (r.err.match(/Execution held for ship-1/g) ?? []).length), [1, 0])
  assert.equal(w.entries('execution_unavailable').length, 1)
  w.be('worker')
  const held = ok(await w.cli('prepare', w.root, w.claim(origin, 'client')))
  assert.deepEqual([held.command, held.missing, landed(w), w.entries('claim_dispatch').length], [null, ['allow'], [false, false], 0])
  // The evaluator is back: the same work is decided, and the old hold stays on record.
  const repaired = clients(t, install('full'), w.parent)
  w.be('lead')
  ok(await repaired.cli('tick', w.root))
  assert.deepEqual([w.entries('execution_unavailable').length, w.entries('execution_decision').at(-1).command.change.entry.verdict], [1, 'allow'])
})

test('A9 A13: shadow mode and an outside "allow" settle nothing and start nothing', { skip }, async t => {
  const w = await served(t), origin = w.propose(w.B), web = await w.http(w.root)
  w.config.app.execution.mode = 'shadow'
  w.be('lead')
  ok(await w.cli('tick', w.root))
  w.observe(origin, 'allow', 'looks_fine')
  w.be('worker')
  assert.deepEqual(ok(await web.post('prepare', w.claim(origin, 'client'))).missing, ['allow'])
  w.review(origin, w.B)
  w.be('lead')
  ok(await w.cli('tick', w.root))
  w.be('worker')
  const draft = ok(await web.post('prepare', w.claim(origin, 'client'))), before = w.journal()
  const refused = await web.post('submit', submission(draft))
  assert.deepEqual([refused.status, w.journal() === before, landed(w), w.launchers()], [403, true, [false, false], []])
  assert.match(refused.body.error, /isolated test mode/)
})

test('A7: forged, stale and out of order callbacks change nothing', { skip }, async t => {
  const w = await served(t), origin = await allowed(w), web = await w.http(w.root), agent = await w.mcp(w.root)
  const { receipt, dispatch } = ok(await web.post('submit', submission(ok(await web.post('prepare', w.claim(origin, 'client'))))))
  const result = { status: 'failed', code: 'gone', reason: 'It never ran', evidence: w.source('forged.txt') }
  const callback = (actor, action, key) => ({ command: w.command(actor, origin, action, key), previewDigest: '0'.repeat(64) })
  const before = w.journal()
  const forged = [
    ['worker', callback('worker', { op: 'report_outcome', claimEvent: receipt.event, result }, 'forged-report')],
    ['worker', callback('worker', { op: 'reconcile', claimEvent: receipt.event, priorEvent: dispatch.latest, reason: 'r', result }, 'forged-reconcile')],
    ['second', callback('second', { op: 'correct_outcome', claimEvent: receipt.event, priorEvent: receipt.event, reason: 'r', result }, 'out-of-order')],
    ['second', callback('second', { op: 'correct_outcome', claimEvent: receipt.event, priorEvent: dispatch.latest, reason: 'r', result }, 'rewrite')],
    ['lead', callback('worker', { op: 'claim_dispatch', decisionEvent: receipt.event, repository: 'corelib' }, 'someone-else')]]
  for (const [actor, body] of forged) {
    w.be(actor)
    body.previewDigest = fingerprint({ command: body.command })
    const { status } = await web.post('submit', body), reply = await agent.call('work_submit', body)
    assert.ok([400, 403, 409].includes(status) && reply.error, status + ' ' + body.command.context.idempotencyKey)
    assert.notEqual((await w.cli('apply', w.root, body.command)).status, 0)
  }
  assert.deepEqual([w.journal() === before, landed(w)], [true, [true, false]])
})

// ---------------------------------------------------------------- 3. rollback and restore
test('A14: a restored backup keeps the claim and the stop, reconciles with dispatch off, and only then lets one executor on', { skip }, async t => {
  const w = await served(t), origin = await allowed(w), { execution } = w.config.app, older = backup(w, 'older')
  const { command } = ok(await w.cli('prepare', w.root, w.claim(origin, 'client')))
  assert.equal((await (await claimer(w.root, command, { mode: 'die-after', entry: ENTRY })).go()).signal, 'SIGKILL')
  const stop = w.stop('lead', { work: w.subject('ship-1') }, 'rollback')
  execution.dispatch.enabled = false
  const restored = backup(w, 'restored'), be = actor => { w.be(actor); restored.sync(); older.sync() }
  const state = async () => ok(await w.cli('status', restored.root, { work: 'ship-1' }))
  be('worker')
  const kept = await state()
  assert.deepEqual([claims(kept), kept.controls.stops.length], [[['client', 'unresolved']], 1])
  assert.deepEqual(ok(await w.cli('prepare', restored.root, w.claim(origin, 'corelib'))).missing, ['allow'])
  be('lead')
  ok(await w.cli('tick', restored.root))
  assert.deepEqual([claims(await state()), landed(w)], [[['client', 'succeeded']], [true, false]], 'reconciled while dispatch is off')
  const lift = ok(await w.cli('prepare', restored.root, { mode: 'execution', work: 'ship-1',
    change: { op: 'clear_stop', scope: { work: w.subject('ship-1') }, stopEvent: stop.receipt.event, reason: 'Checked the remote' } }))
  ok(await w.cli('submit', restored.root, submission(lift)))
  ok(await w.cli('tick', restored.root))
  be('worker')
  const next = submission(ok(await w.cli('prepare', restored.root, w.claim(origin, 'corelib'))))
  assert.match((await w.cli('submit', restored.root, next)).err, /Dispatch is not enabled/)
  execution.dispatch.enabled = true
  execution.authority.lead.roles.push('dispatch')
  be('worker')
  assert.match((await w.cli('submit', restored.root, next)).err, /one bound executor/)
  execution.authority.lead.roles.pop()
  be('worker')
  assert.equal(ok(await w.cli('submit', restored.root, next)).dispatch.status, 'succeeded')
  assert.deepEqual(landed(w), [true, true])
  // A journal from before the claim still holds the allow. The moved remote refuses it.
  const refs = refsOf(w.client.remote), past = older.journal()
  const reuse = await w.cli('submit', older.root, submission(ok(await w.cli('prepare', older.root, w.claim(origin, 'client')))))
  assert.match(reuse.err, /Stale permission/)
  assert.deepEqual([refsOf(w.client.remote), older.journal()], [refs, past])
})

// ---------------------------------------------------------------- 4. what stays as it was
test('one wake serves both kinds: a review is delivered and a legacy run checked while the execution check fails', async t => {
  const w = workspaceWithReview(t), warn = t.mock.method(console, 'warn', () => {})
  const box = readdirSync(w.mailbox)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 25 * 60000 })
  w.config.app.execution.policy.enabled = false
  await assert.rejects(wakeWork(w.system()), /Execution check failed: ship-1: Policy evaluation is not enabled/)
  assert.ok(readdirSync(w.mailbox).length > box.length, 'the review reached its mailbox')
  const states = Object.fromEntries(w.system().list().map(v => [v.subject.work, v.state]))
  assert.equal(states['ship-2'], 'uncertain', 'the legacy run is still watched')
  assert.equal(states['ship-1'], 'accepted', 'a bound execution is not called uncertain by the legacy check')
  assert.equal(warn.mock.calls.length, 0)
})

function workspaceWithReview(t) {
  const w = dispatchWorkspace(t)
  const mailbox = join(w.parent, 'box'), key = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' })
  mkdirSync(mailbox, { mode: 0o700 })
  w.config.app.participants.claude = { roles: ['review'], routeRevision: 'c', reviewMailbox: mailbox, reviewPublicKey: key }
  w.propose(w.B)
  w.seed('ship-2')
  w.source('notes')
  w.as('lead')
  const { command, previewDigest } = workService(w.root, 'prepare', { participant: 'claude', work: 'read-1', input: 'notes', description: 'Check notes',
    criteria: ['Cite lines'], acceptBy: new Date(Date.now() + 29 * 60000).toISOString() })
  workService(w.root, 'submit', { command, previewDigest })
  return { ...w, mailbox }
}

test('a default installation is inert, and restricted sessions still cannot prepare or submit', { skip }, async t => {
  const w = await served(t), saved = w.ask()
  w.propose(w.B)
  delete w.config.app.execution.enabled
  w.be('worker')
  const web = await w.http(w.root), before = w.journal()
  assert.equal((await web.post('prepare', saved)).status, 403)
  w.be('lead')
  ok(await w.cli('tick', w.root))
  assert.deepEqual([w.journal() === before, existsSync(join(w.dir, 'launch'))], [true, false])
  for (const profile of ['implementer', 'reviewer']) {
    const agent = await w.mcp(w.root, profile), names = (await agent.tools()).map(tool => tool.name)
    assert.ok(names.includes('work_status') && !names.includes('work_prepare') && !names.includes('work_submit'))
    for (const name of ['work_prepare', 'work_submit']) assert.match((await agent.call(name, saved)).error, /PHASE_TOOL_DENIED/)
  }
  assert.equal(w.journal(), before)
})
