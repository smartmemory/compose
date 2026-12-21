// COMP-WORK-CONTROL-1 Phase 1 slice 1.1: execution history, attempts and receipts.
// Disposable workspaces, the real plan writer, the real host approval check and
// separate OS processes. Never reads a user's data or a live service.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, utimesSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, userInfo } from 'node:os'
import { spawn } from 'node:child_process'
import { applyChange } from '../lib/work-plan.js'
import { digest } from '../lib/work-contracts.js'
import { openLocalWork } from '../lib/work-control-host.js'
import { planDigest } from '../lib/work-execution.js'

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
    base_version: 0, unit: 'app', steps: [{ step: plan.step, depends_on: [], state: 'READY' }] })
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
    assignment: 'A-' + work, revision: 1, planDigest: planDigest(root, plan.planId), expires: soon(60), ...overrides })
  const offer = (work, permission = 'execute') => ({ context: context(work, 'lead', 0, 'offer-' + work),
    attempt: { assignment: 'A-' + work, revision: 1, attempt: 'offer-' + work },
    change: { op: 'offer', participant: permission === 'execute' ? 'worker' : 'reader', routeRevision: permission === 'execute' ? 'w' : 'r',
      workflowRevision: 'build', input: source('brief'), plan: permission === 'execute' ? plan : null, permission,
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
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--input-type=module', '-e', script, mode, root, JSON.stringify(body), String(at)],
      { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    proc.stdout.on('data', d => { out += d })
    proc.stderr.on('data', d => { err += d })
    proc.on('error', reject)
    proc.on('close', (code, signal) => resolve({ code, signal, out, err, ...(out ? JSON.parse(out) : {}) }))
  })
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
  assert.notEqual(next.record.issuedAttempt.attempt, record.issuedAttempt.attempt)
  const held = w.as('worker').execute({ ...w.accept('ship-1'), context: w.context('ship-1', 'worker', 4, 'block'),
    change: { op: 'block', reason: 'wait', resumeWhen: 'owner', checkAt: soon(5) } })
  assert.equal(held.view.state, 'held')
  assert.equal(held.receipt.version, 5)
})
