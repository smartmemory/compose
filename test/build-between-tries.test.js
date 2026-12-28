/**
 * test/build-between-tries.test.js: a build that needs more than one try, and a person who goes on working in the project
 * (COMP-V2-ACCEPTANCE-FIXES-1, C5-A09-5).
 *
 * The same command again goes on in the copy of the first try. A fresh start works in a new copy and keeps the first one.
 * Either way the drafts of the person are in no commit and lie in the project as they were, byte for byte.
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { integrateSaved } from '../lib/build-work/actions.js';
import { OPTS, PERSONS, assertKept, assertMerged, draftsOf, git, isRecord, lost, personWorks, project, put, read, signal } from './helpers/private-build.js';

const FAN = ['lanes', 'fan', 'fan_gate', 'check', 'ship'];
const theWork = (dir) => { put(dir, 'sum.js', 'repaired\n'); put(dir, 'sum.test.js', '// adds\n'); };
const THE_WORK = ['sum.js', 'sum.test.js'];
const own = (p, code) => p.commitOf(code).filter((file) => !isRecord(file));
const head = (p, file) => git(p.dir, 'show', `HEAD:${file}`);

/** The person works between two tries: nothing of it moves, and nothing of it is in a commit. */
async function personBetween(p, next) {
  personWorks(p.dir);
  const before = draftsOf(p.dir);
  assert.deepEqual(Object.keys(before), PERSONS);
  const run = await next();
  assert.deepEqual(draftsOf(p.dir), before, 'the drafts of the person lie there as before, the index included');
  return run;
}

// 1. The same command again, and a fresh start

for (const [kind, code] of [['a bug fix', 'BUG-TRY-1'], ['a feature', 'TRY-3']]) {
  test(`${kind}, the same command again: the work of both tries is merged, what the person did in between is not`, OPTS, async (t) => {
    const p = project(t, { codes: [code] });
    const first = await p.failed(code, { make: theWork, check: lost });
    assertKept(p, first, /agent was lost/);
    assert.equal(read(p.dir, 'sum.js'), 'sum.js: first\n', 'nothing of a failed try is in the project');
    let found;
    const run = await personBetween(p, () => p.completed(code, { make: (dir) => { found = read(dir, 'sum.js'); put(dir, 'second.js', 'try two\n'); } }));
    assertMerged(p, run);
    assert.equal(run.receipt.id, first.receipt.id, 'the same copy');
    assert.equal(found, 'repaired\n', 'the second try sees the work of the first');
    assert.deepEqual(own(p, code), ['second.js', ...THE_WORK]);
    assert.equal(head(p, 'sum.js'), 'repaired');
    assert.equal(p.receipts(code).length, 1);
    assert.equal(p.commits(code).length, 1);
  });

  test(`${kind}, a fresh start: it begins at the last commit, the first copy is kept and named, the drafts stay`, OPTS, async (t) => {
    const p = project(t, { codes: [code] });
    const first = await p.failed(code, { make: theWork, check: lost });
    let found;
    const run = await personBetween(p, () => p.completed(code, { make: (dir) => { found = existsSync(join(dir, 'sum.test.js')); put(dir, 'second.js', 'try two\n'); } }, { fresh: true }));
    assertMerged(p, run);
    assert.equal(found, false, 'a fresh start does not see the files of the first try');
    assert.deepEqual(own(p, code), ['second.js']);
    const kept = p.receipts(code).find(({ id }) => id === first.receipt.id);
    assert.equal(kept.phase, 'retained');
    assert.equal(read(kept.cwd, 'sum.js'), 'repaired\n', 'the work of the first try is not lost');
    assert.ok(run.said.some((line) => line.includes(kept.id) || line.includes(kept.root)), run.said.join('\n'));
  });
}

test('a new try changes what the first one wrote: the last version is merged', OPTS, async (t) => {
  const p = project(t, { codes: ['BUG-TRY-2'] });
  await p.failed('BUG-TRY-2', { make: theWork, check: lost });
  const run = await p.completed('BUG-TRY-2', { make: (dir) => put(dir, 'sum.js', `${read(dir, 'sum.js')}and better\n`) });
  assertMerged(p, run);
  assert.deepEqual(own(p, 'BUG-TRY-2'), THE_WORK);
  assert.equal(head(p, 'sum.js'), 'repaired\nand better');
});

