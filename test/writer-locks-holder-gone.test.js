/** Every writer waits for a live holder of its lock, however old the lock looks, and never writes beside it (C10). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireDirLockSync } from '../lib/dir-lock.js';
import { writeJournalEntry } from '../lib/journal-writer.js';
import { checkOrInsert } from '../lib/idempotency.js';
import { writeAll } from '../lib/gsd-blackboard.js';
import { withJudgmentLock } from '../lib/judgment-writer.js';
import { recordLedgerLines } from '../lib/ledger-records.js';
import { addOrder } from '../lib/live-state.js';

/** The lock at `path` is held by this process, which is alive, and was last touched an hour ago. */
function held(path) {
  const release = acquireDirLockSync(path, { heartbeat: false });
  const longAgo = new Date(Date.now() - 60 * 60 * 1000);
  utimesSync(path, longAgo, longAgo);
  return release;
}

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'writer-locks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs', 'journal'), { recursive: true });
  return root;
}

const NOTE = { date: '2026-12-25', slug: 'slow-writer', summary_for_index: 'Slow writer', closing_line: 'Done.',
  sections: { what_happened: 'One.', what_we_built: 'Two.', what_we_learned: 'Three.', open_threads: 'Four.' } };

for (const [name, lock, write] of [
  ['journal', ['.compose', 'data', 'journal-counter.lock'], (root) => writeJournalEntry(root, NOTE)],
  ['remembered requests', ['.compose', 'data', 'idempotency-keys.lock'], (root) => checkOrInsert(root, 'key-1', () => 1)],
  ['task results', ['.compose', 'data', 'locks', 'gsd-LOCK-1.lock'], (root) => writeAll('LOCK-1', {}, { cwd: root })],
  ['judgments', ['.compose', 'data', 'judgment.lock'], (root) => withJudgmentLock(root, () => 1)],
]) {
  test(`${name}: waits for the live holder, then writes`, { timeout: 30000 }, async (t) => {
    const root = project(t);
    const path = join(root, ...lock);
    const release = held(path);
    const owner = readFileSync(join(path, 'owner'), 'utf8');
    let done = false;
    const writing = write(root).then(() => { done = true; });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(done, false, 'it wrote while another writer held the lock');
    assert.equal(readFileSync(join(path, 'owner'), 'utf8'), owner);
    release();
    await writing;
    assert.equal(existsSync(path), false);
  });
}

test('orders and ledger rows: a live holder is never pushed out', (t) => {
  const root = project(t);
  const dataDir = join(root, '.compose', 'data');
  const row = { v: 1, id: 'a'.repeat(24), day: '2026-11-06', at: '2026-11-06T01:05:00+08:00', written_at: '2026-11-06T01:05:12+08:00',
    by: 'lead', text: 'A LANDED', line: '- 01:05 lead: A LANDED', source: 'ledger.py' };
  for (const [path, write] of [
    [join(dataDir, 'live-state.lock'), () => addOrder(dataDir, { text: 't', source: 's' })],
    [join(dataDir, 'ledger-records', '.lock'), () => recordLedgerLines(root, [row])],
  ]) {
    const release = held(path);
    assert.throws(write, (err) => err.code === 'locked');
    release();
    write();
  }
});
