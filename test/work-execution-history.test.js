// COMP-WORK-CONTROL-1 Phase 1 slice 1.1: execution history, attempts and receipts.
// Disposable workspaces, the real plan writer, the real host approval check and
// separate OS processes. Never reads a user's data or a live service.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync, utimesSync, realpathSync, existsSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, userInfo } from 'node:os'
import { spawn } from 'node:child_process'
import { applyChange } from '../lib/work-plan.js'
import { digest } from '../lib/work-contracts.js'
import { openLocalWork } from '../lib/work-control-host.js'
import { planDigest } from '../lib/work-execution.js'
import { createWorkController } from '../lib/work-control.js'
import { workJournal } from '../lib/work-journal.js'
import { workService } from '../lib/work-service.js'
import { fingerprint } from '../lib/work-contracts.js'

// ---------------------------------------------------------------- 1. fixture
const HOST = new URL('../lib/work-control-host.js', import.meta.url).href
const plan = { planId: 'app/build', step: 'ship', base_version: 1 }
const targets = { core: 'b'.repeat(40) }
const merge = { core: { destination: 'refs/heads/main', expectedBase: 'd'.repeat(40), tree: 'e'.repeat(40) } }
const soon = (minutes = 10) => new Date(Date.now() + minutes * 60000).toISOString()

function workspace(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'compose-exec-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, '.compose/data/work-control')
  const name = root.split('/').at(-1)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ project: { name: 'app', lanes: [], modules: [] } }))
  const created = applyChange(root, { op: 'create', plan_id: plan.planId, by: 'lead', reason: 'prepare',
    base_version: 0, unit: 'app', steps: [plan.step, 'ship-b'].map(step => ({ step, depends_on: [], state: 'READY' })) })
  assert.equal(created.status, 'accepted', created.reason)
  const config = { workspace: name, project: 'app', controller: 'compose', policyRevision: '1', maxMinutes: 30,
    participants: { lead: { roles: ['request', 'verify'], routeRevision: 'l' },
      worker: { roles: ['execute'], routeRevision: 'w' }, reader: { roles: ['review'], routeRevision: 'r' } },
    execution: { lanes: ['example'], steps: ['build', 'test', 'review', 'merge', 'deploy', 'package'] },
    executionApprovals: [] }
  const source = (locator, text = locator) => {
    writeFileSync(join(root, locator), text)
    return { locator, sha256: digest(text) }
  }
  const setPolicy = actor => writeFileSync(join(dir, 'policy.json'),
    JSON.stringify({ ...config, accounts: { [userInfo().username]: actor } }))
  const as = actor => { setPolicy(actor); return openLocalWork(root) }
  const system = () => openLocalWork(root, { system: true })
  const subject = work => ({ workspace: name, project: 'app', work })
  const context = (work, actor, baseVersion, idempotencyKey) =>
    ({ subject: subject(work), request: 'R-' + work, actor, baseVersion, idempotencyKey })
  const approve = (work, overrides = {}) => config.executionApprovals.push({ work, ...plan, participant: 'worker',
    assignment: 'A-' + work, revision: 1, planDigest: planDigest(root, plan.planId), expires: soon(60), step: stepOf(work), ...overrides })
  const stepOf = work => work === 'ship-2' ? 'ship-b' : plan.step
  const offer = (work, permission = 'execute') => ({ context: context(work, 'lead', 0, 'offer-' + work),
    attempt: { assignment: 'A-' + work, revision: 1, attempt: 'offer-' + work },
    change: { op: 'offer', participant: permission === 'execute' ? 'worker' : 'reader', routeRevision: permission === 'execute' ? 'w' : 'r',
      workflowRevision: 'build', input: source('brief'), plan: permission === 'execute' ? { ...plan, step: stepOf(work) } : null, permission,
      deliverable: 'Ship it', criteria: ['merged'], returnTo: 'lead', acceptBy: soon(10), policyRevision: '1' } })
  const accept = (work, actor = 'worker') => ({ context: context(work, actor, 1, 'accept-' + work),
    attempt: { assignment: 'A-' + work, revision: 1, attempt: 'offer-' + work },
    change: { op: 'accept', firstStep: 'Start', firstEvidenceBy: soon(20) } })
  // Seed only through the authenticated offer and accept transitions.
  function seed(work, permission = 'execute') {
    if (permission === 'execute') approve(work)
    as('lead').execute(offer(work, permission))
    as(permission === 'execute' ? 'worker' : 'reader').execute(accept(work, permission === 'execute' ? 'worker' : 'reader'))
  }
  const request = (work, step, { key = step, baseVersion = 2, actor = 'worker', action = {}, change = {} } = {}) => ({
    context: context(work, actor, baseVersion, key),
    change: { op: 'execution', assignment: 'A-' + work, revision: 1, step, ...change,
      action: { op: 'request_execution', class: 'ordinary', lane: 'example', input: source('brief'),
        ...(step === 'merge' ? { targets, merge } : {}), ...action } } })
  const journal = () => readFileSync(join(dir, 'events.jsonl'), 'utf8')
  const rows = () => journal().trim().split('\n').map(line => JSON.parse(line))
  // A killed owner leaves its lock. Simulate the stale window elapsing instead of sleeping 20 s.
  const ageLock = () => { const old = new Date(Date.now() - 60000); utimesSync(join(dir, 'writer.lock'), old, old) }
  return { root, dir, name, config, source, setPolicy, as, system, subject, context, approve, offer, accept, seed,
    request, journal, rows, ageLock, child: (mode, body, at) => child(root, mode, body, at) }
}

