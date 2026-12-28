/** A process that dies while it saves the remembered requests leaves the old list whole (C9). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOrInsert } from '../lib/idempotency.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
// Remembers one more request. The write of the list stops half-way and the process is gone.
const DIE = `
  import fs from 'node:fs';
  import { syncBuiltinESMExports } from 'node:module';
  const write = fs.writeFileSync;
  fs.writeFileSync = (path, text, ...rest) => {
    if (!String(path).includes('idempotency-keys.jsonl')) return write(path, text, ...rest);
    write(path, text.slice(0, 5), ...rest);
    process.kill(process.pid, 'SIGKILL');
  };
  syncBuiltinESMExports();
  const { checkOrInsert } = await import(process.cwd() + '/lib/idempotency.js');
  await checkOrInsert(process.argv[1], 'second', () => 'two');`;

test('killed while saving: what was remembered before is still remembered', { timeout: 60000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'idempotency-crash-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await checkOrInsert(root, 'first', () => 'one');
  const file = join(root, '.compose', 'data', 'idempotency-keys.jsonl');
  const before = readFileSync(file, 'utf8');

  const run = spawnSync(process.execPath, ['--input-type=module', '-e', DIE, root], { cwd: REPO, encoding: 'utf8', timeout: 30000 });
  assert.equal(run.signal, 'SIGKILL', run.stderr);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual(await checkOrInsert(root, 'first', () => 'again'), { result: 'one', cached: true });
});
