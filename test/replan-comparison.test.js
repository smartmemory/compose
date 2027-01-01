// Exercise the shared portable topology through the actual checked projection,
// wave scheduler and server comparison. Every revision is local to one case.

// === 1. Imports ===
import test from 'node:test'
import assert from 'node:assert/strict'
import { needs, code } from '../docs/features/COMP-V21-GRAPH/order-fixture.mjs'
import { checkedPlan, reviewBinding } from '../lib/roadmap-reader/plan-contract.js'
import { identityKey } from '../lib/roadmap-reader/plan-projection.js'
import { compareReplan, replanEvidence } from '../lib/replan-comparison.js'
import { fingerprint } from '../lib/work-contracts.js'
import { catalog } from '../src/components/roadmap/reader/model.js'
import { compareWaves, waveScenario, waveReference } from '../src/components/roadmap/reader/waveScenario.js'

// === 2. Reviewed inputs ===
const owner = { workspace: 'test-selection', project: 'test-selection' }
const work = n => ({ ...owner, work: code(n) })
const ref = locator => ({ locator, sha256: fingerprint({ locator }) })
const planId = 'test-selection/launch'
const at = '2027-01-01T00:00:00Z'
const reviewed = result => result.items.filter(row => row.decision === 'review').map(row => row.work.work)
const find = (rows, n) => rows.find(row => identityKey(row.work) === identityKey(work(n)))

// Drive the regular graph and scheduler using the exact topology from the G1 offline acceptance.
function reading({ hold, machine = 2, reverse, change, suggestion } = {}) {
  const rows = needs.map((parents, n) => ({
    id: code(n), status: n ? 'PLANNED' : 'COMPLETE', depends_on: parents.map(code), source: 'Feature record',
    planningFactors: { version: 1, remainingMinutes: 5, ...(n === hold && { release: 'hold' }) },
  }))
  if (change) change(rows)
  if (reverse) rows.reverse()
  const revision = fingerprint(rows)
  const family = { revision, workspaces: [{ id: owner.workspace, rows, links: [], sourceRevision: revision }] }
  const graph = suggestion ? checkedPlan(family, { revision, suggestions: [suggestion],
    decisions: new Map([[suggestion.decision, reviewBinding(checkedPlan(family), suggestion)]]) }) : checkedPlan(family)
  const data = { ...owner, features: rows, sourceRevision: revision }
  const ctx = { data, index: catalog(rows), observations: { rows: [] }, route: { selection: 'target', target: code(22) } }
  const result = waveScenario(ctx, { graph, family, workers: 2, machine })
  const items = result.members.map(({ label, state, wave }) => ({
    work: { ...owner, work: label }, state, wave, decision: ref('decision/' + label),
    ...(state === 'held' && { protections: ['release-hold'], stops: [ref('stop/' + label)] }),
    ...(state === 'complete' && { evidence: [ref('accepted/' + label)] }),
  }))
  const source = { graph, items, owners: [{ ...owner, complete: true }], forecast: { at, workers: 2, machine } }
  return { source, result, saved: waveReference(result, ctx) }
}

// Bind a host reading to a real prefix digest, including the empty prefix on an initial preview.
function input(before, after, target = work(22)) {
  const records = before ? [{ target: before.target ?? target, revision: before.graph.revision }] : []
  const scope = { owner, target, planId, baseVersion: records.length, baseDigest: fingerprint({ planId, records }),
    sourceRevision: after.graph.revision }
  return { scope, before, after }
}

