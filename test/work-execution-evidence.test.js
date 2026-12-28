// COMP-WORK-CONTROL-1 Phase 1 slice 1.2: outcomes, evidence and human stops.
// Disposable workspace with two projects, real Git repositories, the real host policy
// file and separate processes for restart. Never reads a user's data or a live service.
import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createWorkController } from '../lib/work-control.js'
import { fingerprint } from '../lib/work-contracts.js'
import { workService } from '../lib/work-service.js'
import { workspace, author, refusal, soon } from './helpers/work-execution-fixture.js'

// ---------------------------------------------------------------- 1. first failing test
for (const reversed of [false, true]) {
  test(`a second project cannot defeat a workspace stop; clearing the narrower stop leaves the broader one holding (${reversed ? 'reversed' : 'given'} order)`, t => {
    const w = workspace(t)
    w.seed('ship-1')
    const first = w.request('ship-1', 'merge', 'req-1', { targets: { core: w.repos.head, web: w.repos.webHead } })
    const refused = w.follow('observer', 'ship-1', first, 'tool-refusal', refusal(w, first))
    const authored = w.follow('observer', 'ship-1', first, 'authors',
      { op: 'record_authorship', authored: { core: w.repos.head }, author: author(w, 'J1') })
    const order = reversed ? ['web', 'core'] : ['core', 'web']
    const broadScope = { workspace: w.name, repositories: ['core'] }
    const narrowScope = reversed ? { repositories: order, lane: 'example', workspace: w.name } : { workspace: w.name, lane: 'example', repositories: order }
    const issue = [['broad', broadScope], ['narrow', narrowScope]]
    if (reversed) issue.reverse()
    const made = Object.fromEntries(issue.map(([label, scope]) => [label, w.stop('lead', scope, 'stop-' + label)]))

    // The second project, opened independently: its authorized lead and owner of its own work cannot clear either stop.
    const otherLead = w.as('lead', { project: 'other' })
    // Workspace stops cover every project of the workspace, read from the full journal.
    assert.equal(otherLead.status('ship-1').controls.stops.length, 2)
    for (const label of ['broad', 'narrow'])
      assert.throws(() => w.clear('lead', made[label], 'steal-' + label, { project: 'other' }), /issuer or an authenticated owner/)
    // The workspace owner there clears only the narrower stop, naming its scope in another set order.
    const cleared = w.clear('keeper', made.narrow, 'clear-narrow', { project: 'other',
      scope: { ...narrowScope, repositories: [...order].reverse() } })
    assert.equal(cleared.entry.change.stopEvent, made.narrow.receipt.event)

    // Back in the first project: both earlier facts are still visible and unchanged.
    const status = w.as('lead').status('ship-1')
    assert.deepEqual(status.controls.refusals.map(r => [r.event, r.cleared]), [[refused.receipt.event, null]])
    assert.deepEqual(status.controls.authorship.map(a => a.event), [authored.receipt.event])
    assert.deepEqual(status.controls.stops.map(s => s.event), [made.broad.receipt.event])
    // The broader stop still holds every attempt touching core, including a new one; a web-only attempt is free.
    const second = w.request('ship-1', 'merge', 'req-2')
    const webOnly = w.request('ship-1', 'merge', 'req-3', { targets: { web: w.repos.webHead } })
    const holds = Object.fromEntries(w.as('lead').status('ship-1').controls.holds.map(h => [h.requestEvent, h.stops]))
    assert.deepEqual(holds[first.receipt.event], [made.broad.receipt.event])
    assert.deepEqual(holds[second.receipt.event], [made.broad.receipt.event])
    assert.deepEqual(holds[webOnly.receipt.event], [])
    const check = w.as('lead').stopCheck({ subject: w.subject('ship-1'), step: 'merge', lane: 'example', class: 'ordinary', repositories: ['core'] })
    assert.deepEqual(check.map(s => s.event), [made.broad.receipt.event])
    assert.equal(check[0].issuer.session, undefined, 'only relevant stop metadata is projected')
    // Every prior event is retained.
    assert.ok([made.broad, made.narrow, cleared, refused, authored].every(r => w.rows().some(row => row.receipt.event === r.receipt.event)))
  })
}

