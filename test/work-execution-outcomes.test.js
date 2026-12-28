// COMP-WORK-CONTROL-1 Phase 1 slice 1.2: observed outcomes, tool refusals and verified authorship.
// Disposable workspace, real Git repositories and a real bare remote. Never reads a user's
// data or a live service.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { workspace, author, result, refusal, git } from './helpers/work-execution-fixture.js'

// ---------------------------------------------------------------- 1. helpers
const outcome = (origin, repository, res) => ({ op: 'observe_outcome', requestEvent: origin.receipt.event, repository, result: res })
const clearing = (refused, reason = 'reviewed by a person') => ({ op: 'clear_refusal', refusalEvent: refused.receipt.event, reason })
function refuses(w, fn, pattern) {
  const before = w.journal()
  assert.throws(fn, pattern)
  assert.equal(w.journal(), before, 'a refused write appends nothing')
}
// Land the approved commit on the registered bare remote, as a real merge would.
const land = w => git(w.repos.core, 'push', '-q', w.repos.remote, 'HEAD:refs/heads/main')

// ---------------------------------------------------------------- 2. A1: refusals, READY and failed tests
test('A1: a later success stays beside the tool refusal; the refusal stays open until a named non-author clearance', t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.author = author(w, 'J-boss', { actor: 'boss', session: 'b-sess' })
  const req = w.request('ship-1', 'merge', 'req')
  const refused = w.follow('observer', 'ship-1', req, 'refuse', refusal(w, req))
  w.follow('observer', 'ship-1', req, 'authors', { op: 'record_authorship', authored: { core: w.repos.head }, author: w.author })
  land(w)
  const ok = w.follow('observer', 'ship-1', req, 'landed', outcome(req, 'core',
    result(w, 'succeeded', { landed: w.repos.head, remoteEvidence: w.source('remote.txt') })))
  let controls = w.as('lead').status('ship-1').controls
  assert.deepEqual(controls.outcomes.map(o => [o.event, o.status]), [[ok.receipt.event, 'succeeded']])
  assert.deepEqual(controls.refusals.map(r => [r.event, r.cleared]), [[refused.receipt.event, null]])
  // The assigned executor and a recorded author cannot clear it; a non-author lead clears exactly that event.
  refuses(w, () => w.follow('worker', 'ship-1', req, 'c-worker', clearing(refused)), /non-author lead or owner/)
  refuses(w, () => w.follow('boss', 'ship-1', req, 'c-boss', clearing(refused)), /non-author lead or owner/)
  refuses(w, () => w.follow('observer', 'ship-1', req, 'c-obs', clearing(refused)), /Execution role required/)
  refuses(w, () => w.follow('lead', 'ship-1', req, 'c-wrong', clearing(ok)), /names no tool refusal/)
  const cleared = w.follow('lead', 'ship-1', req, 'c-lead', clearing(refused))
  refuses(w, () => w.follow('lead', 'ship-1', req, 'c-again', clearing(refused)), /already cleared/)
  controls = w.as('lead').status('ship-1').controls
  assert.deepEqual(controls.refusals.map(r => [r.event, r.cleared?.event]), [[refused.receipt.event, cleared.receipt.event]])
  assert.equal(controls.outcomes.length, 1, 'the success is still recorded')
})

test('A1: a failed mandatory test stays failed and a later result for it is refused', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'test', 'req')
  const failed = w.follow('observer', 'ship-1', req, 'failed', outcome(req, 'core', result(w, 'failed')))
  refuses(w, () => w.follow('observer', 'ship-1', req, 'passed', outcome(req, 'core', result(w, 'succeeded'))), /already final/)
  const { outcomes, unresolved } = w.as('lead').status('ship-1').controls
  assert.deepEqual(outcomes.map(o => [o.event, o.status]), [[failed.receipt.event, 'failed']])
  assert.deepEqual(unresolved, [])
})