test('several failed tries: the commit holds the work of each, and nothing the person did during or after them', OPTS, async (t) => {
  const p = project(t, { codes: ['BUG-TRY-5'] });
  await p.failed('BUG-TRY-5', { make: (dir) => { put(dir, 'one.js', '1\n'); put(p.dir, 'mine-1.txt', 'during\n'); }, check: lost });
  put(p.dir, 'old.txt', 'between\n');
  await p.failed('BUG-TRY-5', { make: (dir) => put(dir, 'two.js', '2\n'), check: lost });
  put(p.dir, 'mine-2.txt', 'after\n');
  const before = draftsOf(p.dir);
  const run = await p.completed('BUG-TRY-5', { make: (dir) => put(dir, 'three.js', '3\n') });
  assertMerged(p, run);
  assert.deepEqual(own(p, 'BUG-TRY-5'), ['one.js', 'three.js', 'two.js']);
  assert.deepEqual(draftsOf(p.dir), before);
  assert.deepEqual(Object.keys(before), ['mine-1.txt', 'mine-2.txt', 'old.txt']);
});

test('what the first try left staged, unstaged or wrote again as it was is merged', OPTS, async (t) => {
  const p = project(t, { codes: ['BUG-TRY-7'] });
  await p.failed('BUG-TRY-7', { make: (dir) => { theWork(dir); git(dir, 'add', 'sum.js'); put(dir, 'old.txt', 'x\n'); put(dir, 'old.txt', 'old.txt: first\n'); }, check: lost });
  const run = await p.completed('BUG-TRY-7');
  assertMerged(p, run);
  assert.deepEqual(own(p, 'BUG-TRY-7'), THE_WORK);
});

test('a file staged in one version and saved in another is held for review with both, and merged once one is chosen', OPTS, async (t) => {
  const p = project(t, { codes: ['TRY-7'] });
  const base = p.head();
  const first = await p.build('TRY-7', { make: (dir) => { theWork(dir); git(dir, 'add', '-A'); put(dir, 'sum.js', 'repaired, then changed\n'); } });
  assertKept(p, first);
  assert.match(first.why(), /different staged and working versions of sum\.js/);
  assert.notEqual(first.status, 'complete');
  assert.notEqual(p.status('TRY-7'), 'COMPLETE');
  assert.equal(p.head(), base);
  assert.equal(git(first.receipt.cwd, 'show', ':sum.js'), 'repaired');
  assert.equal(read(first.receipt.cwd, 'sum.js'), 'repaired, then changed\n');
  const run = await p.completed('TRY-7', { check: (dir) => git(dir, 'add', '-A') });
  assertMerged(p, run);
  assert.deepEqual(own(p, 'TRY-7'), THE_WORK);
  assert.equal(head(p, 'sum.js'), 'repaired, then changed');
});

// 2. The person and the build at one file

test('the person changed files of the first try too: the merge is held, nothing is lost, and it needs no second agent', OPTS, async (t) => {
  const p = project(t, { codes: ['BUG-TRY-6'] });
  await p.failed('BUG-TRY-6', { make: (dir) => { theWork(dir); put(dir, 'old.txt', 'of the build\n'); }, check: lost });
  put(p.dir, 'sum.js', 'my own repair\n');
  put(p.dir, 'sum.test.js', 'my own test\n');
  put(p.dir, 'staged.txt', 'mine\n');
  git(p.dir, 'add', 'sum.js', 'staged.txt');
  const before = draftsOf(p.dir);
  const base = p.head();
  const run = await p.build('BUG-TRY-6');
  assertKept(p, run, /sum\.js/);
  assert.notEqual(run.status, 'complete');
  assert.deepEqual(draftsOf(p.dir), before);
  assert.equal(p.head(), base);
  assert.equal(read(run.receipt.cwd, 'sum.js'), 'repaired\n');

  git(p.dir, 'rm', '-qf', '--cached', 'staged.txt');
  git(p.dir, 'checkout', '-q', 'HEAD', '--', 'sum.js');
  rmSync(join(p.dir, 'sum.test.js'));
  const visits = run.visits.length;
  const { work } = await integrateSaved({ project: p.dir, id: run.receipt.id, expected: { phase: run.receipt.phase, updatedAt: run.receipt.updatedAt } });
  assert.equal(run.visits.length, visits, 'no agent ran for the merge');
  assert.equal(work.phase, 'removed');
  assert.deepEqual(own(p, 'BUG-TRY-6'), ['old.txt', ...THE_WORK]);
  assert.equal(read(p.dir, 'staged.txt'), 'mine\n');
});

