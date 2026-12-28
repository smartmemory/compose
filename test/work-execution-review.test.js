// COMP-WORK-CONTROL-1 Phase 1 slice 1.3: review binding and explicit approvals.
// Disposable workspace, two real local Git repositories with bare remotes and the real
// host policy file. Never reads a user's data or a live service.
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { replayState } from '../lib/work-execution-records.js'
import { fingerprint } from '../lib/work-contracts.js'
import { workService } from '../lib/work-service.js'
import { exportHistory } from '../lib/roadmap-history-export.js'
import { backup, restore } from '../lib/roadmap-backup.js'
import { author, refusal } from './helpers/work-execution-fixture.js'
import { listed, reviewWorkspace } from './helpers/work-review-fixture.js'

/** Worker wrote every commit of the usual proposal. */
function covered(t) {
  const w = reviewWorkspace(t)
  w.build('worker', { client: [w.A.client], corelib: [w.A.corelib, w.B.corelib] })
  return w
}
const finding = (id, severity) => ({ id, severity })

// ---------------------------------------------------------------- 1. first failing test
test('a changed repository holds until the original reviewer, a lead who wrote none of it, accepts that exact difference', t => {
  const w = reviewWorkspace(t)
  // The reviewer saw client A and core A. The proposal is client A and core B.
  const first = w.propose(w.B)
  const reviewed = w.review(first, w.A)
  const accept = w.change(w.A, w.B, reviewed)

  // Negatives first: nobody vouches for the commits, then an author of just one of them tries.
  assert.throws(() => w.decide('reviewer', first, accept), /Authorship is unknown/)
  assert.deepEqual(w.holds(first), ['authorship_unknown', 'review_missing'])
  w.build('worker', { client: [w.A.client], corelib: [w.A.corelib, w.B.corelib] })
  w.build('reviewer', { corelib: [w.B.corelib] })
  assert.throws(() => w.decide('reviewer', first, accept), /Only a non-author lead/)
  w.config.app.execution.builds.pop()
  assert.deepEqual(w.holds(first), ['review_missing'])

  const accepted = w.decide('reviewer', first, accept)
  const facts = w.facts(first)
  assert.deepEqual(facts.holds, [])
  assert.deepEqual([facts.reviews[0].basis, facts.reviews[0].acceptance], ['accepted_change', accepted.receipt.event])

  // Core moves on to C. Neither the review nor the acceptance of B carries over.
  const C = { ...w.B, corelib: w.core.commit('d.txt', 'core C\n') }
  w.build('worker', { corelib: [C.corelib] })
  const next = w.propose(C)
  assert.deepEqual(w.holds(next), ['review_missing'])
  assert.throws(() => w.decide('reviewer', next, w.change(w.A, C, reviewed)), /names no review of this attempt/)
  const again = w.review(next, w.A)
  assert.deepEqual(w.holds(next), ['review_missing'])
  w.decide('reviewer', next, w.change(w.A, C, again))
  assert.deepEqual(w.holds(next), [])
})

// ---------------------------------------------------------------- 2. A3: who may accept
test('A3: another eligible lead succeeds, and both maps and the decision provenance read back', t => {
  const w = covered(t), origin = w.propose(w.B), reviewed = w.review(origin, w.A)
  const accepted = w.decide('second', origin, w.change(w.A, w.B, reviewed))
  assert.deepEqual(w.holds(origin), [])
  const { reviews: [review], acceptances: [decision] } = w.as('lead').status('ship-1').controls
  assert.deepEqual([review.event, review.verdict, review.reviewed, review.trees], [reviewed.receipt.event, 'pass', w.A, w.trees(w.A)])
  assert.deepEqual(review.reviewer, { participant: 'reviewer', job: 'job-reviewer', model: 'model-reviewer' })
  assert.deepEqual([decision.event, decision.by, decision.reason, decision.reviewed, decision.accepted, decision.trees, decision.at],
    [accepted.receipt.event, 'second', 'Checked the difference', w.A, w.B, w.trees(w.B), accepted.receipt.at])
  assert.deepEqual(w.facts(origin).contributors.corelib[w.B.corelib].map(a => a.actor), ['worker'])
})

