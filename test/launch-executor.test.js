// The installed v1 wave parser reads the request pair from passthrough before claiming a step.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildArgv } from '../lib/launch-scope.js'
import { boundClaims, recoverBound, startBound } from '../lib/launch-executor.js'
import { claimStart, finishStart, launchReceipts, startLedger, startStatus } from '../lib/roadmap-launch-receipts.js'
import { applyChange, readPlan } from '../lib/work-plan.js'
import { planDigest } from '../lib/work-execution.js'
import { decideRecovery, executorEvidence, executorReceiptDir } from '../lib/work-recovery.js'
import { giveUp, readAttempts } from '../server/launch-attempts.js'
import { crash, prepare, workspace } from './helpers/launch-executor.js'

test('request flags reach the unit and wave request parsers with an expected brief', () => {
  const cfg = { python: 'python3', scriptsDir: '/scripts', unitsDir: '/units', queuesDir: '/queues', cwd: '/workspace' }
  const scope = { request: randomUUID(), workspace: 'Shop.Device' }
  const entry = { launchable: true, id: 'write', label: 'write', lane: 'docs', engine: 'codex', model: 'local', workKind: 'author' }
  for (const kind of ['unit', 'wave']) {
    const item = { ...entry, kind, wave: kind === 'wave' ? { wave: 'ship', step: 'prepare' } : null }
    const argv = buildArgv(item, cfg, 'a'.repeat(64), scope)
    const flags = kind === 'wave' ? argv.slice(argv.indexOf('--') + 1) : argv
    if (kind === 'wave') assert.deepEqual(argv.slice(2, argv.indexOf('--')), ['launch', 'ship', '--step', 'prepare'])
    for (const [flag, value] of [['--request-id', scope.request], ['--request-workspace', scope.workspace],
      ['--expected-brief-sha256', 'a'.repeat(64)]]) {
      assert.equal(argv.filter(word => word === flag).length, 1)
      assert.equal(flags[flags.indexOf(flag) + 1], value)
    }
    assert.throws(() => buildArgv(item, cfg, undefined, scope), /brief/)
    assert.throws(() => buildArgv(item, cfg, 'a'.repeat(64), { ...scope, workspace: 'other\nname' }), /workspace/)
    assert.throws(() => buildArgv(item, cfg, 'a'.repeat(64), { ...scope, request: 'legacy' }), /request/)
    assert.ok(!buildArgv(item, cfg, 'a'.repeat(64)).includes('--request-id'))
  }
})

test('a killed claimant cannot be released by absent programs, another assignment or a legacy retry', async t => {
  const w = workspace(t)
  const dead = crash(w, 'claimed')
  assert.equal(dead.signal, 'SIGKILL', dead.stderr)
  const host = w.host()
  assert.equal((await recoverBound(w.root, w.query, host)).state, 'pending')
  assert.equal((await startBound(w.root, w.input, host)).state, 'pending')
  assert.deepEqual(w.launches(), [])
  const [row] = launchReceipts(w.root)
  const attempts = readAttempts(w.root, host.cfg.unitsDir, () => { throw Error('Cannot infer from PID') })
  assert.equal(attempts.of(row.unit).state, 'unproven')
  assert.deepEqual([...attempts.settled], [])
  assert.deepEqual(attempts.waiting, [row])
  assert.throws(() => giveUp(w.root, host.cfg.unitsDir, row, () => []), /executor/)
  assert.throws(() => finishStart(w.root, w.request, { state: 'refused', reason: 'guess' }), /outcome/)
  assert.throws(() => claimStart(w.root, { ...w.input.summary, request: 'other', retryOf: w.request },
    { settled: new Set([w.request]) }), /previous/)
  const next = prepare(w.root, false, w.request, 'another-unit')
  next.binding.attempt.revision++
  await assert.rejects(startBound(w.root, next, host), /previous/)
  assert.equal(boundClaims(w.root, w.subject).length, 1)
  assert.deepEqual(w.starts(), [])
})

test('reserved process death, unsupported lookup and offline restart stay held on the original host', async t => {
  const w = workspace(t)
  assert.equal((await startBound(w.root, w.input, w.host('reserved'))).state, 'pending')
  assert.equal(w.read('answer').status, 'pending')
  assert.equal((await recoverBound(w.root, w.query, w.host())).state, 'pending')
  assert.equal((await recoverBound(w.root, w.query, w.host('unsupported'))).state, 'pending')
  const host = w.host()
  const before = w.calls()
  for (const patch of [{ machine: 'elsewhere' }, { account: 'other-user' }, { canRead: () => false },
    { cfg: { ...host.cfg, python: 'other-executor' } }])
    await assert.rejects(recoverBound(w.root, w.query, { ...host, ...patch }), /executor/)
  assert.equal(await recoverBound(w.root, { ...w.query, subject: { ...w.subject, project: 'other' } }, host), null)
  assert.deepEqual(w.calls(), before)
  rmSync(join(host.cfg.scriptsDir, 'detach_job.py'))
  assert.equal((await recoverBound(w.root, w.query, host)).state, 'pending')
  assert.deepEqual(w.launches(), ['run'])
  assert.deepEqual(w.starts(), [])
})

