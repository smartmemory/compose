/** Build delivery compares the saved revision and the settings readers in two disposable project checkouts. */
import './helpers/git-env-scrub.js';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureWork, git, project, put } from './helpers/build-work.js';
import { gitEnvironment } from '../lib/build-work/git.js';
import { integrateBuild } from '../lib/build-work/finish.js';
import { checkpoint } from '../lib/build-work/record.js';
import { nextStep } from '../src/lib/buildWork.js';

const config = JSON.stringify({ ownerGateSessions: ['desk'] }) + '\n';
const file = '.compose/compose.json';
const ready = { description: 'project update', testsAttested: 'passed', tracksRecord: false };

async function waitsForReview(work) {
  checkpoint(work, 'running', { featureDir: join(work.cwd, 'docs/features', work.code), roadmap: join(work.cwd, 'ROADMAP.md') });
  await assert.rejects(integrateBuild(work, { ready }), error => {
    assert.equal(error.hold?.kind, 'approval', error.stack);
    assert.equal(error.hold.authority, true);
    assert.match(error.message, /ownerGateSessions/);
    assert.equal(error.hold.commit, git(work.root, 'rev-parse', 'HEAD'));
    return true;
  });
  assert.equal(git(work.target, 'rev-parse', 'HEAD'), work.base);
}

test('the Git environment always reads the actual objects of each revision', () => {
  assert.equal(gitEnvironment().GIT_NO_REPLACE_OBJECTS, '1');
});

test('comparison covers alternate capitalization of the settings path', async t => {
  const work = fixtureWork(t, project(t));
  put(work.root, '.compose/Compose.json', config);
  await waitsForReview(work);
});

test('when a checkout transformation is declared, automatic delivery waits for a settings review', async t => {
  const work = fixtureWork(t, project(t));
  put(work.root, '.gitattributes', file + ' working-tree-encoding=UTF-8\n');
  put(work.root, file, '{"decisionWriters":["desk"]}\n');
  await waitsForReview(work);
});

test('a project using linked settings keeps the hold even when only the backing file changes', async t => {
  const root = project(t);
  put(root, '.compose/project.json', config);
  symlinkSync('project.json', join(root, file));
  git(root, 'add', '.compose');
  git(root, 'commit', '-qm', 'shared project defaults');
  const work = fixtureWork(t, root);
  put(work.root, '.compose/project.json', JSON.stringify({ ownerGateSessions: [] }));
  await waitsForReview(work);
});

test('one next step names both outstanding steps and the review of the owner list', () => {
  const step = nextStep({ phase: 'held', folder: true, hold: { kind: 'approval', commit: '1234567890abcdef', authority: true, owed: ['publish'] } });
  assert.match(step, /publish/);
  assert.match(step, /owner questions/i);
});