// ---------------------------------------------------------------- 2. A2: scope matching
const events = list => list.map(s => s.event)

test('A2: work, step, repository, lane, class, workspace and intersecting filters match exactly, across projects', t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.seed('ship-2')
  const s1 = w.stop('lead', { work: w.subject('ship-1') }, 's1')
  const s2 = w.stop('lead', { work: w.subject('ship-2'), step: 'merge', repositories: ['web'] }, 's2')
  const s3 = w.stop('laner', { workspace: w.name, lane: 'fast' }, 's3')
  const s4 = w.stop('lead', { workspace: w.name, class: 'security', step: 'deploy' }, 's4')
  const app = w.as('lead')
  const check = (work, step, lane, cls, repositories, handle = app, project = 'app') =>
    events(handle.stopCheck({ subject: w.subject(work, project), step, lane, class: cls, repositories }))
  const id = r => r.receipt.event
  assert.deepEqual(check('ship-1', 'merge', 'example', 'ordinary', ['core']), [id(s1)])
  assert.deepEqual(check('ship-2', 'merge', 'example', 'ordinary', ['web', 'core']), [id(s2)])
  assert.deepEqual(check('ship-2', 'merge', 'example', 'ordinary', ['core']), [])
  assert.deepEqual(check('ship-2', 'build', 'example', 'ordinary', ['web']), [])
  assert.deepEqual(check('ship-2', 'deploy', 'example', 'security', ['core']), [id(s4)])
  assert.deepEqual(check('ship-2', 'merge', 'example', 'security', ['core']), [])
  assert.deepEqual(check('ship-2', 'deploy', 'example', 'ordinary', ['core']), [])
  assert.deepEqual(check('ship-2', 'merge', 'fast', 'ordinary', ['core']), [id(s3)])
  // The second project: workspace stops reach it, the first project's work stops never do.
  const other = w.as('lead', { project: 'other' })
  assert.deepEqual(check('ship-1', 'merge', 'fast', 'ordinary', ['core'], other, 'other'), [id(s3)])
  assert.deepEqual(check('ship-1', 'merge', 'example', 'ordinary', ['core'], other, 'other'), [])
  assert.throws(() => other.stopCheck({ subject: w.subject('ship-1') }), /Wrong project scope/)
  // An unknown value is covered: a stop that might apply holds.
  assert.deepEqual(check('ship-2', 'merge', undefined, 'ordinary', ['core']), [id(s3)])
})