// ---------------------------------------------------------------- 2. separate processes
const script = `
const [mode, root, body, at] = process.argv.slice(1)
const fs = (await import('node:fs')).default
if (mode === 'kill') {
  // Stop dead after the flushed journal append and before any reply.
  const { syncBuiltinESMExports } = await import('node:module')
  const append = fs.appendFileSync
  fs.appendFileSync = (...args) => { append(...args); if (String(args[0]).endsWith('events.jsonl')) process.kill(process.pid, 'SIGKILL') }
  syncBuiltinESMExports()
}
if (mode === 'pause') {
  // Stop this live owner inside the lock, after every check and before the write.
  const { syncBuiltinESMExports } = await import('node:module')
  const append = fs.appendFileSync
  fs.appendFileSync = (...args) => {
    if (String(args[0]).endsWith('events.jsonl')) { fs.writeFileSync(root + '/paused', ''); process.kill(process.pid, 'SIGSTOP') }
    return append(...args)
  }
  syncBuiltinESMExports()
}
const { openLocalWork } = await import(${JSON.stringify(HOST)})
const work = openLocalWork(root)
while (Date.now() < Number(at)) {}
try {
  const input = JSON.parse(body)
  const ok = mode === 'status' ? work.status(input.work, input.key) : work.submitExecution(input)
  process.stdout.write(JSON.stringify({ ok }))
} catch (error) { process.stdout.write(JSON.stringify({ error: error.message })) }
`

function child(root, mode, body, at = 0) {
  const proc = spawn(process.execPath, ['--input-type=module', '-e', script, mode, root, JSON.stringify(body), String(at)],
    { stdio: ['ignore', 'pipe', 'pipe'] })
  const done = new Promise((resolve, reject) => {
    let out = '', err = ''
    proc.stdout.on('data', d => { out += d })
    proc.stderr.on('data', d => { err += d })
    proc.on('error', reject)
    proc.on('close', (code, signal) => resolve({ code, signal, out, err, ...(out ? JSON.parse(out) : {}) }))
  })
  return Object.assign(done, { pid: proc.pid })
}

// ---------------------------------------------------------------- 3. first failing test
test('a request killed after its flushed append is recovered once by subject and key in a new process', async t => {
  const w = workspace(t)
  w.seed('ship-1')
  const sent = w.request('ship-1', 'merge', { key: 'merge-once' })
  w.setPolicy('worker')
  const killed = await w.child('kill', sent)
  assert.equal(killed.signal, 'SIGKILL', killed.err)
  assert.equal(killed.out, '')
  const before = w.journal()
  const found = await w.child('status', { work: 'ship-1', key: 'merge-once' })
  assert.ok(found.ok, found.error ?? found.err)
  const { record } = found.ok
  assert.equal(record.receipt.idempotencyKey, 'merge-once')
  assert.equal(record.receipt.version, 3)
  assert.deepEqual(record.entry, sent)
  assert.equal(record.issuedAttempt.assignment, 'A-ship-1')
  assert.equal(record.issuedAttempt.revision, 1)
  assert.equal(w.rows().filter(row => row.receipt.idempotencyKey === 'merge-once').length, 1)
  assert.equal(found.ok.executions.length, 1)
  // The killed writer still holds the lock. Once stale, an exact replay returns the same record.
  w.ageLock()
  const replay = await w.child('submit', sent)
  assert.deepEqual(replay.ok, record, replay.error)
  assert.equal(w.journal(), before)
  // The prior assignment stays usable: a new try gets a new attempt, then the worker can still block.
  const next = w.as('worker').submitExecution(w.request('ship-1', 'merge', { key: 'merge-twice', baseVersion: 3 }))
  assert.notEqual(next.issuedAttempt.attempt, record.issuedAttempt.attempt)
  const held = w.as('worker').execute({ ...w.accept('ship-1'), context: w.context('ship-1', 'worker', 4, 'block'),
    change: { op: 'block', reason: 'wait', resumeWhen: 'owner', checkAt: soon(5) } })
  assert.equal(held.view.state, 'held')
  assert.equal(held.receipt.version, 5)
})
// ---------------------------------------------------------------- 3b. lock ownership (fix r1 F1)
const until = async (check, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 20))) if (check()) return
  throw Error('timed out')
}

