// tree-wide: runs the program in a copy laid out like an install
// The real supervisor, in a copy laid out like an install: it never ends a program that is not its own, and still cleans up after itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { packagedCopy, freeTestPort } from './helpers/packaged-copy.js';
import { stranger } from './helpers/port-stranger.js';
import { identifyProcess } from '../server/port-owner.js';

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, what, ms = 45000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(50)) if (check()) return;
  throw new Error('timed out waiting for ' + what);
}
async function twoPorts() {
  const api = await freeTestPort();
  let agent = await freeTestPort();
  while (agent === api) agent = await freeTestPort();
  return { PORT: String(api), AGENT_PORT: String(agent) };
}
const isUp = (run) => () => /Compose server running on/.test(run.output()) && /Agent server running on/.test(run.output());
const recordFile = (copy) => join(copy.install, '.compose-supervisor.pid');
const recordOf = (copy) => JSON.parse(readFileSync(recordFile(copy), 'utf8'));
const living = (pid) => identifyProcess(pid) !== null;
/** Whatever a crashed run left behind goes at the end of the test, by the proof in its own record. */
function sweep(t, entries) {
  t.after(() => { for (const { pid, startId } of entries) if (identifyProcess(pid)?.startId === startId) process.kill(pid, 'SIGKILL'); });
}

test('a stranger on a port is left alone, Compose does not start and names it', { timeout: 120000 }, async (t) => {
  const copy = packagedCopy(t);
  const env = await twoPorts();
  const four = await stranger(t, env.AGENT_PORT);
  const six = await stranger(t, env.AGENT_PORT, { host: '::1' });
  const run = copy.start('server/supervisor.js', env);
  assert.equal(await run.exited, 1, run.output());
  assert.deepEqual([four.alive(), six.alive()], [true, true]);
  const line = run.output().split('\n').find((text) => text.includes('did not start'));
  assert.ok(line, run.output());
  for (const text of [`port ${env.AGENT_PORT} is in use by`, `(process ${four.pid})`, `(process ${six.pid})`]) assert.ok(line.includes(text), line);
  assert.match(line, /to choose another port, run: AGENT_PORT=\d+ compose start$/);
  assert.doesNotMatch(run.output(), /Starting (api|agent)-server/);
  assert.equal(existsSync(recordFile(copy)), false);
});

test('numbers from an old record that belong to other programs now are never signalled', { timeout: 120000 }, async (t) => {
  const copy = packagedCopy(t);
  const env = await twoPorts();
  const onPort = await stranger(t, env.PORT);
  const elsewhere = await stranger(t, await freeTestPort());
  const old = { startedAt: '2026-12-01T00:00:00.000Z', targetRoot: copy.project };
  const gone = 'Thu Dec 24 11:16:38 2020';
  const child = { startId: gone, script: 'node', targetRoot: copy.project };
  for (const record of [
    JSON.stringify({ pid: elsewhere.pid, ...old }), // written by an older Compose
    String(elsewhere.pid),
    JSON.stringify({ pid: elsewhere.pid, ...old, startId: gone, children: [{ pid: onPort.pid, ...child }] }),
  ]) {
    writeFileSync(recordFile(copy), record);
    const run = copy.start('server/supervisor.js', env);
    assert.equal(await run.exited, 1, run.output());
    assert.match(run.output(), new RegExp(`port ${env.PORT} is in use by .+process ${onPort.pid}`));
    assert.deepEqual([onPort.alive(), elsewhere.alive()], [true, true]);
  }
});

test('children left over after a crash are cleaned up, for this project only', { timeout: 240000 }, async (t) => {
  const copy = packagedCopy(t);
  const env = await twoPorts();
  const crashed = copy.start('server/supervisor.js', env);
  await until(isUp(crashed), 'the first start');
  const { children } = recordOf(copy);
  assert.equal(children.length, 2);
  sweep(t, children);
  crashed.child.kill('SIGKILL');
  await until(() => crashed.child.signalCode, 'the crash');
  const left = children.filter(({ pid }) => living(pid)).map(({ pid }) => pid);
  assert.ok(left.length, 'the crash left something behind');

  const other = join(copy.dir, 'other-project');
  mkdirSync(join(other, '.compose/data'), { recursive: true });
  writeFileSync(join(other, '.compose/compose.json'), '{}');
  const refused = copy.start('server/supervisor.js', { ...env, COMPOSE_TARGET: other });
  assert.equal(await refused.exited, 1, refused.output());
  assert.match(refused.output(), /compose start --takeover/);
  assert.ok(left.every(living), 'another project does not end them');

  const again = copy.start('server/supervisor.js', env);
  await until(isUp(again), 'the second start');
  assert.ok(!left.some(living), again.output());

  // An ordinary start over a running one: the first stops, the second serves.
  const third = copy.start('server/supervisor.js', env);
  await until(isUp(third), 'the third start');
  assert.equal(await again.exited, 0, again.output());
  sweep(t, recordOf(copy).children);
  third.child.kill('SIGTERM');
  assert.equal(await third.exited, 0);
  assert.equal(existsSync(recordFile(copy)), false);
});

test('a stranger that takes the port while a child restarts is left alone, and the child comes back when the port is free', { timeout: 180000 }, async (t) => {
  const copy = packagedCopy(t);
  const env = await twoPorts();
  const run = copy.start('server/supervisor.js', env);
  await until(isUp(run), 'the start');
  const { children } = recordOf(copy);
  sweep(t, children);
  const agent = children.find(({ script }) => script.endsWith('agent-server.js'));
  const other = await stranger(t, env.AGENT_PORT, { wait: false });
  process.kill(agent.pid, 'SIGKILL');
  await other.listening;
  await until(() => run.output().includes('could not start its agent-server'), 'the sentence');
  assert.match(run.output(), new RegExp(`port ${env.AGENT_PORT} is in use by .+process ${other.pid}`));
  assert.equal(other.alive(), true);
  await other.end();
  await until(() => run.output().split('Agent server running on').length === 3, 'the agent server coming back');
  sweep(t, recordOf(copy).children);
  run.child.kill('SIGTERM');
  assert.equal(await run.exited, 0);
});

test('a port that is no number, or used twice, is refused in words', { timeout: 60000 }, async (t) => {
  const copy = packagedCopy(t);
  for (const [env, words] of [
    [{ PORT: 'abc' }, /"abc" is not a port number, so set PORT/],
    [{ PORT: '19001', AGENT_PORT: '19001' }, /PORT and AGENT_PORT are both 19001/],
  ]) {
    const run = copy.start('server/supervisor.js', env);
    assert.equal(await run.exited, 1);
    assert.match(run.output(), words);
  }
});