test('A3: an executor, a borrowed identity, a reviewer without the lead role or a changed target cannot accept', t => {
  const w = reviewWorkspace(t)
  w.build('stranger', { client: [w.A.client], corelib: [w.A.corelib, w.B.corelib] })
  const origin = w.propose(w.B), reviewed = w.review(origin, w.A), accept = w.change(w.A, w.B, reviewed), before = w.journal()
  // The assigned executor holds the lead role and wrote no listed commit. It still cannot approve its own work.
  assert.throws(() => w.decide('worker', origin, accept), /Only a non-author lead/)
  assert.throws(() => w.decide('plain', origin, accept), /Execution role required: lead/)
  // The same OS account, signed in as someone else, cannot act as the reviewer by session or by name.
  assert.throws(() => w.decide('stranger', origin, accept, { session: 's-reviewer' }), /No execution authority|No authenticated execution session/)
  assert.throws(() => w.decide('worker', origin, accept, { session: 's-reviewer' }), /No authenticated execution session/)
  assert.throws(() => w.as('worker').previewExecution(w.command('reviewer', origin, accept)), /Wrong actor/)
  // A second name on an author's session is that author.
  w.build('alias', { corelib: [w.B.corelib] }, { session: 's-second' })
  assert.throws(() => w.decide('second', origin, accept), /Only a non-author lead/)
  assert.throws(() => w.decide('reviewer', origin, w.change(w.A, w.A, reviewed)), /exact targets/)
  assert.throws(() => w.decide('reviewer', origin, w.change(w.B, w.B, reviewed)), /other commits than its review/)
  assert.equal(w.journal(), before)
})

test('A3: a contributor registered after the first proof counts, before and after an acceptance', t => {
  const w = covered(t), origin = w.propose(w.B), reviewed = w.review(origin, w.A), accept = w.change(w.A, w.B, reviewed)
  const proof = author(w, 'J1', { commits: { corelib: [w.B.corelib] } })
  w.follow('observer', 'ship-1', origin, 'proof', { op: 'record_authorship', authored: { corelib: w.B.corelib }, author: proof })
  // Joined the host build list only after authorship was recorded, on an earlier commit of the change.
  w.build('reviewer', { corelib: [w.A.corelib] })
  assert.throws(() => w.decide('reviewer', origin, accept), /Only a non-author lead/)
  w.decide('second', origin, accept)
  assert.deepEqual(w.holds(origin), [])
  // The approver turns out to have contributed: the acceptance stops counting, the record stays.
  w.build('second', { corelib: [w.B.corelib] })
  assert.deepEqual(w.holds(origin), ['review_missing'])
  assert.equal(w.as('lead').status('ship-1').controls.acceptances.length, 1)
  // A build record of other work over the same commit is conflicting coverage.
  w.build('stranger', { corelib: [w.B.corelib] }, { work: 'ship-9' })
  assert.deepEqual(w.holds(origin), ['authorship_unknown', 'review_missing'])
})

test('A3: an author whose build record was later removed still counts', t => {
  const w = covered(t), origin = w.propose(w.B), reviewed = w.review(origin, w.A), accept = w.change(w.A, w.B, reviewed)
  const proof = author(w, 'J1', { actor: 'second', session: 'sess-second', commits: { corelib: [w.B.corelib] } })
  w.follow('observer', 'ship-1', origin, 'proof', { op: 'record_authorship', authored: { corelib: w.B.corelib }, author: proof })
  w.config.app.execution.builds.pop()
  assert.throws(() => w.decide('second', origin, accept), /Only a non-author lead/)
  // The acceptance itself records every author it saw, so an emptied list does not lose them.
  w.decide('reviewer', origin, accept)
  w.config.app.execution.builds.length = 0
  assert.deepEqual(w.holds(origin), [])
  assert.throws(() => w.decide('second', origin, accept), /Only a non-author lead/)
})