test('A2: unknown issuer, caller-selected owner, wrong scope, expired session, stale clearance and wrong event all fail; exact retries replay', t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.seed('ship-2')
  const req = w.request('ship-1', 'merge', 'req')
  const before = () => w.journal()
  const refuses = (fn, pattern) => { const text = before(); assert.throws(fn, pattern); assert.equal(w.journal(), text) }
  const work = { work: w.subject('ship-1') }
  refuses(() => w.stop('stranger', work, 'x'), /No execution authority for this account/)
  refuses(() => w.stop('worker', work, 'x'), /Stop role required/)
  refuses(() => w.as('lead').submitExecution({ context: { subject: w.subject('ship-1'), request: 'R', actor: 'boss', baseVersion: 3,
    idempotencyKey: 'x' }, change: { op: 'stop', scope: work, reason: 'r' } }), /Wrong actor/)
  refuses(() => w.as('lead', { session: 's-old' }).submitExecution({ context: w.context('ship-1', 'lead', 3, 'x'),
    change: { op: 'stop', scope: work, reason: 'r' } }), /session expired/)
  for (const session of ['s-boss', null, 'nope'])
    refuses(() => w.as('lead', { session }).submitExecution({ context: w.context('ship-1', 'lead', 3, 'x'),
      change: { op: 'stop', scope: work, reason: 'r' } }), /No authenticated execution session/)
  // Wrong scope: another work, a workspace scope on a work record, unknown repository or lane, more than the authority holds.
  refuses(() => w.as('lead').submitExecution({ context: w.context('ship-1', 'lead', 3, 'x'),
    change: { op: 'stop', scope: { work: w.subject('ship-2') }, reason: 'r' } }), /own work subject/)
  refuses(() => w.as('lead').submitExecution({ context: w.context('ship-1', 'lead', 3, 'x'),
    change: { op: 'stop', scope: { workspace: w.name }, reason: 'r' } }), /workspace control record/)
  refuses(() => w.stop('lead', { work: w.subject('ship-1'), repositories: ['nope'] }, 'x'), /Unknown or out-of-scope repository/)
  refuses(() => w.stop('lead', { workspace: w.name, lane: 'slow' }, 'x'), /Unknown lane/)
  refuses(() => w.stop('lead', { workspace: 'elsewhere' }, 'x'), /workspace control record|Wrong actor or project scope/)
  refuses(() => w.stop('laner', { workspace: w.name }, 'x'), /does not cover/)
  refuses(() => w.stop('laner', { workspace: w.name, lane: 'example' }, 'x'), /does not cover/)
  refuses(() => w.stop('boss', { workspace: w.name }, 'x'), /Workspace stop role required/)
  refuses(() => w.stop('lead', { work: w.subject('ship-1', 'other') }, 'x', { project: 'app' }), /Wrong actor or project scope/)
  // Exact retries replay; a changed payload under the same key conflicts.
  const s = w.stop('lead', { work: w.subject('ship-1'), step: 'merge' }, 'stop-once')
  const text = before()
  assert.deepEqual(w.as('lead').submitExecution(s.entry), s)
  assert.equal(w.journal(), text)
  refuses(() => w.as('lead').submitExecution({ ...s.entry, change: { ...s.entry.change, reason: 'other' } }), /Idempotency key conflict/)
  // Clearances: wrong event, wrong scope, a non-issuer lead, then the owner, then a stale repeat.
  const clearAs = (actor, stopEvent, scope, key) => w.as(actor).submitExecution({ context: w.context('ship-1', actor, w.version('ship-1'), key),
    change: { op: 'clear_stop', scope, stopEvent, reason: 'done' } })
  refuses(() => clearAs('lead', req.receipt.event, s.entry.change.scope, 'c'), /names no stop/)
  refuses(() => clearAs('lead', s.receipt.event, { work: w.subject('ship-1') }, 'c'), /scope differs/)
  refuses(() => clearAs('worker', s.receipt.event, s.entry.change.scope, 'c'), /No execution authority|Only the issuer/)
  const ok = clearAs('boss', s.receipt.event, s.entry.change.scope, 'c1')
  assert.equal(ok.entry.change.stopEvent, s.receipt.event)
  refuses(() => clearAs('lead', s.receipt.event, s.entry.change.scope, 'c2'), /Stale clearance/)
  // A project owner never clears a workspace stop it did not issue.
  const ws = w.stop('lead', { workspace: w.name }, 'ws')
  refuses(() => w.clear('boss', ws, 'c3'), /issuer or an authenticated owner/)
  assert.ok(w.clear('lead', ws, 'c4'))
})

// ---------------------------------------------------------------- 3. survival and independence
const policyProof = { locator: 'policy-proof', sha256: 'c'.repeat(64) }
const target = w => ({ subject: w.subject('ship-1'), step: 'merge', lane: 'example', class: 'ordinary', repositories: ['core'] })

