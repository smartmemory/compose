// A receipt need not change when someone edits a private folder or commits to the destination.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { project, testedProject, fixtureWork, git, put, read } from './helpers/build-work.js';
import { discardSaved, integrateSaved } from '../lib/build-work/actions.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { readWorkContents } from '../server/build-work-read.js';

delete process.env.NODE_TEST_CONTEXT; // the project of a fixture runs its own tests

function saved(t, root = project(t)) {
  const work = fixtureWork(t, root);
  put(work.root, 'app/first', 'saved revision\n');
  sealWork(work);
  checkpoint(work, 'retained', { status: 'complete', ready: { description: 'Saved revision', testsAttested: 'passed', tracksRecord: false } });
  const inspect = () => readWorkContents(root, work.id);
  const request = (merge = false) => {
    const { copyRevision, destination } = inspect();
    return { project: root, id: work.id, expected: { phase: work.phase, updatedAt: work.updatedAt, copyRevision,
      ...(merge && { destination }) } };
  };
  return { root, work, inspect, request };
}

test('the exact contents matter even when the file list, size and receipt are unchanged', async t => {
  const { root, work, request } = saved(t);
  put(work.root, 'draft', 'first');
  const seen = { ...request(), confirm: work.id };
  put(work.root, 'draft', 'later');
  await assert.rejects(discardSaved(seen), { status: 409, message: /copy changed/i });
  assert.equal(read(work.root, 'draft'), 'later');
  assert.equal(readWork(root, work.id).updatedAt, seen.expected.updatedAt);
  const again = { ...request(), confirm: work.id };
  await discardSaved(again);
  assert.ok(!existsSync(work.root));
  assert.ok(readWork(root, work.id).discarded);
  assert.ok((await discardSaved(again)).repeated);
  assert.equal(read(root, 'app/first'), 'base\n');
});

test('a new destination commit needs a new inspection before integration', async t => {
  const { root, work, request, inspect } = saved(t);
  const seen = request(true);
  put(root, 'other', 'new destination\n');
  git(root, 'add', 'other');
  git(root, 'commit', '-qm', 'Independent project change');
  const tip = git(root, 'rev-parse', 'HEAD');
  await assert.rejects(integrateSaved(seen), { status: 409, message: /destination changed/i });
  assert.equal(read(root, 'app/first'), 'base\n');
  assert.equal(git(root, 'rev-parse', 'HEAD'), tip);
  assert.equal(read(work.root, 'app/first'), 'saved revision\n');
  const next = inspect();
  assert.equal(next.destination, tip);
  assert.deepEqual(next.projectChanges.files, ['other']);
  assert.equal(next.copyRevision, seen.expected.copyRevision);
});

test('the project is unchanged when someone edits the reviewed copy before a merge', async t => {
  const { root, work, request } = saved(t);
  const seen = request(true);
  put(work.root, 'app/first', 'local correction\n');
  await assert.rejects(integrateSaved(seen), { status: 409, message: /copy changed/i });
  assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
  assert.equal(read(work.root, 'app/first'), 'local correction\n');
  assert.equal(readWork(root, work.id).updatedAt, seen.expected.updatedAt);
});

test('inspection accounts for the undisplayed tail, staged edits and a link as a link', t => {
  const { root, work, inspect } = saved(t);
  for (let i = 0; i < 55; i++) put(work.root, 'changes/' + i, 'first');
  const a = inspect();
  assert.equal(a.files.length, 50);
  assert.equal(a.count, 56);
  assert.match(a.copyRevision, /^[a-f0-9]{64}$/);
  assert.equal(inspect().copyRevision, a.copyRevision);
  put(work.root, 'changes/9', 'later');
  const b = inspect();
  assert.deepEqual(a.files, b.files);
  assert.notEqual(a.copyRevision, b.copyRevision);
  git(work.root, 'add', 'changes/9');
  const c = inspect();
  assert.notEqual(b.copyRevision, c.copyRevision);
  const link = join(work.root, 'notes');
  symlinkSync(join(root, 'other'), link);
  const linked = inspect().copyRevision;
  put(root, 'other', 'external working draft');
  assert.equal(inspect().copyRevision, linked);
  unlinkSync(link);
  symlinkSync('app/first', link);
  assert.notEqual(inspect().copyRevision, linked);
});

test('a folder reported missing cannot be discarded if it comes back', async t => {
  const { root, work, request } = saved(t);
  const seen = request();
  seen.expected.copyRevision = 'absent';
  await assert.rejects(discardSaved({ ...seen, confirm: work.id }), { status: 409, message: /restored folder/ });
  assert.equal(readWork(root, work.id).phase, 'retained');
  assert.equal(read(work.root, 'app/first'), 'saved revision\n');
});