// ---------------------------------------------------------------- 3. A3b and A3c: replay
test('A3b, A3c: only a replay with identical recomputed trees everywhere keeps the review; a moved base holds', t => {
  const w = covered(t), { core } = w, reviewed = w.B
  // Core A lands on its own, so main moves. Core B is replayed on it and ends in the same tree.
  core.checkout(core.base)
  const base2 = core.commit('d.txt', 'core A\n', 'landed separately')
  const replayed = core.commit('d.txt', 'core B\n', 'replayed')
  // An unrelated file lands too. The same patch on that base ends in another tree.
  core.checkout(base2)
  const base3 = core.commit('z.txt', 'unrelated\n')
  const similar = core.commit('d.txt', 'core B\n', 'replayed')
  w.build('worker', { corelib: [base2, replayed, base3, similar] })
  assert.equal(core.tree(replayed), core.tree(w.B.corelib))
  const patch = sha => w.git(core.path, 'diff', sha + '^', sha, '--', 'd.txt')
  assert.equal(patch(similar), patch(w.B.corelib), 'the same patch')
  assert.notEqual(core.tree(similar), core.tree(w.B.corelib))
  t.diagnostic(JSON.stringify({ base: core.base, reviewed: w.B.corelib, base2, replayed, sharedTree: core.tree(replayed), base3, similar, similarTree: core.tree(similar) }))

  const at = (corelib, expectedBase) => w.propose({ ...reviewed, corelib }, { corelib: { expectedBase } })
  const old = at(w.B.corelib, core.base)
  w.review(old, reviewed)
  assert.deepEqual([w.holds(old), w.facts(old).reviews[0].basis], [[], 'exact'])
  core.land(base2)
  assert.deepEqual(w.holds(old), ['base_moved'])
  const replay = at(replayed, base2)
  w.review(replay, reviewed)
  assert.deepEqual([w.holds(replay), w.facts(replay).reviews[0].basis], [[], 'replay'])
  core.land(base3)
  assert.deepEqual(w.holds(replay), ['base_moved'])
  const changed = at(similar, base3), review = w.review(changed, reviewed)
  assert.deepEqual(w.holds(changed), ['review_missing'], 'client is identical and the core patch matches, and neither is enough')
  w.decide('reviewer', changed, w.change(reviewed, { ...reviewed, corelib: similar }, review))
  assert.deepEqual(w.holds(changed), [])
})

test('A3b, A3c: a swapped, aliased, missing or cut-off repository and an unproven target hold', t => {
  const w = covered(t), { repositories } = w.config.app.execution, { corelib } = repositories
  const origin = w.propose(w.B), review = w.review(origin, w.B)
  assert.deepEqual(w.holds(origin), [])
  // The same objects under another registered path are another registration.
  const clone = join(w.parent, 'clone')
  w.git(w.parent, 'clone', '-q', w.core.path, clone)
  repositories.corelib = { ...corelib, path: clone }
  assert.deepEqual(w.facts(origin).holds.map(h => [h.code, h.review ?? null]),
    [['review_unproven', review.receipt.event], ['review_missing', null]])
  repositories.corelib = corelib
  // A linked worktree or a shared remote is the same repository under a second name.
  const linked = join(w.parent, 'linked')
  w.git(w.core.path, 'worktree', 'add', '-q', '--detach', linked)
  for (const alias of [{ path: linked }, { path: clone, remote: corelib.remote }]) {
    repositories.other = alias
    assert.match(w.facts(origin).holds[0].reason, /is also registered as other/)
  }
  delete repositories.other
  delete repositories.client
  assert.deepEqual(w.facts(origin).holds.map(h => h.code), ['targets_unproven', 'review_unproven'])
  repositories.client = { path: w.client.path, remote: w.client.remote, destinations: ['refs/heads/other'] }
  assert.match(w.facts(origin).holds[0].reason, /Destination refs\/heads\/main is not registered/)
  repositories.client = { path: w.client.path, destinations: ['refs/heads/main'] }
  assert.match(w.facts(origin).holds[0].reason, /registered local remote/)
  repositories.client.remote = w.client.remote
  assert.deepEqual(w.holds(origin), [])
  // A worker who can write the repository cannot hide earlier commits, and their authors, behind a shallow cut.
  writeFileSync(join(w.core.path, '.git/shallow'), w.B.corelib + '\n')
  assert.ok(w.holds(origin).length > 0)
})

