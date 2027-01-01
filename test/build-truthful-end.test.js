/**
 * test/build-truthful-end.test.js: what a build that ends says about itself (COMP-V2-ACCEPTANCE-FIXES-1).
 *
 * E-1: a build without a test run and without a commit was stored as "tests passed" on a commit it did not make.
 * A07-X1: a Fix build ended "complete" while the repaired code stayed uncommitted, and nothing said so.
 * A09-K7: the commit of a build holds exactly what the build made, whatever lay in the project before it.
 * The agent works in the copy of the build, so the words are checked against the branch and the files of the person.
 */

import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { OPTS, assertKept, assertMerged, draftsOf, git, home, project, put, read } from './helpers/private-build.js';

// 1. The project, and where a build says how it ended

const ADDS = 'export const sum = (a, b) => a + b;\n';
const setup = (t, code, steps, files = {}) => project(t, { codes: [code], steps, files: { 'sum.js': 'export const sum = (a, b) => a - b;\n', ...files } });
const repair = (dir) => { put(dir, 'sum.js', ADDS); put(dir, 'test/sum prüfung.test.js', '// adds\n'); };
const sumTest = {
  'pyproject.toml': '[project]\nname="sum"\n',
  'package.json': JSON.stringify({ type: 'module', scripts: { test: 'node --test --test-reporter=tap adds.test.js' } }),
  'adds.test.js': "import test from 'node:test'; import assert from 'node:assert/strict'; import { sum } from './sum.js';\n" +
    "test('adds', () => assert.equal(sum(3, 2), 5));\n",
};
function assertTested(run) {
  const { testProof, delivery } = run.receipt;
  assert.equal(delivery.testDecision, 'passed');
  assert.equal(testProof.commit, delivery.commit);
  assert.equal(testProof.testSummary.test_count, 1);
  assert.equal(testProof.testSummary.pass_rate, 100);
  assert.ok(!run.result.notes?.length);
  assert.ok(!run.row.endNotes?.length);
  assert.ok(!run.said.some(line => line.includes('No test ran in this build.')));
}
const record = (p, code) => JSON.parse(read(p.dir, `${home(code)}/feature.json`));
const events = (p) => read(p.dir, '.compose/build-stream.jsonl').trim().split('\n').map((line) => JSON.parse(line));
const boardOf = (p, code) => JSON.parse(read(p.dir, '.compose/data/vision-state.json')).items.find((item) => item.lifecycle?.featureCode === code)?.status;

/** The history, the last event and the result say the same, and the terminal says it too. */
function assertSays(p, run, notes) {
  const end = events(p).findLast((event) => event.type === 'build_end');
  for (const place of [run.row.endNotes, end.notes, run.result.notes]) assert.deepEqual(place, notes);
  for (const note of notes) assert.ok(run.said.some((line) => line.includes(note)), run.said.join('\n'));
}

/** The person has a draft in the way: nothing is merged, the item is open, the file is named, and both versions are whole. */
function assertWaits(p, run, { code, head, file, drafts, theirs }) {
  assert.notEqual(run.status, 'complete');
  assertKept(p, run);
  assert.ok(run.receipt.reason.includes(file), run.receipt.reason);
  assert.ok(run.why().includes('Nothing was merged'), run.why());
  assert.equal(p.head(), head, 'the branch is where it was');
  assert.deepEqual(draftsOf(p.dir), drafts, 'every draft is as it was');
  assert.equal(git(run.receipt.cwd, 'show', `${run.receipt.seal.commit}:${file}`), theirs.trimEnd(), 'the work of the build is saved');
  if (!code.startsWith('BUG-')) assert.notEqual(p.status(code), 'COMPLETE');
}

// 2. A moved file

