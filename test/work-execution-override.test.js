// COMP-WORK-CONTROL-1 Phase 1 slice 1.2: the workspace owner's Touch ID override.
// A generated throwaway key stands in for the enrolled one. Shipped code has no hook for
// that, so this file patches node:fs in its own process. It never raises a real prompt.
import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import { workspace, author, refusal } from './helpers/work-execution-fixture.js'
import { createTestSigner } from './helpers/sshsig-sign.js'
import { fingerprint } from '../lib/work-contracts.js'
import { backup, restore } from '../lib/roadmap-backup.js'

process.env.NODE_ENV = 'test'
const { _testOnly_setCustodyBackend, GUARD_DIR, PUBKEY_PATH } = await import('../lib/guard-custody.js')
const { approveClearance, clearanceStatement } = await import('../lib/work-override.js')

// ---------------------------------------------------------------- 1. helpers
const real = { lstatSync: fs.lstatSync, readFileSync: fs.readFileSync }
/** What the root-owned enrolment looks like to this process only. */
function enrolled(line, { uid = 0, mode = 0o644 } = {}) {
  fs.lstatSync = (file, ...rest) => {
    if (file !== PUBKEY_PATH && file !== GUARD_DIR) return real.lstatSync(file, ...rest)
    if (!line) throw Object.assign(Error('missing'), { code: 'ENOENT' })
    return { uid: file === GUARD_DIR ? 0 : uid, mode: file === GUARD_DIR ? 0o755 : mode, isFile: () => file === PUBKEY_PATH, isDirectory: () => file === GUARD_DIR }
  }
  fs.readFileSync = (file, ...rest) => file === PUBKEY_PATH ? line + ' compose-guard\n' : real.readFileSync(file, ...rest)
  syncBuiltinESMExports()
}
/** Approve as the person would, recording every signing request. */
function approving(signer) {
  const asked = []
  _testOnly_setCustodyBackend({ sign: ({ bytes, namespace }) => {
    asked.push({ text: bytes.toString('utf8'), namespace })
    return { ok: true, armored: signer.sign(bytes, namespace) }
  } })
  return asked
}
// Any prompt a test did not arrange is refused here, never raised.
beforeEach(() => _testOnly_setCustodyBackend('none'))
afterEach(() => { Object.assign(fs, real); syncBuiltinESMExports(); _testOnly_setCustodyBackend(null) })

async function printed(run) {
  const write = process.stderr.write, lines = []
  process.stderr.write = text => { lines.push(String(text)); return true }
  try { return { value: await run(), text: lines.join('') } } finally { process.stderr.write = write }
}
/** A refused override leaves history intact and appends exactly one rejection record. */
function refuses(w, fn, pattern) {
  const before = w.journal(), count = w.rows().length
  let message
  assert.throws(fn, err => { message = err.message; return pattern.test(err.message) })
  assert.ok(w.journal().startsWith(before), 'existing history is unchanged')
  const added = w.rows().slice(count)
  assert.equal(added.length, 1, 'one rejection record: ' + message)
  const { command: { change }, receipt } = added[0]
  assert.equal(change.op, 'override_rejected')
  assert.equal(receipt.outcome, 'rejected')
  assert.equal(change.entry.rejection, message.slice(0, 500))
  assert.equal(change.entry.submitter, receipt.actor)
  return change.entry
}
/** The same submission against the work as it is now: a rejection record moves the version on. */
const current = (w, cmd) => changed(cmd, (a, c) => { c.context.baseVersion = w.version('ship-1') })

