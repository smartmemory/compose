/** Checks of a private build that nothing else would replace: each of these tests fails when its check is taken out. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { deliverWork } from '../lib/build-work/deliver.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { prepareInputs } from '../lib/build-work/setup.js';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';

const head = root => git(root, 'rev-parse', 'HEAD');
const ITEM = 'docs/features/TEST-1';

function finished(t, root) {
  const work = fixtureWork(t, root);
  put(work.root, 'new', 'work');
  sealWork(work);
  return work;
}

test('a document that is a link, or lies behind one, is not lent to a build', async t => {
  const root = project(t);
  put(root, 'private/notes.md', 'personal');
  mkdirSync(join(root, ITEM), { recursive: true });
  symlinkSync(join(root, 'private/notes.md'), join(root, ITEM, 'design.md'));
  symlinkSync(join(root, 'private'), join(root, ITEM, 'more'));
  for (const file of ['design.md', 'more/notes.md']) {
    const work = fixtureWork(t, root);
    await assert.rejects(prepareInputs(work, { inputs: [join(root, ITEM, file)] }), /symlink/);
    assert.equal(existsSync(join(work.root, ITEM, file)), false);
  }
});

test('a document is not written through a link that the committed files bring into the copy', async t => {
  const root = project(t);
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  put(root, 'elsewhere/keep.md', 'keep');
  symlinkSync(join(root, 'elsewhere'), join(root, ITEM));
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'a linked folder');
  const work = fixtureWork(t, root);
  rmSync(join(root, ITEM));
  put(root, ITEM + '/keep.md', 'the draft');
  await assert.rejects(prepareInputs(work, { inputs: [join(root, ITEM, 'keep.md')] }), /symlink/);
  assert.equal(read(root, 'elsewhere/keep.md'), 'keep');
});

test('a project in the middle of a bisect or a revert is not merged into. Afterwards the same work is', async t => {
  const root = project(t);
  const work = finished(t, root);
  for (const name of ['BISECT_START', 'REVERT_HEAD']) {
    put(root, '.git/' + name, name === 'REVERT_HEAD' ? work.base + '\n' : 'main\n');
    await assert.rejects(deliverWork(work), error => /unfinished operation/.test(error.message) && error.message.includes(name));
    assert.equal(head(root), work.base);
    rmSync(join(root, '.git', name));
  }
  await deliverWork(work);
  assert.equal(read(root, 'new'), 'work');
});

test('a merge that a hook of the project takes back is never reported as delivered', async t => {
  const root = project(t);
  const work = finished(t, root);
  put(root, '.git/hooks/post-merge', '#!/bin/sh\ngit reset -q --hard ' + work.base + '\n');
  chmodSync(join(root, '.git/hooks/post-merge'), 0o755);
  await assert.rejects(deliverWork(work), /verify the integrated revision/);
  assert.equal(head(root), work.base);
  assert.equal(readWork(root, work.id).delivery, undefined);
  rmSync(join(root, '.git/hooks/post-merge'));
  await deliverWork(work);
  assert.equal(read(root, 'new'), 'work');
});

test('a merged revision with other files than the checked ones is not confirmed', async t => {
  const root = project(t);
  const work = finished(t, root);
  const { commit } = work.seal;
  git(root, 'fetch', '-q', work.root, commit);
  git(root, 'merge', '-q', '--ff-only', commit);
  const incoming = { commit, previous: work.base, tree: git(root, 'rev-parse', work.base + '^{tree}') };
  checkpoint(work, 'delivering', { incoming });
  await assert.rejects(deliverWork(work), /verify the integrated revision/);
  assert.equal(readWork(root, work.id).delivery, undefined);
  checkpoint(work, 'delivering', { incoming: { ...incoming, tree: work.seal.tree } });
  assert.equal((await deliverWork(work)).commit, commit);
});