test('F1: a paused live lock owner keeps the lock past the stale window; the second writer waits and then sees a stale version', async t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.setPolicy('worker')
  const marker = join(w.root, 'paused')
  const a = w.child('pause', w.request('ship-1', 'build', { key: 'a' }))
  t.after(() => { try { process.kill(a.pid, 'SIGKILL') } catch {} })
  await until(() => existsSync(marker))
  // The owner is stopped after its checks. Let the mtime window lapse as if 60 s passed.
  w.ageLock()
  let finished = false
  const b = w.child('submit', w.request('ship-1', 'test', { key: 'b' })).then(r => { finished = true; return r })
  await new Promise(r => setTimeout(r, 1500))
  assert.equal(finished, false, 'the second writer took the lock from a live owner')
  assert.equal(w.rows().length, 2)
  process.kill(a.pid, 'SIGCONT')
  const [first, second] = await Promise.all([a, b])
  assert.equal(first.ok?.receipt.version, 3, first.error ?? first.err)
  assert.match(second.error ?? '', /Stale work version/)
  assert.deepEqual(w.rows().map(row => row.receipt.version), [1, 2, 3])
  assert.equal(w.as('worker').status('ship-1').version, 3)
})

test('F1: a dead lock owner on this host is recovered at once, without waiting out the stale window', async t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.setPolicy('worker')
  const sent = w.request('ship-1', 'merge', { key: 'dead' })
  const killed = await w.child('kill', sent)
  assert.equal(killed.signal, 'SIGKILL', killed.err)
  assert.ok(existsSync(join(w.dir, 'writer.lock')), 'the killed owner left its lock')
  const started = Date.now()
  const replay = await w.child('submit', sent)
  assert.ok(replay.ok, replay.error ?? replay.err)
  assert.ok(Date.now() - started < 15000, 'recovery waited out the 20 s mtime window')
  assert.equal(w.rows().filter(row => row.receipt.idempotencyKey === 'dead').length, 1)
})

test('F1: an append re-checks lock ownership and the journal tail right before it writes', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const store = workJournal(w.root)
  const before = w.journal()
  assert.throws(() => store.append(store.read(), {}), /Lost the work journal lock/)
  store.locked(all => {
    const lock = join(w.dir, 'writer.lock'), owner = join(lock, readdirSync(lock)[0]), mine = readFileSync(owner, 'utf8')
    writeFileSync(owner, 'someone-else')
    assert.throws(() => store.append(all, {}), /Lost the work journal lock/)
    writeFileSync(owner, mine)
  })
  store.locked(all => {
    appendFileSync(join(w.dir, 'events.jsonl'), before.split('\n')[0] + '\n')
    assert.throws(() => store.append(all, {}), /moved under the writer/)
  })
})

// ---------------------------------------------------------------- 4. assignment prerequisite
const refuses = (w, fn, pattern) => {
  const before = (() => { try { return w.journal() } catch { return '' } })()
  assert.throws(fn, pattern)
  assert.equal((() => { try { return w.journal() } catch { return '' } })(), before, 'a refusal wrote to the journal')
}
const bump = root => assert.equal(applyChange(root, { op: 'add_step', plan_id: plan.planId, by: 'lead', reason: 'grow',
  base_version: 1, step: { step: 'extra', depends_on: [], state: 'READY' } }).status, 'accepted')

test('execute offers need the host approval for this exact plan, step, participant and revision', t => {
  const w = workspace(t)
  refuses(w, () => w.as('lead').execute(w.offer('none')), /Execution approval missing/)
  w.approve('swap', { participant: 'lead' })
  w.approve('swap', { assignment: 'A-other' })
  refuses(w, () => w.as('lead').execute(w.offer('swap')), /Execution approval missing/)
  w.approve('forged', { planDigest: 'f'.repeat(64) })
  refuses(w, () => w.as('lead').execute(w.offer('forged')), /does not match the plan/)
  w.approve('late', { expires: new Date(Date.now() - 1000).toISOString() })
  refuses(w, () => w.as('lead').execute(w.offer('late')), /expired/)
  w.approve('twice'); w.approve('twice')
  refuses(w, () => w.as('lead').execute(w.offer('twice')), /ambiguous/)
  w.approve('stale')
  bump(w.root)
  refuses(w, () => w.as('lead').execute(w.offer('stale')), /plan stale/i)
})

