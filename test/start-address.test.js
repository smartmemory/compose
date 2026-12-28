/** What `compose start` does and says for an address other than 127.0.0.1 (COMP-V2-ACCEPTANCE-FIXES-1, A01 F5, N2, N10). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('A01-F5: without pairing switched on the start is refused once, and nothing is started or tried again', (t) => {
  const project = mkdtempSync(join(tmpdir(), 'start-address-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const { COMPOSE_REMOTE_AUTH: _unset, ...env } = process.env;
  const run = spawnSync(process.execPath, [join(ROOT, 'server/supervisor.js')], {
    cwd: project, encoding: 'utf8', timeout: 12_000,
    env: { ...env, COMPOSE_TARGET: project, COMPOSE_HOST: '::1', PORT: '0', AGENT_PORT: '0', VITE_PORT: '0' },
  });
  assert.equal(run.status, 1, 'it ends by itself');
  assert.equal(run.stderr.match(/did not start on ::1/g)?.length, 1);
  assert.match(run.stderr, /COMPOSE_REMOTE_AUTH=enabled/);
  assert.doesNotMatch(run.stdout, /Starting|Restarting/);
});

test('A01-N10: an IPv6 address is printed so that it can be opened', async () => {
  const { hostPort } = await import('../server/remote-utils.js');
  assert.equal(hostPort('::1', 4001), '[::1]:4001');
  assert.equal(hostPort('[::1]', 4001), '[::1]:4001');
  assert.equal(hostPort('127.0.0.1', 4001), '127.0.0.1:4001');
  assert.doesNotMatch(readFileSync(join(ROOT, 'server/index.js'), 'utf8'), /:\/\/\$\{_host\}/);
});

test('A01-N2: the README and the install page name the Node version each program asks for', () => {
  const asked = (file) => JSON.parse(readFileSync(join(ROOT, file), 'utf8')).engines.node.replace('>=', '').replace(/\.0$/, '');
  const compose = asked('package.json');
  const stratum = asked('node_modules/@smartmemory/stratum/package.json');
  for (const page of ['README.md', 'docs/install.md']) {
    const line = readFileSync(join(ROOT, page), 'utf8').split('\n').find((text) => /^- \**Node\.js/.test(text));
    assert.ok(line.includes(`Compose itself asks for ${compose} or newer`), page);
    assert.match(line, new RegExp(`@smartmemory/stratum\`.* ${stratum.replaceAll('.', '\\.')} or newer`), page);
  }
});