/** A refused merge whose requested commit the workspace owner's own agent wrote. */
function ownRefusal(t, { step = 'merge', builder = 'boss' } = {}) {
  const w = workspace(t)
  w.config.app.execution.authority.boss.roles = ['owner', 'workspace_owner']
  w.seed('ship-1')
  const req = w.request('ship-1', step, 'req')
  const refused = w.follow('observer', 'ship-1', req, 'refuse', refusal(w, req))
  if (builder) author(w, 'J-own', { actor: builder })
  const command = (key = 'c', { actor = 'boss', reason = 'I checked it myself', refusalEvent = refused.receipt.event } = {}) => ({
    context: w.context('ship-1', actor, w.version('ship-1'), key),
    change: { op: 'execution', attempt: req.issuedAttempt, step, action: { op: 'clear_refusal', refusalEvent, reason } } })
  const submit = (cmd, actor = 'boss') => w.as(actor).submitExecution(cmd)
  const approve = async cmd => (await printed(() => approveClearance(w.as('boss'), cmd))).value
  return { w, req, refused, command, submit, approve }
}
const signer = createTestSigner()
const ready = () => { enrolled(signer.publicKeyLine); return approving(signer) }
const changed = (cmd, edit) => { const copy = structuredClone(cmd); edit(copy.change.action, copy); return copy }
/** Sign a hand-built statement, to prove each bound field on its own. */
function signed(cmd, req, { nonce = 'a'.repeat(32), approvedAt = new Date().toISOString(), key = signer, namespace = 'compose-work-override' } = {}) {
  const copy = changed(cmd, action => { action.override = { nonce, approvedAt, signature: 'x' } })
  copy.change.action.override.signature = key.sign(clearanceStatement(copy, req.entry.change.action.targets), namespace)
  return copy
}

// ---------------------------------------------------------------- 2. the approved override
test('the owner clears a refusal of their own work with one approval, recorded and shown as an override', async t => {
  const s = ownRefusal(t), asked = ready()
  // Without an override this is an ordinary refused write: nothing is appended.
  const before = s.w.journal()
  assert.throws(() => s.submit(s.command()), /non-author lead or owner/)
  assert.equal(s.w.journal(), before)
  const { value: approved, text } = await printed(() => approveClearance(s.w.as('boss'), s.command()))
  assert.equal(asked.length, 1)
  assert.equal(asked[0].namespace, 'compose-work-override')
  assert.ok(text.includes(asked[0].text), 'the exact signed text is printed')
  for (const part of ['ws', 'app', 'ship-1', s.refused.receipt.event, s.w.repos.head, 'I checked it myself', approved.change.action.override.nonce])
    assert.ok(asked[0].text.includes(part), part)

  const record = s.submit(approved)
  const [shown] = s.w.as('lead').status('ship-1').controls.refusals
  assert.equal(shown.cleared.event, record.receipt.event)
  assert.equal(shown.cleared.reason, 'I checked it myself')
  assert.deepEqual(shown.cleared.override, { approvedAt: approved.change.action.override.approvedAt })
  const row = s.w.rows().at(-1)
  assert.equal(row.command.change.action.override.signature, approved.change.action.override.signature)
  assert.equal(row.detail.signer, signer.publicKeyLine)
  assert.deepEqual(s.submit(approved), record, 'an exact retry returns the first receipt')

  // The proof stays readable with no enrolment, for example on another Mac.
  enrolled(null)
  assert.ok(s.w.as('lead').status('ship-1').controls.refusals[0].cleared.override)
})

test('the shipped signer script, run without root on a throwaway key, produces an accepted approval', async t => {
  const s = ownRefusal(t), key = join(s.w.parent, 'throwaway')
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key])
  enrolled(fs.readFileSync(key + '.pub', 'utf8').trim().split(' ').slice(0, 2).join(' '))
  const script = fileURLToPath(new URL('../scripts/guard-sign/compose-guard-sign.sh', import.meta.url))
  _testOnly_setCustodyBackend({ sign: ({ bytes, namespace }) => ({ ok: true, armored: execFileSync('/bin/sh', [script, namespace],
    { input: bytes, encoding: 'utf8', env: { TMPDIR: s.w.parent, COMPOSE_GUARD_SIGN_KEY: key } }) }) })
  assert.ok(s.submit(await s.approve(s.command())))
})

test('a step that names no commits says so in the signed text', async t => {
  const s = ownRefusal(t, { step: 'test' }), asked = ready()
  assert.ok(s.submit(await s.approve(s.command())))
  assert.deepEqual(JSON.parse(asked[0].text).commits, {})
})