test('a request rechecks the live assignment, plan, lane, step, input and requester before allocation', t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.seed('look', 'review')
  const worker = w.as('worker')
  refuses(w, () => w.as('reader').submitExecution(w.request('look', 'build', { actor: 'reader' })), /execute assignment/)
  refuses(w, () => w.as('lead').submitExecution(w.request('ship-1', 'build', { actor: 'lead' })), /assigned executor/)
  // as('lead') rebinds this OS account; the open worker handle is valid again only once the binding is restored.
  w.setPolicy('worker')
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'build', { change: { revision: 2 } })), /Wrong request/)
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'build', { action: { lane: 'other' } })), /Lane not registered/)
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'custom-x')), /Step not configured/)
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'build', { action: { input: { locator: 'brief', sha256: 'a'.repeat(64) } } })), /not bound/)
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'merge', { action: { merge: { other: merge.core } } })), /repositories differ/)
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'merge', { action: { merge: undefined } })), /Invalid execution command/)
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'build', { action: { merge } })), /Invalid execution command/)
  refuses(w, () => worker.submitExecution({ ...w.request('ship-1', 'build'), attempt: { assignment: 'A-ship-1', revision: 1, attempt: 'mine' } }), /Invalid execution command/)
  // The controller may request on the executor's behalf. A moved plan refuses until approval is renewed.
  assert.ok(w.system().submitExecution(w.request('ship-1', 'build', { actor: 'compose' })).issuedAttempt)
  bump(w.root)
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'test', { baseVersion: 3 })), /Plan stale/)
})

test('F2: allocation rechecks the trusted approval and the approved input; exact replay of a committed request survives revocation', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const approvals = w.config.executionApprovals
  const saved = [...approvals]
  const submit = sent => w.as('worker').submitExecution(sent)
  // Stale refusal, then the approval is revoked before the refreshed retry.
  refuses(w, () => submit(w.request('ship-1', 'build', { key: 'retry', baseVersion: 1 })), /Stale work version/)
  approvals.length = 0
  refuses(w, () => submit(w.request('ship-1', 'build', { key: 'retry' })), /Execution approval missing/)
  approvals.push({ ...saved[0], expires: new Date(Date.now() - 1000).toISOString() })
  refuses(w, () => submit(w.request('ship-1', 'build', { key: 'retry' })), /expired/)
  approvals.length = 0
  approvals.push({ ...saved[0], planDigest: 'f'.repeat(64) })
  refuses(w, () => submit(w.request('ship-1', 'build', { key: 'retry' })), /does not match the plan/)
  // Renewed: the unchanged intent applies.
  approvals.length = 0
  approvals.push(...saved)
  const first = submit(w.request('ship-1', 'build', { key: 'retry' }))
  assert.equal(first.receipt.version, 3)
  // Revoked after commit: the exact replay still returns the original record; a fresh request refuses.
  approvals.length = 0
  assert.deepEqual(submit(w.request('ship-1', 'build', { key: 'retry' })), first)
  refuses(w, () => submit(w.request('ship-1', 'test', { baseVersion: 3 })), /Execution approval missing/)
  approvals.push(...saved)
  // A different step input needs a binding in the trusted approval.
  const other = w.source('brief-2', 'another brief')
  refuses(w, () => submit(w.request('ship-1', 'test', { baseVersion: 3, action: { input: other } })), /not bound/)
  approvals[0] = { ...saved[0], inputs: { review: other } }
  refuses(w, () => submit(w.request('ship-1', 'test', { baseVersion: 3, action: { input: other } })), /not bound/)
  approvals[0] = { ...saved[0], inputs: { test: other } }
  assert.equal(submit(w.request('ship-1', 'test', { baseVersion: 3, action: { input: other } })).receipt.version, 4)
  // The approved brief itself changed on disk: refused even for a bound step input.
  const later = w.request('ship-1', 'test', { key: 'later', baseVersion: 4, action: { input: other } })
  writeFileSync(join(w.root, 'brief'), 'edited brief')
  refuses(w, () => submit(later), /digest mismatch/)
})

test('F2 r2: a long-lived handle re-reads the host policy under the lock; revocation refuses with no row, replay and renewal still work', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const approvals = w.config.executionApprovals
  const saved = [...approvals]
  const worker = w.as('worker')
  const committed = worker.submitExecution(w.request('ship-1', 'build', { key: 'done' }))
  assert.equal(committed.receipt.version, 3)
  // Astra's probe: a stale submit and a lookup on the same handle, then the approval is revoked on disk.
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'test', { key: 'fresh', baseVersion: 1 })), /Stale work version/)
  assert.equal(worker.status('ship-1', 'fresh').record, null)
  approvals.length = 0
  w.setPolicy('worker')
  const before = w.journal()
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'test', { key: 'fresh', baseVersion: 3 })), /Execution approval missing/)
  refuses(w, () => w.as('worker').submitExecution(w.request('ship-1', 'test', { key: 'fresh', baseVersion: 3 })), /Execution approval missing/)
  assert.equal(w.journal(), before, 'a refused request wrote a row')
  // The exact replay of the committed key still returns the original record after revocation.
  assert.deepEqual(worker.submitExecution(w.request('ship-1', 'build', { key: 'done' })), committed)
  // A missing, unreadable or rebound policy refuses on the same handle and writes nothing.
  approvals.push(...saved)
  const file = join(w.dir, 'policy.json')
  const policyText = () => JSON.stringify({ ...w.config, accounts: { [userInfo().username]: 'worker' } })
  rmSync(file)
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'test', { key: 'fresh', baseVersion: 3 })), /Work policy missing/)
  writeFileSync(file, '{not json')
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'test', { key: 'fresh', baseVersion: 3 })), /Unreadable work policy/)
  writeFileSync(file, JSON.stringify({ ...w.config, controller: 'other', accounts: { [userInfo().username]: 'worker' } }))
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'test', { key: 'fresh', baseVersion: 3 })), /Changed host binding/)
  w.setPolicy('lead')
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'test', { key: 'fresh', baseVersion: 3 })), /Changed host binding/)
  writeFileSync(file, JSON.stringify({ ...w.config, participants: { ...w.config.participants, worker: undefined }, accounts: { [userInfo().username]: 'worker' } }))
  refuses(w, () => worker.submitExecution(w.request('ship-1', 'test', { key: 'fresh', baseVersion: 3 })), /Unknown actor or scope/)
  assert.equal(w.journal(), before, 'a refused request wrote a row')
  // Renewed approval: the same handle accepts the same fresh request.
  writeFileSync(file, policyText())
  assert.equal(worker.submitExecution(w.request('ship-1', 'test', { key: 'fresh', baseVersion: 3 })).receipt.version, 4)
})