test('a stop survives restart, disabled writes and policy outage; a re-evaluation is never a clearance', async t => {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'merge', 'req')
  const stop = w.stop('lead', { workspace: w.name, repositories: ['core'] }, 'stop')
  // Restart: a separate process rebuilds the index from the journal alone.
  const after = await w.child('status', { session: 's-lead', work: 'ship-1' })
  assert.equal(after.error, undefined, after.err)
  assert.deepEqual(after.ok.controls.stops.map(s => s.event), [stop.receipt.event])
  assert.deepEqual(after.ok.controls.holds.map(h => h.stops), [[stop.receipt.event]])
  // Policy outage, then a later service allow: the stop still holds the attempt.
  const service = w.system()
  service.recordServiceFact({ work: 'ship-1', key: 'down', baseVersion: w.version('ship-1'), op: 'execution_unavailable',
    entry: { requestEvent: req.receipt.event, evaluatedVersion: w.version('ship-1'), verdict: 'hold', reason: 'Policy unreadable', failure: policyProof } })
  w.system().recordServiceFact({ work: 'ship-1', key: 'allow', baseVersion: w.version('ship-1'), op: 'execution_decision',
    entry: { requestEvent: req.receipt.event, evaluatedVersion: w.version('ship-1'), workflowRevision: 'w1', bundleId: 'b1', policy: policyProof,
      evidenceEvents: [req.receipt.event], reasonCode: 'ok', verdict: 'allow', reason: 'Policy allows' } })
  assert.deepEqual(events(w.as('lead').stopCheck(target(w))), [stop.receipt.event])
  // Disabled writes: a new request and a clearance refuse, a new stop is accepted, reads stay effective.
  w.config.app.execution.writes = false
  const text = w.journal()
  assert.throws(() => w.request('ship-1', 'merge', 'req-2'), /Execution writes are disabled/)
  assert.throws(() => w.clear('lead', stop, 'clear'), /Execution writes are disabled/)
  assert.equal(w.journal(), text)
  const second = w.stop('lead', { work: w.subject('ship-1') }, 'stop-2')
  assert.deepEqual(events(w.as('lead').stopCheck(target(w))).sort(), [stop.receipt.event, second.receipt.event].sort())
  // An exact replay of the first request still answers from the journal.
  assert.equal(w.as('worker').submitExecution(req.entry).receipt.event, req.receipt.event)
})

test('if the stop index cannot be rebuilt, every dispatch check holds', t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.stop('lead', { work: w.subject('ship-1') }, 'stop')
  const handle = w.as('lead')
  appendFileSync(join(w.dir, 'events.jsonl'), '{"torn":\n')
  assert.throws(() => handle.stopCheck(target(w)))
})

test('a human stop, a tool refusal and an assignment block keep independent histories; no stop is inferred from wording', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'merge', 'req')
  const tool = w.follow('observer', 'ship-1', req, 'refuse', { ...refusal(w, req), reasonCode: 'stop' })
  const blocked = w.block('ship-1', 'stop everything now')
  // Wording alone: a refusal coded 'stop' and a block reason saying stop create no stop.
  let status = w.as('lead').status('ship-1')
  assert.deepEqual(status.controls.stops, [])
  assert.deepEqual(status.controls.holds.map(h => h.stops), [[]])
  assert.deepEqual(events(w.as('lead').stopCheck(target(w))), [])
  const digest0 = status.controls.digest
  // A workspace stop and its clearance change the work's control digest, never its version.
  const version = status.version
  const stop = w.stop('lead', { workspace: w.name }, 'stop')
  status = w.as('lead').status('ship-1')
  assert.equal(status.version, version)
  assert.notEqual(status.controls.digest, digest0)
  w.clear('lead', stop, 'clear')
  status = w.as('lead').status('ship-1')
  assert.equal(status.version, version)
  assert.equal(status.controls.digest, digest0)
  // Each history is intact: the refusal is still open, the block and the cleared stop are still recorded.
  assert.deepEqual(status.controls.refusals.map(r => [r.event, r.cleared]), [[tool.receipt.event, null]])
  assert.equal(status.controls.blocks.length, 1)
  assert.equal(status.controls.blocks[0].event, blocked.receipt.event)
  assert.ok(w.rows().some(r => r.receipt.event === stop.receipt.event))
})

// ---------------------------------------------------------------- 4. replay, restore and public paths
const cleanRoot = (t, text) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'compose-evidence-restore-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, '.compose/data/work-control'), { recursive: true })
  writeFileSync(join(root, '.compose/data/work-control/events.jsonl'), text)
  return root
}
const reader = (root, name) => createWorkController({ root, actor: 'compose',
  policy: { workspace: name, project: 'app', controller: 'compose', participants: {} } })
