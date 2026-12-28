/** A paid run that ended well is never lost at the save or the merge: the person removes the cause and merges again, no agent runs twice. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { chmodSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { git, put, read } from './helpers/build-work.js';
import { start } from './helpers/private-case.js';
import { integrateSaved } from '../lib/build-work/actions.js';
import { listWork } from '../lib/build-work/record.js';

const DRAFT = 'docs/features/CASE-1/design.md';
const visionWriter = { updateItemStatus: async () => {} };
const mergeAgain = cwd => {
  const [work] = listWork(cwd);
  return integrateSaved({ project: cwd, id: work.id, expected: { phase: work.phase, updatedAt: work.updatedAt }, visionWriter });
};
// A held merge ends the run with its sentence. What the person then finds is the receipt.
const held = async f => { try { await f.go(); } catch (error) { assert.equal(error.code, 'BUILD_WORK_HELD', error.stack); } };
const head = cwd => git(cwd, 'rev-parse', 'HEAD');
const committed = (cwd, file) => git(cwd, 'show', 'HEAD:' + file);

/** The agent writes one file and does what the test adds. `runs` counts what was paid for. */
function build(t, more = () => {}) {
  const made = { runs: 0 };
  const f = start(t, step => {
    made.runs += 1;
    put(step.folder, 'result.txt', 'worker');
    more({ ...step, run: made.runs });
    return 'result.txt';
  });
  return Object.assign(made, f);
}

/** A commit hook that says no until the file `flag` exists. */
function hook(f, no) {
  const flag = join(f.cwd, 'cache/allowed');
  put(f.cwd, 'cache/note', '');
  put(f.cwd, '.git/hooks/pre-commit', '#!/bin/sh\n[ -e "' + flag + '" ] && exit 0\n' + no + '\n');
  chmodSync(join(f.cwd, '.git/hooks/pre-commit'), 0o755);
  return () => put(f.cwd, 'cache/allowed', '');
}

test('a document the agent changed before the person committed it is part of the result, and the text of the person is kept', async t => {
  const f = build(t, ({ folder }) => put(folder, DRAFT, 'the design as built'));
  const result = await f.go();
  assert.equal(result.status, 'complete', JSON.stringify(result));
  assert.match(committed(f.cwd, DRAFT), /the design as built$/);
  assert.equal(read(f.cwd, DRAFT), committed(f.cwd, DRAFT));
  const [work] = listWork(f.cwd);
  assert.equal(work.draftsKept[0].file, DRAFT);
  assert.equal(read(f.cwd, work.draftsKept[0].kept), 'approved input');
  assert.match(JSON.stringify(result.notes), /also changed docs\/features\/CASE-1\/design\.md/);
  assert.equal(read(f.cwd, 'local-only.md'), 'my draft');
});

test('a draft the person changed during the build holds the merge once. Asking again merges and leaves the text alone', async t => {
  const f = build(t, ({ cwd }) => put(cwd, DRAFT, 'second thoughts'));
  const base = head(f.cwd);
  await held(f);
  assert.equal(head(f.cwd), base);
  const [work] = listWork(f.cwd);
  assert.match(work.reason, /design\.md.*[Mm]erge again/s);
  await mergeAgain(f.cwd);
  assert.equal(committed(f.cwd, 'result.txt'), 'worker');
  assert.equal(read(f.cwd, DRAFT), 'second thoughts');
  assert.equal(f.runs, 1);
});

test('a draft that both changed: the result has the version of the build, the text of the person stands beside it', async t => {
  const f = build(t, ({ cwd, folder }) => { put(folder, DRAFT, 'as built'); put(cwd, DRAFT, 'second thoughts'); });
  await held(f);
  await mergeAgain(f.cwd);
  assert.match(committed(f.cwd, DRAFT), /as built$/);
  const [work] = listWork(f.cwd);
  assert.equal(read(f.cwd, work.draftsKept[0].kept), 'second thoughts');
  assert.equal(f.runs, 1);
});