const TOTAL = 'export const total = (a, b) => a + b;\n';
for (const [code, named, draft] of [['MOVE-1', false, false], ['MOVE-2', true, false], ['MOVE-3', true, true]]) {
  test(`Codex move through ship: ${named ? 'known' : 'unknown'} destination${draft ? ' where a person has a file of that name' : ''}`, OPTS, async (t) => {
    const p = setup(t, code, ['make', 'check', 'ship']);
    const head = p.head();
    let drafts;
    const run = await p.build(code, {
      async *make(dir) {
        renameSync(join(dir, 'sum.js'), join(dir, 'total.js'));
        put(dir, 'total.js', TOTAL);
        const row = { path: 'sum.js', kind: 'update', ...(named && { move_path: 'total.js' }) };
        yield { type: 'tool_use', tool: 'edit', ok: true, input: {
          file_path: row.path, file_paths: named ? [row.path, row.move_path] : [row.path], file_changes: [row],
        } };
      },
      check() { if (draft) put(p.dir, 'total.js', 'personal changes\n'); drafts = draftsOf(p.dir); },
    });
    if (draft) {
      assertWaits(p, run, { code, head, file: 'total.js', drafts, theirs: TOTAL });
      assert.equal(existsSync(join(p.dir, 'sum.js')), true, 'neither half of the move is in the project');
      assert.equal(record(p, code).completions?.length ?? 0, 0);
      return;
    }
    assert.equal(run.status, 'complete', run.why());
    assertMerged(p, run);
    assert.equal(git(p.dir, 'diff', '--name-only', '--no-renames', head, 'HEAD', '--', 'sum.js', 'total.js'), 'sum.js\ntotal.js');
    assert.equal(read(p.dir, 'total.js'), TOTAL);
    assert.equal(p.status(code), 'COMPLETE');
    assert.equal(record(p, code).completions.length, 1);
    assert.ok(!run.result.completionHeld);
  });
}

// 3. E-1: no test, no commit

test('E-1: a build without a test run and without a commit says both, claims neither, and leaves the item open', OPTS, async (t) => {
  const p = setup(t, 'RD-4', ['check']);
  const head = p.head();
  const run = await p.completed('RD-4');
  assert.equal(p.head(), head);
  assert.equal(p.status('RD-4'), 'IN_PROGRESS');
  assert.deepEqual(record(p, 'RD-4').completions ?? [], []);
  assert.equal(boardOf(p, 'RD-4'), 'review');
  assert.equal(run.result.completionHeld, true);
  assertSays(p, run, ['No test ran in this build.', 'This build made no commit.', 'The feature remains open because this build delivered no changes.']);
});

test('an ordinary build moves the written plan and its matching row to complete', OPTS, async (t) => {
  const original = ['# Roadmap', '', '## Phase 1', '### RD-15', '**Status:** PLANNED · keep this note',
    '', '| # | Code | Description | Status |', '|---|---|---|---|', '| 1 | RD-15 | A check | PLANNED |', ''].join('\n');
  const p = setup(t, 'RD-15', ['check'], { ...sumTest, 'ROADMAP.md': original });
  const run = await p.completed('RD-15', { check(dir) {
    assert.equal(p.status('RD-15'), 'IN_PROGRESS');
    repair(dir);
  } });
  assertMerged(p, run);
  assertTested(run);
  assert.equal(p.status('RD-15'), 'COMPLETE');
  assert.equal(read(p.dir, 'ROADMAP.md'), original.replaceAll('PLANNED', 'COMPLETE'));
});

test('E-1: a commit the agent made itself is on the branch, and the record names the merged commit', OPTS, async (t) => {
  const p = setup(t, 'RD-5', ['check'], sumTest);
  const run = await p.completed('RD-5', { check(dir) { repair(dir); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'RD-5: the sum adds'); } });
  assertMerged(p, run);
  assert.equal(git(p.dir, 'show', 'HEAD:sum.js'), ADDS.trimEnd());
  const [done] = record(p, 'RD-5').completions;
  assert.equal(done.commit_sha, run.receipt.delivery.commit);
  assert.equal(done.tests_pass, true);
  assertTested(run);
});

test('E-1: when a project declares it has no tests, the exception is visible and no pass is recorded', OPTS, async (t) => {
  const p = setup(t, 'RD-6', ['check'], { 'pyproject.toml': '[project]\nname="sum"\n' });
  put(p.dir, '.compose/data/settings.json', JSON.stringify({ delivery: { tests: 'no-tests' } }));
  const run = await p.completed('RD-6', { check(dir) { put(dir, 'sum.js', ADDS); } });
  assertMerged(p, run);
  const [done] = record(p, 'RD-6').completions;
  assert.equal(done.commit_sha, run.receipt.delivery.commit);
  assert.equal('tests_pass' in done, false, 'no test ran, so the record says neither passed nor failed');
  assert.equal(done.tests_attested, 'not-run');
  assertSays(p, run, ['Merged without tests, allowed by the project.']);
});

// 4. A07-X1: the repaired code

