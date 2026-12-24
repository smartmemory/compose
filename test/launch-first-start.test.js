/** launch-first-start.test.js: a project in which nothing was ever started can start its first job; a history that cannot be read cannot. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { launchWorld } from './helpers/launch-world.js';
import * as activity from '../lib/roadmap-activity.js';
import { launchReceipts } from '../lib/roadmap-launch-receipts.js';

const { nothingStarted } = activity;
const HISTORY = '.compose/data/feature-events.jsonl';

test('the first job of a project starts, although no history was ever written', async (t) => {
  const w = await launchWorld(t);
  const plan = await w.preview();
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.equal(w.calls.length, 0);
  const started = await w.launch(plan);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(w.calls.length, 1);
  assert.equal(launchReceipts(w.root)[0].state, 'accepted');
});

test('a refused first start leaves the project as it was', async (t) => {
  const w = await launchWorld(t);
  w.answer = () => ({ code: 77, stderr: '', stdout: '{"refused":true,"reason":"no seat"}' });
  assert.equal((await w.launch(await w.preview())).status, 422);
  assert.equal((await w.preview()).status, 200);
});

test('a history that is there but cannot be read still refuses, in words', async (t) => {
  const refused = async (w) => {
    const plan = await w.preview();
    assert.equal(plan.status, 409);
    assert.match(plan.body.error, /history of started jobs cannot be read/);
    assert.equal(w.calls.length, 0);
  };
  const folder = await launchWorld(t);
  mkdirSync(join(folder.root, HISTORY), { recursive: true });
  await refused(folder);
  const dangling = await launchWorld(t);
  mkdirSync(join(dangling.root, '.compose/data'));
  symlinkSync(join(dangling.root, 'gone'), join(dangling.root, HISTORY));
  await refused(dangling);
  if (process.getuid?.() === 0) return;
  const denied = await launchWorld(t);
  const data = join(denied.root, '.compose/data');
  mkdirSync(data);
  chmodSync(data, 0);
  try { assert.equal(nothingStarted(denied.root), false); } finally { chmodSync(data, 0o755); }
  denied.write(HISTORY, '');
  chmodSync(join(denied.root, HISTORY), 0);
  await refused(denied);
});

test('a lost history is not taken for a new project', async (t) => {
  const w = await launchWorld(t);
  assert.equal(nothingStarted(w.root), true);
  assert.equal(nothingStarted(join(w.root, 'no-such-project')), false);
  assert.equal((await w.launch(await w.preview())).status, 200);
  w.feature('RD-2');
  w.unit('RD2-A', 'RD-2');
  const plan = await w.preview('RD2-A');
  assert.equal(plan.status, 409);
  assert.match(plan.body.error, /history of started jobs cannot be read/);
});