const rechain = rows => rows.reduce((out, { checksum, previous, ...row }) => {
  const record = { ...row, previous: out.at(-1)?.checksum ?? null }
  return [...out, { ...record, checksum: fingerprint(record) }]
}, []).map(row => JSON.stringify(row)).join('\n') + '\n'
// Re-sign a tampered row's digest and the chain, so only the replay rules can catch it.
const resign = (rows, index, mutate) => {
  const r = structuredClone(rows)
  mutate(r[index])
  r[index].receipt.operationDigest = fingerprint(r[index].command)
  return rechain(r)
}

function controlled(t) {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'merge', 'req')
  const tool = w.follow('observer', 'ship-1', req, 'refuse', refusal(w, req))
  author(w, 'J1') // a refusal is cleared only when the author of the refused commit is known
  const narrow = w.stop('lead', { workspace: w.name, lane: 'example' }, 'narrow')
  const broad = w.stop('lead', { workspace: w.name }, 'broad')
  const cleared = w.clear('lead', narrow, 'clear')
  const released = w.follow('lead', 'ship-1', req, 'release', { op: 'clear_refusal', refusalEvent: tool.receipt.event, reason: 'checked' })
  return { w, req, tool, narrow, broad, cleared, released }
}

test('a mixed journal with stops, clearances and refusals restores byte for byte; a tampered clearance is refused on replay', t => {
  const { w, req, broad, cleared, released } = controlled(t)
  const original = w.journal()
  const prior = w.as('lead').status('ship-1')
  const clean = cleanRoot(t, original)
  const restored = reader(clean, w.name).status('ship-1')
  assert.deepEqual(restored.controls.stops.map(s => s.event), [broad.receipt.event])
  assert.deepEqual(restored.controls.digest, prior.controls.digest)
  assert.deepEqual(restored.executions, prior.executions)
  assert.equal(readFileSync(join(clean, '.compose/data/work-control/events.jsonl'), 'utf8'), original)
  const rows = w.rows()
  const at = event => rows.findIndex(row => row.receipt.event === event)
  const variants = {
    clearOtherStop: [resign(rows, at(cleared.receipt.event), r => { r.command.change.stopEvent = broad.receipt.event }), /does not name an active stop/],
    clearNoStop: [resign(rows, at(cleared.receipt.event), r => { r.command.change.stopEvent = req.receipt.event }), /does not name an active stop/],
    clearRequest: [resign(rows, at(released.receipt.event), r => { r.command.change.action.refusalEvent = req.receipt.event }), /refusal/],
  }
  for (const [name, [text, why]] of Object.entries(variants)) {
    const root = cleanRoot(t, text)
    assert.throws(() => reader(root, w.name).status('ship-1'), err => /Corrupt work journal/.test(err.message) &&
      why.test(err.cause?.message ?? ''), name)
    assert.equal(readFileSync(join(root, '.compose/data/work-control/events.jsonl'), 'utf8'), text, name + ' was modified')
  }
})

test('the assignment path and a host without opt in cannot submit a stop, and the workspace control subject takes nothing else', t => {
  const { w, broad } = controlled(t)
  const before = w.journal()
  const lead = w.as('lead')
  assert.throws(() => lead.execute(broad.entry), /not permitted on the assignment path/)
  assert.throws(() => workService(w.root, 'submit', { command: broad.entry }), /not enabled at this host/)
  assert.throws(() => lead.relay(broad.entry, 'A'.repeat(86) + '=='))
  const control = broad.receipt.subject
  assert.throws(() => lead.execute({ context: { ...broad.entry.context, idempotencyKey: 'file', baseVersion: w.versionOf(control) },
    change: { op: 'block', reason: 'x', resumeWhen: 'owner', checkAt: soon(5) } }))
  // The control record is not a work of any project: reading its name in a project finds nothing.
  assert.deepEqual(lead.status(control.work).executions, [])
  assert.equal(w.journal(), before)
})