test('A07-X1: the commit of a Fix build holds the repaired code, and leaves out what was there before', OPTS, async (t) => {
  const p = setup(t, 'BUG-SUM-1', ['reproduce', 'fix', 'ship']);
  put(p.dir, 'notes.txt', 'my own unfinished work\n');
  const run = await p.completed('BUG-SUM-1', { fix: repair });
  assertMerged(p, run);
  assert.deepEqual(p.commitOf('BUG-SUM-1'), ['sum.js', 'test/sum prüfung.test.js']);
  assert.equal(run.row.endNotes.length, 1, JSON.stringify(run.row.endNotes));
  assert.match(run.row.endNotes[0], /^1 file had changes before this build started/);
  assert.deepEqual(run.row.uncommittedFiles, ['notes.txt']);
});

test('A07-X1: a Fix build whose steps never commit does not leave the repaired code behind: it is merged', OPTS, async (t) => {
  const p = setup(t, 'BUG-SUM-2', ['fix'], sumTest);
  const head = p.head();
  const run = await p.completed('BUG-SUM-2', { fix: repair });
  assertMerged(p, run);
  assert.equal(git(p.dir, '-c', 'core.quotePath=false', 'diff', '--name-only', head, 'HEAD'), 'sum.js\ntest/sum prüfung.test.js');
  assert.deepEqual(draftsOf(p.dir), {}, 'nothing of the build lies uncommitted in the project');
  assertTested(run);
  assert.equal(run.row.uncommittedFiles, undefined);
});

// 5. A09-K7: exactly its own files

/** Work of a person that is there when the build starts: untracked, changed, removed and staged, also beside the work of the build. */
const TRACKED = { 'readme-draft.md': 'tracked\n', 'CHANGELOG.md': '# Changes\n' };
const personal = (dir) => Object.fromEntries(Object.entries(draftsOf(dir)).filter(([file]) => !file.startsWith('.compose/')));
function unfinishedWork(dir, folder) {
  put(dir, 'notes.txt', 'untracked\n');
  put(dir, `${folder}/thoughts.md`, 'untracked, beside the item\n');
  put(dir, `${folder}0/other.md`, 'untracked, of an item with a longer name\n');
  put(dir, 'readme-draft.md', 'changed\n');
  put(dir, 'CHANGELOG.md', '# Changes\n\nmy own line\n');
  rmSync(join(dir, 'old.txt'));
  put(dir, 'staged.txt', 'staged\n');
  git(dir, 'add', 'staged.txt');
  put(dir, 'staged.txt', 'staged, then changed\n');
}

for (const [name, code] of [['a feature build', 'RD-7'], ['a bug fix', 'BUG-SUM-7']]) {
  test(`A09-K7: ${name} commits exactly its own files and leaves the earlier work as it was`, OPTS, async (t) => {
    const p = setup(t, code, ['fix', 'ship'], TRACKED);
    const folder = home(code);
    put(p.dir, '.compose/data/kept.json', '{}\n');
    put(p.dir, '.compose/build-stream.jsonl', '');
    git(p.dir, 'add', '-f', '.compose/data/kept.json', '.compose/build-stream.jsonl');
    git(p.dir, 'commit', '-qm', 'files that Compose writes while it works, tracked by mistake');
    unfinishedWork(p.dir, folder);
    const drafts = personal(p.dir);
    const run = await p.completed(code, { fix(dir) {
      put(dir, 'sum.js', ADDS);
      put(dir, 'sum.test.js', '// adds\n');
      put(dir, `${folder}/report.md`, 'what was done\n');
      put(p.dir, '.compose/data/kept.json', '{"run":1}\n'); // Compose keeps its own records in the project, not in the copy
    } });
    assertMerged(p, run);
    assert.deepEqual(p.commitOf(code), [`${folder}/report.md`, 'sum.js', 'sum.test.js']);
    assert.equal(git(p.dir, 'diff', '--cached', '--name-only'), 'staged.txt', 'the staged work is still staged, and nothing else is');
    assert.deepEqual(personal(p.dir), drafts, 'every file of the person is as it was');
    assert.deepEqual([...run.row.uncommittedFiles].sort(), Object.keys(drafts).sort());
    assert.equal(Object.keys(drafts).length, 7);
    assert.equal(run.row.endNotes.length, 1, JSON.stringify(run.row.endNotes));
    assert.match(run.row.endNotes[0], /^7 files had changes before this build started and are not in its commit/);
  });
}