// ---------------------------------------------------------------- 5. A12 races and scope
test('A12: same key races to one receipt, a changed payload conflicts, other subjects see nothing, one version advances', async t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.seed('ship-2')
  w.setPolicy('worker')
  const sent = w.request('ship-1', 'merge', { key: 'race' })
  const at = Date.now() + 400
  const [a, b] = await Promise.all([w.child('submit', sent, at), w.child('submit', sent, at)])
  assert.ok(a.ok && b.ok, a.error ?? b.error)
  assert.deepEqual(a.ok, b.ok)
  assert.equal(w.rows().filter(row => row.receipt.idempotencyKey === 'race').length, 1)
  const changed = w.request('ship-1', 'merge', { key: 'race', action: { class: 'security' } })
  refuses(w, () => w.as('worker').submitExecution(changed), /Idempotency key conflict/)
  const elsewhere = w.as('worker').status('ship-2', 'race')
  assert.equal(elsewhere.receipt, null)
  assert.equal(elsewhere.record, null)
  const otherProject = createWorkController({ root: w.root, actor: 'compose',
    policy: { workspace: w.name, project: 'other', controller: 'compose', participants: {} } })
  assert.equal(otherProject.status('ship-1', 'race').record, null)
  const at2 = Date.now() + 400
  const [x, y] = await Promise.all([
    w.child('submit', w.request('ship-1', 'build', { key: 'k1', baseVersion: 3 }), at2),
    w.child('submit', w.request('ship-1', 'test', { key: 'k2', baseVersion: 3 }), at2)])
  assert.equal([x, y].filter(r => r.ok).length, 1, JSON.stringify([x.error, y.error]))
  assert.match([x, y].find(r => r.error).error, /Stale work version/)
  assert.equal(w.as('worker').status('ship-1').version, 4)
})

// ---------------------------------------------------------------- 6. stale retry rules
test('stale retry: a refused key keeps no receipt and may refresh only its version; a lost reply allows lookup and exact replay only', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const worker = w.as('worker')
  const stale = w.request('ship-1', 'build', { key: 'retry', baseVersion: 1 })
  refuses(w, () => worker.submitExecution(stale), /Stale work version/)
  const lookup = worker.status('ship-1', 'retry')
  assert.equal(lookup.receipt, null)
  assert.equal(lookup.record, null)
  const refreshed = { ...stale, context: { ...stale.context, baseVersion: lookup.version } }
  assert.deepEqual(refreshed.change, stale.change)
  const first = worker.submitExecution(refreshed)
  assert.equal(first.receipt.version, 3)
  // Lost reply: only the stored record answers. A refreshed version under the used key conflicts.
  assert.deepEqual(w.as('worker').status('ship-1', 'retry').record, first)
  assert.deepEqual(w.as('worker').submitExecution(refreshed), first)
  refuses(w, () => w.as('worker').submitExecution({ ...refreshed, context: { ...refreshed.context, baseVersion: 3 } }), /Idempotency key conflict/)
})

// ---------------------------------------------------------------- 7. A4 distinct tries
test('A4: six requests under one assignment get six attempts across every step kind, merge maps only on merge', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const steps = ['build', 'test', 'review', 'merge', 'deploy', 'package']
  const records = steps.map((step, i) => w.as('worker').submitExecution(w.request('ship-1', step, { baseVersion: 2 + i })))
  assert.equal(new Set(records.map(r => r.issuedAttempt.attempt)).size, 6)
  for (const r of records) assert.deepEqual([r.issuedAttempt.assignment, r.issuedAttempt.revision], ['A-ship-1', 1])
  assert.deepEqual(records.map(r => r.receipt.version), [3, 4, 5, 6, 7, 8])
  assert.ok(records.every(r => (r.entry.change.step === 'merge') === ('merge' in r.entry.change.action)))
  const status = w.as('lead').status('ship-1')
  assert.deepEqual(status.executions, records)
  assert.equal(status.view.state, 'accepted')
  assert.equal(status.view.version, 8)
  assert.equal(status.view.history.length, 2, 'execution rows are not assignment progress')
})