test('A3c: forged trees, partial maps, unknown commits and a swapped report are never a review', t => {
  const w = covered(t), origin = w.propose(w.B), forged = { ...w.trees(w.B), corelib: w.trees(w.A).corelib }
  const wrong = [
    [w.B, { trees: forged }, /tree is not the tree/],
    [{ corelib: w.B.corelib }, {}, /repositories differ/],
    [w.B, { trees: { corelib: w.trees(w.B).corelib } }, /repositories differ/],
    [{ ...w.B, corelib: 'f'.repeat(40) }, { trees: w.trees(w.B) }, /Commit not found/],
    [w.B, { report: { ...w.report(), sha256: 'e'.repeat(64) } }, /digest mismatch/],
  ]
  for (const [reviewed, change, reason] of wrong) {
    const record = w.review(origin, reviewed, change)
    assert.equal(record.receipt.outcome, 'rejected')
    assert.match(w.as('lead').status('ship-1').controls.reviews.at(-1).rejected, reason)
  }
  assert.deepEqual(new Set(w.holds(origin)), new Set(['review_rejected', 'review_missing']))
  // A forged tree or a commit that is not on its base in the proposal itself.
  for (const change of [{ tree: w.trees(w.A).corelib }, { expectedBase: w.B.corelib }])
    assert.equal(w.holds(w.propose(w.B, { corelib: change }))[0], 'targets_unproven')
})

// ---------------------------------------------------------------- 4. A5: reports
test('A5: prose, trailing space and file times never decide; replaced bytes hold until they verify again', t => {
  const w = covered(t), texts = ['Looks right.\nREADY\n', 'I would not merge this.  \n\n\n']
  const policyFacts = texts.map(text => {
    const origin = w.propose(w.B)
    w.review(origin, w.B, { report: w.report(text) })
    const { reviews, holds, contributors, trees } = w.facts(origin)
    return { holds, contributors, trees, reviews: reviews.map(({ event, report, ...rest }) => rest) }
  })
  assert.deepEqual(policyFacts[0], policyFacts[1])

  const origin = w.propose(w.B), report = w.report('All good. READY\n'), file = join(w.root, report.locator)
  const { receipt } = w.review(origin, w.B, { report, verdict: 'changes_requested' })
  assert.deepEqual(w.holds(origin), ['changes_requested'], 'a READY line has no authority')
  const { digest } = w.facts(origin)
  utimesSync(file, new Date(0), new Date(0))
  assert.equal(w.facts(origin).digest, digest)
  copyFileSync(file, file + '.kept')
  writeFileSync(file, 'All good. READY \n')
  utimesSync(file, new Date(0), new Date(0))
  assert.deepEqual(w.facts(origin).holds[0], { code: 'review_unproven', reason: 'Review report changed', review: receipt.event })
  copyFileSync(file + '.kept', file)
  assert.equal(w.facts(origin).digest, digest)
  writeFileSync(join(w.dir, 'evidence', report.sha256), 'edited')
  assert.equal(w.holds(origin)[0], 'review_unproven')
})

