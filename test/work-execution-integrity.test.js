// COMP-WORK-CONTROL-1 Phase 1 slice 1.2, review fixes: who may lift a hold, what Git may
// be told by a worker's repository or environment, and interrupted evidence writes.
// Disposable workspace, real Git repositories. Never reads a user's data or a live service.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { workJournal } from '../lib/work-journal.js'
import { workspace, author, result, refusal, git } from './helpers/work-execution-fixture.js'

// ---------------------------------------------------------------- 1. helpers
function refuses(w, fn, pattern) {
  const before = w.journal()
  assert.throws(fn, pattern)
  assert.equal(w.journal(), before, 'a refused write appends nothing')
}
const clearing = refused => ({ op: 'clear_refusal', refusalEvent: refused.receipt.event, reason: 'checked' })
function refusedMerge(t) {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'merge', 'req')
  const refused = w.follow('observer', 'ship-1', req, 'refuse', refusal(w, req))
  const clear = (actor, key = 'clear-' + actor) => w.follow(actor, 'ship-1', req, key, clearing(refused))
  const record = (key, proof, commits = { core: w.repos.head }) =>
    w.follow('observer', 'ship-1', req, key, { op: 'record_authorship', authored: commits, author: proof })
  return { w, req, refused, clear, record }
}

// ---------------------------------------------------------------- 2. M1: authors never clear their own refusal
test('M1: an author named only by the host build list cannot clear the refusal of their own work', t => {
  const { w, clear } = refusedMerge(t)
  author(w, 'J-boss', { actor: 'boss', session: 'b-sess' })
  refuses(w, () => clear('boss'), /non-author lead or owner/)
  assert.ok(clear('lead'))
})

test('M1: a second build registered after authorship was recorded still counts', t => {
  const { w, clear, record } = refusedMerge(t)
  record('authors', author(w, 'J1'))
  author(w, 'J2', { actor: 'lead', session: 'l-sess' })
  refuses(w, () => clear('lead'), /non-author lead or owner/)
  assert.ok(clear('boss'))
})

test('M1: another name on an author session cannot clear the refusal, from a build or a recorded row', t => {
  const { w, clear, record } = refusedMerge(t)
  record('authors', author(w, 'J-other', { actor: 'someone-else', session: 's-lead' }))
  refuses(w, () => clear('lead'), /non-author lead or owner/)
  w.config.app.execution.builds = []
  refuses(w, () => clear('lead'), /non-author lead or owner/)
  assert.ok(clear('boss'))
})

test('M1: recorded authorship counts after the host drops its build record', t => {
  const { w, clear, record } = refusedMerge(t)
  record('authors', author(w, 'J-boss', { actor: 'boss', session: 'b-sess' }))
  w.config.app.execution.builds = []
  refuses(w, () => clear('boss'), /non-author lead or owner/)
  assert.ok(clear('lead'), 'the recorded row still names an author for the requested commit')
})

test('M1: an author of an earlier commit of the same work cannot clear it either', t => {
  const { w, clear } = refusedMerge(t)
  author(w, 'J1')
  author(w, 'J-early', { actor: 'boss', session: 'b-sess', commits: { core: [w.repos.base] } })
  refuses(w, () => clear('boss'), /non-author lead or owner/)
})

test('M1: unknown, partly known or conflicting authorship refuses every clearance', t => {
  const none = refusedMerge(t)
  refuses(none.w, () => none.clear('lead'), /Authorship is unknown/)
  // One of two requested commits has an author, the other has none.
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'merge', 'req', { targets: { core: w.repos.head, web: w.repos.webHead } })
  const refused = w.follow('observer', 'ship-1', req, 'refuse', refusal(w, req))
  author(w, 'J1')
  refuses(w, () => w.follow('lead', 'ship-1', req, 'c1', clearing(refused)), /Authorship is unknown.*web/)
  author(w, 'J-web', { commits: { web: [w.repos.webHead] }, actor: null })
  refuses(w, () => w.follow('lead', 'ship-1', req, 'c2', clearing(refused)), /conflicting build coverage/)
  w.config.app.execution.builds.at(-1).actor = 'worker'
  assert.ok(w.follow('lead', 'ship-1', req, 'c3', clearing(refused)))
})

test('M1: a step that names no commits is judged on every author known for the work', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'test', 'req')
  const refused = w.follow('observer', 'ship-1', req, 'refuse', refusal(w, req))
  refuses(w, () => w.follow('lead', 'ship-1', req, 'c1', clearing(refused)), /Authorship is unknown/)
  author(w, 'J-boss', { actor: 'boss', session: 'b-sess' })
  refuses(w, () => w.follow('boss', 'ship-1', req, 'c2', clearing(refused)), /non-author lead or owner/)
  assert.ok(w.follow('lead', 'ship-1', req, 'c3', clearing(refused)))
})

