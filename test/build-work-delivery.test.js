/** Whole private revisions through delivery and recovery, using actual Git, hooks and drafts. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { readWork } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';

const head = root => git(root, 'rev-parse', 'HEAD');
const refs = root => git(root, 'for-each-ref', '--format=%(refname)', 'refs/compose');
const seal = work => sealWork(work, { message: 'build(' + work.code + '): work' });

test('delivers every net edit including prior commits, renames, modes and removals, leaving the original index and edits alone', async t => {
  const root = project(t);
  put(root, 'draft', 'my index');
  git(root, 'add', 'draft');
  put(root, 'draft', 'my working copy');
  put(root, 'scratch', 'mine');
  const work = fixtureWork(t, root);
  const copy = work.root;
  git(copy, 'rm', '-q', 'other');
  git(copy, 'commit', '-qm', 'worker commit');
  renameSync(join(copy, 'app/first'), join(copy, 'app/renamed'));
  put(copy, 'app/renamed', 'replacement');
  chmodSync(join(copy, 'app/renamed'), 0o755);
  put(copy, 'name\twith\nlines', 'a new file');
  put(copy, 'scratch', 'transient');
  rmSync(join(copy, 'scratch'));
  const result = seal(work);
  assert.deepEqual(result.files.sort(), ['app/first', 'app/renamed', 'name\twith\nlines', 'other']);
  assert.equal(head(root), work.base);
  const delivery = await deliverWork(work);
  assert.equal(delivery.commit, result.commit);
  assert.equal(head(root), delivery.commit);
  assert.match(git(root, 'ls-tree', 'HEAD', 'app/renamed'), /^100755/);
  assert.equal(read(root, 'name\twith\nlines'), 'a new file');
  assert.equal(read(root, 'scratch'), 'mine');
  assert.equal(read(root, 'draft'), 'my working copy');
  assert.equal(git(root, 'show', ':draft'), 'my index');
  assert.equal(existsSync(join(root, 'other')), false);
  assert.equal(refs(root), '');
  const reopened = readWork(root, work.id);
  assert.deepEqual(reopened.delivery, delivery);
  assert.deepEqual(await deliverWork(reopened), delivery);
  assert.equal(head(root), result.commit);
});

test('parallel deliveries retest the actual combination outside the lock and keep both independent changelog entries', async t => {
  const root = project(t);
  put(root, 'CHANGELOG.md', '# Log\n\n## Changes\n- Existing\n');
  git(root, 'add', 'CHANGELOG.md');
  git(root, 'commit', '-qm', 'changelog');
  const [a, b] = ['A', 'B'].map(code => {
    const work = fixtureWork(t, root, code);
    put(work.root, code, code);
    put(work.root, 'CHANGELOG.md', '# Log\n\n## Changes\n- ' + code + '\n- Existing\n');
    seal(work);
    return work;
  });
  const first = await deliverWork(a);
  await assert.rejects(deliverWork(b, { verify: () => false }), /check|test/i);
  assert.equal(head(root), first.commit);
  assert.equal(existsSync(join(root, 'B')), false);
  let checked;
  const second = await deliverWork(readWork(root, b.id), { verify: ({ cwd, commit }) => {
    assert.equal(read(cwd, 'A') + read(cwd, 'B'), 'AB');
    assert.equal(head(cwd), commit);
    assert.equal(existsSync(join(b.common, 'compose-delivery.lock')), false);
    checked = commit;
    return true;
  } });
  assert.equal(checked, head(root));
  assert.equal(second.commit, checked);
  assert.equal(git(root, 'rev-list', '--count', first.commit + '..HEAD'), '2');
  assert.deepEqual(read(root, 'CHANGELOG.md').split('\n').filter(x => x.startsWith('-')).sort(), ['- A', '- B', '- Existing']);
  assert.equal(refs(root), '');
});

test('a same-line conflict stays in the copy and a resolved retry needs fresh checks', async t => {
  const root = project(t);
  const a = fixtureWork(t, root, 'ONE');
  const b = fixtureWork(t, root, 'TWO');
  for (const work of [a, b]) {
    put(work.root, 'app/first', work.code);
    seal(work);
  }
  await deliverWork(a);
  await assert.rejects(deliverWork(b), /app\/first/);
  assert.equal(read(root, 'app/first'), 'ONE');
  assert.match(git(b.root, 'status', '--porcelain'), /UU app\/first/);
  put(b.root, 'app/first', 'BOTH');
  git(b.root, 'add', 'app/first');
  git(b.root, 'commit', '-qm', 'resolution');
  await assert.rejects(deliverWork(b), /check|test/i);
  assert.equal(read(root, 'app/first'), 'ONE');
  await deliverWork(b, { verify: () => true });
  assert.equal(read(root, 'app/first'), 'BOTH');
});

for (const [kind, file] of [['ignored', 'cache/path'], ['new', 'fresh'], ['tracked', 'app/first'], ['staged', 'other']]) {
  test(kind + ' personal file wins, including on retry', async t => {
    const root = project(t);
    const work = fixtureWork(t, root);
    put(work.root, file, 'agent');
    if (kind === 'ignored') git(work.root, 'add', '-f', file);
    seal(work);
    put(root, file, 'human');
    if (kind === 'staged') git(root, 'add', file);
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(deliverWork(readWork(root, work.id)), error => error.message.includes(file));
      assert.equal(head(root), work.base);
      assert.equal(read(root, file), 'human');
      assert.equal(read(work.root, file), 'agent');
    }
    if (kind === 'staged') assert.equal(git(root, 'show', ':' + file), 'human');
    assert.equal(refs(root), '');
  });
}

test('a different target branch or stale check cannot receive the work', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  put(work.root, 'work', 'agent');
  seal(work);
  git(root, 'switch', '-qc', 'elsewhere');
  await assert.rejects(deliverWork(work), /branch/i);
  git(root, 'switch', '-q', 'main');
  put(root, 'other', 'move');
  git(root, 'commit', '-qam', 'new base');
  const moved = head(root);
  await assert.rejects(deliverWork(work, { verify: ({ cwd }) => { put(cwd, 'late', 'new'); return true; } }), /late|changed/i);
  assert.equal(head(root), moved);
  assert.equal(existsSync(join(root, 'work')), false);
  assert.equal(read(work.root, 'late'), 'new');
  assert.equal(refs(root), '');
});

test('stash, unmerged versions, nonzero hooks and a partially staged file all prevent sealing', t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const copy = work.root;
  put(copy, 'other', 'private');
  git(copy, 'stash', 'push', '-q');
  assert.throws(() => seal(work), /stash/i);
  git(copy, 'stash', 'pop', '-q');
  git(copy, 'add', 'other');
  put(copy, 'other', 'later');
  assert.throws(() => seal(work), /staged/i);
  assert.equal(git(copy, 'show', ':other'), 'private');
  assert.equal(read(copy, 'other'), 'later');
  git(copy, 'add', 'other');
  put(copy, '.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n');
  chmodSync(join(copy, '.git/hooks/pre-commit'), 0o755);
  assert.throws(() => seal(work), /hook|commit/i);
  assert.equal(head(copy), work.base);
  assert.equal(head(root), work.base);
});

test('a slow post-merge hook stays idle and delivery records the exact commit', async t => {
  const root = project(t);
  put(root, '.git/hooks/post-merge', '#!/bin/sh\necho called > .git/slow-hook-ran\nsleep 90\n');
  chmodSync(join(root, '.git/hooks/post-merge'), 0o755);
  const work = fixtureWork(t, root);
  put(work.root, 'app/first', 'built');
  const { commit } = seal(work);
  process.env.COMPOSE_GIT_LIMIT_MS = '6000';
  t.after(() => { delete process.env.COMPOSE_GIT_LIMIT_MS; });
  const delivery = await deliverWork(work);
  assert.equal(delivery.commit, commit);
  assert.equal(head(root), commit);
  assert.equal(readWork(root, work.id).phase, 'delivered');
  assert.equal(existsSync(join(root, '.git/slow-hook-ran')), false);
  assert.equal(read(root, 'app/first'), 'built');
});

test('a reference that cannot be removed hides neither the merge nor the reason of a refusal', async t => {
  const root = project(t);
  const lock = join(root, '.git/packed-refs.lock');
  const work = fixtureWork(t, root);
  put(work.root, 'app/first', 'built');
  const { commit } = seal(work);
  const delivery = await deliverWork(work, { validate: () => put(root, '.git/packed-refs.lock', '') });
  assert.ok(existsSync(lock));
  assert.equal(delivery.commit, commit);
  assert.equal(readWork(root, work.id).phase, 'delivered');
  assert.equal(head(root), commit);
});