// ---------------------------------------------------------------- 5. findings
test('A5: a contradictory review is kept as rejected, holds its attempt and leaves other reviews alone', t => {
  const w = covered(t), origin = w.propose(w.B), good = w.review(origin, w.B, { actor: 'plain' }), kept = w.facts(origin).reviews
  const two = listed(finding('F1', 'HIGH'), finding('F2', 'LOW'))
  const cases = [
    [{ verdict: 'findings', findings: { ...two, HIGH: 0 } }, /counts do not match/],
    [{ verdict: 'findings', findings: listed(finding('F1', 'HIGH'), finding('F1', 'LOW')) }, /not unique/],
    [{ verdict: 'pass', findings: two }, /pass cannot carry/],
    [{ verdict: 'findings' }, /needs findings/],
  ]
  for (const [change, reason] of cases) {
    const version = w.version('ship-1'), record = w.review(origin, w.B, change)
    // The version moves, so a decision made before it is no longer current and cannot be used.
    assert.deepEqual([record.receipt.outcome, record.receipt.version], ['rejected', version + 1])
    const facts = w.facts(origin)
    assert.match(facts.holds.at(-1).reason, reason)
    assert.deepEqual(facts.reviews, kept)
    assert.throws(() => w.decide('second', origin, w.findings(w.B, ['F1'], record)), /names no review/)
  }
  assert.ok(good.receipt.event)
  // Someone else's valid review does not lift it. The same reviewer's valid one does.
  w.review(origin, w.B, { actor: 'plain' })
  assert.ok(w.holds(origin).includes('review_rejected'))
  const body = w.command('reviewer', origin, w.reviewAction(w.B)), valid = w.as('reviewer').submitExecution(body)
  assert.deepEqual(w.holds(origin), [])
  assert.deepEqual(w.as('reviewer').submitExecution(body), valid, 'an exact retry returns the stored record')
  // No reviewer role, or someone else's session or model, records nothing at all.
  const before = w.journal()
  assert.throws(() => w.review(origin, w.B, { actor: 'second' }), /Execution role required: review/)
  for (const change of [{ actor: 'plain' }, { session: 's-plain' }, { model: 'better-model' }]) {
    const action = w.reviewAction(w.B)
    assert.throws(() => w.as('reviewer').submitExecution(w.command('reviewer', origin, { ...action, reviewer: { ...action.reviewer, ...change } })), /authenticated session/)
  }
  assert.equal(w.journal(), before)
})

test('an accepted finding and a changed tree need two separate decisions, and neither clears a stop or a refusal', t => {
  const w = covered(t), origin = w.propose(w.B)
  const reviewed = w.review(origin, w.A, { verdict: 'findings', findings: listed(finding('F1', 'MEDIUM'), finding('F2', 'LOW')) })
  const refused = w.follow('observer', 'ship-1', origin, 'refused', refusal(w, origin))
  const stop = w.stop('lead', { work: w.subject('ship-1') }, 'stop-1')
  assert.deepEqual(w.holds(origin), ['findings_open', 'review_missing'])
  w.decide('reviewer', origin, w.change(w.A, w.B, reviewed))
  assert.deepEqual(w.holds(origin), ['findings_open'])
  assert.throws(() => w.decide('reviewer', origin, w.findings(w.A, ['F1'], reviewed)), /exact targets/)
  assert.throws(() => w.decide('worker', origin, w.findings(w.B, ['F1'], reviewed)), /Only a non-author lead/)
  w.decide('second', origin, w.findings(w.B, ['F1'], reviewed))
  const facts = w.facts(origin)
  assert.deepEqual([facts.holds, facts.reviews[0].open.map(f => f.id), facts.reviews[0].verdict], [[], ['F2'], 'findings'])
  assert.throws(() => w.decide('second', origin, w.findings(w.B, ['F1'], reviewed)), /F1 is not open/)
  const { controls } = w.as('lead').status('ship-1')
  assert.deepEqual([controls.stops.map(s => s.event), controls.refusals.map(r => [r.event, r.cleared]), controls.outcomes],
    [[stop.receipt.event], [[refused.receipt.event, null]], []])
  // The finding decision alone never covers changed code.
  const other = w.propose(w.B), again = w.review(other, w.A, { verdict: 'findings', findings: listed(finding('F1', 'MEDIUM')) })
  w.decide('second', other, w.findings(w.B, ['F1'], again))
  assert.deepEqual(w.holds(other), ['review_missing'])
})

