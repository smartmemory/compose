// OPS-SHELL-ENV-KEYS-TO-BWS-1 r3: cockpit.sh starts the supervisor through COCKPIT_ENV_EXEC, so JEV_API_KEY reaches that one
// process. Synthetic key and a stub wrapper: the real secrets helper is never asked.
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const HERE = resolve(import.meta.dirname, '..');
const SCRIPT = join(HERE, 'scripts', 'cockpit.sh');
const SYNTH = 'synthetic-jev-0000-1111';
const run = mkdtempSync(join(tmpdir(), 'cockpit-env-exec-'));
after(() => rmSync(run, { recursive: true, force: true }));

// The stub entry says only whether the key arrived and which pid it is, then exits (no port is opened).
const ENTRY = join(run, 'entry.mjs');
writeFileSync(ENTRY, `import { writeFileSync } from 'node:fs';
writeFileSync(process.env.OUT, process.pid + ' ' + (process.env.JEV_API_KEY === process.env.WANT_REV?.split('').reverse().join('')));\n`);
const WRAP = join(run, 'wrap.sh');
writeFileSync(WRAP, `#!/bin/sh\n[ "$1 $2" = "jev-key --" ] || exit 9\nshift 2\nJEV_API_KEY=${SYNTH} exec "$@"\n`);
chmodSync(WRAP, 0o755);

function start(label, envExec) {
  const dir = join(run, label);
  const out = join(run, `${label}.out`);
  const { JEV_API_KEY: _drop, ...base } = process.env;
  const r = spawnSync('bash', [SCRIPT, 'start'], {
    encoding: 'utf8', timeout: 60_000,
    env: { ...base, COCKPIT_RUN: dir, COCKPIT_PORTS: '1', COCKPIT_ENTRY: ENTRY, WIKI_SEALED_DIR: join(run, 'none'), OUT: out,
      COCKPIT_ENV_EXEC: envExec, WANT_REV: SYNTH.split('').reverse().join('') },
  });
  for (let i = 0; i < 50 && !existsSync(out); i += 1) spawnSync('sleep', ['0.1']);
  const logs = readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  assert.ok(!(r.stdout + r.stderr + logs).includes(SYNTH), `${label}: the key is in no output, log or pidfile`);
  return { got: readFileSync(out, 'utf8').split(' '), pid: readFileSync(join(dir, 'cockpit.pid'), 'utf8').trim() };
}

describe('cockpit.sh COCKPIT_ENV_EXEC', () => {
  it('gives the supervisor the key and keeps its pid in the pidfile', () => {
    const { got, pid } = start('wrapped', `${WRAP} jev-key --`);
    assert.deepEqual(got, [pid, 'true']);
  });
  it('empty turns it off: the supervisor starts without the key', () => {
    const { got, pid } = start('off', '');
    assert.deepEqual(got, [pid, 'false']);
  });
  it('the supervisor keeps the key from vite and the agent server', () => {
    const src = readFileSync(join(HERE, 'server', 'supervisor.js'), 'utf8');
    assert.match(src, /const API_ONLY_ENV = \[.*'JEV_API_KEY'\];/);
  });
});
