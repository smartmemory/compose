// The names in the historical start details, as the status reader and the dialog both judge them.
import test from 'node:test'
import assert from 'node:assert/strict'
import { validLaunchOrigin } from '../lib/launch-origin.js'

const origin = { planVersion: 1, workflowRevision: 'guide-r1', run: 'run-1', step: 'prepare',
  admittedAt: '2027-01-01T01:00:00.000Z', attemptRef: 'a'.repeat(64), executorRef: 'b'.repeat(64) }
const names = ['workflowRevision', 'run', 'step']

test('a name with a space or a slash is a name that can be shown', () => {
  for (const key of names) {
    for (const value of ['release/2.1', 'nightly run 7', 'docs/guide  part 2', '/prepare', 'a'.repeat(128)])
      assert.equal(validLaunchOrigin({ ...origin, [key]: value }), true, key + ' ' + JSON.stringify(value))
  }
})

test('empty, blank, over-long, multi-line and otherwise unusual names stay refused', () => {
  for (const key of names) {
    for (const value of ['', ' ', ' / ', 'a'.repeat(129), 'two\nlines', 'tab\there', '<b>', '-flag', 7, null])
      assert.equal(validLaunchOrigin({ ...origin, [key]: value }), false, key + ' ' + JSON.stringify(value))
  }
})