test('findings are scoped to their review event, and nothing above the host ceiling is accepted', t => {
  const w = covered(t), origin = w.propose(w.B), { execution } = w.config.app
  const high = w.review(origin, w.B, { verdict: 'findings', findings: listed(finding('F1', 'HIGH'), finding('F3', 'MEDIUM')) })
  const medium = w.review(origin, w.B, { actor: 'plain', verdict: 'findings', findings: listed(finding('F1', 'MEDIUM')) })
  assert.throws(() => w.decide('second', origin, w.findings(w.B, ['F1'], high)), /may not accept a HIGH/)
  assert.throws(() => w.decide('second', origin, w.findings(w.B, ['F3'], medium)), /F3 is not open/)
  assert.throws(() => w.decide('second', origin, w.findings(w.B, ['F3', 'F9'], high)), /F9 is not open/)
  execution.reviewPolicy.leadAcceptsUpTo = 'LOW'
  assert.throws(() => w.decide('second', origin, w.findings(w.B, ['F1'], medium)), /may not accept a MEDIUM/)
  execution.reviewPolicy.leadAcceptsUpTo = 'MEDIUM'
  w.decide('second', origin, w.findings(w.B, ['F1'], medium))
  assert.deepEqual(w.facts(origin).holds, [{ code: 'findings_open', reason: 'Unresolved findings', review: high.receipt.event }])
  // A lowered ceiling reopens what was accepted. Contradictory or missing settings hold.
  execution.reviewPolicy.leadAcceptsUpTo = 'LOW'
  assert.equal(w.facts(origin).holds.length, 2)
  for (const policy of [undefined, { ...execution.reviewPolicy, blockingSeverities: ['LOW'] }, { timing: 'none' }]) {
    execution.reviewPolicy = policy
    assert.ok(w.holds(origin).includes('policy_unavailable'))
    assert.throws(() => w.decide('second', origin, w.findings(w.B, ['F3'], high)), /[Rr]eview ?[Pp]olicy/)
  }
})

test('a different lead can resolve a reopened finding and both decisions survive restart', async t => {
  const w = covered(t), origin = w.propose(w.B)
  const review = w.review(origin, w.B, { actor: 'plain', verdict: 'findings', findings: listed(finding('M1', 'MEDIUM')) })
  const decision = w.findings(w.B, ['M1'], review)
  const first = w.decide('second', origin, decision)
  assert.deepEqual(w.holds(origin), [])
  w.build('second', { client: [w.B.client] })
  const reopened = w.facts(origin)
  assert.deepEqual(reopened.holds.map(h => h.code), ['findings_open'])
  assert.deepEqual(reopened.reviews[0].open.map(f => f.id), ['M1'])
  assert.throws(() => w.decide('second', origin, decision), /Only a non-author lead/)
  const replacement = w.decide('reviewer', origin, decision)
  assert.deepEqual(w.holds(origin), [])
  assert.throws(() => w.decide('lead', origin, decision), /M1 is not open/)
  w.as('reviewer')
  const restarted = await w.child('status', { session: 's-reviewer', work: 'ship-1' })
  assert.deepEqual(restarted.ok.controls.acceptances.map(a => [a.event, a.by]),
    [[first.receipt.event, 'second'], [replacement.receipt.event, 'reviewer']])
  // The replacement preserves the earlier contributor evidence even after the host drops it.
  w.config.app.execution.builds.pop()
  assert.deepEqual(w.holds(origin), [])
  assert.throws(() => w.decide('lead', origin, decision), /M1 is not open/)
})

test('only a superseded review can stop holding on authors of a discarded revision', t => {
  const w = covered(t)
  w.core.checkout(w.core.base)
  const discarded = { ...w.B, corelib: w.core.commit('old.txt', 'discarded revision') }
  const origin = w.propose(w.B)
  const old = w.review(origin, discarded, { verdict: 'changes_requested' })
  w.review(origin, w.B, { actor: 'plain' })
  assert.deepEqual(w.holds(origin), ['authorship_unknown', 'changes_requested'])
  w.review(origin, w.B)
  const current = w.facts(origin)
  assert.equal(current.reviews[0].event, old.receipt.event)
  assert.equal(current.reviews[0].superseded, true)
  assert.equal(current.reviews.at(-1).basis, 'exact')
  assert.deepEqual(current.holds, [])
  w.config.app.execution.builds.length = 0
  assert.deepEqual(w.holds(origin), ['authorship_unknown'])
})

