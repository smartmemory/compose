/** A lock changes hands only when its holder is gone, however old the lock looks (C10, C11). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { acquireDirLock, DirLockTimeout } from '../lib/dir-lock.js';

const REPO = resolve(import.meta.dirname, '..');

test('a paused holder keeps its lock, a dead one loses it at once', { timeout: 60000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dir-lock-gone-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lock = join(root, 'x.lock');
  const holder = spawn(process.execPath, ['--input-type=module', '-e',
    `import { acquireDirLockSync } from ${JSON.stringify(join(REPO, 'lib', 'dir-lock.js'))};
     acquireDirLockSync(process.argv[1]); console.log('held'); setInterval(() => {}, 1000);`, lock], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { holder.kill('SIGKILL'); });
  await once(holder.stdout, 'data');
  holder.kill('SIGSTOP');
  const longAgo = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(lock, longAgo, longAgo);
  await assert.rejects(acquireDirLock(lock, { timeoutMs: 200 }), DirLockTimeout);

  holder.kill('SIGKILL');
  await once(holder, 'exit');
  const now = new Date();
  utimesSync(lock, now, now);
  const release = await acquireDirLock(lock, { timeoutMs: 1000 });
  release();
  assert.equal(existsSync(lock), false);
});