test('a commit hook that refused once does not strand the build: with the cause gone the same work is merged', async t => {
  const f = build(t);
  const allow = hook(f, 'echo "the linter says no" >&2; exit 1');
  const base = head(f.cwd);
  await held(f);
  assert.equal(head(f.cwd), base);
  assert.match(listWork(f.cwd)[0].reason, /the linter says no/);
  await assert.rejects(mergeAgain(f.cwd), { status: 409, message: /the linter says no/ });
  allow();
  await mergeAgain(f.cwd);
  assert.equal(committed(f.cwd, 'result.txt'), 'worker');
  assert.equal(f.runs, 1);
});

test('a hook or a Git setting that the person repairs in the project is the one that counts at the next merge', async t => {
  const f = build(t);
  hook(f, 'echo "the linter is broken" >&2; exit 1');
  put(f.cwd, '.git/hooks/commit-msg', '#!/bin/sh\nexit 1\n');
  chmodSync(join(f.cwd, '.git/hooks/commit-msg'), 0o755);
  await held(f);
  put(f.cwd, '.git/hooks/pre-commit', '#!/bin/sh\necho repaired > .git/ran\n');
  rmSync(join(f.cwd, '.git/hooks/commit-msg'));
  git(f.cwd, 'config', 'user.name', 'Somebody Else');
  await mergeAgain(f.cwd);
  assert.equal(committed(f.cwd, 'result.txt'), 'worker');
  assert.equal(git(f.cwd, 'log', '-1', '--format=%an'), 'Somebody Else');
  assert.equal(f.runs, 1);
});

test('what the person corrects in the copy after a refused save is saved and merged with it', async t => {
  const f = build(t);
  hook(f, 'grep -q fixed result.txt || { echo "not fixed yet" >&2; exit 1; }');
  await held(f);
  put(listWork(f.cwd)[0].root, 'result.txt', 'fixed');
  await mergeAgain(f.cwd);
  assert.equal(committed(f.cwd, 'result.txt'), 'fixed');
  assert.equal(f.runs, 1);
});

test('a commit hook that takes longer than the limit is named in plain words and can be tried again', async t => {
  const f = build(t);
  const allow = hook(f, 'sleep 90');
  process.env.COMPOSE_GIT_LIMIT_MS = '9000';
  t.after(() => { delete process.env.COMPOSE_GIT_LIMIT_MS; });
  await held(f);
  const [work] = listWork(f.cwd);
  assert.doesNotMatch(work.reason, /ETIMEDOUT|spawnSync/);
  assert.match(work.reason, /9 seconds/);
  allow();
  await mergeAgain(f.cwd);
  assert.equal(committed(f.cwd, 'result.txt'), 'worker');
  assert.equal(f.runs, 1);
});

test('a draft that the person commits while the build waits does not clash with the version of the build', async t => {
  const f = build(t, ({ folder }) => put(folder, DRAFT, 'as built'));
  const allow = hook(f, 'exit 1');
  await held(f);
  allow();
  git(f.cwd, 'add', DRAFT);
  git(f.cwd, 'commit', '-qm', 'my design');
  await mergeAgain(f.cwd);
  assert.match(committed(f.cwd, DRAFT), /as built$/);
  assert.equal(committed(f.cwd, 'result.txt'), 'worker');
  assert.equal(f.runs, 1);
});

test('a build that is started again after a refused save reads the draft again, also when it is committed by now', async t => {
  const seen = [];
  const f = build(t, ({ folder }) => seen.push(existsSync(join(folder, DRAFT)) && read(folder, DRAFT)));
  const allow = hook(f, 'exit 1');
  await held(f);
  assert.equal(existsSync(join(listWork(f.cwd)[0].root, DRAFT)), false);
  allow();
  git(f.cwd, 'add', DRAFT);
  git(f.cwd, 'commit', '-qm', 'my design');
  const result = await f.go();
  assert.equal(result.status, 'complete', JSON.stringify(result));
  assert.deepEqual([...new Set(seen)], ['approved input']);
  assert.equal(committed(f.cwd, DRAFT), 'approved input');
  assert.equal(committed(f.cwd, 'result.txt'), 'worker');
});
