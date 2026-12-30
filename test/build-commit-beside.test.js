/**
 * test/build-commit-beside.test.js: builds side by side, and whose work is in whose commit
 * (COMP-V2-ACCEPTANCE-FIXES-1, fix27; report-fix20.md, open point 1).
 *
 * The commit of one feature held the documents of another one and the records of three bug fixes, without a word. Now each
 * build has its own copy. Documents that all items share: test/build-shared-documents.test.js.
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { discardSaved } from '../lib/build-work/actions.js';
import { OPTS, PERSONS, assertKept, assertMerged, draftsOf, git, isRecord, lost, personWorks, project, put, read, signal } from './helpers/private-build.js';
import { files, makes, sideBySide, source } from './helpers/private-pairs.js';

const own = (p, code) => p.commitOf(code).filter((file) => !isRecord(file));
const bothMerged = (p, ...runs) => { for (const run of runs) { assert.equal(run.status, 'complete', run.why()); assertMerged(p, run); assert.ok(!run.result.completionHeld, run.why()); } };

// 1. Each commit holds its own work, whoever ends first and whatever the agents say. No code of Compose reads these reports, so one
// pair with wrong ones is enough.

const REPORTS = {
  right: (code) => (dir, tell) => { makes(code)(dir); for (const file of files(code)) tell('Write', { file_path: join(dir, file) }); },
  'of the files of the other': (code, other, p) => (dir, tell) => { makes(code)(dir); for (const file of files(other)) { tell('Write', { file_path: join(p.dir, file) }); tell('Write', { file_path: join(dir, file) }); } },
};
for (const [first, second, told] of [['FE-1', 'FE-2', ['right', 'of the files of the other']], ['FE-1', 'BUG-1', ['right']], ['BUG-1', 'FE-1', ['right']]]) {
  for (const reports of told) {
    const work = REPORTS[reports];
    test(`two at once: ${first} ends while ${second} is at work (reports: ${reports}), each commit holds its own work`, OPTS, async (t) => {
      const p = project(t, { codes: ['FE-1', 'FE-2', 'BUG-1'] });
      let seen;
      const { one, two } = await sideBySide(p, first, second, {
        works: { [first]: work(first, second, p), [second]: work(second, first, p) },
        late: (dir) => { seen = existsSync(join(dir, source(first))); },
      });
      bothMerged(p, one, two);
      assert.equal(seen, false, 'the second goes on in the project as it was when it began');
      assert.notEqual(one.receipt.id, two.receipt.id);
      assert.deepEqual(own(p, first), files(first));
      assert.deepEqual(own(p, second), files(second));
      for (const code of [first, second]) for (const file of files(code)) assert.ok(git(p.dir, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').includes(file), file);
      for (const code of ['FE-1', 'FE-2']) assert.equal(p.status(code), [first, second].includes(code) ? 'COMPLETE' : 'PLANNED');
      assert.deepEqual(draftsOf(p.dir), {});
    });
  }
}

test('one ends while the other is writing: a half-written file is seen by nobody, and the whole one is merged later', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1', 'FE-2'] });
  let found;
  const { one, two } = await sideBySide(p, 'FE-1', 'FE-2', {
    works: {
      'FE-1': (dir, tell) => { tell('Bash', { command: 'node scripts/generate.js' }); makes('FE-1')(dir); found = existsSync(join(dir, 'other.js')); },
      'FE-2': (dir, tell) => { tell('Write', { file_path: join(dir, 'other.js') }); put(dir, 'other.js', 'unfinished'); },
    },
    between: () => { assert.equal(existsSync(join(p.dir, 'other.js')), false); assert.equal(git(p.dir, 'log', '--all', '-S', 'unfinished', '--format=%h'), ''); },
    late: (dir) => put(dir, 'other.js', 'completed'),
  });
  bothMerged(p, one, two);
  assert.equal(found, false);
  assert.deepEqual(own(p, 'FE-1'), files('FE-1'));
  assert.deepEqual(own(p, 'FE-2'), ['other.js']);
  assert.equal(git(p.dir, 'show', 'HEAD:other.js'), 'completed');
});

// 2. A build that broke off

test('leftovers of a failed build are not in the commit of the next item, and hold nobody back', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1', 'FE-2'] });
  const broken = await p.failed('FE-2', { make: makes('FE-2'), check: lost });
  const one = await p.completed('FE-1', { make: makes('FE-1') });
  bothMerged(p, one);
  assert.deepEqual(own(p, 'FE-1'), files('FE-1'));
  assert.equal(p.status('FE-1'), 'COMPLETE');
  assert.equal(read(broken.receipt.cwd, source('FE-2')), 'FE-2\n', 'the work of the stopped build lies in its own copy');

  const { id } = broken.receipt;
  const { phase, updatedAt } = p.receipts('FE-2')[0];
  await discardSaved({ project: p.dir, id, expected: { phase, updatedAt }, confirm: id });
  assert.equal(existsSync(broken.receipt.root), false);
  assert.equal(read(p.dir, source('FE-1')), 'FE-1\n');
});

for (const [how, options] of [['resumed', {}], ['started anew', { fresh: true }]]) {
  for (const when of ['before the other began', 'while the other was at work']) {
    test(`a build that broke off ${when} and is ${how} after the other was merged commits its own work`, OPTS, async (t) => {
      const p = project(t, { codes: ['FE-1', 'FE-2'] });
      const breaks = () => p.failed('FE-1', { make: makes('FE-1'), check: lost });
      let broken;
      if (when.startsWith('before')) broken = await breaks();
      const two = await p.completed('FE-2', { make: async (dir) => { if (when.startsWith('while')) broken = await breaks(); makes('FE-2')(dir); } });
      assert.deepEqual(own(p, 'FE-2'), files('FE-2'));
      const one = await p.completed('FE-1', options.fresh ? { make: makes('FE-1') } : {}, options);
      bothMerged(p, two, one);
      assert.equal(one.receipt.id === broken.receipt.id, !options.fresh);
      assert.deepEqual(own(p, 'FE-1'), files('FE-1'));
      assert.equal(git(p.dir, 'show', `HEAD:${source('FE-2')}`), 'FE-2');
    });
  }
}

// 3. One file, two builds

const LINES = '1\n2\n3\n4\n5\n6\n7\n8\n9\n';
for (const [first, second] of [['FE-1', 'FE-2'], ['FE-2', 'FE-1']]) {
  test(`both change one file at different places and ${first} ends first: both changes are on the branch`, OPTS, async (t) => {
    const p = project(t, { codes: ['FE-1', 'FE-2'], files: { 'shared.js': LINES } });
    const { one, two } = await sideBySide(p, first, second, { works: {
      'FE-1': (dir) => put(dir, 'shared.js', LINES.replace('1', 'one')), 'FE-2': (dir) => put(dir, 'shared.js', LINES.replace('9', 'nine')),
    } });
    bothMerged(p, one, two);
    assert.equal(read(p.dir, 'shared.js'), LINES.replace('1', 'one').replace('9', 'nine'));
    assert.deepEqual(draftsOf(p.dir), {});
  });

  test(`both change the same line, one by a command, and ${first} ends first: ${second} is held with both sides named, and nothing is lost`, OPTS, async (t) => {
    const p = project(t, { codes: ['FE-1', 'FE-2'], files: { 'shared.js': LINES } });
    const change = (code) => (dir) => { makes(code)(dir); put(dir, 'shared.js', LINES.replace('5', code)); };
    const { one, two } = await sideBySide(p, first, second, { works: { 'FE-1': change('FE-1'), 'FE-2': change('FE-2') } });
    bothMerged(p, one);
    assert.notEqual(two.status, 'complete');
    assertKept(p, two, /shared\.js/);
    assert.deepEqual(two.receipt.conflict.files, ['shared.js']);
    assert.ok(two.receipt.conflict.ours && two.receipt.conflict.theirs, JSON.stringify(two.receipt.conflict));
    assert.notEqual(p.status(second), 'COMPLETE');
    assert.equal(p.status(first), 'COMPLETE');
    assert.equal(read(p.dir, 'shared.js'), LINES.replace('5', first));
    assert.equal(git(two.receipt.cwd, 'show', `${two.receipt.seal.commit}:shared.js`), LINES.replace('5', second).trimEnd());
    assert.deepEqual(draftsOf(p.dir), {}, 'no conflict marks in the project');
  });
}

// 4. A person beside two builds

test('what a person changes beside two builds is in neither commit and stays as it is', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1', 'BUG-1'] });
  put(p.dir, 'before.txt', 'mine\n');
  let before;
  const { one, two } = await sideBySide(p, 'FE-1', 'BUG-1', {
    works: { 'FE-1': (dir) => { makes('FE-1')(dir); personWorks(p.dir); before = draftsOf(p.dir); } },
    late: (dir) => put(dir, 'src/more.js', 'more\n'),
  });
  bothMerged(p, one, two);
  assert.deepEqual(own(p, 'FE-1'), files('FE-1'));
  assert.deepEqual(own(p, 'BUG-1'), [...files('BUG-1'), 'src/more.js']);
  assert.deepEqual(Object.keys(before), ['before.txt', ...PERSONS]);
  assert.deepEqual(draftsOf(p.dir), before);
});

test('a build alone commits all it made, also a document in the folder of an item that no build is at', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1', 'FE-2'], files: { 'docs/features/FE-2/plan.md': '# FE-2\n' } });
  const run = await p.completed('FE-1', { make: (dir) => { makes('FE-1')(dir); put(dir, 'docs/features/FE-2/plan.md', '# FE-2, and what FE-1 adds\n'); } });
  bothMerged(p, run);
  assert.deepEqual(own(p, 'FE-1'), ['docs/features/FE-1/plan.md', 'docs/features/FE-2/plan.md', 'src/fe-1.js']);
  assert.deepEqual(p.commitOf('FE-1').filter((file) => file.includes('FE-2') && file.endsWith('.json')), [], 'the record of the other item is not in it');
});

test('the documents of a New that is at work are not in the commit of a build', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1'] });
  put(p.dir, '.compose/data/build-records/new-1.json', JSON.stringify({ featureCode: 'shop', flowId: 'new-1', mode: 'new', pipeline: 'new', status: 'running', pid: process.pid, startedAt: new Date().toISOString() }));
  const run = await p.completed('FE-1', { make: (dir) => { makes('FE-1')(dir); put(p.dir, 'docs/discovery/research.md', '# research\n'); } });
  bothMerged(p, run);
  assert.deepEqual(own(p, 'FE-1'), files('FE-1'));
  assert.equal(read(p.dir, 'docs/discovery/research.md'), '# research\n');
});

test('two starts of the same item at once: one works, the other is refused before any agent runs', OPTS, async (t) => {
  const p = project(t, { codes: ['FE-1'] });
  const [at, go] = [signal(), signal()];
  const one = p.build('FE-1', { make: async (dir) => { makes('FE-1')(dir); at.set(); await go.reached; } });
  await at.reached;
  const two = await p.build('FE-1', { make: makes('FE-1') }).finally(go.set);
  assert.notEqual(two.status, 'complete');
  assert.deepEqual(two.visits, []);
  bothMerged(p, await one);
  assert.equal(p.receipts('FE-1').length, 1);
});
