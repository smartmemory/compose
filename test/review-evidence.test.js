// COMP-ROOM-REVIEW 061, 101 and B-VA: what is under review and what landed, read back from real
// local repositories and a real work journal. Expected answers: acceptance lines L1, L2, L4 and L17.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { join } from 'node:path'
import Ajv from 'ajv'
import express from 'express'
import { attachReviewEvidenceRoutes } from '../server/review-evidence-routes.js'
import { attachValidateRoutes } from '../server/validate-routes.js'
import { attachQaScopeRoutes } from '../server/qa-scope-routes.js'
import { readReviews } from '../lib/review-view.js'
import { dispatchWorkspace } from './helpers/work-dispatch-fixture.js'
import { listed } from './helpers/work-review-fixture.js'

const setup = t => dispatchWorkspace(t, { filed: ['RD-4'] })
const FINDING = { id: 'M1', severity: 'MEDIUM' }
const names = item => item.missing.map(m => m.name)
const only = w => {
  w.system()
  const answer = readReviews(w.root, { featureCode: 'RD-4' })
  assert.equal(answer.items.length, 1)
  meets('evidence', { featureCode: 'RD-4', ...answer })
  return answer.items[0]
}
const review = (w, origin, reviewed, items, text) => w.review(origin, reviewed, { report: w.report(text), ...(items.length ? { verdict: 'findings', findings: listed(...items) } : {}) })
const land = async (w, origin, name) => { await w.dispatch(w.claimOf(origin, await w.allow(origin), name)); w.wake() }
const contract = JSON.parse(readFileSync(new URL('../docs/features/COMP-ROOM-REVIEW/review-evidence-contract.json', import.meta.url), 'utf8'))
const ajv = new Ajv({ allErrors: true })
ajv.addSchema(contract)
const meets = (part, body) => { const check = ajv.getSchema(contract.$id + '#/definitions/' + part); assert.ok(check(body), JSON.stringify(check.errors)) }
async function serve(t, w, options = {}) {
  w.system()
  const app = express()
  app.use((req, _res, next) => { req.workspace = { id: 'ws', root: w.root }; next() })
  attachReviewEvidenceRoutes(app, options)
  attachValidateRoutes(app, options)
  attachQaScopeRoutes(app, options)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return async path => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + path, { headers: { Connection: 'close' } })
    return { status: res.status, body: (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : null }
  }
}

test('A10-G1: the test scope names the compared commits and takes the changed files from the version handed in', async t => {
  const w = setup(t)
  w.propose(w.A)
  const { body } = await (await serve(t, w))('/api/qa-scope?featureCode=RD-4')
  assert.deepEqual([body.found, body.unavailable, body.filesChanged.includes('c.txt')], [true, undefined, true])
  assert.deepEqual(body.compared.find(r => r.repository === 'client'),
    { work: 'Filtered export', repository: 'client', from: w.client.base, to: w.A.client, files: 1, of: 1 })
  const { body: far } = await (await serve(t, w, { remote: true }))('/api/qa-scope?featureCode=RD-4')
  assert.equal(far.compared, null, 'a remote client gets no commits')
})

test('L1: the version under review shows its commits, files, author, tests and what is missing', t => {
  const w = setup(t)
  w.propose(w.A)
  const item = only(w), { version } = item
  assert.equal(item.title, 'Filtered export')
  assert.deepEqual(version.authors, ['worker'])
  const client = version.repositories.find(r => r.name === 'client')
  assert.deepEqual(client.base, { commit: w.client.base, verified: true })
  assert.deepEqual(client.head, { commit: w.A.client, verified: true })
  assert.deepEqual(client.files, { total: 1, rows: [{ change: 'added', path: 'c.txt' }] })
  assert.deepEqual(version.tests, [])
  assert.deepEqual(names(item), ['Independent review'])
  assert.deepEqual(item.requiredTests, [])
  assert.equal(version.landing.state, 'not_started')
  assert.equal(item.landed, false)
})

test('a commit that was handed in as another version is never called newer work', async t => {
  const w = setup(t)
  w.propose(w.A)
  assert.deepEqual(only(w).version.repositories.find(r => r.name === 'corelib').newer, { commit: w.B.corelib, branch: 'main', commits: 1 })
  w.propose(w.B)
  const get = await serve(t, w), { body } = await get('/api/review-evidence/compare?work=ship-1&from=1&to=2')
  assert.deepEqual([body.from, body.to].map(side => side.repositories.find(r => r.name === 'corelib').newer), [null, null])
  w.propose(w.A)
  assert.equal(only(w).version.repositories.find(r => r.name === 'corelib').newer, null)
})

