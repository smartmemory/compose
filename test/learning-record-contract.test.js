// The published record contract covers what the real desktop writer puts in the store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { savedBaseline } from './helpers/learning-baseline.js';

test('a saved lesson comparison satisfies the record contract and stays readable', async t => {
  const { read, file } = await savedBaseline(t);
  const store = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(store.records.map(r => r.kind), ['learning']);
  const ajv = addFormats(new Ajv({ allErrors: true, strict: false }));
  const valid = ajv.compile(JSON.parse(readFileSync(new URL('../contracts/records.schema.json', import.meta.url), 'utf8')));
  assert.equal(valid(store), true, JSON.stringify(valid.errors));
  const { learning } = await read();
  assert.equal(learning.saved.length, 1);
  assert.equal(learning.saved[0].current, true);
});