// === 3. Selection and decision boundaries ===
test('a hold keeps the 22 open members, 34 live links and completed proof, including the saved wave reading', () => {
  const a = reading(), b = reading({ hold: 3, reverse: true })
  const comparison = input(a.source, b.source)
  const original = structuredClone(comparison)
  const preview = compareReplan(comparison)
  const expected = [3, 7, 19, 20, 22].map(code)
  assert.equal(preview.items.length, 23)
  assert.equal(preview.items.filter(row => row.after.state !== 'complete').length, 22)
  assert.equal(preview.items.filter(row => row.membership !== 'retained').length, 0)
  assert.deepEqual(reviewed(preview), expected)
  assert.deepEqual(find(preview.items, 3).protections, ['release-hold'])
  assert.equal(find(preview.items, 18).after.state, 'placed')
  assert.deepEqual(find(preview.items, 0).protections, ['completed-evidence'])
  assert.ok(find(preview.items, 0).evidence.some(item => item.locator === 'accepted/DEMO-100'))
  assert.equal(find(preview.items, 7).after.state, 'blocked')
  for (const reading of [a, b]) assert.equal(reading.result.path.edges.length, 34)
  const diff = compareWaves(a.saved, b.result)
  assert.deepEqual(diff.removed, [])
  assert.deepEqual(diff.lost, [])
  assert.deepEqual(diff.retained.filter(item => item.after.state !== 'complete').map(item => item.id).sort(), expected)
  assert.deepEqual(comparison, original)
})

test('one lost machine changes the forecast and placement, not plan decisions or dependency links', () => {
  const a = reading(), b = reading({ machine: 1 })
  const preview = compareReplan(input(a.source, b.source))
  assert.ok(preview.items.some(row => row.after.wave !== row.before.wave))
  assert.ok(preview.items.every(row => row.decision === 'keep'))
  const same = compareReplan(input(a.source, a.source))
  assert.notEqual(preview.forecast.sha256, same.forecast.sha256)
  assert.equal(preview.graph.sha256, same.graph.sha256)
  const diff = compareWaves(a.saved, b.result)
  assert.deepEqual(diff.assumptions, [{ key: 'machine', before: 2, after: 1 }])
  assert.deepEqual([...diff.removed, ...diff.gained, ...diff.lost], [])
})

test('only hard edges and changed obligations or proof propagate, across the prior and proposed consumers', () => {
  const a = reading().source
  const changed = reading({ change: rows => { rows[19].depends_on = [code(11)] } }).source
  assert.deepEqual(reviewed(compareReplan(input(a, changed))), [19, 22].map(code))
  const edited = structuredClone(changed)
  find(edited.items, 3).outputs = [{ version: 2 }]
  assert.deepEqual(reviewed(compareReplan(input(a, edited))), [3, 7, 19, 20, 22].map(code))
  for (const field of ['obligations', 'inputs', 'outputs', 'evidence', 'stops']) {
    const after = structuredClone(a)
    find(after.items, 3)[field] = [ref('changed/' + field)]
    assert.deepEqual(reviewed(compareReplan(input(a, after))), [3, 7, 19, 20, 22].map(code))
  }
  const suggestion = { consumer: work(3), prerequisite: work(2), origin: 'inferred', confidence: 0.8,
    evidence: 'review.md', reason: 'Check the dependency.', decision: 'review', disposition: 'rejected', strength: 'hard' }
  const ignored = reading({ suggestion }).source
  const soft = reading({ suggestion: { ...suggestion, disposition: 'accepted', strength: 'soft' } }).source
  const hard = reading({ suggestion: { ...suggestion, disposition: 'accepted' } }).source
  for (const next of [ignored, soft, reading({ reverse: true }).source])
    assert.deepEqual(reviewed(compareReplan(input(a, next))), [])
  assert.deepEqual(reviewed(compareReplan(input(a, hard))), [3, 7, 19, 20, 22].map(code))
})

test('a human stop and a release hold need independent actions, even after rescheduling', () => {
  const before = reading({ hold: 3 }).source
  find(before.items, 3).protections.push('human-stop')
  const after = reading().source
  const compare = () => compareReplan(input(before, after))
  const held = compare()
  assert.deepEqual(find(held.items, 3).protections, ['human-stop', 'release-hold'])
  assert.equal(find(held.items, 3).after.state, 'held')
  assert.equal(find(held.items, 22).after.state, 'blocked')
  assert.equal(find(held.items, 18).decision, 'keep')
  const releases = find(after.items, 3).releases = [{ protection: 'release-hold', evidence: ref('release') }]
  assert.deepEqual(find(compare().items, 3).protections, ['human-stop'])
  releases.push({ protection: 'human-stop', evidence: ref('human') })
  const clear = find(compare().items, 3)
  assert.equal(clear.after.state, 'placed')
  assert.deepEqual(clear.protections, [])
  assert.equal(clear.decision, 'review')
  assert.ok(clear.evidence.some(proof => proof.locator === 'human'))
  assert.ok(clear.evidence.some(proof => proof.locator === 'release'))
  assert.ok(clear.evidence.some(proof => proof.locator === 'decision/DEMO-103'))
  find(after.items, 18).releases = releases
  assert.throws(compare, /prior stop/)
})