test('a test counts only for the exact commits it ran on, and a required one without a pass is named', t => {
  const w = setup(t)
  const flow = { id: 'filtered-export', command: ['true'], expect: ['ok'], covers: ['**'] }
  writeFileSync(join(w.root, '.compose/compose.json'), JSON.stringify({ project: { name: 'app', lanes: [], modules: [] },
    projects: { roots: ['.', 'other'] }, verify: { flows: [flow] }, guard: { testCommand: ['npm', 'test'] } }))
  const runs = join(w.root, '.compose/data/verify/RD-4')
  const run = (commit_sha, verdict, started_at) => { mkdirSync(runs, { recursive: true })
    writeFileSync(join(runs, 'runs.jsonl'), JSON.stringify({ feature: 'RD-4', id: flow.id, verdict, commit_sha, started_at }) + '\n', { flag: 'a' }) }
  w.propose(w.B)
  run(w.A.corelib, 'PASS', '2026-12-24T01:00:00Z')
  assert.deepEqual(only(w).version.tests, [])
  assert.deepEqual(names(only(w)), ['Independent review', 'filtered-export', 'Project tests'])
  run(w.B.corelib, 'FAIL', '2026-12-24T02:00:00Z')
  assert.match(only(w).missing.find(m => m.name === 'filtered-export').reason, /failed/)
  run(w.B.corelib, 'PASS', '2026-12-24T03:00:00Z')
  w.check('merged_tests', 'passed')
  assert.deepEqual(only(w).version.tests.map(x => [x.name, x.passed]), [['Tests on the merged code', true], ['filtered-export', true]])
  assert.deepEqual(names(only(w)), ['Independent review'])
})

test('L2: a finding stays with the commits it was made for when a new version is handed in', t => {
  const w = setup(t), first = w.propose(w.A)
  review(w, first, w.A, [{ id: 'L1', severity: 'LOW' }, FINDING], '# Review\n- M1: no test covers the filtered export\n')
  let item = only(w)
  assert.equal(item.severity, 'MEDIUM')
  assert.deepEqual(item.reviews[0].findings.map(f => [f.id, f.severity, f.state, f.words]), [
    ['M1', 'MEDIUM', 'open', 'M1: no test covers the filtered export'], ['L1', 'LOW', 'open', null]])
  assert.equal(item.reviews[0].current, true)
  assert.deepEqual(names(item), ['Answer to the open findings'])
  w.propose(w.B)
  item = only(w)
  assert.equal(item.current, 2)
  assert.deepEqual([item.reviews[0].version, item.reviews[0].current, item.reviews[0].covers], [1, false, false])
  assert.deepEqual(item.reviews[0].commits, w.A)
  assert.equal(item.severity, null)
  assert.match(item.missing.find(m => m.name === 'Independent review').reason, /older version/)
})

test('B-VA: GET validate names the version it checked, the reviewed one, its findings and what is missing', async t => {
  const w = setup(t), first = w.propose(w.A)
  review(w, first, w.A, [FINDING], 'M1 no test')
  w.propose(w.B)
  const get = await serve(t, w), { body } = await get('/api/validate?scope=feature&featureCode=RD-4')
  assert.deepEqual(Object.keys(body.version), ['commit', 'uncommitted', 'plan'])
  meets('validateReview', body.review)
  const [work] = body.review.works
  assert.equal(work.repositories.find(r => r.name === 'corelib').head.commit, w.B.corelib)
  assert.deepEqual(work.findings, [{ id: 'M1', severity: 'MEDIUM', state: 'open', version: 1, current: false, commits: w.A }])
  assert.deepEqual(work.missing.map(m => m.name), ['Independent review'])
})

test('a remote client gets neither the review part nor the route', async t => {
  const w = setup(t)
  w.propose(w.A)
  const get = await serve(t, w, { remote: true })
  assert.equal('review' in (await get('/api/validate?scope=feature&featureCode=RD-4')).body, false)
  assert.equal((await get('/api/review-evidence')).status, 404)
})