test('terminal control characters in the reason are printed escaped', async t => {
  const s = ownRefusal(t), asked = ready()
  assert.ok(s.submit(await s.approve(s.command('c', { reason: 'ok\u001b[2J\u009b2J\u202e' }))))
  assert.doesNotMatch(asked[0].text, /[^\n\x20-\x7e]/)
})

// ---------------------------------------------------------------- 3. what refuses
test('a signature for another reason, refusal, commit, work or time refuses', async t => {
  const s = ownRefusal(t)
  ready()
  const approved = await s.approve(s.command())
  const bad = /Override signature refused/
  refuses(s.w, () => s.submit(current(s.w, changed(approved, a => { a.reason = 'something else' }))), bad)
  refuses(s.w, () => s.submit(current(s.w, changed(approved, a => { a.override.nonce = 'b'.repeat(32) }))), bad)
  refuses(s.w, () => s.submit(current(s.w, changed(approved, a => { a.override.approvedAt = new Date(Date.now() - 1000).toISOString() }))), bad)
  const other = structuredClone(s.req)
  other.entry.change.action.targets = { core: s.w.repos.base }
  refuses(s.w, () => s.submit(current(s.w, signed(s.command(), other))), bad)
  // Another refusal of the same attempt.
  const second = s.w.follow('observer', 'ship-1', s.req, 'refuse-2', refusal(s.w, s.req))
  const moved = changed(s.command('m', { refusalEvent: second.receipt.event }), a => { a.override = approved.change.action.override })
  refuses(s.w, () => s.submit(current(s.w, moved)), bad)
  const elsewhere = s.command()
  for (const field of ['workspace', 'project', 'work']) {
    const cmd = signed(changed(elsewhere, (a, c) => { c.context.subject[field] = 'elsewhere' }), s.req)
    refuses(s.w, () => s.submit(current(s.w, changed(elsewhere, a => { a.override = cmd.change.action.override }))), bad)
  }
})

test('an approval is used once and expires after five minutes', async t => {
  const s = ownRefusal(t)
  ready()
  const at = minutes => new Date(Date.now() + minutes * 60000).toISOString()
  refuses(s.w, () => s.submit(signed(s.command(), s.req, { approvedAt: at(-6) })), /expired/)
  refuses(s.w, () => s.submit(signed(s.command(), s.req, { approvedAt: at(2) })), /expired/)
  const approved = signed(s.command(), s.req)
  s.submit(approved)
  refuses(s.w, () => s.submit(changed(approved, (a, c) => Object.assign(c.context, { idempotencyKey: 'again', baseVersion: s.w.version('ship-1') }))), /already cleared/)
  const second = s.w.follow('observer', 'ship-1', s.req, 'refuse-2', refusal(s.w, s.req))
  refuses(s.w, () => s.submit(signed(s.command('n', { refusalEvent: second.receipt.event }), s.req)), /already used/)
})

test('a wrong key, a guard-file signature, garbage or no enrolment refuses', async t => {
  const s = ownRefusal(t), bad = /Override signature refused/
  ready()
  refuses(s.w, () => s.submit(signed(s.command(), s.req, { key: createTestSigner() })), bad)
  refuses(s.w, () => s.submit(signed(s.command(), s.req, { namespace: 'stratum-guard-descriptors' })), bad)
  refuses(s.w, () => s.submit(changed(signed(s.command(), s.req), a => { a.override.signature = 'yes' })), bad)
  const good = signed(s.command(), s.req)
  for (const [line, options] of [[null], [signer.publicKeyLine, { uid: 501 }], [signer.publicKeyLine, { mode: 0o666 }]]) {
    enrolled(line, options)
    refuses(s.w, () => s.submit(current(s.w, good)), /No enrolled approval key/)
    await assert.rejects(approveClearance(s.w.as('boss'), s.command()), /No enrolled approval key/)
  }
})

