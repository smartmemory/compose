// A learning record is a checked comparison: the generic records command cannot open one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { run } from '../lib/records-cli.js';
import { savedBaseline } from './helpers/learning-baseline.js';

test('the generic open refuses a learning record and saved comparisons stay readable', async t => {
  const { s, read, file } = await savedBaseline(t);
  const bytes = readFileSync(file);
  const before = (await read()).learning;
  assert.equal(before.saved.length, 1);
  const argv = ['open', '--kind', 'learning', '--title', 'x', '--by', 'me', '--root', s.root];
  assert.throws(() => run(argv, { env: { COMPOSE_SESSION_PROFILE: 'orchestrator' } }),
    error => error.code === 'denied' && error.refused === true && /lesson history/.test(error.message));
  assert.deepEqual(readFileSync(file), bytes);
  assert.deepEqual((await read()).learning, before);
});