test('M1: the workspace owner gets no exception without an approved override', t => {
  const { w, clear } = refusedMerge(t)
  w.config.app.execution.authority.boss.roles = ['owner', 'workspace_owner']
  author(w, 'J-boss', { actor: 'boss', session: 'b-sess' })
  refuses(w, () => clear('boss'), /non-author lead or owner/)
})

// ---------------------------------------------------------------- 3. M2: only the registered remote is believed
const landed = (w, req, sha) => ({ op: 'observe_outcome', requestEvent: req.receipt.event, repository: 'core',
  result: result(w, 'succeeded', { landed: sha, remoteEvidence: w.source('remote.txt') }) })
function merge(t) {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'merge', 'req')
  return { w, observe: (key, sha) => w.follow('observer', 'ship-1', req, key, landed(w, req, sha)) }
}

test('M2: a replacement ref in the local or remote repository cannot pass other content as approved', t => {
  const { w, observe } = merge(t)
  writeFileSync(join(w.repos.core, 'a.txt'), 'EVIL\n')
  git(w.repos.core, 'commit', '-qam', 'evil')
  const evil = git(w.repos.core, 'rev-parse', 'HEAD')
  git(w.repos.core, 'push', '-q', w.repos.remote, 'HEAD:refs/heads/main')
  refuses(w, () => observe('r1', evil), /not the approved tree/)
  git(w.repos.core, 'replace', evil, w.repos.head)
  refuses(w, () => observe('r2', evil), /not the approved tree/)
  git(w.repos.core, 'push', '-q', w.repos.remote, 'refs/replace/*:refs/replace/*')
  refuses(w, () => observe('r3', evil), /not the approved tree/)
})

test('M2: a grafts file cannot give a landed commit the approved base as its parent', t => {
  const { w, observe } = merge(t)
  const orphan = git(w.repos.core, 'commit-tree', w.repos.tree, '-m', 'same tree, no history')
  git(w.repos.core, 'push', '-qf', w.repos.remote, orphan + ':refs/heads/main', 'HEAD:refs/heads/other')
  refuses(w, () => observe('r1', orphan), /does not descend from the approved base/)
  writeFileSync(join(w.repos.remote, 'info/grafts'), orphan + ' ' + w.repos.base + '\n')
  refuses(w, () => observe('r2', orphan), /does not descend from the approved base/)
})

test('M2: the worker repository config cannot redirect the registered remote', t => {
  const { w, observe } = merge(t)
  const fake = join(w.parent, 'fake.git')
  git(w.parent, 'clone', '-q', '--bare', w.repos.remote, fake)
  git(w.repos.core, 'push', '-q', fake, 'HEAD:refs/heads/main')
  git(w.repos.core, 'config', 'url.' + fake + '.insteadOf', w.repos.remote)
  refuses(w, () => observe('r1', w.repos.head), /Remote destination does not hold/)
})

test('M2: a merge made elsewhere is read from the remote, not from the worker repository', t => {
  const { w, observe } = merge(t)
  const clone = join(w.parent, 'clone')
  git(w.parent, 'clone', '-q', w.repos.remote, clone)
  writeFileSync(join(clone, 'a.txt'), 'core change\n')
  git(clone, 'commit', '-qam', 'the same tree, landed by a merge service')
  const sha = git(clone, 'rev-parse', 'HEAD')
  git(clone, 'push', '-q', 'origin', 'HEAD:refs/heads/main')
  assert.notEqual(sha, w.repos.head)
  assert.throws(() => git(w.repos.core, 'cat-file', '-e', sha), 'the worker repository never held it')
  assert.ok(observe('r1', sha))
})

test('M2: inherited GIT_* variables cannot move a commit or merge check to another repository', t => {
  const { w, record } = refusedMerge(t)
  const proof = author(w, 'J1', { commits: { web: [w.repos.head] } })
  const inherit = (vars, fn) => () => {
    Object.assign(process.env, vars)
    try { return fn() } finally { for (const key of Object.keys(vars)) delete process.env[key] }
  }
  const claim = () => record('authors', proof, { web: w.repos.head })
  refuses(w, claim, /Commit not found in registered repository web/)
  refuses(w, inherit({ GIT_DIR: join(w.repos.core, '.git') }, claim), /Commit not found in registered repository web/)
  refuses(w, inherit({ GIT_ALTERNATE_OBJECT_DIRECTORIES: join(w.repos.core, '.git/objects') }, claim), /Commit not found in registered repository web/)
  // A registered path that is not itself a repository never answers for a parent repository.
  const inner = join(w.repos.core, 'inner')
  mkdirSync(inner)
  w.config.app.execution.repositories.web.path = inner
  refuses(w, claim, /Commit not found in registered repository web/)
})

