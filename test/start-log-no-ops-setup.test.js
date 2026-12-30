// tree-wide: runs the program in a copy laid out like an install
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { freeTestPort, packagedCopy } from './helpers/packaged-copy.js';
import { pollUntil } from './helpers/poll-until.js';

// The sources of our own operations panels. None of them exists on another person's machine.
const INTERNAL = /\bops\/|spend_attr|usage_watch|owner.queue|gate\.log|snapshots|ledger|queues dir|stamp file|\bseats\b/i;
const PAGES = ['/api/ribbon', '/api/usage', '/api/units/index'];

async function serve(t, prepare = () => {}) {
  const copy = packagedCopy(t);
  prepare(copy);
  const port = await freeTestPort();
  const run = copy.start('server/index.js', { PORT: String(port), AGENT_PORT: String(await freeTestPort()) });
  // A timeout falls through: the assert below reports it with the output.
  await pollUntil(() => /Vision WebSocket: /.test(run.output()), 'the Vision WebSocket start line').catch(() => {});
  assert.match(run.output(), /Vision WebSocket: /);
  await new Promise((done) => setTimeout(done, 1500));
  const atStart = run.output();
  for (const page of PAGES) await fetch(`http://127.0.0.1:${port}${page}`).then((r) => r.arrayBuffer());
  await new Promise((done) => setTimeout(done, 500));
  return { atStart, afterPages: run.output() };
}

test('without an operations setup the log names none of our internal sources', { timeout: 90000 }, async (t) => {
  const { atStart, afterPages } = await serve(t);
  assert.doesNotMatch(atStart, INTERNAL);
  assert.match(atStart, /Optional operations panels have no sources on this machine/);
  assert.doesNotMatch(afterPages, INTERNAL);
});

test('with an operations folder a missing source is still reported', { timeout: 90000 }, async (t) => {
  const { atStart } = await serve(t, ({ home }) => mkdirSync(join(home, 'work/SmartMemory/ops'), { recursive: true }));
  assert.match(atStart, /\[ribbon\] ribbon owner queue unavailable/);
  assert.match(atStart, /\[unit-index\] WARNING/);
  assert.doesNotMatch(atStart, /Optional operations panels/);
});