test('a request for changes blocks through an accepted difference until that reviewer reviews the current commits', t => {
  const w = covered(t), origin = w.propose(w.B), asked = w.review(origin, w.A, { verdict: 'changes_requested' })
  w.decide('reviewer', origin, w.change(w.A, w.B, asked))
  assert.deepEqual(w.holds(origin), ['changes_requested'])
  w.review(origin, w.B, { actor: 'plain' })
  assert.deepEqual(w.holds(origin), ['changes_requested'])
  w.review(origin, w.B)
  assert.deepEqual([w.holds(origin), w.facts(origin).reviews[0].superseded, w.facts(origin).reviews[0].verdict], [[], true, 'changes_requested'])
})

// ---------------------------------------------------------------- 6. bound intent
test('a decision needs its own current preview: any changed fact makes the digest stale, and the digest alone is no authority', t => {
  const w = covered(t), origin = w.propose(w.B), reviewed = w.review(origin, w.A), accept = w.change(w.A, w.B, reviewed)
  const { execution } = w.config.app
  const stale = (change, undo) => {
    const body = w.command('reviewer', origin, accept), { previewDigest } = w.as('reviewer').previewExecution(body)
    change()
    assert.throws(() => w.as('reviewer').submitExecution(body, { previewDigest }), /Stale preview/)
    undo?.()
  }
  assert.throws(() => w.as('reviewer').submitExecution(w.command('reviewer', origin, accept)), /needs its preview digest/)
  stale(() => w.build('stranger', { corelib: [w.B.corelib] }), () => execution.builds.pop())
  stale(() => { execution.reviewPolicy.leadAcceptsUpTo = 'LOW' }, () => { execution.reviewPolicy.leadAcceptsUpTo = 'MEDIUM' })
  stale(() => { w.config.app.policyRevision = '2' }, () => { w.config.app.policyRevision = '1' })
  // A workspace stop does not move this work's version. It still changes what was previewed.
  stale(() => w.stop('laner', { workspace: w.name, lane: 'fast' }, 'elsewhere') && w.stop('lead', { workspace: w.name }, 'everywhere'))
  // Another lead cannot use it, and another reason is another command.
  const body = w.command('reviewer', origin, accept), { previewDigest } = w.as('reviewer').previewExecution(body)
  assert.throws(() => w.as('second').submitExecution(body, { previewDigest }), /Wrong actor/)
  assert.throws(() => w.as('reviewer').submitExecution({ ...body, change: { ...body.change, action: { ...accept, reason: 'Other' } } }, { previewDigest }), /Stale preview/)
  const done = w.as('reviewer').submitExecution(body, { previewDigest })
  // An exact retry replays the stored receipt before any mutable input is read again.
  execution.builds.length = 0
  assert.deepEqual(w.as('reviewer').submitExecution(body, { previewDigest }), done)
  assert.throws(() => w.as('reviewer').previewExecution(body), /Stale work version/)
  assert.throws(() => w.as('reviewer').previewExecution(w.command('reviewer', origin, w.reviewAction(w.A))), /Only a lead decision/)
})

