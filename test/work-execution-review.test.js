// COMP-WORK-CONTROL-1 Phase 1 slice 1.3: review binding and explicit approvals.
// Disposable workspace, two real local Git repositories with bare remotes and the real
// host policy file. Never reads a user's data or a live service.
import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewWorkspace } from './helpers/work-review-fixture.js'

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