for (const [name, file, text] of [['another file', 'mine.txt', 'mine\n'], ['another place of the same file', 'shared.js', '1\n2\n3\n4\n5\n6\n7\n8 mine\n']]) {
  test(`the person commits between two tries (${name}): both changes are on the branch, each in its own commit`, OPTS, async (t) => {
    const p = project(t, { codes: ['BUG-TRY-8'], files: { 'shared.js': '1\n2\n3\n4\n5\n6\n7\n8\n' } });
    await p.failed('BUG-TRY-8', { make: (dir) => put(dir, 'shared.js', '1 build\n2\n3\n4\n5\n6\n7\n8\n'), check: lost });
    put(p.dir, file, text);
    git(p.dir, 'add', '--', file);
    git(p.dir, 'commit', '-qm', 'my own');
    const mine = p.head();
    const run = await p.completed('BUG-TRY-8');
    assertMerged(p, run);
    assert.equal(head(p, 'shared.js'), `1 build\n2\n3\n4\n5\n6\n7\n8${file === 'shared.js' ? ' mine' : ''}`);
    assert.equal(`${head(p, file)}\n`, file === 'shared.js' ? text.replace('1\n', '1 build\n') : text);
    assert.ok(git(p.dir, 'branch', '--contains', mine).includes('main'), 'the commit of the person is untouched');
    assert.notEqual(run.receipt.delivery.commit, mine);
    assert.deepEqual(draftsOf(p.dir), {});
  });
}

for (const [name, code, all] of [['a feature, one file', 'TRY-C1', false], ['a feature, everything that lies there', 'TRY-C2', true],
  ['a bug fix, one file', 'BUG-TRY-C3', false], ['a bug fix, everything that lies there', 'BUG-TRY-C4', true]]) {
  test(`a build without changes: the commit the person made after the failed try is not named as its own (${name})`, OPTS, async (t) => {
    const p = project(t, { codes: [code] });
    await p.failed(code, { check: lost });
    put(p.dir, 'mine.txt', 'mine\n');
    git(p.dir, 'add', ...(all ? ['-A'] : ['mine.txt']));
    git(p.dir, 'commit', '-qm', 'my own');
    const mine = p.head();
    const run = await p.completed(code);
    assert.equal(p.head(), mine, 'this build made no commit');
    assert.equal(run.receipt.delivery ?? null, null);
    assert.match(run.row.endNotes.join('\n'), /This build made no commit/);
    if (!code.startsWith('BUG-')) {
      assert.notEqual(p.status(code), 'COMPLETE');
      assert.ok(!read(p.dir, `docs/features/${code}/feature.json`).includes(mine), 'the record does not name that commit');
    }
  });
}

// 3. Steps side by side

test('an edit after the parallel steps is merged with their work', OPTS, async (t) => {
  const p = project(t, { codes: ['TRY-4'], steps: FAN });
  const run = await p.completed('TRY-4', { fan: theWork, check: (dir) => put(dir, 'sum.js', `${read(dir, 'sum.js')}and checked\n`) });
  assertMerged(p, run);
  assert.deepEqual(own(p, 'TRY-4'), THE_WORK);
  assert.equal(head(p, 'sum.js'), 'repaired\nand checked');
});

for (const [name, code, fan, files] of [
  ['makes the same again', 'TRY-F1', theWork, THE_WORK],
  ['writes it otherwise', 'TRY-F2', (dir) => put(dir, 'sum.js', 'repaired in another way\n'), ['sum.js']],
  ['makes nothing', 'TRY-F3', () => {}, null],
]) {
  test(`a fresh start after parallel steps that had brought their work together ${name}`, OPTS, async (t) => {
    const p = project(t, { codes: [code], steps: FAN });
    const first = await p.failed(code, { fan: theWork, check: lost });
    assert.equal(read(first.receipt.cwd, 'sum.js'), 'repaired\n', 'the parallel work was brought into the copy');
    const base = p.head();
    const run = await personBetween(p, () => p.completed(code, { fan }, { fresh: true }));
    if (files) { assertMerged(p, run); assert.deepEqual(own(p, code), files); } else {
      assert.equal(p.head(), base);
      assert.equal(run.result.completionHeld, true);
      assert.match(run.row.endNotes.join('\n'), /This build made no commit/);
    }
    assert.equal(p.receipts(code).find(({ id }) => id === first.receipt.id).phase, 'retained');
  });
}

// 4. Tries that ended without a word