test('an unknown feature is refused and a broken record is unavailable, never empty', async t => {
  const w = setup(t)
  w.propose(w.A)
  const get = await serve(t, w)
  assert.equal((await get('/api/review-evidence?featureCode=NOPE-1')).status, 404)
  assert.equal((await get('/api/review-evidence?featureCode=RD-4')).body.items.length, 1)
  writeFileSync(join(w.dir, 'events.jsonl'), '{ broken\n')
  const broken = await get('/api/review-evidence?featureCode=RD-4')
  assert.equal(broken.status, 503)
  assert.equal(broken.body.unavailable, true)
  assert.equal('items' in broken.body, false)
  assert.deepEqual((await get('/api/validate?scope=feature&featureCode=RD-4')).body.review, { state: 'unavailable' })
})

test('a project without a work record says that nothing is recorded', async t => {
  const w = setup(t)
  const get = await serve(t, w)
  rmSync(w.dir, { recursive: true })
  assert.deepEqual((await get('/api/review-evidence?featureCode=RD-4')).body, { featureCode: 'RD-4', recorded: false, items: [], more: 0 })
})

test('L4: two versions compare with base, head, files and evidence of each', async t => {
  const w = setup(t), first = w.propose(w.A)
  review(w, first, w.A, [FINDING], 'M1 no test')
  w.propose(w.B)
  const get = await serve(t, w), { body } = await get('/api/review-evidence/compare?work=ship-1&from=1&to=2')
  meets('comparison', body)
  const core = side => body[side].repositories.find(r => r.name === 'corelib')
  assert.equal(core('from').head.commit, w.A.corelib)
  assert.equal(core('to').head.commit, w.B.corelib)
  assert.equal(core('to').base.commit, w.core.base)
  assert.deepEqual([body.from.reviews.length, body.to.reviews.length], [1, 0])
  assert.deepEqual(body.between, [{ name: 'client', files: { total: 0, rows: [] } },
    { name: 'corelib', files: { total: 1, rows: [{ change: 'changed', path: 'd.txt' }] } }])
  assert.equal((await get('/api/review-evidence/compare?work=ship-1&from=1&to=3')).status, 404)
  assert.equal((await get('/api/review-evidence/compare?work=ship-1&from=1&to=x')).status, 400)
})

test('a head Git no longer has is not verified, and its files are unknown instead of none', t => {
  const w = setup(t)
  w.propose(w.B)
  const { path } = w.core
  w.core.checkout(w.core.base)
  for (const ref of w.git(path, 'for-each-ref', '--format=%(refname)', 'refs/heads').split('\n').filter(Boolean)) w.git(path, 'update-ref', '-d', ref)
  w.git(path, 'reflog', 'expire', '--expire=now', '--expire-unreachable=now', '--all')
  w.git(path, 'gc', '--prune=now', '-q')
  const item = only(w), core = item.version.repositories.find(r => r.name === 'corelib')
  assert.deepEqual(core.head, { commit: w.B.corelib, verified: false })
  assert.equal(core.files, null)
  assert.ok(names(item).includes('Proof of the commits'))
})

test('commits built on the version and not handed in are named', t => {
  const w = setup(t)
  w.propose(w.A)
  const core = only(w).version.repositories.find(r => r.name === 'corelib')
  assert.deepEqual([core.newer.commit, core.newer.commits], [w.B.corelib, 1])
})

test('L17: a refused landing and its repeat are two attempts at the same version', async t => {
  const w = setup(t), first = w.propose(w.B), hook = join(w.core.remote, 'hooks', 'pre-receive')
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  await land(w, first, 'corelib')
  assert.equal(only(w).landed, false)
  assert.equal(only(w).version.landing.repositories.find(r => r.name === 'corelib').commit, null)
  rmSync(hook)
  w.propose(w.B)
  const item = only(w)
  assert.deepEqual([item.versions.length, item.version.attempts.map(a => a.state)], [1, ['not_landed', 'not_started']])
})

test('L17: a confirmed push to main is a landing with its commit', async t => {
  const w = setup(t), origin = w.propose(w.B)
  for (const name of ['client', 'corelib']) {
    await land(w, origin, name)
  }
  const item = only(w)
  assert.equal(item.version.landing.state, 'landed')
  assert.deepEqual(item.version.landing.repositories.map(r => [r.name, r.branch, r.commit]), [['client', 'main', w.B.client], ['corelib', 'main', w.B.corelib]])
  assert.equal(item.landed, true)
  const { body: scope } = await (await serve(t, w))('/api/qa-scope?featureCode=RD-4')
  assert.equal(scope.compared.find(r => r.repository === 'client').to, w.B.client, 'A10-G1: the test scope of landed work')
  assert.deepEqual(item.missing, [])
  // A landing proves no test: a required one without a passing run stays named, the conditions for landing do not.
  writeFileSync(join(w.root, '.compose/compose.json'), JSON.stringify({ project: { name: 'app', lanes: [], modules: [] },
    projects: { roots: ['.', 'other'] }, guard: { testCommand: ['npm', 'test'] } }))
  assert.deepEqual(only(w).missing.map(m => [m.code, m.name]), [['test_missing', 'Project tests']])
})