// ---------------------------------------------------------------- 8. mixed journal: replay, restore, tamper
const proof = { locator: 'policy-proof', sha256: 'c'.repeat(64) }
function mixed(t) {
  const w = workspace(t)
  w.seed('ship-1')
  const request = w.as('worker').submitExecution(w.request('ship-1', 'merge', { key: 'req' }))
  const event = request.receipt.event
  const service = w.system()
  const decision = service.recordServiceFact({ work: 'ship-1', key: 'decide', baseVersion: 3, op: 'execution_decision',
    entry: { requestEvent: event, evaluatedVersion: 3, workflowRevision: 'w1', bundleId: 'b1', policy: proof,
      evidenceEvents: [event], reasonCode: 'missing-review', verdict: 'hold', reason: 'Review required' } })
  const hold = service.recordServiceFact({ work: 'ship-1', key: 'down', baseVersion: 4, op: 'execution_unavailable',
    entry: { requestEvent: event, evaluatedVersion: 4, verdict: 'hold', reason: 'Policy unreadable', failure: proof } })
  // No comparison: it needs a recorded observation, and none can be recorded in 1.1 (fix r1 F3).
  return { w, request, decision, hold }
}

test('service facts: only the service appends them, bound to a request in scope; keyed status keeps the original record', t => {
  const { w, request, decision, hold } = mixed(t)
  assert.equal(decision.entry.verdict, 'hold')
  assert.equal(decision.issuedAttempt, undefined)
  assert.deepEqual(w.as('worker').status('ship-1', 'req').record, request)
  assert.deepEqual(w.as('worker').status('ship-1').executions, [request, decision, hold])
  assert.deepEqual(w.system().recordServiceFact({ work: 'ship-1', key: 'decide', baseVersion: 3, op: 'execution_decision',
    entry: decision.entry }), decision)
  const entry = { requestEvent: request.receipt.event, evaluatedVersion: 5, verdict: 'hold', reason: 'x', failure: proof }
  refuses(w, () => w.as('worker').recordServiceFact({ work: 'ship-1', key: 'n', baseVersion: 5, op: 'execution_unavailable', entry }), /Only the service/)
  refuses(w, () => w.system().recordServiceFact({ work: 'ship-1', key: 'n', baseVersion: 5, op: 'execution_verdict', entry }), /Unknown service fact/)
  w.seed('ship-2')
  refuses(w, () => w.system().recordServiceFact({ work: 'ship-2', key: 'n', baseVersion: 2, op: 'execution_unavailable', entry }), /names no request/)
  refuses(w, () => w.system().recordServiceFact({ work: 'ship-1', key: 'n', baseVersion: 5, op: 'execution_unavailable',
    entry: { ...entry, evaluatedVersion: 9 } }), /Rejected journal row: .*input version/)
  refuses(w, () => w.system().recordServiceFact({ work: 'ship-1', key: 'n', baseVersion: 5, op: 'execution_comparison',
    entry: { requestEvent: entry.requestEvent, observedEvent: 'nowhere', decisionEvent: decision.receipt.event, classification: 'match' } }), /outside its subject/)
})

function cleanRoot(t, text) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'compose-restore-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, '.compose/data/work-control'), { recursive: true })
  writeFileSync(join(root, '.compose/data/work-control/events.jsonl'), text)
  return root
}
const reader = (root, workspace) => createWorkController({ root, actor: 'compose',
  policy: { workspace, project: 'app', controller: 'compose', participants: {} } })
const rechain = rows => rows.reduce((out, { checksum, previous, ...row }) => {
  const record = { ...row, previous: out.at(-1)?.checksum ?? null }
  return [...out, { ...record, checksum: fingerprint(record) }]
}, []).map(row => JSON.stringify(row)).join('\n') + '\n'

// Tamper a row's operation and re-sign its receipt digest and the chain, so only the replay rules can catch it.
const resign = (rows, index, mutate) => {
  const r = structuredClone(rows)
  mutate(r[index])
  r[index].receipt.operationDigest = fingerprint(r[index].command)
  return rechain(r)
}