test('completed output, current claims, pending results and decision evidence are independently bound', () => {
  const before = reading().source
  Object.assign(find(before.items, 3), { state: 'running', wave: null, claims: { job: 'first' },
    protections: ['pending-result'], evidence: [ref('attempt')] })
  const original = compareReplan(input(before, before))
  const running = find(original.items, 3)
  assert.deepEqual(running.protections, ['live-claim', 'pending-result'])
  assert.ok(original.items.every(row => row.decision === 'keep'))
  for (const edit of [
    row => { row.claims.job = 'second' },
    row => { row.evidence = [] },
    row => { delete row.decision },
  ]) {
    const after = structuredClone(before)
    edit(find(after.items, 3))
    const preview = compareReplan(input(before, after))
    assert.notEqual(preview.digest, original.digest)
    assert.deepEqual(reviewed(preview), [3, 7, 19, 20, 22].map(code))
  }
  const after = structuredClone(before)
  find(after.items, 0).evidence = []
  const result = compareReplan(input(before, after))
  assert.equal(find(result.items, 1).decision, 'review')
  assert.equal(find(result.items, 3).decision, 'keep')
  assert.ok(find(result.items, 0).evidence.some(proof => proof.locator === 'accepted/DEMO-100'))
})

test('a stale placement alone cannot reschedule a running job or a completed input', () => {
  const before = reading().source
  Object.assign(find(before.items, 3), { state: 'running', wave: null, claims: { job: 'first' } })
  const next = reading().source
  Object.assign(find(next.items, 0), { state: 'placed', wave: 1, evidence: [] })
  const preview = compareReplan(input(before, next))
  assert.deepEqual(find(preview.items, 3).after, { state: 'running', wave: null })
  assert.deepEqual(find(preview.items, 0).after, { state: 'complete', wave: null })
  assert.equal(find(preview.items, 3).decision, 'review')
  assert.equal(find(preview.items, 0).decision, 'review')
})

// === 4. Owner identity and unavailable evidence ===
// An offline child with a reused code must never bind to the same-named local row.
function linked(offline) {
  const child = { workspace: 'test-desk', project: 'test-desk' }
  const remote = { ...child, work: code(3) }
  const revision = offline ? 'disconnected' : 'connected'
  const rows = [[22, [code(3), 'test-desk:' + code(3)]], [3, []]].map(([n, depends_on]) =>
    ({ id: code(n), depends_on, status: 'PLANNED', source: 'test' }))
  const desk = { id: child.workspace, sourceRevision: revision, links: [],
    rows: [{ id: code(3), depends_on: [], status: 'PLANNED', source: 'test' }] }
  const family = { revision, workspaces: [{ id: owner.workspace, sourceRevision: revision, rows,
    links: [{ workspace: child.workspace, id: code(3), code: 'test-desk:' + code(3) }] },
  offline ? { id: child.workspace, unavailable: true } : desk] }
  const graph = checkedPlan(family)
  const data = { ...owner, sourceRevision: revision, features: rows }
  const ctx = { data, index: catalog(rows), observations: { rows: [] }, route: { selection: 'target', target: code(22) } }
  const view = waveScenario(ctx, { graph, family, workers: 2 })
  const items = [work(3), work(22), ...(offline ? [] : [remote])].map(id =>
    ({ work: id, state: 'placed', wave: id.work === code(22) ? 2 : 1, decision: ref('decision/' + identityKey(id)) }))
  return { view, source: { graph, items, forecast: { at },
    owners: [{ ...owner, complete: true }, { ...child, complete: !offline }] } }
}