for (const wave of [false, true]) test((wave ? 'wave' : 'unit') + ' worker survives a lost response and links exactly once', async t => {
  const w = workspace(t, wave)
  const pending = await startBound(w.root, w.input, w.host('lost'))
  assert.equal(pending.state, 'pending')
  const { job } = w.read('answer')
  assert.deepEqual(w.starts(), [w.request + ' ' + job.pid])
  writeFileSync(join(w.root, 'stop'), 'stop')
  writeFileSync(join(w.root, 'changed'), 'changed prerequisite')
  const [row, concurrent] = await Promise.all([recoverBound(w.root, w.query, w.host()), startBound(w.root, w.input, w.host())])
  assert.equal(row.state, 'accepted')
  assert.deepEqual(concurrent, row)
  assert.equal(row.mark, job.mark)
  assert.deepEqual(row.execution, w.read('proof'))
  assert.equal(launchReceipts(w.root)[0].binding, undefined)
  assert.ok(!JSON.stringify(startStatus(w.root, w.subject.workspace, w.request)).includes('locator'))
  const calls = w.calls()
  assert.deepEqual(await recoverBound(w.root, w.query, w.host()), row)
  assert.deepEqual(await startBound(w.root, w.input, w.host()), row)
  assert.deepEqual(w.calls(), calls)
  assert.deepEqual(w.launches(), [wave ? 'launch' : 'run'])
  assert.equal(w.starts().length, 1)
  assert.equal(readFileSync(join(w.root, 'stop'), 'utf8'), 'stop')
  assert.ok(existsSync(join(w.root, 'changed')))
  assert.equal(readdirSync(startLedger(w.root)).filter(name => name.endsWith('.result')).length, 1)
})

test('a returned worker can repair the missing plan link once with its scoped receipt and still needs review', async t => {
  const w = workspace(t), { input, root } = w
  const { subject, participant, attempt, plan } = input.binding
  plan.base_version = 1
  const common = { plan_id: plan.planId, by: 'executor', reason: 'keep original worker' }
  const created = applyChange(root, { ...common, op: 'create', base_version: 0, unit: 'shop',
    steps: [{ step: plan.step, depends_on: [], state: 'READY' }] })
  assert.equal(created.status, 'accepted', created.reason)
  const planHash = input.binding.planHash = planDigest(root, plan.planId)
  assert.equal((await startBound(root, input, w.host('lost'))).state, 'pending')
  const worker = w.read('proof')
  const view = { subject, request: 'assignment', participant, plan, planHash, attempt: { ...attempt, attempt: 'assignment' },
    permission: 'execute', state: 'accepted' }
  const path = join(root, executorReceiptDir(view))
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, '1.json'), JSON.stringify({ ...view, sequence: 1, jobMark: worker.mark, outcome: 'returned' }), { flag: 'wx' })
  const linked = await recoverBound(root, w.query, w.host())
  assert.deepEqual(linked.execution, worker)
  const bind = { op: 'bind_run', plan, planHash, runProof: executorEvidence(root, view), jobMark: linked.mark }
  const policy = { root, actor: 'controller', controller: 'controller', now: new Date().toISOString() }
  const waiting = decideRecovery({ change: bind }, view, policy)
  assert.equal(waiting.state, 'uncertain')
  assert.throws(() => decideRecovery({ change: { ...bind, jobMark: 'wrong:job' } }, waiting, policy))
  const link = { ...common, op: 'link_job', step: plan.step, job: { id: linked.job, label: linked.job, session: linked.session,
    engine: 'local', mark: linked.mark, launched_at: linked.at } }
  assert.equal(applyChange(root, { ...link, base_version: 1 }).status, 'accepted')
  assert.equal(applyChange(root, { ...link, base_version: 2 }).status, 'unchanged')
  const end = { ...common, op: 'link_job', step: plan.step, base_version: 2,
    end: { label: linked.job, mark: linked.mark, state: 'DONE', at: policy.now } }
  assert.equal(applyChange(root, end).status, 'accepted')
  const recovered = decideRecovery({ change: bind }, waiting, policy)
  assert.match(recovered.nextAction, /independent verification/)
  assert.equal(readPlan(root, plan.planId).version, 3)
  assert.equal(w.starts().length, 1)
})