const DEAD = `
import { appendFileSync, writeFileSync } from 'node:fs';
import { runBuild } from ${JSON.stringify(new URL('../lib/build.js', import.meta.url).href)};
import { runBuildWithAgentFactory } from ${JSON.stringify(new URL('./helpers/ts-agent-harness.js', import.meta.url).href)};
const agent = (_type, { cwd } = {}) => ({ async *run(prompt) {
  if (/step "make"/.test(prompt)) writeFileSync(cwd + '/sum.js', 'repaired\\n');
  else { writeFileSync(cwd + '/half.js', 'half done\\n'); process.kill(process.pid, 'SIGKILL'); await new Promise(() => {}); }
  yield { type: 'assistant', content: JSON.stringify({ phase: 'x', artifact: 'x', outcome: 'complete', summary: 'done' }) };
}, interrupt() {}, get isRunning() { return false; } });
await runBuildWithAgentFactory(runBuild, 'BUG-TRY-9', { cwd: process.argv[1], connectorFactory: agent, description: 'x', skipTriage: true, gateOpts: { nonInteractive: true }, template: 'bug-fix', mode: 'bug' });
`;

test('a try whose program was killed: its copy is found again, and the drafts of the person are not', OPTS, async (t) => {
  const p = project(t, { codes: ['BUG-TRY-9'] });
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const dead = spawnSync(process.execPath, ['--input-type=module', '-e', DEAD, p.dir], { env, encoding: 'utf8', timeout: 40_000 });
  assert.equal(dead.signal, 'SIGKILL', dead.stderr);
  const [left] = p.receipts('BUG-TRY-9');
  assert.equal(read(left.cwd, 'half.js'), 'half done\n');
  const run = await personBetween(p, () => p.completed('BUG-TRY-9', { check: (dir) => rmSync(join(dir, 'half.js'), { force: true }) }));
  assertMerged(p, run);
  assert.equal(run.receipt.id, left.id);
  assert.deepEqual(own(p, 'BUG-TRY-9'), ['sum.js']);
});

for (const [name, spoil] of [['cannot be read', (note) => writeFileSync(note, '{"root":')], ['is gone', (note) => rmSync(note)]]) {
  test(`the receipt of the first try ${name}: nothing of unknown origin is merged, and its copy is not deleted`, OPTS, async (t) => {
    const p = project(t, { codes: ['BUG-TRY-10'] });
    const first = await p.failed('BUG-TRY-10', { make: theWork, check: lost });
    t.after(() => rmSync(join(first.receipt.root, '..'), { recursive: true, force: true }));
    spoil(join(p.dir, '.compose/data/build-work', `${first.receipt.id}.json`));
    const run = await personBetween(p, () => p.build('BUG-TRY-10', { check: (dir) => put(dir, 'second.js', 'try two\n') }, { fresh: true }));
    if (run.status === 'complete') assert.deepEqual(own(p, 'BUG-TRY-10'), ['second.js']);
    else assert.match(run.why(), /receipt/);
    assert.equal(read(first.receipt.cwd, 'sum.js'), 'repaired\n');
  });
}

test('a start that died before its run existed made nothing: the next one works and leaves the drafts alone', OPTS, async (t) => {
  const p = project(t, { codes: ['BUG-TRY-12'] });
  const text = read(p.dir, 'pipelines/bug-fix.stratum.yaml');
  const commit = (body) => { put(p.dir, 'pipelines/bug-fix.stratum.yaml', body); git(p.dir, 'commit', '-qam', 'the workflow'); };
  commit('no workflow\n');
  const first = await p.failed('BUG-TRY-12');
  assert.deepEqual(first.visits, []);
  commit(text);
  const run = await personBetween(p, () => p.completed('BUG-TRY-12', { make: theWork }));
  assertMerged(p, run);
  assert.deepEqual(own(p, 'BUG-TRY-12'), THE_WORK);
});

test('a build stopped by a signal keeps its copy, goes on in it, and leaves no listener behind', OPTS, async (t) => {
  const p = project(t, { codes: ['BUG-TRY-13'] });
  const others = new Set(process.listeners('exit'));
  const exited = signal();
  const exit = t.mock.method(process, 'exit', () => exited.set());
  const first = await p.build('BUG-TRY-13', { make: theWork, check: async () => { process.emit('SIGINT'); await exited.reached; lost(); } });
  exit.mock.restore();
  assert.notEqual(first.status, 'complete');
  assert.equal(p.receipts('BUG-TRY-13').length, 1);
  assert.equal(read(p.dir, 'sum.js'), 'sum.js: first\n');
  const run = await personBetween(p, () => p.completed('BUG-TRY-13'));
  assertMerged(p, run);
  assert.deepEqual(own(p, 'BUG-TRY-13'), THE_WORK);
  assert.deepEqual(process.listeners('exit').filter((listener) => !others.has(listener)), [], 'nothing of an ended build waits for the end of the program');
});
