/**
 * test/build-output-versions.test.js: what an agent saved in the folder of its build is, byte for byte, what is on the
 * branch afterwards, and the receipt names those files and no others (COMP-V2-ACCEPTANCE-FIXES-1).
 *
 * Whose version of a file was seen while another build wrote it is test/build-commit-beside.test.js: from its own folder
 * no build sees a version of another.
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { OPTS, assertMerged, draftsOf, git, home, isRecord, project, put } from './helpers/private-build.js';

const bytesAt = (p, commit, file) => execFileSync('git', ['show', `${commit}:${file}`], { cwd: p.dir });
const own = (files) => files.filter((file) => !isRecord(file)).sort();

// 1. The bytes

const EXACT = {
  'a binary file': ['icon.bin', Buffer.from([0, 255, 13, 10, 0, 128, 10, 13])],
  'lines that end the Windows way': ['dos.txt', Buffer.from('one\r\ntwo\r\n')],
  'no line end at the end': ['open.txt', Buffer.from('one\ntwo')],
  'an empty file': ['empty.txt', Buffer.alloc(0)],
  'spaces at the end of lines': ['spaces.txt', Buffer.from('one  \n\t\n\n\n')],
  'a name with quotes, a letter from elsewhere and a line break': ['quote "π"\nline.js', Buffer.from('reviewed\n')],
};
for (const [what, [file, bytes]] of Object.entries(EXACT)) {
  test(`the commit holds the exact bytes: ${what}`, OPTS, async (t) => {
    const p = project(t);
    const run = await p.completed('FE-1', { make: (dir) => put(dir, file, bytes) });
    assertMerged(p, run);
    assert.ok(bytesAt(p, run.receipt.delivery.commit, file).equals(bytes));
    assert.ok(readFileSync(join(p.dir, file)).equals(bytes), 'the project has them too');
    assert.deepEqual(draftsOf(p.dir), {});
  });
}

test('a file saved more than once, by two steps: the commit holds the last version', OPTS, async (t) => {
  const p = project(t);
  const run = await p.completed('FE-1', {
    make: (dir) => { put(dir, 'sum.js', 'one\n'); put(dir, 'sum.js', 'two\n'); },
    check: (dir) => { assert.equal(readFileSync(join(dir, 'sum.js'), 'utf8'), 'two\n'); put(dir, 'sum.js', 'three\n'); },
  });
  assert.equal(String(bytesAt(p, run.receipt.delivery.commit, 'sum.js')), 'three\n');
});

test('a design of the item: every word of the agent is on the branch, and nothing of it stays uncommitted', OPTS, async (t) => {
  const p = project(t);
  const file = `${home('FE-1')}/design.md`;
  const run = await p.completed('FE-1', {
    make: (dir) => put(dir, file, '# First\n'),
    check: (dir) => put(dir, file, '# Final\n\nThe last word.\n'),
  });
  assertMerged(p, run);
  const committed = bytesAt(p, 'HEAD', file);
  assert.match(String(committed), /# Final\n\nThe last word\./);
  assert.doesNotMatch(String(committed), /# First/);
  assert.ok(readFileSync(join(p.dir, file)).equals(committed), 'lines that Compose adds are in the commit as well');
});

// 2. The versions that come later

test('a later change by a person leaves the commit of the build and its receipt as they were', OPTS, async (t) => {
  const p = project(t);
  const run = await p.completed('FE-1', { make: (dir) => put(dir, 'sum.js', 'reviewed\n') });
  const { delivery } = run.receipt;
  put(p.dir, 'sum.js', 'different\n');
  git(p.dir, 'commit', '-qam', 'later');
  assert.equal(String(bytesAt(p, delivery.commit, 'sum.js')), 'reviewed\n');
  assert.deepEqual(p.receipts('FE-1')[0].delivery, delivery);
  assert.equal(readFileSync(join(p.dir, 'sum.js'), 'utf8'), 'different\n');
});

// 3. The list

test('the receipt lists exactly the files of the commit: new, changed, removed, moved, and none that was undone', OPTS, async (t) => {
  const p = project(t);
  const run = await p.completed('FE-1', {
    make: (dir, tell) => {
      for (const file of ['new.js', 'undone.js', 'sum.js']) { tell('Write', { file_path: join(dir, file) }); put(dir, file, 'agent\n'); }
      put(dir, 'shared.js', 'changed\n');
      rmSync(join(dir, 'old.txt'));
      git(dir, 'mv', 'name.txt', 'moved.txt');
      chmodSync(join(dir, 'mode.sh'), 0o755);
    },
    check: (dir) => { rmSync(join(dir, 'undone.js')); put(dir, 'shared.js', 'shared.js: first\n'); },
  });
  assertMerged(p, run);
  const files = ['mode.sh', 'moved.txt', 'name.txt', 'new.js', 'old.txt', 'sum.js'];
  assert.deepEqual(own(p.commitOf('FE-1')), files);
  assert.deepEqual(own(run.receipt.delivery.files), files);
  assert.match(git(p.dir, 'ls-tree', 'HEAD', 'mode.sh'), /^100755 /);
});