test('the command line binds a review to one operation, one copy and one destination', async t => {
  const { runBuildsCommand } = await import('../lib/builds-cli.js');
  const { root, work } = saved(t);
  const commands = [], errors = [];
  const run = (...args) => runBuildsCommand(root, args, { say: s => commands.push(s), warn: s => errors.push(s) });
  const inspect = async () => {
    assert.equal(await run('inspect', work.id, '--json'), 0);
    return JSON.parse(commands.pop());
  };
  const first = await inspect();
  assert.deepEqual(first.files, ['app/first']);
  assert.equal(first.destination, work.base);
  assert.equal(await run('discard', work.id, '--review', first.mergeReview, '--yes'), 1);
  assert.equal(await run('discard', work.id, '--review=' + first.discardReview, '--yes'), 1);
  assert.equal(await run('discard', work.id, '--yes', '--review'), 1);
  assert.equal(await run('discard', work.id, '--yes', '--review', first.discardReview, '--review', first.discardReview), 1);
  put(root, 'other', 'committed while looking');
  git(root, 'add', 'other');
  git(root, 'commit', '-qm', 'Destination changed');
  assert.equal(await run('merge', work.id, '--review', first.mergeReview), 1);
  assert.equal(read(root, 'app/first'), 'base\n');
  put(work.root, 'draft', 'new draft');
  assert.equal(await run('discard', work.id, '--review', first.discardReview, '--yes'), 1);
  assert.equal(read(work.root, 'draft'), 'new draft');
  const latest = await inspect();
  assert.deepEqual(latest.projectChanges, ['other']);
  assert.equal(await run('discard', work.id, '--review', latest.discardReview, '--yes'), 0);
  assert.equal(await run('discard', work.id, '--review', latest.discardReview, '--yes'), 0);
  assert.match(commands.pop(), /already discarded/);
  assert.equal(errors.length, 6);
});

test('an intervening commit during the tests never changes which destination the person accepted', async t => {
  const root = testedProject(t);
  const { work, request } = saved(t, root);
  put(root, 'other', 'first change');
  // The project's own test runs until the other commit is there: after the inspection was checked, before the branch moves.
  put(work.root, 'saved.test.cjs', `const fs = require('node:fs');
require('node:test')('the project moves while it is tested', async () => {
  fs.mkdirSync('cache', { recursive: true });
  fs.writeFileSync('cache/testing', '');
  const end = Date.now() + 20000;
  while (!fs.existsSync(${JSON.stringify(join(root, '.git/late-commit-done'))})) {
    if (Date.now() > end) throw new Error('no late commit');
    await new Promise(done => setTimeout(done, 20));
  }
});
`);
  git(root, 'commit', '-qam', 'First change');
  // A person in another program: Compose waits for the test without turning to anything else, and the test may not write here.
  const person = spawn('sh', ['-c', 'n=0; while [ ! -e "$1/cache/testing" ] && [ $n -lt 600 ]; do sleep 0.05; n=$((n+1)); done; ' +
    'printf "new work" > late && git add late && git commit -qm "Late change" && touch .git/late-commit-done', 'sh', work.root], { cwd: root, stdio: 'ignore' });
  t.after(() => person.kill());
  await assert.rejects(integrateSaved(request(true)), { status: 409, message: /destination changed/i });
  assert.equal(readWork(root, work.id).testProof.testsAttested, 'passed');
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Late change');
  assert.equal(read(root, 'late'), 'new work');
  assert.equal(read(root, 'app/first'), 'base\n');
  assert.ok(!readWork(root, work.id).delivery);
});

test('a reviewed merge delivers the inspected copy once, and the receipt says so after a restart', async t => {
  const root = testedProject(t);
  const { work, request } = saved(t, root);
  const other = fixtureWork(t, root, 'TEST-2');
  put(other.root, 'draft', 'another build');
  put(root, 'notes', 'my own draft');
  const seen = request(true);
  const { work: merged } = await integrateSaved(seen);
  assert.equal(merged.delivery.testDecision, 'passed');
  assert.equal(read(root, 'app/first'), 'saved revision\n');
  const script = "import('./lib/build-work/record.js').then(({ readWork }) => console.log(JSON.stringify(readWork(" + JSON.stringify(root) + ', ' + JSON.stringify(work.id) + '))))';
  const restarted = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' }));
  assert.equal(restarted.delivery.commit, git(root, 'rev-parse', 'HEAD'));
  assert.ok((await integrateSaved(seen)).repeated);
  assert.equal(git(root, 'rev-parse', 'HEAD'), restarted.delivery.commit);
  assert.equal(read(root, 'notes'), 'my own draft');
  assert.equal(read(other.root, 'draft'), 'another build');
});