test('neither the test signer, the environment nor the policy file can supply the key', t => {
  const s = ownRefusal(t)
  approving(signer)
  enrolled(null)
  process.env.COMPOSE_GUARD_SIGN_KEY = '/nonexistent'
  t.after(() => { delete process.env.COMPOSE_GUARD_SIGN_KEY })
  Object.assign(s.w.config.app, { signer: signer.publicKeyLine, enrolledKey: signer.publicKeyLine })
  s.w.config.app.execution.signer = signer.publicKeyLine
  refuses(s.w, () => s.submit(signed(s.command(), s.req)), /No enrolled approval key/)
})

test('a declined prompt returns nothing to submit', async t => {
  const s = ownRefusal(t)
  ready()
  _testOnly_setCustodyBackend({ sign: () => ({ ok: false, code: 'signature_not_approved', message: 'timed out', hint: 'try again' }) })
  const before = s.w.journal()
  await assert.rejects(s.approve(s.command()), /timed out.*try again/)
  assert.equal(s.w.journal(), before)
})

test('everyone else keeps the ordinary rule, even with a valid signature', t => {
  const s = ownRefusal(t)
  ready()
  const mine = actor => signed(s.command('c-' + actor, { actor }), s.req)
  refuses(s.w, () => s.submit(mine('lead'), 'lead'), /Execution role required: workspace_owner/)
  s.w.config.app.execution.authority.boss.roles = ['owner']
  refuses(s.w, () => s.submit(mine('boss')), /Execution role required: workspace_owner/)
  assert.ok(s.submit(s.command('plain', { actor: 'lead' }), 'lead'), 'a non-author lead still clears it without a signature')
  assert.equal(s.w.as('lead').status('ship-1').controls.refusals[0].cleared.override, undefined)
})

test('an override needs known authorship that includes the owner', t => {
  const other = ownRefusal(t, { builder: 'worker' })
  ready()
  refuses(other.w, () => other.submit(signed(other.command(), other.req)), /only for your own work/)
  const unknown = ownRefusal(t, { builder: null })
  refuses(unknown.w, () => unknown.submit(signed(unknown.command(), unknown.req)), /Authorship is unknown/)
})

// ---------------------------------------------------------------- 4. the rejection record
test('a rejection record names the attempt, clears nothing and leaves the approval usable', async t => {
  const s = ownRefusal(t)
  ready()
  const approved = await s.approve(s.command())
  const forged = changed(approved, a => { a.reason = 'something else' })
  const entry = refuses(s.w, () => s.submit(forged), /signature refused/)
  assert.equal(entry.refusalEvent, s.refused.receipt.event)
  assert.equal(entry.submitter, 'boss')
  assert.equal(entry.submission.operationDigest, fingerprint(forged))
  assert.equal(entry.submission.idempotencyKey, 'c')
  assert.equal(entry.submission.nonce, approved.change.action.override.nonce)
  const controls = s.w.as('lead').status('ship-1').controls
  assert.equal(controls.refusals[0].cleared, null, 'the refusal stays open')
  assert.equal(controls.rejectedOverrides.length, 1)
  assert.equal(controls.rejectedOverrides[0].by, 'boss')

  // Same key and nonce as the forged copy: neither was used up.
  const genuine = current(s.w, approved)
  const receipt = s.submit(genuine)
  const journal = s.w.journal()
  assert.deepEqual(s.submit(genuine), receipt)
  assert.equal(s.w.journal(), journal, 'an exact retry records nothing')
})