test('F3: service facts use their exact snapshot, cite evidence of their own subject and compare only a real observation', t => {
  const { w, request, decision, hold } = mixed(t)
  w.seed('ship-2')
  const elsewhere = w.as('worker').submitExecution(w.request('ship-2', 'build', { key: 'o' }))
  const service = w.system()
  const fact = (key, op, entry) => () => service.recordServiceFact({ work: 'ship-1', key, baseVersion: 5, op, entry })
  const allow = { requestEvent: request.receipt.event, workflowRevision: 'w1', bundleId: 'b1', policy: proof,
    reasonCode: 'ok', verdict: 'allow', reason: 'fine', evaluatedVersion: 5 }
  refuses(w, fact('cross', 'execution_decision', { ...allow, evidenceEvents: [elsewhere.receipt.event] }), /outside its subject or snapshot/)
  refuses(w, fact('mixed', 'execution_decision', { ...allow, evidenceEvents: [request.receipt.event, elsewhere.receipt.event] }), /outside its subject or snapshot/)
  refuses(w, fact('old', 'execution_decision', { ...allow, evaluatedVersion: 3, evidenceEvents: [request.receipt.event] }), /must equal its base version/)
  refuses(w, fact('oldhold', 'execution_unavailable', { requestEvent: request.receipt.event, evaluatedVersion: 4, verdict: 'hold', reason: 'x', failure: proof }), /must equal its base version/)
  const compare = (observedEvent, decisionEvent) => ({ requestEvent: request.receipt.event, observedEvent, decisionEvent, classification: 'match' })
  refuses(w, fact('c1', 'execution_comparison', compare(request.receipt.event, decision.receipt.event)), /recorded observation/)
  refuses(w, fact('c2', 'execution_comparison', compare(request.receipt.event, request.receipt.event)), /decision recorded for its request/)
  refuses(w, fact('c3', 'execution_comparison', compare(request.receipt.event, hold.receipt.event)), /decision recorded for its request/)
  refuses(w, fact('c4', 'execution_comparison', compare(elsewhere.receipt.event, decision.receipt.event)), /outside its subject/)
  // Positive: an allow citing its own request and decision on the current snapshot applies.
  const ok = fact('allow', 'execution_decision', { ...allow, evidenceEvents: [request.receipt.event, decision.receipt.event] })()
  assert.equal(ok.receipt.version, 6)
  assert.equal(ok.entry.verdict, 'allow')
})

test('mixed history restores byte for byte to a clean root and every tampering is refused without trimming', t => {
  const { w, request } = mixed(t)
  const original = w.journal()
  const prior = w.as('worker').status('ship-1')
  const clean = cleanRoot(t, original)
  const restored = reader(clean, w.name).status('ship-1')
  assert.deepEqual(restored.executions, prior.executions)
  assert.deepEqual(reader(clean, w.name).status('ship-1', 'req').record, request)
  assert.deepEqual(readFileSync(join(clean, '.compose/data/work-control/events.jsonl'), 'utf8'), original)
  const rows = w.rows()
  const at = n => rows.findIndex(row => row.receipt.version === n)
  const variants = {
    operation: () => { const r = structuredClone(rows); r[at(3)].command.change.action.class = 'security'; return rechain(r) },
    chain: () => { const r = structuredClone(rows); r[at(4)].previous = 'f'.repeat(64); return r.map(x => JSON.stringify(x)).join('\n') + '\n' },
    issuedIdentity: () => { const r = structuredClone(rows); r[at(3)].issuedAttempt.assignment = 'forged'; return rechain(r) },
    droppedIssue: () => { const r = structuredClone(rows); delete r[at(3)].issuedAttempt; return rechain(r) },
    scope: () => { const r = structuredClone(rows); r[at(4)].receipt.subject.work = 'ship-9'; return rechain(r) },
    version: () => { const r = structuredClone(rows); r[at(5)].receipt.version = 7; return rechain(r) },
    truncated: () => original.slice(0, -20),
    evidenceScope: () => resign(rows, at(4), r => { r.command.change.entry.evidenceEvents = ['nowhere'] }),
    snapshot: () => resign(rows, at(4), r => { r.command.change.entry.evaluatedVersion = 2 }),
    receiptKey: () => { const r = structuredClone(rows); r[at(3)].receipt.idempotencyKey = 'other'; return rechain(r) },
    receiptActor: () => { const r = structuredClone(rows); r[at(4)].receipt.actor = 'worker'; return rechain(r) },
    receiptRequest: () => { const r = structuredClone(rows); r[at(5)].receipt.request = 'R-other'; return rechain(r) },
    reusedKey: () => resign(rows, at(4), r => { r.command.context.idempotencyKey = 'req'; r.receipt.idempotencyKey = 'req' }),
  }
  for (const [name, make] of Object.entries(variants)) {
    const text = make()
    const root = cleanRoot(t, text)
    const work = reader(root, w.name)
    assert.throws(() => work.status('ship-1'), /Corrupt work journal/, name)
    assert.throws(() => work.recordServiceFact({ work: 'ship-1', key: 'z', baseVersion: 6, op: 'execution_unavailable',
      entry: { requestEvent: request.receipt.event, evaluatedVersion: 6, verdict: 'hold', reason: 'x', failure: proof } }), /Corrupt work journal/, name)
    assert.equal(readFileSync(join(root, '.compose/data/work-control/events.jsonl'), 'utf8'), text, name + ' was modified')
  }
  // The re-signed service rows fail on the replay binding rule itself, not on a digest.
  for (const [name, why] of [['evidenceScope', /outside its subject or snapshot/], ['snapshot', /must equal its base version/],
    ['receiptKey', /Receipt does not match its command context/], ['reusedKey', /Idempotency key reused/]]) {
    const work = reader(cleanRoot(t, variants[name]()), w.name)
    assert.throws(() => work.status('ship-1'), err => why.test(err.cause?.message ?? ''), name)
  }
  // An original, assignment-only journal still replays unchanged.
  const legacy = rows.filter(row => !('issuedAttempt' in row) && !row.command.service && row.command.change.op !== 'execution')
  assert.equal(reader(cleanRoot(t, rechain(legacy)), w.name).status('ship-1').version, 2)
})