// ---------------------------------------------------------------- 3. authorship rejections
test('authorship: substituted model, wrong job, missing coverage, escaped path and edited bytes are rejected', t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.seed('ship-2')
  const good = author(w, 'J1')
  author(w, 'J-other', { work: 'ship-2' })
  const none = author(w, 'J-none', { commits: { core: [] } })
  const req = w.request('ship-1', 'merge', 'req')
  const record = (key, a, authored = { core: w.repos.head }) =>
    w.follow('observer', 'ship-1', req, key, { op: 'record_authorship', authored, author: a })
  refuses(w, () => record('m', { ...good, model: 'model-b' }), /model does not match/)
  refuses(w, () => record('j', { ...good, job: 'J-missing' }), /no trusted build record/)
  refuses(w, () => record('o', { ...good, job: 'J-other' }), /other work/)
  refuses(w, () => record('c', none), /does not cover commit/)
  refuses(w, () => record('a', { ...good, actor: 'boss' }), /does not match its build record/)
  refuses(w, () => record('u', good, { core: w.repos.base.replace(/^./, c => c === 'a' ? 'b' : 'a') }), /Commit not found/)
  refuses(w, () => record('r', good, { nope: w.repos.head }), /Unregistered repository/)
  refuses(w, () => w.follow('lead', 'ship-1', req, 'l', { op: 'record_authorship', authored: { core: w.repos.head }, author: good }),
    /Execution role required/)
  // Escaped and edited evidence.
  const proof = good.source
  refuses(w, () => record('e', { ...good, source: { ...proof, locator: '../x' } }), /project-relative locator/)
  writeFileSync(join(w.root, proof.locator), 'edited bytes')
  refuses(w, () => record('b', good), /Evidence digest mismatch/)
  writeFileSync(join(w.root, proof.locator), 'build proof J1')
  // A covering build record of other work is conflicting coverage: it holds until the host record is fixed.
  refuses(w, () => record('x', good), /conflicting build coverage/)
  w.config.app.execution.builds = w.config.app.execution.builds.filter(b => b.job !== 'J-other')
  const saved = record('ok', good)
  // Recorder and reported author stay separate.
  const [entry] = w.as('lead').status('ship-1').controls.authorship
  assert.deepEqual([entry.event, entry.recorder, entry.author], [saved.receipt.event, 'observer', { actor: 'worker', job: 'J1' }])
  // An edited pinned copy is refused on reread, never repaired.
  const handle = w.as('lead')
  assert.equal(handle.verifyEvidence(), 1)
  const pinned = join(w.dir, 'evidence', readdirSync(join(w.dir, 'evidence'))[0])
  chmodSync(pinned, 0o600)
  writeFileSync(pinned, 'tampered')
  assert.throws(() => w.as('lead').verifyEvidence(), /Pinned evidence changed/)
})

test('authorship: the contributor set of a commit joins every covering build record (1.3 handoff)', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const a1 = author(w, 'J1')
  author(w, 'J2', { actor: 'boss', session: 'b-sess', model: 'model-b' })
  const req = w.request('ship-1', 'merge', 'req')
  w.follow('observer', 'ship-1', req, 'authors', { op: 'record_authorship', authored: { core: w.repos.head }, author: a1 })
  const { contributors } = w.as('lead').status('ship-1').controls
  assert.deepEqual(contributors, { core: { [w.repos.head]: [
    { actor: 'worker', session: 'w-sess', job: 'J1', model: 'model-a' },
    { actor: 'boss', session: 'b-sess', job: 'J2', model: 'model-b' }] } })
})

// ---------------------------------------------------------------- 4. results bound to their attempt
test('results: cross-attempt refused, uncertain stays unresolved, a late result settles only its own attempt', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const first = w.request('ship-1', 'test', 'req-1')
  const second = w.request('ship-1', 'test', 'req-2')
  refuses(w, () => w.follow('observer', 'ship-1', second, 'x', outcome(first, 'core', result(w, 'failed'))), /request of another attempt/)
  const u1 = w.follow('observer', 'ship-1', first, 'u1', outcome(first, 'core', result(w, 'unconfirmed')))
  const u2 = w.follow('observer', 'ship-1', second, 'u2', outcome(second, 'core', result(w, 'unconfirmed')))
  let { unresolved } = w.as('lead').status('ship-1').controls
  assert.deepEqual(unresolved.map(u => u.event), [u1.receipt.event, u2.receipt.event])
  w.follow('observer', 'ship-1', first, 'late', outcome(first, 'core', result(w, 'succeeded')))
  ;({ unresolved } = w.as('lead').status('ship-1').controls)
  assert.deepEqual(unresolved, [{ attempt: second.issuedAttempt.attempt, repository: 'core', event: u2.receipt.event }])
  // A live result answers a claim. An observed attempt has none.
  refuses(w, () => w.follow('worker', 'ship-1', second, 'rep', { op: 'report_outcome', claimEvent: second.receipt.event,
    result: result(w, 'succeeded') }), /live claim of this attempt/)
})

test('results: merge success is verified against the approved tree and the registered remote', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'merge', 'req')
  const success = extra => outcome(req, 'core', result(w, 'succeeded', { remoteEvidence: w.source('remote.txt'), ...extra }))
  refuses(w, () => w.follow('observer', 'ship-1', req, 'r1', success({ landed: w.repos.head })), /Remote destination does not hold/)
  refuses(w, () => w.follow('observer', 'ship-1', req, 'r2', success({ landed: w.repos.base })), /not the approved tree/)
  refuses(w, () => w.follow('observer', 'ship-1', req, 'r3', outcome(req, 'web', result(w, 'failed'))), /not part of the request/)
  refuses(w, () => w.follow('observer', 'ship-1', req, 'r4', outcome(req, 'core', result(w, 'failed', { landed: w.repos.head }))), /result\/landed boolean schema is false/)
  land(w)
  const ok = w.follow('observer', 'ship-1', req, 'r5', success({ landed: w.repos.head }))
  assert.equal(w.rows().find(r => r.receipt.event === ok.receipt.event).detail.pinned.length, 2)
  // Observation needs the host-selected shadow mode.
  w.config.app.execution.mode = 'live'
  refuses(w, () => w.follow('observer', 'ship-1', req, 'r6', refusal(w, req)), /shadow mode/)
})
