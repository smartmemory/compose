/** Exercise delivery and its receipts in real, disposable histories. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';
import { readWork } from '../lib/build-work/record.js';

function saved(t, name = 'app/first', contents = 'saved\n') {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, name, contents);
  const { commit } = sealWork(work);
  return { root, work, commit };
}

function setting(t, name, value) {
  const old = process.env[name];
  process.env[name] = value;
  t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
}

function warnings(t) {
  const messages = [];
  const warn = console.warn;
  console.warn = (...args) => { messages.push(args.join(' ')); warn(...args); };
  t.after(() => { console.warn = warn; });
  return messages;
}

for (const [kind, raw, expected] of [
  ['empty', Buffer.alloc(0), /empty.*hook|hook.*empty/i],
  ['unreadable', Buffer.from([0xff]), /UTF-8/],
  ['ambiguous', Buffer.from('Team=Build'), /Team=Build/],
]) {
  test('delivery holds an ' + kind + ' hook name and can resume after repair', async t => {
    const { root, work, commit } = saved(t);
    const original = read(root, '.git/config');
    const bad = Buffer.concat([Buffer.from(original + '[hook "'), raw, Buffer.from('"]\n event = post-merge\n')]);
    put(root, '.git/config', bad);
    await assert.rejects(deliverWork(work), error => {
      assert.match(error.message, expected);
      assert.match(error.message, /git config --includes --show-origin --name-only/);
      return true;
    });
    assert.deepEqual(readFileSync(join(root, '.git/config')), bad);
    assert.equal(read(root, 'app/first'), 'base\n');
    assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
    assert.equal(readWork(root, work.id).phase, 'sealed');
    put(root, '.git/config', original);
    assert.equal((await deliverWork(work)).commit, commit);
    assert.equal(read(root, 'app/first'), 'saved\n');
  });
}

test('the actual project merge suppresses automatic maintenance even when it brings new settings', async t => {
  const { root, work, commit } = saved(t, 'settings', '[hook "new check"]\n event = post-merge\n');
  git(root, 'config', 'include.path', join(root, 'settings'));
  git(root, 'config', 'maintenance.auto', 'true');
  git(root, 'config', 'gc.auto', '5');
  const trace = join(root, '.git', 'test-delivery-trace');
  setting(t, 'GIT_TRACE2_EVENT', trace);
  assert.equal((await deliverWork(work)).commit, commit);
  assert.equal(read(root, 'settings'), '[hook "new check"]\n event = post-merge\n');
  const events = readFileSync(trace, 'utf8').trim().split('\n').map(row => JSON.parse(row));
  const merges = events.filter(e => e.event === 'start' && e.argv.includes('--ff-only'));
  assert.equal(merges.length, 1);
  for (const option of ['maintenance.auto=false', 'gc.auto=0']) assert.ok(merges[0].argv.includes(option), option);
  assert.ok(!events.some(e => e.event === 'child_start' && e.argv.includes('--auto')));
  assert.equal(git(root, 'config', 'maintenance.auto'), 'true');
  assert.equal(git(root, 'config', 'gc.auto'), '5');
});

test('a delivered hook change names the folder and warns once before the next manual Git operation', async t => {
  const { root, work, commit } = saved(t, 'checks/pre-commit', '# reviewed file\n');
  git(root, 'config', 'core.hooksPath', 'checks');
  const messages = warnings(t);
  await deliverWork(work);
  assert.equal(git(root, 'rev-parse', 'HEAD'), commit);
  await deliverWork(work);
  const notices = messages.filter(line => /checks.*own Git command/i.test(line));
  assert.equal(notices.length, 1);
  const next = fixtureWork(t, root, 'TEST-2');
  put(next.root, 'app/first', 'ordinary edit\n');
  sealWork(next);
  await deliverWork(next);
  assert.equal(messages.filter(line => /own Git command/i.test(line)).length, 1);
});

test('when the Git client reports failure after a real fast-forward the verified merge is recorded exactly once', async t => {
  const { root, work, commit } = saved(t);
  // Run real Git first, then fail only the acknowledgement of this project merge.
  const bin = join(root, '.git/test-bin');
  put(bin, 'git', '#!/bin/sh\nPATH="$TEST_ORIGINAL_PATH"; export PATH\n' +
    'git "$@" || exit $?\nfor arg do\n  if [ "$arg" = --ff-only ]; then\n' +
    '    echo "test acknowledgement failed" >&2\n    echo merged >> .git/test-ack\n    exit 78\n  fi\ndone\n');
  chmodSync(join(bin, 'git'), 0o755);
  setting(t, 'TEST_ORIGINAL_PATH', process.env.PATH);
  setting(t, 'PATH', bin + ':' + process.env.PATH);
  const messages = warnings(t);
  const delivery = await deliverWork(work);
  assert.equal(delivery.commit, commit);
  assert.equal(git(root, 'rev-parse', 'HEAD'), commit);
  assert.equal(read(root, 'app/first'), 'saved\n');
  assert.equal(readWork(root, work.id).phase, 'delivered');
  assert.ok(messages.some(line => /merged.*test acknowledgement failed/s.test(line)));
  assert.deepEqual(await deliverWork(readWork(root, work.id)), delivery);
  assert.equal(read(root, '.git/test-ack'), 'merged\n');
  assert.equal(existsSync(join(root, '.git/refs/compose/builds', work.id)), false);
});