test('F4: a new row must carry the key, actor and request of its command, and a key is used once per subject', t => {
  const { w } = mixed(t)
  const rows = w.rows()
  const root = cleanRoot(t, rows.slice(0, 4).map(row => JSON.stringify(row)).join('\n') + '\n')
  const store = workJournal(root)
  const next = structuredClone(rows[4])
  const body = row => { const { checksum, previous, ...rest } = row; return rest }
  const attempt = mutate => store.locked(all => { const row = structuredClone(next); mutate(row); return store.append(all, body(row)) })
  assert.throws(() => attempt(row => { row.receipt.idempotencyKey = 'other' }), /Receipt does not match its command context/)
  assert.throws(() => attempt(row => { row.receipt.actor = 'worker' }), /Receipt does not match its command context/)
  assert.throws(() => attempt(row => { row.receipt.request = 'R-x' }), /Receipt does not match its command context/)
  assert.throws(() => attempt(row => {
    row.command.context.idempotencyKey = 'req'; row.receipt.idempotencyKey = 'req'
    row.receipt.operationDigest = fingerprint(row.command)
  }), /Idempotency key reused in this subject/)
  // A legacy row appended now gets the same checks.
  const legacyRoot = cleanRoot(t, JSON.stringify(rows[0]) + '\n')
  const legacy = workJournal(legacyRoot)
  assert.throws(() => legacy.locked(all => legacy.append(all, body({ ...structuredClone(rows[1]),
    receipt: { ...rows[1].receipt, idempotencyKey: 'swapped' } }))), /Receipt does not match its command context/)
  assert.equal(legacy.locked(all => legacy.append(all, body(rows[1]))), rows[1].checksum)
  // The untouched row still appends and the restored journal reads back byte for byte.
  assert.equal(attempt(() => {}), rows[4].checksum)
  assert.equal(readFileSync(join(root, '.compose/data/work-control/events.jsonl'), 'utf8'),
    rows.slice(0, 5).map(row => JSON.stringify(row)).join('\n') + '\n')
  assert.equal(reader(root, w.name).status('ship-1', 'other').record, null)
})

// ---------------------------------------------------------------- 9. public paths need the host's opt in
test('public entry points cannot submit, forge or replay execution records', t => {
  const { w, request, decision } = mixed(t)
  const before = w.journal()
  const lead = w.as('lead')
  const sent = w.request('ship-1', 'build', { key: 'public', baseVersion: 5 })
  assert.throws(() => workService(w.root, 'submit', { command: sent }), /Execution is not enabled at this host/)
  assert.throws(() => lead.execute(sent), /not permitted on the assignment path/)
  const envelope = w.rows().find(row => row.command.service).command
  for (const forged of [envelope, request, decision, decision.entry, { ...request.entry, issuedAttempt: request.issuedAttempt }]) {
    assert.throws(() => workService(w.root, 'submit', { command: forged }))
    assert.throws(() => w.system().execute(forged))
    assert.throws(() => w.system().submitExecution(forged), /Invalid execution command/)
  }
  const worker = w.as('worker')
  const follow = (attempt, step) => ({ context: w.context('ship-1', 'worker', 5, 'follow'),
    change: { op: 'execution', attempt, step, action: { op: 'claim_dispatch', decisionEvent: decision.receipt.event, repository: 'core' } } })
  assert.throws(() => worker.submitExecution(follow(request.issuedAttempt, 'merge')), /A claim starts only through dispatch/)
  assert.throws(() => worker.submitExecution(follow(request.issuedAttempt, 'build')), /issued attempt/)
  assert.throws(() => worker.submitExecution(follow({ ...request.issuedAttempt, attempt: 'guess' }, 'merge')), /issued attempt/)
  // 1.2: a stop is enabled, but only for a host-authenticated stop authority. A worker with none is refused.
  assert.throws(() => worker.submitExecution({ context: w.context('ship-1', 'worker', 5, 'stop'),
    change: { op: 'stop', scope: { work: w.subject('ship-1') }, reason: 'pause' } }), /No execution authority/)
  assert.equal(w.journal(), before)
})