// ---------------------------------------------------------------- 7. history and scope
test('replay applies the same review rules as append, and rows never change', t => {
  const w = covered(t), origin = w.propose(w.B)
  const reviewed = w.review(origin, w.A, { verdict: 'findings', findings: listed(finding('F1', 'MEDIUM')) })
  w.review(origin, w.A, { verdict: 'findings' })
  w.decide('second', origin, w.change(w.A, w.B, reviewed))
  w.decide('second', origin, w.findings(w.B, ['F1'], reviewed))
  const rows = w.rows(), before = w.journal(), [review, rejected, change, findings] = rows.slice(-4)
  const replay = (target, mutate) => {
    const state = replayState(), row = structuredClone(target)
    mutate(row)
    row.receipt.operationDigest = fingerprint(row.command)
    for (const earlier of rows.slice(0, rows.indexOf(target))) state.admit(earlier)
    state.admit(row)
  }
  for (const row of [review, rejected, change, findings]) replay(row, () => {})
  const action = row => row.command.change.action
  const forged = [
    [review, r => { action(r).findings.MEDIUM = 0 }, /counts/],
    [review, r => { action(r).trees = w.trees(w.B) }, /verified contents/],
    [review, r => { r.detail.reviewer.participant = 'second' }, /verified reviewer/],
    [rejected, r => { r.receipt.outcome = 'applied' }, /do not belong together/],
    [change, r => { action(r).reviewEvent = rejected.receipt.event }, /names no review/],
    [change, r => { action(r).accepted = w.A }, /exact targets/],
    [change, r => { r.detail.contributors.corelib[w.B.corelib][0].actor = 'second' }, /author of the change/],
    [change, r => { r.detail.contributors = {} }, /author of the change/],
    [findings, r => { action(r).findings = ['F2'] }, /F2 is not open/],
    [findings, r => { r.detail.acceptedBy.participant = 'reviewer' }, /verified approver/],
  ]
  for (const [row, mutate, reason] of forged) assert.throws(() => replay(row, mutate), reason)
  w.facts(origin)
  assert.equal(w.journal(), before)
})

test('another project reads and decides nothing here, disabled writes keep reviews readable, and restart changes no fact', async t => {
  const w = covered(t), origin = w.propose(w.B), reviewed = w.review(origin, w.A), accept = w.change(w.A, w.B, reviewed)
  const { attempt } = origin.issuedAttempt, facts = w.facts(origin)
  const other = w.as('lead', { project: 'other', session: 'o-lead' })
  assert.throws(() => other.reviewFacts('ship-1', attempt), /Unknown attempt/)
  assert.deepEqual(other.status('ship-1').controls.reviews, [])
  assert.throws(() => other.previewExecution(w.command('lead', origin, accept)), /project scope/)
  w.config.app.execution.writes = false
  assert.throws(() => w.decide('reviewer', origin, accept), /writes are disabled/)
  w.as('reviewer')
  const restarted = await w.child('status', { session: 's-reviewer', work: 'ship-1' })
  assert.deepEqual(restarted.ok.controls.reviews.map(r => r.event), [reviewed.receipt.event])
  assert.deepEqual(w.facts(origin), facts)
  assert.ok(readFileSync(join(w.dir, 'evidence', restarted.ok.controls.reviews[0].report)))
})

test('review details stay private and unreachable from public entry points, and a backup carries the pinned report', t => {
  const w = covered(t), origin = w.propose(w.B), report = w.report('Private words of the reviewer\n')
  const reviewed = w.review(origin, w.A, { report }), accept = w.change(w.A, w.B, reviewed)
  w.review(origin, w.A, { verdict: 'findings' })
  w.review(origin, w.A)
  w.decide('second', origin, accept)
  const body = w.command('second', origin, accept), before = w.journal(), facts = w.facts(origin)
  assert.throws(() => w.as('second').execute(body), /not permitted on the assignment path/)
  assert.throws(() => workService(w.root, 'submit', { command: body }), /Execution is not enabled at this host/)
  assert.throws(() => workService(w.root, 'preview', { command: body }))
  assert.equal(w.journal(), before)

  const enrollment = { digest: 'd'.repeat(64), workspace: w.name }, log = { events: [] }, saved = join(w.parent, 'saved')
  exportHistory(w.root, enrollment)
  const exported = readFileSync(join(w.root, '.compose/history/work.json'), 'utf8')
  assert.equal(JSON.parse(exported).events.length, w.rows().length)
  for (const secret of [report.sha256, report.locator, w.B.corelib, w.trees(w.B).corelib, 's-reviewer', 'model-reviewer', 'Checked the difference', 'needs findings', w.core.path])
    assert.ok(!exported.includes(secret), secret + ' was exported')

  backup(w.root, enrollment, log, saved)
  rmSync(join(w.dir, 'events.jsonl'))
  rmSync(join(w.dir, 'evidence', report.sha256))
  restore(w.root, enrollment, log, saved)
  assert.equal(w.journal(), before)
  assert.deepEqual(w.facts(origin), facts)
})
