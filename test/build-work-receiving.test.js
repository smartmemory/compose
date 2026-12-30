/** Ordinary receiving-project checks. The only files in hook folders are inert text. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureWork, git, project, put, read, testedProject } from './helpers/build-work.js';
import { checkpoint } from '../lib/build-work/record.js';
import { sealWork } from '../lib/build-work/seal.js';
import { deliverWork } from '../lib/build-work/deliver.js';
import { integrateBuild } from '../lib/build-work/finish.js';
import { authorityChanges } from '../lib/build-work/authority.js';
import { receiveCommit } from '../lib/build-work/combine.js';

const file = '.compose/compose.json';
const ready = { description: 'ordinary work', testsAttested: 'passed', tracksRecord: false };
const save = root => {
  git(root, 'add', '-A');
  git(root, 'commit', '--allow-empty', '-qm', 'project records');
};
function sample(t, root, folder = '') {
  save(root);
  const work = fixtureWork(t, join(root, folder));
  checkpoint(work, 'running', {
    featureDir: join(work.cwd, 'docs/features', work.code), roadmap: join(work.cwd, 'ROADMAP.md'),
  });
  return work;
}
function held(work, matches) {
  const { authority } = authorityChanges(work, work.base, work.seal.commit);
  assert.match(authority?.text ?? '', matches);
  assert.equal(git(work.target, 'rev-parse', 'HEAD'), work.base);
}

for (const spelling of ['.GitAttributes', 'app/.ｇitattributes', 'app/.git\u200cattributes']) {
  test('require review for a changed attributes alias ' + JSON.stringify(spelling), t => {
    const root = project(t);
    put(root, file, '{}');
    const work = sample(t, root);
    put(work.root, spelling, '# checkout defaults\n');
    sealWork(work);
    held(work, /unverified/);
  });
}

for (const [name, entry] of [
  ['alias with the same default', 'sample/.compose/Compose.json'],
  ['directory replaced by a file', 'sample/.compose'],
]) {
  test('require review for settings of an uncertain kind: ' + name, t => {
    const work = sample(t, project(t));
    put(work.root, entry, '{}');
    sealWork(work);
    held(work, /unverified/);
  });
}

test('a receiving checkout rule applies while its old attributes are being removed', t => {
  const root = project(t);
  put(root, file, '{}');
  put(root, '.gitattributes', file + ' ident\n');
  const work = sample(t, root);
  put(work.root, '.gitattributes', '# project defaults\n');
  sealWork(work);
  held(work, /unverified/);
});

for (const [record, subdir] of [
  ['ROADMAP.md', ''], ['docs/features/TEST-1/feature.json', 'app'], ['docs/features/TEST-1/audit.json', ''],
  ['.compose/data/settings.json', 'app'], ['.compose/routing/rules.json', ''], ['.COMPOSE/Routing/selection.json', 'app'],
]) {
  test('delivery independently checks the received ' + join(subdir, record), async t => {
    const work = sample(t, project(t), subdir);
    put(work.cwd, record, '{}');
    git(work.cwd, 'add', '-f', '--', record);
    sealWork(work);
    assert.throws(() => authorityChanges(work, work.base, work.seal.commit), /Compose maintains these project records/);
    await assert.rejects(deliverWork(work), /Compose maintains these project records/);
    assert.equal(git(work.target, 'rev-parse', 'HEAD'), work.base);
    assert.equal(git(work.target, 'for-each-ref', '--format=%(refname)', 'refs/compose'), '');
  });
}

test('a newer target can contribute its own project record while the candidate delivers ordinary work', async t => {
  const root = project(t);
  const work = sample(t, root);
  put(work.root, 'other', 'new\n');
  sealWork(work);
  put(root, 'ROADMAP.md', 'updated independently\n');
  save(root);
  await deliverWork(work, { verify: () => true });
  assert.equal(read(root, 'ROADMAP.md'), 'updated independently\n');
  assert.equal(read(root, 'other'), 'new\n');
});

for (const [name, path, to, ignored] of [
  ['file', file, 'absent.json'], ['ignored file', file, 'absent.json', true],
  ['nested directory', 'app/.compose', '../missing/policy'],
]) {
  test('an unchanged dangling settings link permits unrelated work: ' + name, async t => {
    const root = testedProject(t);
    if (ignored) put(root, '.gitignore', '.compose/\n');
    mkdirSync(join(root, '.compose'), { recursive: true });
    symlinkSync(to, join(root, path));
    const work = sample(t, root);
    put(work.root, 'other', 'plain change\n');
    const result = await integrateBuild(work, { ready });
    assert.equal(result.commit, git(root, 'rev-parse', 'HEAD'));
  });
}

test('adding the destination of an absent settings link still asks', t => {
  const root = project(t);
  mkdirSync(join(root, '.compose'));
  symlinkSync('../rules/team.json', join(root, file));
  const work = sample(t, root);
  put(work.root, 'rules/team.json', '{}');
  sealWork(work);
  held(work, /unverified/);
});

test('the version identifier must be the exact received commit, not a local branch name', t => {
  const work = sample(t, project(t));
  assert.throws(() => receiveCommit(work, 'HEAD'), /verify the received revision/);
});

test('an earlier approval is specific to the settings comparison even when the commit matches', async t => {
  const root = project(t);
  const work = sample(t, root);
  put(work.root, file, JSON.stringify({ ownerGateSessions: ['desk'] }));
  sealWork(work);
  const { authority } = authorityChanges(work, work.base, work.seal.commit);
  checkpoint(work, 'sealed', { ready: { ...ready, authorityApproved: work.seal.commit, authorityReview: authority.key } });
  put(root, '.git/info/attributes', file + ' ident\n');
  await assert.rejects(deliverWork(work), error => error.hold?.authority && error.hold.authorityReview !== authority.key);
  assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
});
