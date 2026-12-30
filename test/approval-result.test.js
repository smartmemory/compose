// The saved gate establishes what happened after a reply is lost.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalResult, gateReadback } from '../src/lib/gateReceipt.js';

const workspace = 'orders';
const ref = { workspaceId: workspace, gateId: 'invoice-check' };
const gate = { id: ref.gateId, status: 'resolved', outcome: 'revise', reviewedVersion: 'v1',
  resolvedAt: '2026-12-29T11:00:00.000Z' };
const read = (row = gate, active = workspace, records = workspace) => gateReadback(ref, row, active, records);
const lost = row => ({ error: 'Connection lost', checkedGate: read(row) });
const direct = { gateId: gate.id, gateOutcome: 'approved', reviewedVersion: gate.reviewedVersion, resolvedAt: gate.resolvedAt };
const result = reply => approvalResult(reply, gate.id, gate.reviewedVersion, 'approved');

test('readback requires the requested gate, active project and displayed records to agree', () => {
  assert.deepEqual(read(), { ...gate, closure: null });
  for (const [why, actual] of [
    ['other project and records', read(gate, 'other', 'other')],
    ['old records', read(gate, workspace, 'other')],
    ['another gate', read({ ...gate, id: 'another' })],
    ['unreadable gate', read({ ...gate, error: 'unavailable' })],
  ]) assert.equal(actual, null, why);
});

test('a reply confirms only the requested answer while a readback reports the recorded answer', () => {
  assert.deepEqual(result(direct), { id: gate.id, label: 'Approved', version: 'v1', when: gate.resolvedAt, note: '' });
  const checked = result(lost(gate));
  assert.equal(checked.label, 'Revision requested');
  assert.equal(checked.version, 'v1');
  assert.equal(checked.when, gate.resolvedAt);
  assert.match(checked.note, /saved record/);
  assert.equal(result(lost({ id: gate.id, status: 'pending' })), null);
  for (const [why, reply] of [
    ['different answer in a direct reply', { ...direct, gateOutcome: 'revised' }],
    ['earlier revision on readback', lost({ ...gate, reviewedVersion: 'v0' })],
    ['lost reply and no readback', { error: 'Connection lost' }],
    ['no recorded time', lost({ ...gate, resolvedAt: undefined })],
  ]) {
    const receipt = result(reply);
    assert.equal(receipt?.uncertain, true, why);
    assert.equal(receipt.label, 'Result unconfirmed', why);
    assert.equal(receipt.version, undefined, why);
    assert.equal(receipt.when, undefined, why);
  }
});