test('a missing owner with a reused code is unconfirmed, and only its consumers wait for verification', () => {
  const a = linked(false), b = linked(true)
  const preview = compareReplan(input(a.source, b.source))
  assert.equal(preview.items.length, 3)
  const remote = preview.items.find(row => row.work.workspace === 'test-desk')
  assert.equal(remote.membership, 'unconfirmed')
  assert.equal(remote.decision, 'review')
  assert.equal(find(preview.items, 3).decision, 'keep')
  assert.equal(find(preview.items, 22).after.state, 'blocked')
  assert.equal(find(preview.items, 22).decision, 'review')
  const diff = compareWaves(a.view, b.view)
  assert.deepEqual(diff.unconfirmed, ['test-desk / DEMO-103'])
  assert.deepEqual([...diff.removed, ...diff.lost], [])
})

test('an unreadable target cannot confirm removal of any of its former prerequisites', () => {
  const before = reading().source
  const after = { ...before, items: [], graph: checkedPlan({ revision: 'missing', workspaces: [] }) }
  const preview = compareReplan(input(before, after))
  assert.equal(preview.items.length, 23)
  assert.ok(preview.items.every(row => row.membership === 'unconfirmed' && row.decision === 'review'))
})

test('a changed target can remove an independent branch only when the owner confirms absence', () => {
  const before = reading().source
  before.target = work(22)
  const after = structuredClone(before)
  after.target = work(18)
  const compare = () => compareReplan(input(before, after, work(18)))
  assert.equal(find(compare().items, 3).membership, 'removed')
  after.owners = []
  const partial = compare()
  assert.equal(find(partial.items, 3).membership, 'unconfirmed')
  assert.equal(partial.items.filter(item => item.membership === 'removed').length, 0)
})

// === 5. Canonical pins and validation ===
test('input ordering does not change a digest, while ordered examples, source revisions and filing proof do', () => {
  const source = reading().source
  const comparison = input(structuredClone(source), structuredClone(source))
  comparison.filings = [ref('old'), ref('new')]
  const row = find(comparison.after.items, 3)
  row.evidence = [ref('one'), ref('two')]
  row.inputs = ['first', 'second']
  const { digest, ...payload } = compareReplan(comparison)
  assert.equal(digest, fingerprint(payload))
  const evidence = replanEvidence(comparison)
  for (const [name, value] of Object.entries(evidence)) {
    assert.deepEqual(payload[name], { locator: 'replan/' + name + '/' + fingerprint(value), sha256: fingerprint(value) })
  }
  comparison.after.graph.edges.reverse()
  comparison.after.graph.records.reverse()
  comparison.after.items.reverse()
  comparison.filings.reverse()
  row.evidence.reverse()
  assert.equal(compareReplan(comparison).digest, digest)
  row.inputs.reverse()
  assert.notEqual(compareReplan(comparison).digest, digest)
  row.inputs.reverse()
  comparison.before.graph.revision = 'earlier'
  assert.notEqual(compareReplan(comparison).digest, digest)
  comparison.before.graph.revision = source.graph.revision
  comparison.filings.pop()
  assert.notEqual(compareReplan(comparison).digest, digest)
})

test('empty history is explicit and malformed, stale or ambiguous comparisons fail closed', () => {
  const source = reading().source
  const initial = input(null, source)
  const preview = compareReplan(initial)
  assert.ok(preview.items.every(row => row.membership === 'added' && row.decision === 'none'))
  assert.equal(replanEvidence(initial).graph.before, null)
  for (const corrupt of [
    value => { value.scope.sourceRevision = 'stale' },
    value => { value.scope.baseVersion = 1 },
    value => { value.scope.baseDigest = 'a'.repeat(64) },
    value => { value.after.target = work(18) },
    value => { value.after.forecast.at = 'yesterday' },
    value => { value.after.items[1].wave = null },
    value => { value.after.owners.push(value.after.owners[0]) },
    value => { value.after.graph.records.push(value.after.graph.records[0]) },
    value => { value.after.items.push(value.after.items[0]) },
    value => { value.after.items[0].inputs = new Map() },
    value => { value.after.items[0].inputs = Number.NaN },
    value => { value.after.items[0].approval = true },
  ]) {
    const value = structuredClone(initial)
    corrupt(value)
    assert.throws(() => compareReplan(value))
  }
})
