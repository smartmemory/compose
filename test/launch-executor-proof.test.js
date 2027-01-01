// Restart tests with real disk evidence. Faults change one property of the persisted result.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { backup, restore } from '../lib/roadmap-backup.js'
import { hash } from '../lib/roadmap-journal.js'
import { buildArgv } from '../lib/launch-scope.js'
import { boundClaims, recoverBound, startBound } from '../lib/launch-executor.js'
import { launchReceipts, startLedger, startStatus } from '../lib/roadmap-launch-receipts.js'
import { recordBuildStart } from '../lib/build-start-receipts.js'
import { crash, host as localHost, workspace } from './helpers/launch-executor.js'

test('a possible worker pins its first mark across inconsistent and conflicting replies', async t => {
  const w = workspace(t)
  const pending = await startBound(w.root, w.input, w.host('dispatched'))
  assert.equal(pending.state, 'pending')
  const truth = w.read('answer')
  assert.equal(pending.observation.mark, truth.job.mark)
  const other = { ...truth.job, mark: truth.job.label + ':replacement' }
  const bad = [
    { status: 'conflict' }, { started: false }, { held: true }, { reason: 'contradiction' },
    { request: { ...truth.request, request_id: randomUUID() } },
    { request: { ...truth.request, request_workspace: 'Test-Suite' } },
    { request: { ...truth.request, canonical_cwd: '/' } },
    { unit: 'another' }, { wave: 'unexpected' }, { step: 'another' },
    { brief_sha256: 'f'.repeat(64) }, { inputs_sha256: '0'.repeat(64) }, { job: other },
    { status: 'refused', reason: 'other refusal', started: false, job: null },
    { status: 'duplicate', started: false, original: { ...truth, state: 'accepted', job: other } },
  ]
  for (const patch of bad) {
    w.save('answer', { ...truth, ...patch })
    const held = await recoverBound(w.root, w.query, w.host())
    assert.equal(held.state, 'pending', JSON.stringify(patch))
    assert.equal(held.observation.mark, truth.job.mark)
  }
  w.save('answer', truth)
  const saved = await recoverBound(w.root, w.query, w.host())
  assert.equal(saved.mark, truth.job.mark)
  assert.equal(w.starts().length, 1)
  assert.deepEqual(w.launches(), ['run'])
})

test('a killed caller leaves its observed mark intact and a missing or mismatched dispatch remains held', async t => {
  const w = workspace(t)
  const dead = crash(w, 'marked')
  assert.equal(dead.signal, 'SIGKILL', dead.stderr)
  const [row] = boundClaims(w.root, w.subject)
  const proof = w.read('proof')
  assert.equal(row.state, 'pending')
  assert.equal(row.observation.mark, proof.mark)
  rmSync(join(w.root, w.request + '.proof'))
  assert.equal((await recoverBound(w.root, w.query, w.host())).state, 'pending')
  for (const patch of [{ request: randomUUID() }, { mark: 'other:worker' }, { run: '' }, { step: '' },
    { dispatchSha256: 'unconfirmed' }, { dispatchToken: 'must-not-leak' }]) {
    w.save('proof', { ...proof, ...patch })
    assert.equal((await recoverBound(w.root, w.query, w.host())).state, 'pending')
  }
  w.save('proof', proof)
  const ready = await recoverBound(w.root, w.query, w.host())
  assert.deepEqual(ready.execution, proof)
  const ledger = startLedger(w.root)
  for (const file of readdirSync(ledger)) assert.doesNotMatch(readFileSync(join(ledger, file), 'utf8'), /must-not-leak/)
  rmSync(join(ledger, hash(w.request) + '.claim.result'))
  const before = w.calls()
  assert.deepEqual((await recoverBound(w.root, w.query, w.host())).execution, proof)
  assert.deepEqual(w.calls(), before)
  assert.equal(w.starts().length, 1)
})

test('a v1 duplicate names the original wave job, and both engine coordinates must match it', async t => {
  const w = workspace(t, true)
  const { entry, summary } = w.input
  const host = w.host()
  const original = await host.execute(buildArgv(entry, host.cfg, summary.briefSha256, summary))
  assert.equal(original.code, 0, original.stderr)
  const proof = w.read('proof')
  w.save('proof', { ...proof, run: 'other' })
  assert.equal((await startBound(w.root, w.input, host)).state, 'pending')
  w.save('proof', { ...proof, step: 'other' })
  assert.equal((await recoverBound(w.root, w.query, host)).state, 'pending')
  w.save('proof', proof)
  const linked = await recoverBound(w.root, w.query, host)
  assert.deepEqual(linked.execution, proof)
  assert.equal(linked.mark, JSON.parse(original.stdout).job.mark)
  assert.equal(w.starts().length, 1)
})

test('private backup carries the original proof, checks tampering and cannot move authority to a different root', async t => {
  const w = workspace(t)
  const row = await startBound(w.root, w.input, w.host())
  assert.equal(row.state, 'accepted')
  const parent = dirname(w.root)
  const source = join(parent, 'backup'), destination = join(parent, 'restored')
  const enrollment = { workspace: w.subject.workspace, digest: 'test' }
  const log = { events: [] }
  mkdirSync(destination)
  backup(w.root, enrollment, log, source)
  assert.equal(restore(destination, enrollment, log, source).launchClaims, 1)
  assert.deepEqual(boundClaims(destination, w.subject), [row])
  await assert.rejects(recoverBound(destination, w.query, localHost(destination)), /original executor/)
  const file = join(startLedger(destination), hash(w.request) + '.claim.executor')
  const edited = JSON.parse(readFileSync(file))
  edited.execution.step = 'substituted'
  writeFileSync(file, JSON.stringify(edited))
  assert.throws(() => launchReceipts(destination), /observation/)
  assert.throws(() => backup(destination, enrollment, log, join(parent, 'corrupt')), /observation/)
  assert.equal(w.starts().length, 1)
})

test('direct build keys stay separate from bound starts', async t => {
  const w = workspace(t)
  const stop = recordBuildStart(w.root, w.subject.workspace, w.request, { mode: 'feature', featureCode: 'DOCS-1' })
  stop.end({ state: 'refused', reason: 'fixture' })
  await assert.rejects(startBound(w.root, w.input, w.host()), /request changed/)
  assert.equal(await recoverBound(w.root, w.query, w.host()), null)
  assert.deepEqual(w.launches(), [])
  assert.equal(startStatus(w.root, w.subject.workspace, w.request).state, 'unknown')
})