// ---------------------------------------------------------------- 4. M3: lifting a hold needs its whole scope
test('M3: a lane-limited workspace owner clears only stops within a lane they hold', t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.config.app.execution.authority.laner.roles = ['workspace_owner']
  const wide = w.stop('lead', { workspace: w.name }, 'wide')
  const other = w.stop('lead', { workspace: w.name, lane: 'example' }, 'other')
  const own = w.stop('lead', { workspace: w.name, lane: 'fast' }, 'own')
  const work = w.stop('lead', { work: w.subject('ship-1') }, 'work')
  refuses(w, () => w.stop('laner', { workspace: w.name }, 'x'), /does not cover this scope/)
  for (const held of [wide, other, work])
    refuses(w, () => w.clear('laner', held, 'clear'), /does not cover this scope/)
  assert.ok(w.clear('laner', own, 'clear'))
  delete w.config.app.execution.authority.laner.lanes
  for (const held of [wide, other, work]) assert.ok(w.clear('laner', held, 'full-' + held.receipt.event))
})

test('M3: a lane-limited lead cannot clear a tool refusal in a lane they do not hold', t => {
  const { w, clear } = refusedMerge(t)
  author(w, 'J1')
  w.config.app.execution.authority.lead.lanes = ['fast']
  refuses(w, () => clear('lead'), /does not cover this scope/)
  w.config.app.execution.authority.lead.lanes = ['fast', 'example']
  assert.ok(clear('lead'))
})

// ---------------------------------------------------------------- 5. L1: interrupted evidence writes
test('L1: a partial evidence file no record cites is replaced on retry; a cited one is never repaired', t => {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'merge', 'req')
  const action = refusal(w, req)
  const dir = join(w.dir, 'evidence'), file = join(dir, action.evidence.sha256)
  mkdirSync(dir)
  writeFileSync(file, '')
  writeFileSync(file + '.tmp', 'to')
  w.follow('observer', 'ship-1', req, 'refuse', action)
  assert.equal(readFileSync(file, 'utf8'), 'tool-log.txt')
  assert.deepEqual(readdirSync(dir), [action.evidence.sha256], 'no temporary file is left')
  assert.equal(w.as('lead').verifyEvidence(), 1)
  writeFileSync(file, '')
  refuses(w, () => w.follow('observer', 'ship-1', req, 'again', action), /Pinned evidence changed/)
  assert.equal(readFileSync(file, 'utf8'), '')
})

test('L1: a partial relationship preview is replaced on retry; a complete different one still collides', t => {
  const { dir } = workspace(t), root = join(dir, '../../..'), key = 'a'.repeat(64)
  const store = workJournal(root), detail = { previewDigest: key, after: ['x'] }
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'preview-' + key + '.json')
  writeFileSync(file, '{"command":')
  store.savePreview({}, detail)
  assert.deepEqual(store.readPreview(key).detail, detail)
  store.savePreview({}, detail)
  assert.throws(() => store.savePreview({}, { ...detail, after: ['y'] }), /Preview collision/)
  assert.deepEqual(readdirSync(dir).filter(name => name.endsWith('.tmp')), [])
})

// ---------------------------------------------------------------- 6. L3: a cleared stop and filing
test('L3: an active stop holds filing, a cleared stop does not, and the filed work keeps its stop history', t => {
  const w = workspace(t)
  w.seed('ship-1')
  w.config.app.participants.lead.roles.push('file')
  const draft = work => ({ mode: 'intake', work, request: 'R-' + work, description: 'New ' + work, deliverable: 'Do ' + work,
    criteria: ['done'], standaloneReason: 'test' })
  const file = prepared => w.as('lead').execute(prepared.command)
  const stale = w.as('lead').prepareIntake(draft('new-1'))
  const stop = w.stop('lead', { work: w.subject('new-1') }, 'stop')
  const held = w.as('lead').prepareIntake(draft('new-1'))
  assert.equal(held.command, null)
  assert.deepEqual(held.issues, [{ field: 'work', work: 'new-1', reason: 'active stop' }])
  w.clear('lead', stop, 'clear')
  refuses(w, () => file(stale), /Stale work version/)
  const ready = w.as('lead').prepareIntake(draft('new-1'))
  assert.deepEqual(ready.issues, [])
  assert.equal(file(ready).receipt.version, 3)
  const status = w.as('lead').status('new-1')
  assert.equal(status.intake.description, 'New new-1')
  assert.equal(w.as('lead').prepareIntake(draft('new-1')).existing.work, 'new-1')
  // Stopped between preparation and filing: the prepared command is refused.
  const second = w.as('lead').prepareIntake(draft('new-2'))
  w.stop('lead', { work: w.subject('new-2') }, 'stop-2')
  refuses(w, () => file(second), /Stale work version/)
  refuses(w, () => file({ command: { ...second.command, context: { ...second.command.context, baseVersion: 1 } } }), /Prepare again|Duplicate/)
})
