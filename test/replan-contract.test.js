// Service results and attempted starts are evidence. Only an owner command can enter approval.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkReplan, checkApproval, checkBinding, checkRevision, checkPreview } from '../lib/replan-contract.js'
import { commandKind } from '../lib/work-contracts.js'

const examples = JSON.parse(readFileSync(new URL('../docs/features/COMP-V21-REPLAN/example.json', import.meta.url)))
const [preview, approval, revision, binding] = examples

test('each boundary accepts only its own record without granting ordinary work authority', () => {
  for (const [i, check] of [checkPreview, checkApproval, checkRevision, checkBinding].entries()) {
    const value = examples[i]
    assert.equal(checkReplan(value), value)
    assert.equal(check(value), value)
    assert.throws(() => commandKind(value), /unknown operation/)
    for (const other of examples.filter(item => item !== value)) assert.throws(() => check(other))
  }
})

test('an approval cannot supply a reviewer, evidence, permission or a handoff', () => {
  for (const key of ['actor', 'by', 'start', 'receipt', 'evidence', 'merge', 'permission', 'claim']) {
    assert.throws(() => checkApproval({ ...approval, [key]: true }))
  }
  assert.throws(() => checkApproval({ ...approval, request: approval.request.toUpperCase() }))
  assert.throws(() => checkApproval({ ...approval, reason: ' ' }))
  assert.throws(() => checkApproval({ ...approval, scope: { ...approval.scope, proposalRevision: preview.digest } }))
  assert.throws(() => checkRevision({ ...revision, receipt: { ...revision.receipt, outcome: 'refused' } }))
})

test('malformed transitions and incomplete capacity evidence cannot pass as internal records', () => {
  const entry = preview.items[0]
  assert.throws(() => checkPreview({ ...preview, items: [{ ...entry, membership: 'removed' }] }))
  assert.throws(() => checkPreview({ ...preview, items: [{ ...entry, after: {state:'held', wave:1} }] }))
  for (const key of Object.keys(binding.admission)) {
    const admission = { ...binding.admission }
    delete admission[key]
    assert.throws(() => checkBinding({ ...binding, admission }))
  }
})
