/** Taking over a dead lock is one step that only one taker can win (G3). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { acquireDirLockSync, DirLockTimeout } from '../lib/dir-lock.js';

function folder(t) {
  const root = mkdtempSync(join(tmpdir(), 'dir-lock-taker-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return join(root, 'x.lock');
}
const gone = () => JSON.stringify({ host: hostname(), pid: spawnSync(process.execPath, ['-e', '']).pid, id: 'gone' });

// The second taker stands still right before its first or its second removal; meanwhile the first one takes the lock over.
for (const stop of [1, 2]) {
  test(`a second taker that judged the dead holder leaves the new lock of the first alone (stopped before removal ${stop})`, (t) => {
    const lock = folder(t);
    acquireDirLockSync(lock, { owner: gone(), heartbeat: false });
    const real = { rmSync: fs.rmSync, rmdirSync: fs.rmdirSync };
    const restore = () => { Object.assign(fs, real); syncBuiltinESMExports(); };
    t.after(restore);
    let first = null, removals = 0;
    for (const name of Object.keys(real)) {
      fs[name] = (...args) => {
        if (String(args[0]).startsWith(lock) && ++removals === stop) {
          restore();
          first = acquireDirLockSync(lock, { timeoutMs: 1000 });
        }
        return real[name](...args);
      };
    }
    syncBuiltinESMExports();
    let second = null;
    try { second = acquireDirLockSync(lock, { timeoutMs: 100 }); } catch (err) { assert.ok(err instanceof DirLockTimeout, err.message); }
    restore();
    assert.ok(!(first && second), 'two hold the lock at once');
    (first ?? second)();
    assert.equal(existsSync(lock), false);
  });
}

test('what a program that died half way leaves behind never keeps the lock', (t) => {
  const lock = folder(t);
  mkdirSync(lock);
  acquireDirLockSync(lock, { timeoutMs: 1000 })();
  mkdirSync(lock);
  writeFileSync(join(lock, 'owner'), 'names no program');
  const longAgo = new Date(Date.now() - 60_000);
  utimesSync(lock, longAgo, longAgo);
  acquireDirLockSync(lock, { timeoutMs: 1000 })();
  assert.deepEqual(readdirSync(join(lock, '..')), []);
});

test('a holder that lost its lock does not remove the next one', (t) => {
  const lock = folder(t);
  const late = acquireDirLockSync(lock, { owner: 'names no program', heartbeat: false });
  const longAgo = new Date(Date.now() - 60_000);
  utimesSync(lock, longAgo, longAgo);
  const next = acquireDirLockSync(lock, { timeoutMs: 1000 });
  late();
  assert.equal(existsSync(lock), true);
  next();
});
