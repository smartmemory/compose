/**
 * test/build-ordinary-work.test.js: one build alone that works as people and agents really work. It ends COMPLETE and its commit
 * holds exactly what lay in its folder at the end (COMP-V2-ACCEPTANCE-FIXES-1, review r18, M1).
 *
 * The old way guessed from tool reports who had made a file. A scratch file, a formatter or a line ending was enough to hold the item.
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

import { OPTS, assertMerged, does, draftsOf, git, isRecord, lost, project, put, read } from './helpers/private-build.js';

const SUM = ['sum.js', 'work\n'];
const TRY = ['try.js', 'console.log(1)\n'];
const commit = (dir) => { git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'more of the project'); };
const own = (p, code) => p.commitOf(code).filter((file) => !isRecord(file));
const FORMAT = 'tr a-z A-Z < sum.js > sum.tmp && mv sum.tmp sum.js';

for (const { name, make, check, files, prepare = () => {}, head = {} } of [
  { name: 'a scratch file written, run and removed in one step', files: ['sum.js'], make: does(SUM, TRY, 'node try.js', 'rm try.js') },
  { name: 'a scratch file removed in the next step', files: ['sum.js'], make: does(SUM, TRY), check: does('rm try.js') },
  { name: 'a scratch file that one command makes and the next removes', files: ['sum.js'], make: does(SUM, 'echo 1 > try.txt', 'rm try.txt') },
  { name: 'a scratch file that commands of two steps make and remove', files: ['sum.js'], make: does(SUM, 'echo 1 > try.txt'), check: does('rm try.txt') },
  { name: 'a new file moved in the same step', files: ['two.js'], head: { 'two.js': 'one' }, make: does(['one.js', 'one\n'], 'mv one.js two.js') },
  { name: 'a new file moved in the next step', files: ['two.js'], head: { 'two.js': 'one' }, make: does(['one.js', 'one\n']), check: does('mv one.js two.js') },
  { name: 'an edit undone with git checkout', files: ['sum.js'], head: { 'old.txt': 'old.txt: first' },
    make: does(SUM, ['old.txt', 'x\n']), check: does('git checkout -- old.txt') },
  { name: 'an edit undone with git restore', files: ['sum.js'], head: { 'old.txt': 'old.txt: first' },
    make: does(SUM, ['old.txt', 'x\n']), check: does('git restore old.txt') },
  { name: 'a formatter that a command runs in the next step', files: ['sum.js'], head: { 'sum.js': 'WORK' }, make: does(SUM), check: does(FORMAT) },
  { name: 'a pre-commit hook that formats and stages', files: ['sum.js'], head: { 'sum.js': 'WORK' }, make: does(SUM),
    prepare: (dir) => {
      put(dir, '.git/hooks/pre-commit', `#!/bin/sh\n${FORMAT} && git add sum.js\n`);
      chmodSync(join(dir, '.git/hooks/pre-commit'), 0o755);
    } },
  { name: 'a file with Windows line ends under text=auto', files: ['win.txt'], head: { 'win.txt': 'a\nb' },
    make: does(['win.txt', 'a\r\nb\r\n']), prepare: (dir) => { put(dir, '.gitattributes', '* text=auto\n'); commit(dir); } },
  { name: 'chmod where Git ignores the file mode', files: ['mode.sh'],
    make: does(['mode.sh', 'x\n'], 'chmod +x mode.sh'), prepare: (dir) => git(dir, 'config', 'core.fileMode', 'false') },
  { name: 'an ignored file', files: ['sum.js'],
    make: does(SUM, ['dist/x.js', 'x\n']), prepare: (dir) => { appendFileSync(join(dir, '.gitignore'), 'dist/\n'); commit(dir); } },
  { name: 'a tracked file that becomes a folder', files: ['old.txt', 'old.txt/part.js', 'sum.js'], head: { 'old.txt/part.js': 'part' },
    make: does(SUM, 'rm old.txt', ['old.txt/part.js', 'part\n']) },
  { name: 'names with a quote, a line break and other alphabets', files: ['a "b".js', 'test/prüfung.js', 'zwei\nzeilen.js', '資料.js'],
    make: does(...['a "b".js', 'test/prüfung.js', 'zwei\nzeilen.js', '資料.js'].map((file) => [file, 'x\n'])) },
  { name: 'a rename, a removal and a link', files: ['link.js', 'name.txt', 'new.txt', 'old.txt'],
    make: does('git mv name.txt new.txt', 'rm old.txt', 'ln -s sum.js link.js') },
  { name: 'its own commits, and more after them', files: null, head: { 'sum.js': 'work', 'late.js': 'late' },
    make: does(SUM, 'git commit -qam "work of the item"'), check: does(['late.js', 'late\n']) },
]) {
  test(`one build alone: ${name}`, OPTS, async (t) => {
    const p = project(t, { codes: ['FE-1'] });
    prepare(p.dir);
    const base = p.head();
    const run = await p.completed('FE-1', { make, check });
    assertMerged(p, run);
    assert.ok(!run.result.completionHeld, run.why());
    assert.equal(p.status('FE-1'), 'COMPLETE');
    if (files) {
      const changed = git(p.dir, 'diff', '--name-only', '--no-renames', '-z', base, 'HEAD').split('\0').filter((file) => file && !isRecord(file));
      assert.deepEqual(changed.sort(), files);
    }
    for (const [file, text] of Object.entries(head)) assert.equal(git(p.dir, 'show', `HEAD:${file}`), text);
    assert.deepEqual(draftsOf(p.dir), {}, 'the project is left clean');
  });
}

test('one build alone: a person saves a file while the build works, and both keep theirs', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1'] });
  const run = await p.completed('FE-1', { make: does(SUM, () => put(p.dir, 'old.txt', 'PERSON\n'), 'node sum.js || true') });
  assertMerged(p, run);
  assert.deepEqual(own(p, 'FE-1'), ['sum.js']);
  assert.equal(read(p.dir, 'old.txt'), 'PERSON\n');
  assert.deepEqual(Object.keys(draftsOf(p.dir)), ['old.txt']);
  assert.equal(p.status('FE-1'), 'COMPLETE');
});

test('a scratch file of a try that failed is removed by the next one', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1'] });
  await p.failed('FE-1', { make: does(SUM, TRY, lost) });
  const run = await p.completed('FE-1', { make: does(SUM, 'rm -f try.js') });
  assertMerged(p, run);
  assert.deepEqual(own(p, 'FE-1'), ['sum.js']);
  assert.equal(p.status('FE-1'), 'COMPLETE');
});
