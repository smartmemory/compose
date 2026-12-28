/**
 * initiative-paths-parity.test.js (COMP-INITIATIVE-PATHS): the same inputs give the answers the ops reader printed
 * (test/fixtures/initiative-paths/expected*.json), so CI needs neither Python nor the ops checkout.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadInitiativePaths } from '../lib/initiative-paths.js';
import { buildWorld, incompleteWorld, leveledWorld, readExpected, readWorld } from './fixtures/initiative-paths/build-world.js';

async function readingOf(world) {
  const home = mkdtempSync(join(tmpdir(), 'initiative-parity-'));
  try {
    const { env, paths } = buildWorld(home, world);
    const doc = await loadInitiativePaths({ paths: paths(), env, log: () => {} });
    return JSON.parse(JSON.stringify(doc));
  } finally { rmSync(home, { recursive: true, force: true }); }
}

for (const [name, file, world, complete] of [
  ['complete inputs', 'expected.json', readWorld, true],
  ['a missing ref and a missing job record', 'expected-incomplete.json', incompleteWorld, false],
  ['features folders at one and three levels, running work with a disputed record', 'expected-levels.json', leveledWorld, true],
]) {
  test('parity with the ops reader: ' + name, async () => {
    const expected = readExpected(file);
    const doc = await readingOf(world());
    assert.equal(doc.complete, complete);
    assert.deepEqual(Object.keys(doc.parity).sort(), Object.keys(expected).sort());
    for (const key of Object.keys(expected)) assert.deepEqual(doc.parity[key], expected[key], key);
  });
}

test('the comparison is not vacuous: one changed record no longer matches', async () => {
  const world = readWorld();
  delete world.repos['work/alpha'].main['docs/features/FERRY-1/feature.json'].depends_on;
  const doc = await readingOf(world);
  assert.notDeepEqual(doc.parity.targets, readExpected('expected.json').targets);
});