test('refusals before the signature check are recorded too', t => {
  const s = ownRefusal(t)
  ready()
  const good = () => signed(s.command(), s.req)
  const as = (actor, edit) => () => s.submit(changed(good(), edit), actor)
  refuses(s.w, as('boss', (a, c) => { c.context.baseVersion = 0 }), /Stale work version/)
  refuses(s.w, as('boss', (a, c) => { c.context.idempotencyKey = 'req' }), /Idempotency key conflict/)
  refuses(s.w, as('boss', a => { a.refusalEvent = 'no-such-event' }), /names no tool refusal/)
  refuses(s.w, as('boss', (a, c) => { c.change.step = 'build' }), /issued attempt/)
  assert.equal(refuses(s.w, as('lead', () => {}), /Wrong actor/).submitter, 'lead', 'the host actor, not the claimed one')
  assert.equal(refuses(s.w, as('boss', a => { delete a.override.nonce }), /Invalid execution/).submission.nonce, null)
  // A subject altered to another project is filed on the work that owns the named refusal.
  const moved = refuses(s.w, as('boss', (a, c) => { c.context.subject.project = 'other' }), /Wrong actor or project scope/)
  assert.equal(moved.submission.claimedSubject, 'ws/other/ship-1')
  assert.equal(s.w.as('lead').status('ship-1').controls.rejectedOverrides.length, 7)
})

test('with execution writes disabled a rejected override writes nothing and says so', t => {
  const s = ownRefusal(t)
  ready()
  s.w.config.app.execution.writes = false
  const warned = t.mock.method(console, 'warn', () => {}), before = s.w.journal()
  assert.throws(() => s.submit(signed(s.command(), s.req)), /writes are disabled/)
  assert.equal(s.w.journal(), before)
  assert.match(warned.mock.calls[0].arguments[0], /NOT recorded/)
})

// ---------------------------------------------------------------- 5. replay
test('replay refuses an override row whose text, proof or label was edited', t => {
  const s = ownRefusal(t)
  ready()
  s.submit(signed(s.command(), s.req))
  const file = join(s.w.dir, 'events.jsonl')
  const edits = {
    reason: row => { row.command.change.action.reason = 'edited' },
    signer: row => { row.detail.signer = createTestSigner().publicKeyLine },
    missingSigner: row => { delete row.detail.signer },
    relabelled: row => { delete row.command.change.action.override },
  }
  for (const [name, edit] of Object.entries(edits)) {
    const rows = s.w.rows(), { checksum, ...last } = rows.pop()
    edit(last)
    last.receipt.operationDigest = fingerprint(last.command)
    const original = s.w.journal()
    fs.writeFileSync(file, [...rows, { ...last, checksum: fingerprint(last) }].map(r => JSON.stringify(r)).join('\n') + '\n')
    assert.throws(() => s.w.as('lead').status('ship-1'), err => /Corrupt work journal/.test(err.message) && /[Oo]verride/.test(err.cause?.message), name)
    fs.writeFileSync(file, original)
  }
  assert.ok(s.w.as('lead').status('ship-1').controls.refusals[0].cleared.override)
})

test('replay refuses a rejection record that names another submitter', t => {
  const s = ownRefusal(t)
  ready()
  refuses(s.w, () => s.submit(signed(s.command(), s.req, { namespace: 'other' })), /signature refused/)
  const rows = s.w.rows(), { checksum, ...last } = rows.pop()
  last.command.change.entry.submitter = 'lead'
  last.receipt.operationDigest = fingerprint(last.command)
  fs.writeFileSync(join(s.w.dir, 'events.jsonl'), [...rows, { ...last, checksum: fingerprint(last) }].map(r => JSON.stringify(r)).join('\n') + '\n')
  assert.throws(() => s.w.as('lead').status('ship-1'), err => /another submitter/.test(err.cause?.message))
})

test('a backup restores the rejection record', async t => {
  const s = ownRefusal(t)
  ready()
  refuses(s.w, () => s.submit(signed(s.command(), s.req, { namespace: 'other' })), /signature refused/)
  const before = s.w.journal(), file = join(s.w.dir, 'events.jsonl'), path = join(s.w.parent, 'saved')
  const enrollment = { digest: 'd'.repeat(64), workspace: 'ws' }, log = { events: [] }
  backup(s.w.root, enrollment, log, path)
  fs.rmSync(file)
  restore(s.w.root, enrollment, log, path)
  assert.equal(s.w.journal(), before)
  assert.equal(s.w.as('lead').status('ship-1').controls.rejectedOverrides.length, 1)
})
