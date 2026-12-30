// tree-wide: runs the program in a copy laid out like an install
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { freeTestPort, packagedCopy } from './helpers/packaged-copy.js';
import { pollUntil } from './helpers/poll-until.js';

const count = (text, pattern) => (text.match(pattern) ?? []).length;
const answers = (port) => new Promise((done) => {
  const socket = net.connect(port, '127.0.0.1');
  socket.once('connect', () => { socket.destroy(); done(true); });
  socket.once('error', () => done(false));
});

for (const [name, bytes, why] of [
  ['cut off', '{ "items": [ { "id": "a", "ti', /cannot be read \(/],
  ['holding a repeated id', JSON.stringify({ items: [{ id: 'a', title: 'One' }, { id: 'a', title: 'Two' }], connections: [], gates: [] }), /has the id a, which is repeated/],
]) test(`a vision-state.json ${name} stops Compose once and is left alone`, { timeout: 60000 }, async (t) => {
  const { dir, project, start } = packagedCopy(t);
  const file = join(project, '.compose/data/vision-state.json');
  writeFileSync(file, bytes);
  const agentPort = await freeTestPort();
  const run = start('server/supervisor.js', {
    PORT: String(await freeTestPort()), AGENT_PORT: String(agentPort), VITE_PORT: String(await freeTestPort()),
  });
  const code = await Promise.race([run.exited, new Promise((done) => setTimeout(done, 25000, 'still running').unref())]);
  const text = run.output();
  if (code === 'still running') run.child.kill('SIGTERM'), await run.exited;
  assert.equal(code, 1, text);
  assert.match(text, why);
  assert.equal(count(text, /vision-state\.json cannot be read/g), 1, text);
  assert.equal(count(text, /Starting api-server/g), 1, text);
  assert.doesNotMatch(text, /Restarting/);
  assert.match(text, /Compose stopped\. Nothing is retried/);
  assert.equal(readFileSync(file, 'utf8'), bytes);
  assert.equal(existsSync(join(dir, 'install/.compose-supervisor.pid')), false);
  assert.equal(await answers(agentPort), false, 'the agent server is stopped too');
});

test('any other failure of the API server is still retried', { timeout: 60000 }, async (t) => {
  const { install, start } = packagedCopy(t);
  writeFileSync(join(install, 'server/index.js'), 'process.exit(1);\n'); // an ordinary crash: a refused address is not started at all
  const run = start('server/supervisor.js', {
    PORT: String(await freeTestPort()), AGENT_PORT: String(await freeTestPort()), VITE_PORT: String(await freeTestPort()),
  });
  // A timeout falls through: the assert below reports it with the output.
  await pollUntil(() => /Restarting api-server/.test(run.output()), 'the supervisor restart line').catch(() => {});
  const text = run.output();
  run.child.kill('SIGTERM');
  await run.exited;
  assert.match(text, /Restarting api-server/);
});
