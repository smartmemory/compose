/** Review what the receiving project will install. All repositories and links are temporary. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureWork, git, project, put, read, testedProject } from './helpers/build-work.js';
import { integrateBuild, keepAttempt, mergeSaved } from '../lib/build-work/finish.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';

const file = '.compose/compose.json';
const list = name => JSON.stringify({ ownerGateSessions: [name] }) + '\n';
const ready = { description: 'project settings', testsAttested: 'passed', tracksRecord: false };
function build(t, target) {
  git(target, 'add', '-A');
  git(target, 'commit', '--allow-empty', '-qm', 'project settings');
  const work = fixtureWork(t, target);
  checkpoint(work, 'running', { featureDir: join(work.cwd, 'docs/features', work.code), roadmap: join(work.cwd, 'ROADMAP.md') });
  return work;
}
async function hold(work, options = {}) {
  await assert.rejects(integrateBuild(work, { ready, ...options }), error => {
    assert.equal(error.hold?.kind, 'approval', error.stack);
    assert.equal(error.hold.authority, true);
    keepAttempt(work, error);
    return true;
  });
  assert.equal(git(work.target, 'rev-parse', 'HEAD'), work.base);
  return readWork(work.project, work.id);
}

test('the project can read a held revision without checking it out or moving its branch', async t => {
  const root = project(t);
  put(root, file, list('before'));
  const work = build(t, root);
  put(work.root, file, list('after'));
  const kept = await hold(work, { ready: { ...ready, owed: { steps: ['publish'] } } });
  assert.equal(read(root, file), list('before'));
  const proposal = git(root, 'show', kept.hold.commit + ':' + file);
  assert.equal(proposal, list('after').trim());
  assert.match(kept.reason, /before.*after.*publish/);
  assert.match(kept.hold.authorityReview, /^[a-f0-9]{64}$/);
  assert.equal(git(root, 'for-each-ref', '--format=%(refname)', 'refs/compose'), '');
  const delivered = await mergeSaved(kept, { recheck: true, approve: kept.hold.commit });
  assert.equal(delivered.commit, kept.seal.commit);
  assert.equal(read(root, file).trim(), proposal);
  assert.equal(kept.ready.authorityReview, work.hold.authorityReview);
});

test('a changed receiving checkout rule invalidates an earlier decision about the same commit', async t => {
  const root = project(t);
  const work = build(t, root);
  put(work.root, file, list('next'));
  const kept = await hold(work);
  put(root, '.git/info/attributes', file + ' ident\n');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.hold.commit }), error => {
    assert.equal(error.hold?.commit, kept.hold.commit);
    assert.match(error.message, /unverified/);
    assert.notEqual(error.hold.authorityReview, kept.hold.authorityReview);
    return true;
  });
  assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
});

test('a change during confirmation never installs a different comparison', async t => {
  const root = project(t);
  const work = build(t, root);
  put(work.root, file, list('next'));
  let calls = 0;
  const kept = await hold(work, { confirm: () => {
    calls++;
    put(root, '.git/info/attributes', file + ' filter=custom\n');
    return true;
  } });
  assert.equal(calls, 1);
  assert.match(kept.reason, /unverified/);
});

for (const [location, relative] of [['file', file], ['folder', '.compose'], ['nested', 'sample/.compose']]) {
  test('an unrelated edit with a stable linked settings ' + location + ' merges without a prompt', async t => {
    const root = testedProject(t);
    put(root, 'shared/compose.json', list('team'));
    if (location === 'folder') put(root, '.gitignore', '.compose\nshared/data/\n');
    if (location !== 'folder') mkdirSync(join(root, location === 'file' ? '.compose' : 'sample'));
    symlinkSync(location === 'file' ? '../shared/compose.json' : location === 'nested' ? '../shared' : 'shared', join(root, relative));
    const work = build(t, root);
    put(work.root, 'other', 'plain change\n');
    const result = await integrateBuild(work, { ready });
    assert.equal(git(root, 'rev-parse', 'HEAD'), result.commit);
    assert.equal(read(root, relative + (location === 'file' ? '' : '/compose.json')), list('team'));
  });
}

for (const kind of ['new', 'removed', 'moved', 'backing', 'other link']) {
  test('review changes affecting linked settings, including ' + kind, async t => {
    const root = project(t);
    put(root, '.compose/shared.json', list('first'));
    put(root, '.compose/next.json', list('second'));
    if (kind !== 'new') symlinkSync('shared.json', join(root, file));
    const work = build(t, root);
    if (kind === 'removed' || kind === 'moved') unlinkSync(join(work.root, file));
    if (kind === 'new' || kind === 'moved') symlinkSync('next.json', join(work.root, file));
    if (kind === 'backing') put(work.root, '.compose/shared.json', list('changed'));
    if (kind === 'other link') symlinkSync('other', join(work.root, 'alias'));
    await hold(work);
  });
}

test('an ignored parent link is checked when a formerly absent backing file is added', async t => {
  const root = project(t);
  put(root, '.gitignore', '.compose\nshared/data/\n');
  mkdirSync(join(root, 'shared'));
  symlinkSync('shared', join(root, '.compose'));
  const work = build(t, root);
  put(work.root, 'shared/compose.json', list('team'));
  await hold(work);
});

test('a change in only checkout attributes still requires a review of the affected settings', async t => {
  const root = project(t);
  put(root, file, list('desk'));
  const work = build(t, root);
  put(work.root, '.gitattributes', file + ' ident\n');
  await hold(work);
});

test('a local checkout rule in the receiving project applies even to a ledger-only edit', async t => {
  const root = project(t);
  put(root, file, list('desk'));
  const work = build(t, root);
  put(root, '.git/info/attributes', file + ' working-tree-encoding=UTF-8\n');
  put(work.root, file, JSON.stringify({ ownerGateSessions: ['desk'], decisionWriters: ['another'] }));
  await hold(work);
});

test('settings review covers equivalent names and keeps control characters out of path labels', async t => {
  const work = build(t, project(t));
  put(work.root, '.co\u200cmpose/compose.json', list('first'));
  put(work.root, '.compose/ｃompose.json', list('second'));
  put(work.root, 'long\n' + 'q'.repeat(180) + '/' + file, list('third'));
  const kept = await hold(work);
  assert.doesNotMatch(kept.reason, /[\n\u200c]|q{130}/);
  assert.equal(kept.reason.match(/ownerGateSessions/g)?.length, 3);
});

test('settings and delivery both read the received file list', () => {
  const source = name => readFileSync(new URL('../lib/build-work/' + name + '.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source('authority-files'), /work\.(?:root|cwd)/);
  assert.doesNotMatch(source('deliver'), /filesBetween\((?:work\.)?(?:root|cwd),/);
  assert.doesNotMatch(source('finish'), /authorityChanges\([^)]*work\.seal\.files/);
});

test('a different working copy of current settings is never described as the committed list', async t => {
  const root = project(t);
  put(root, file, list('old'));
  const work = build(t, root);
  put(root, file, list('local'));
  put(work.root, file, list('next'));
  const kept = await hold(work);
  assert.match(kept.reason, /unreadable setting.*next/);
  assert.doesNotMatch(kept.reason, /from \["old"\]/);
  assert.equal(read(root, file), list('local'));
});

test('the entire incoming list remains visible even when the last entry alone changes', async t => {
  const root = project(t);
  const shared = Array.from({ length: 40 }, (_, n) => 'role-' + n);
  put(root, file, JSON.stringify({ ownerGateSessions: shared }));
  const work = build(t, root);
  put(work.root, file, JSON.stringify({ ownerGateSessions: [...shared, 'final-role'] }));
  const kept = await hold(work);
  assert.match(kept.reason, /"role-39","final-role"/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
});

test('reviewing any comparison includes incoming attributes even for an existing settings file', async t => {
  const root = project(t);
  put(root, file, list('desk'));
  const work = build(t, root);
  put(work.root, '.gitattributes', file + ' filter=team-defaults\n');
  const kept = await hold(work);
  assert.match(kept.reason, /unverified/);
});
