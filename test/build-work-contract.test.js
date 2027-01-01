/** Every receipt the engine writes keeps the published shape, also after its folder has gone. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { fixtureWork, project, put } from './helpers/build-work.js';
import { readWork } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';
import { cleanupWork } from '../lib/build-work/recovery.js';

const schema = JSON.parse(readFileSync(new URL('../contracts/build-work.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ strict: false });
const valid = ajv.compile(schema);

function matches(root, work) {
  const stored = readWork(root, work.id);
  assert.ok(valid(stored), stored.phase + ': ' + JSON.stringify(valid.errors));
  return stored;
}

test('the receipt keeps its shape from the first write to after the clean-up', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  matches(root, work);
  put(work.root, 'new', 'finished work');
  sealWork(work);
  assert.deepEqual(matches(root, work).seal.files, ['new']);
  await deliverWork(work);
  matches(root, work);
  await cleanupWork(work);
  const last = matches(root, work);
  assert.equal(last.phase, 'removed');
  assert.equal(last.delivery.commit, work.delivery.commit);
  assert.ok(last.history.length > 4);
});

test('the shape refuses a phase as a result, an unknown phase and a merge without proof', t => {
  const root = project(t);
  const stored = matches(root, fixtureWork(t, root));
  assert.equal(valid({ ...stored, status: 'removed' }), false);
  assert.equal(valid({ ...stored, phase: 'done' }), false);
  assert.equal(valid({ ...stored, writeProtection: { status: 'off', reason: 'devin-allowed-in-user-config' } }), true);
  assert.equal(valid({ ...stored, writeProtection: { status: 'on', reason: 'x' } }), false);
  assert.equal(valid({ ...stored, delivery: { commit: stored.base } }), false);
});

test('a timeout is a recorded check outcome and cannot be requested as a missing-test exception', () => {
  const condition = ajv.compile({ $ref: 'build-work.schema.json#/properties/testProof/properties/condition' });
  const hold = ajv.compile({ $ref: 'build-work.schema.json#/properties/hold' });
  assert.ok(condition('timeout'));
  assert.ok(condition('zero'));
  assert.equal(condition('unknown'), false);
  assert.ok(hold({ kind: 'checks', timedOut: true, reason: 'The tests did not finish' }));
  assert.equal(hold({ kind: 'approval', withoutTests: 'timeout', reason: 'The tests did not finish' }), false);
  assert.equal(hold({ kind: 'checks', timedOut: 'yes', reason: 'The tests did not finish' }), false);
});

test('a request names what the person saw', () => {
  const ask = ajv.compile({ $ref: 'build-work.schema.json#/$defs/integrateRequest' });
  const drop = ajv.compile({ $ref: 'build-work.schema.json#/$defs/discardRequest' });
  const expected = { phase: 'retained', updatedAt: '2026-12-27T07:00:00.000Z' };
  assert.ok(ask({ expected }));
  assert.equal(ask({}), false);
  assert.ok(drop({ confirm: 'x', expected }));
  assert.equal(drop({ expected }), false);
});

test('inspection requires the copy, and integration also requires the exact destination', () => {
  const ask = ajv.compile({ $ref: 'build-work.schema.json#/$defs/integrateRequest' });
  const drop = ajv.compile({ $ref: 'build-work.schema.json#/$defs/discardRequest' });
  const receipt = { phase: 'retained', updatedAt: '2026-12-27T07:00:00.000Z' };
  const copyRevision = 'a'.repeat(64);
  const destination = 'b'.repeat(40);
  const copy = { ...receipt, copyRevision };
  const merge = { ...copy, destination };
  assert.ok(ask({ expected: merge }));
  assert.ok(drop({ confirm: 'x', expected: copy }));
  assert.ok(drop({ confirm: 'x', expected: { ...receipt, copyRevision: 'absent' } }));
  for (const expected of [copy, { ...receipt, destination }, { ...merge, destination: 'main' },
    { ...merge, copyRevision: 'absent' }, { ...merge, copyRevision: 'short' }]) {
    assert.equal(ask({ expected }), false, JSON.stringify(expected));
  }
  assert.equal(drop({ confirm: 'x', expected: merge }), false);
  assert.equal(drop({ confirm: 'x', expected: { ...receipt, copyRevision: '' } }), false);
});
