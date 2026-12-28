// A test file that needs "no server" keeps its port for the whole run. A port the system hands out to `listen(0)` can be
// given to another test in the meantime, and then the writer talks to that test's server (full run of 8ef8430a, 24 reds).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deadPortSync } from './helpers/dead-port.js';

function handedOut() {
  if (process.platform === 'linux') return readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8').trim().split(/\s+/).map(Number);
  if (process.platform !== 'darwin') return null;
  return ['first', 'last'].map((end) => Number(execFileSync('sysctl', ['-n', 'net.inet.ip.portrange.' + end], { encoding: 'utf8' })));
}

test('the refusing port is never one the system hands out, nor one of the shared test range', async (t) => {
  const range = handedOut();
  if (!range) return t.skip('the range is only read on Linux and macOS');
  for (let i = 0; i < 5; i++) {
    const port = Number(deadPortSync());
    assert.ok(port < range[0] || port > range[1], port + ' lies in ' + range.join('-'));
    assert.ok(port < 19000 || port > 19999, port + ' lies in the shared test range');
    await assert.rejects(fetch('http://127.0.0.1:' + port), (error) => error.cause?.code === 'ECONNREFUSED');
  }
});

test('a test file run on its own gets a port, and a port already chosen is kept', () => {
  const helper = fileURLToPath(new URL('./helpers/own-port.js', import.meta.url));
  const seen = (env) => spawnSync(process.execPath, ['--import', helper, '-p', 'process.env.COMPOSE_PORT'], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } }).stdout.trim();
  assert.match(seen({}), /^\d{5}$/);
  assert.equal(seen({ COMPOSE_PORT: '20123' }), '20123');
});
