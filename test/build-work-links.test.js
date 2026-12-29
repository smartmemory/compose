/** An agent can leave a link in its copy. What Compose writes there afterwards, outside the limits, never goes where the link leads. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { selectBuildWork, withBuildIdentity } from '../lib/build-identity.js';
import { runCheckedCommand } from '../lib/build-work/commands.js';
import { checkpoint } from '../lib/build-work/record.js';
import { prepareDocuments } from '../lib/build-work/runtime.js';
import { replaceFile } from '../lib/replace-file.js';
import { fixtureWork, project, put, read } from './helpers/build-work.js';

const ITEM = 'docs/features/TEST-1';
const inside = (work, action) => withBuildIdentity(async () => { selectBuildWork(work); return action(); });

function started(t) {
  const root = project(t);
  put(root, ITEM + '/design.md', '# The design of the person\n');
  const work = fixtureWork(t, root);
  checkpoint(work, 'running', { featureDir: join(work.cwd, ITEM), start: work.base });
  mkdirSync(join(work.cwd, ITEM), { recursive: true });
  return { root, work };
}

test('the origin note goes into the documents of the copy, never through a link to a document of the project', t => {
  const { root, work } = started(t);
  symlinkSync(join(root, ITEM, 'design.md'), join(work.cwd, ITEM, 'design.md'));
  put(work.cwd, ITEM + '/plan.md', '# Plan\n');
  prepareDocuments(work);
  assert.equal(read(root, ITEM + '/design.md'), '# The design of the person\n');
  assert.match(read(work.cwd, ITEM + '/plan.md'), /wasGeneratedBy/);
});

test('a file or a folder that is a link out of the copy is not written through', async t => {
  const { root, work } = started(t);
  symlinkSync(join(root, 'other'), join(work.cwd, 'note'));
  symlinkSync(join(root, ITEM), join(work.cwd, 'item'));
  symlinkSync(join(work.cwd, 'app/first'), join(work.cwd, 'near'));
  await inside(work, () => {
    for (const path of ['note', 'item/design.md', 'item/new.md']) {
      assert.throws(() => replaceFile(join(work.cwd, path), 'hacked'), { code: 'LEAVES_BUILD' }, path);
    }
    assert.throws(() => replaceFile(join(work.cwd, 'item/new.md'), 'hacked', { create: true }), { code: 'LEAVES_BUILD' });
    replaceFile(join(work.cwd, 'near'), 'in the copy\n');
    replaceFile(join(root, 'record'), 'a record of the build\n');
  });
  assert.equal(read(root, 'other'), 'also tracked\n');
  assert.equal(read(root, ITEM + '/design.md'), '# The design of the person\n');
  assert.equal(existsSync(join(root, ITEM, 'new.md')), false);
  assert.equal(read(work.cwd, 'app/first'), 'in the copy\n');
  assert.equal(read(root, 'record'), 'a record of the build\n');
});

test('a command cannot give a file of the project a second name in the copy', { skip: process.platform !== 'darwin' }, async t => {
  const { root, work } = started(t);
  await inside(work, () => assert.throws(() => runCheckedCommand('ln "' + join(root, 'other') + '" second && echo hacked > second',
    { cwd: work.cwd, encoding: 'utf8', timeout: 60_000, stdio: 'pipe' })));
  assert.equal(read(root, 'other'), 'also tracked\n');
  assert.equal(existsSync(join(work.cwd, 'second')), false);
});
