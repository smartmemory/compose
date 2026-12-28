import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEV = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../package.json'), 'utf8')).scripts.dev;

for (const code of [78, 0]) {
  test(`npm run dev ends with the exit code of the supervisor and still writes the log: ${code}`, (t) => {
    const root = mkdtempSync(join(tmpdir(), 'compose-dev-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const log = join(root, 'server.log');
    assert.ok(DEV.includes('/tmp/compose-server.log'));
    mkdirSync(join(root, 'server'));
    writeFileSync(join(root, 'server/supervisor.js'), `console.error('stopped with ${code}'); process.exitCode = ${code};`);
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'dev-check', scripts: { dev: DEV.replace('/tmp/compose-server.log', log) } }));
    const run = spawnSync('npm', ['run', '-s', 'dev'], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, code, run.stderr);
    assert.match(run.stdout, new RegExp(`stopped with ${code}`));
    assert.match(readFileSync(log, 'utf8'), new RegExp(`stopped with ${code}`));
  });
}