const MINE = '// my own line\nexport const sum = (a, b) => a - b;\n';
test('A09-K7: a file with earlier changes that the build changed too: nothing is merged, both versions are whole, and the build says so', OPTS, async (t) => {
  const p = setup(t, 'BUG-SUM-8', ['fix', 'ship']);
  put(p.dir, 'sum.js', MINE);
  const [head, drafts] = [p.head(), draftsOf(p.dir)];
  const run = await p.build('BUG-SUM-8', { fix(dir) { put(dir, 'sum.js', ADDS); put(dir, 'sum.test.js', '// adds\n'); } });
  assertWaits(p, run, { code: 'BUG-SUM-8', head, file: 'sum.js', drafts, theirs: ADDS });
  assert.ok(run.said.some((line) => line.includes('sum.js')), 'the last lines name the file');
});

test('a roadmap with earlier changes that only a person changed is out of the commit and is named', OPTS, async (t) => {
  const p = setup(t, 'BUG-SUM-10', ['fix', 'ship']);
  const mine = '# Roadmap\n\nmy own line\n';
  put(p.dir, 'ROADMAP.md', mine);
  const run = await p.completed('BUG-SUM-10', { fix: repair });
  assertMerged(p, run);
  assert.ok(!p.commitOf('BUG-SUM-10').includes('ROADMAP.md'));
  assert.equal(read(p.dir, 'ROADMAP.md'), mine);
  assert.deepEqual(run.row.uncommittedFiles, ['ROADMAP.md']);
  assert.equal(run.row.endNotes.length, 1, JSON.stringify(run.row.endNotes));
  assert.match(run.row.endNotes[0], /^1 file had changes before this build started/);
  assert.ok(run.said.some((line) => line.trim() === 'ROADMAP.md'), 'the last lines name the file');
});

test('a roadmap with earlier changes that the build changed too: nothing is merged, the draft stays, and the file is named', OPTS, async (t) => {
  const p = setup(t, 'BUG-SUM-11', ['fix', 'ship']);
  const mine = '# Roadmap\n\nmy own line\n';
  put(p.dir, 'ROADMAP.md', mine);
  const head = p.head();
  const run = await p.build('BUG-SUM-11', { fix(dir) { repair(dir); put(dir, 'ROADMAP.md', '# Roadmap\n\none of the build\n'); } });
  assert.notEqual(run.status, 'complete');
  assertKept(p, run, /ROADMAP\.md/);
  assert.equal(p.head(), head);
  assert.equal(read(p.dir, 'ROADMAP.md'), mine);
  assert.equal(read(run.receipt.cwd, 'sum.js'), ADDS, 'the work of the build is there');
});

test('A09-K7: only a file with earlier changes was changed: no commit, the staged work stays, and the build says so', OPTS, async (t) => {
  const p = setup(t, 'BUG-SUM-9', ['fix', 'ship']);
  put(p.dir, 'sum.js', MINE);
  put(p.dir, 'staged.txt', 'staged\n');
  git(p.dir, 'add', 'staged.txt');
  const [head, drafts] = [p.head(), draftsOf(p.dir)];
  const run = await p.build('BUG-SUM-9', { fix: (dir) => put(dir, 'sum.js', ADDS) });
  assertWaits(p, run, { code: 'BUG-SUM-9', head, file: 'sum.js', drafts, theirs: ADDS });
  assert.equal(git(p.dir, 'diff', '--cached', '--name-only'), 'staged.txt');
});

test('A09-K7: while a merge is open the build makes no commit, and says what to do', OPTS, async (t) => {
  const p = setup(t, 'RD-12', ['make', 'ship']);
  const head = p.head();
  put(p.dir, '.git/MERGE_HEAD', `${head}\n`);
  const run = await p.build('RD-12', { make: (dir) => put(dir, 'made.txt', 'made\n') });
  assert.notEqual(run.status, 'complete');
  assert.match(run.why(), /merge/i);
  assert.equal(p.head(), head);
  assert.equal(read(p.dir, '.git/MERGE_HEAD'), `${head}\n`, 'the open merge is as it was');
  assert.equal(git(p.dir, 'diff', '--cached', '--name-only'), '', 'nothing was staged');
  assert.notEqual(p.status('RD-12'), 'COMPLETE');
  if (run.visits.length) assert.equal(read(run.receipt.cwd, 'made.txt'), 'made\n', 'the work is saved');
  t.diagnostic(run.why().slice(0, 900));
});