// COMP-V2-ACCEPTANCE-FIXES-1 F-3: the project of this work may have left the roadmap, or not have the item there.
for (const [when, projects, own] of [['is not in the roadmap', ['engine']], ['does not have the item', ['app', 'engine'], 'RD-5'], ['is in a roadmap that cannot be read', ['app', 'engine']]]) {
  test(`the project of the work ${when}: its tests are not known, never those of the other project`, t => {
    const w = setup(t)
    w.propose(w.A)
    const put = (file, value) => { mkdirSync(join(w.root, file, '..'), { recursive: true }); writeFileSync(join(w.root, file), JSON.stringify(value)) }
    const record = { code: 'RD-4', description: 'engine', status: 'PLANNED', level: 'feature', links: [], completions: [{ completion_id: 'RD-4:' + w.A.client,
      feature_code: 'RD-4', commit_sha: w.A.client, tests_pass: true, recorded_at: '2026-12-24T01:00:00Z', files_changed: [], notes: '' }] }
    put('.compose/roadmap-portfolio.json', { version: 1, products: [{ id: 'all', root: 'all',
      projects: projects.map(id => ({ id, resources: [{ kind: 'folder', path: id }] })) }] })
    for (const id of projects) mkdirSync(join(w.root, 'all', id), { recursive: true })
    put('all/docs/features/engine/RD-4/feature.json', record)
    if (own) put(`all/docs/features/app/${own}/feature.json`, { ...record, code: own, completions: [] })
    put('docs/features/RD-4/feature.json', record) // the folder of that name says nothing about which project it is
    w.system()
    assert.deepEqual(readReviews(w.root).items[0].version.tests, [])
    assert.deepEqual(readReviews(w.root, { featureCode: 'RD-4' }).items.map(i => i.work), ['ship-1'], 'the work itself stays in the list')
  })
}

// COMP-V2-ACCEPTANCE-FIXES-1 C8: the journal is about one project. Another project's item of the same short name is not its work.
test('a short name in two projects: no evidence of the other project, and the name alone is refused', async t => {
  const w = setup(t)
  w.propose(w.A)
  const put = (file, value) => { mkdirSync(join(w.root, file, '..'), { recursive: true }); writeFileSync(join(w.root, file), JSON.stringify(value)) }
  const completion = commit => ({ completion_id: 'RD-4:' + commit, feature_code: 'RD-4', commit_sha: commit, tests_pass: true, recorded_at: '2026-12-24T01:00:00Z', files_changed: [], notes: '' })
  put('.compose/roadmap-portfolio.json', { version: 1, products: [{ id: 'all', root: 'all', projects: [
    { id: 'app', resources: [{ kind: 'folder', path: 'one' }] }, { id: 'engine', resources: [{ kind: 'folder', path: 'two' }] }] }] })
  for (const folder of ['one', 'two']) mkdirSync(join(w.root, 'all', folder), { recursive: true })
  for (const project of ['app', 'engine']) put(`all/docs/features/${project}/RD-4/feature.json`, { code: 'RD-4', description: project, status: 'PLANNED',
    level: 'feature', links: [], ...(project === 'engine' && { completions: [completion(w.A.client)] }) })
  w.system()
  assert.deepEqual(readReviews(w.root).items[0].version.tests, [], 'the test result belongs to the other project')
  assert.deepEqual(readReviews(w.root, { featureCode: 'app:RD-4' }).items.map(i => i.work), ['ship-1'])
  assert.deepEqual(readReviews(w.root, { featureCode: 'engine:RD-4' }).items, [])
  const get = await serve(t, w), { status, body } = await get('/api/review-evidence?featureCode=RD-4')
  assert.equal(status, 409)
  assert.deepEqual(body.projects, ['app', 'engine'])
  assert.match(body.error, /more than one project: app, engine/)
})