test('a review never approves a merge without tests; the exact commit does, after another inspection', async t => {
  const { runBuildsCommand } = await import('../lib/builds-cli.js');
  const { root, work } = saved(t);
  const said = [], warned = [];
  const run = (...args) => runBuildsCommand(root, args, { say: line => said.push(line), warn: line => warned.push(line) });
  const inspect = async () => { await run('inspect', work.id, '--json'); return JSON.parse(said.pop()); };
  const first = await inspect();
  assert.equal(first.approval, undefined);
  assert.equal(await run('merge', work.id, '--review', first.mergeReview), 1);
  assert.match(warned.at(-1), /inspect it again first/);
  assert.equal(read(root, 'app/first'), 'base\n');
  const next = await inspect();
  assert.equal(next.approval.withoutTests, 'no-command');
  assert.equal(await run('merge', work.id, '--review', first.mergeReview, '--approve', next.approval.commit), 1);
  assert.match(warned.at(-1), /review does not match/);
  await run('inspect', work.id);
  const command = 'compose builds merge ' + work.id + ' --review ' + next.mergeReview;
  assert.ok(said.at(-1).includes('To run the tests again: ' + command + '\n'));
  assert.ok(said.at(-1).includes('To approve this revision without tests: ' + command + ' --approve ' + next.approval.commit));
  assert.equal(await run('merge', work.id, '--review', next.mergeReview, '--approve', next.approval.commit), 0);
  assert.equal(readWork(root, work.id).delivery.testDecision, 'person');
});

test('an edit that lands while the project checks run is never merged as reviewed', async t => {
  const root = testedProject(t);
  const work = fixtureWork(t, root);
  put(work.root, 'app/first', 'reviewed\n');
  // not saved yet: the checks of the ship step run again before the copy is sealed
  checkpoint(work, 'retained', { status: 'complete', ready: { description: 'Reviewed', testsAttested: 'passed', tracksRecord: false } });
  const { copyRevision, destination } = readWorkContents(root, work.id);
  const merging = integrateSaved({ project: root, id: work.id, expected: { phase: work.phase, updatedAt: work.updatedAt, copyRevision, destination } });
  while (read(work.root, 'app/first') === 'reviewed\n' && !readWork(root, work.id).ready.recheck) await new Promise(setImmediate);
  put(work.root, 'app/first', 'edited meanwhile\n');
  await assert.rejects(merging, { status: 409, message: /copy changed while it was being checked/i });
  assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
  assert.equal(read(work.root, 'app/first'), 'edited meanwhile\n');
  assert.ok(!readWork(root, work.id).seal);
});

test('a repository inside the copy, a replaced parent folder and an unreadable file can be inspected and discarded', async t => {
  const { root, work, inspect, request } = saved(t);
  const inner = join(work.root, 'inner');
  mkdirSync(inner);
  git(inner, 'init', '-q');
  put(inner, 'notes', 'first');
  const nested = inspect();
  assert.ok(nested.files.some(name => name.startsWith('inner')));
  assert.equal(inspect().copyRevision, nested.copyRevision);
  put(inner, 'notes', 'later');
  assert.notEqual(inspect().copyRevision, nested.copyRevision);

  const outside = join(root, 'cache');
  put(outside, 'first', 'not part of the copy');
  renameSync(join(work.root, 'app'), join(work.root, 'moved'));
  symlinkSync(outside, join(work.root, 'app'));
  const linked = inspect().copyRevision;
  put(outside, 'first', 'changed outside');
  assert.equal(inspect().copyRevision, linked);

  put(work.root, 'closed', 'secret');
  git(work.root, 'add', 'closed');
  chmodSync(join(work.root, 'closed'), 0);
  let closed;
  try { closed = inspect().copyRevision; } catch (error) { closed = error; }
  if (closed instanceof Error) { // Git itself refuses it: that is said, and nothing is deleted
    assert.match(closed.message, /denied|closed/i);
    chmodSync(join(work.root, 'closed'), 0o644);
  } else assert.notEqual(closed, linked);
  await discardSaved({ ...request(), confirm: work.id });
  assert.ok(!existsSync(work.root));
  assert.equal(read(outside, 'first'), 'changed outside');
});

test('a missing copy is named on the command line and is not offered for inspection', async t => {
  const { runBuildsCommand } = await import('../lib/builds-cli.js');
  const { root, work } = saved(t);
  const said = [], warned = [];
  const run = (...args) => runBuildsCommand(root, args, { say: line => said.push(line), warn: line => warned.push(line) });
  rmSync(work.root, { recursive: true });
  assert.equal(await run('inspect', work.id), 1);
  assert.match(warned.at(-1), /is missing, so there is nothing to inspect/);
  await run('list');
  assert.doesNotMatch(said.at(-1), /inspect:/);
});

test('the installed command path can inspect the current project without changing it', t => {
  const { root, work, inspect } = saved(t);
  put(root, '.compose/compose.json', JSON.stringify({ workspaceId: 'test-saved-cli', version: 2 }));
  const before = git(root, 'status', '--porcelain');
  const cli = fileURLToPath(new URL('../bin/compose.js', import.meta.url));
  const response = JSON.parse(execFileSync(process.execPath, [cli, 'builds', 'inspect', work.id, '--json'],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  assert.equal(response.id, work.id);
  assert.equal(response.branch, 'main');
  assert.equal(response.copyRevision, inspect().copyRevision);
  assert.equal(response.destination, work.base);
  assert.notEqual(response.mergeReview, response.discardReview);
  assert.equal(git(root, 'status', '--porcelain'), before);
  assert.equal(readWork(root, work.id).updatedAt, work.updatedAt);
});
