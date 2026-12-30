/** Real local projects, from an automatic build result to the revision a person actually approves. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { fixtureWork, git, project, put, read, testedProject } from './helpers/build-work.js';
import { integrateSaved } from '../lib/build-work/actions.js';
import { integrateBuild, keepAttempt, mergeSaved } from '../lib/build-work/finish.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';
import { readBuildWork } from '../server/build-work-read.js';
import { nextStep } from '../src/lib/buildWork.js';

const file = '.compose/compose.json';
const ready = { description: 'project update', testsAttested: 'passed', tracksRecord: false };
const head = root => git(root, 'rev-parse', 'HEAD');
const write = (root, config) => put(root, file, JSON.stringify(config, null, 2) + '\n');

// Set up an ordinary private build without starting a job or calling a provider.
function build(t, initial, mode = 'feature', root = project(t)) {
  if (initial) {
    write(root, initial);
    git(root, 'add', file);
    git(root, 'commit', '-qm', 'initial settings');
  }
  const work = fixtureWork(t, root, 'TEST-1', mode);
  checkpoint(work, 'running', { featureDir: join(work.cwd, 'docs/features', work.code), roadmap: join(work.cwd, 'ROADMAP.md') });
  return work;
}

// Retain the same receipt that the build driver leaves on a hold.
async function held(work, options = {}) {
  await assert.rejects(integrateBuild(work, { ready, ...options }), error => {
    assert.equal(error.code, 'BUILD_WORK_HELD', error.stack);
    keepAttempt(work, error);
    return true;
  });
  return readWork(work.project, work.id);
}

test('automatic integration waits for the proposed owner sessions and the exact revision, including on a saved retry', async t => {
  const work = build(t, { ownerGateSessions: ['first'] });
  write(work.root, { ownerGateSessions: ['second'], decisionWriters: ['ledger'] });
  const kept = await held(work, { ready: { ...ready, owed: { auto: ['ship_gate'] } } });
  assert.equal(head(work.project), work.base);
  assert.equal(kept.hold.kind, 'approval');
  assert.equal(kept.hold.commit, kept.seal.commit);
  assert.match(kept.reason, /\.compose\/compose\.json.*ownerGateSessions.*first.*second/);
  assert.doesNotMatch(kept.reason, /ledger/);
  const [shown] = readBuildWork(work.project);
  assert.match(nextStep(shown), /owner questions/i);
  assert.doesNotMatch(nextStep(shown), /since the review/);
  const retry = approve => {
    const { phase, updatedAt } = readWork(work.project, work.id);
    return integrateSaved({ project: work.project, id: work.id, expected: { phase, updatedAt }, approve });
  };
  await assert.rejects(retry(), { status: 409, message: /ownerGateSessions/ });
  await assert.rejects(retry(work.base), { status: 409, message: /ownerGateSessions/ });
  assert.equal(head(work.project), work.base);
  const saved = readWork(work.project, work.id);
  const delivery = await mergeSaved(saved, { recheck: true, approve: kept.hold.commit });
  assert.equal(delivery.commit, kept.seal.commit);
  assert.equal(head(work.project), kept.seal.commit);
  assert.deepEqual(JSON.parse(read(work.project, file)).ownerGateSessions, ['second']);
  assert.deepEqual(readWork(work.project, work.id).ready.settled.auto, ['ship_gate']);
});

test('a person approves the exact combination, even if the branch moves during review and the tree stays the same', async t => {
  const work = build(t);
  write(work.root, { ownerGateSessions: ['reviewer'] });
  const asked = [];
  const kept = await held(work, { confirm: async ({ commit, words }) => {
    asked.push(commit);
    assert.match(words, /ownerGateSessions.*default.*reviewer/);
    if (asked.length !== 1) return false;
    git(work.project, 'commit', '--allow-empty', '-qm', 'another revision');
    return true;
  } });
  assert.equal(asked.length, 2);
  assert.notEqual(asked[0], asked[1]);
  assert.equal(kept.hold.commit, asked[1]);
  assert.equal(kept.ready.authorityApproved, asked[0]);
  assert.equal(kept.seal.tree, git(work.root, 'rev-parse', asked[1] + '^{tree}'));
  assert.equal(git(work.project, 'log', '-1', '--format=%s'), 'another revision');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: asked[0] }), { code: 'BUILD_WORK_HELD', message: /ownerGateSessions/ });
  assert.equal(git(work.project, 'log', '-1', '--format=%s'), 'another revision');
  assert.equal(kept.candidate.commit, asked[1]);
  const done = await mergeSaved(kept, { recheck: true, approve: asked[1] });
  assert.equal(done.commit, asked[1]);
  assert.equal(head(work.project), done.commit);
});

test('an existing review and automatic project rules do not replace approval on a combined revision', async t => {
  const work = build(t, { ownerGateSessions: ['desk'] });
  checkpoint(work, 'running', { reviewed: true });
  write(work.root, { ownerGateSessions: [] });
  put(work.project, 'other', 'a newer change\n');
  git(work.project, 'commit', '-qam', 'newer');
  const asked = [];
  const done = await integrateBuild(work, { ready, confirm: async ({ commit, words }) => {
    assert.match(words, /ownerGateSessions.*desk.*no sessions.*The combination.*no test confirms it/);
    assert.equal(head(work.root), commit);
    assert.notEqual(commit, work.seal.commit);
    assert.equal(work.checkedTree, git(work.root, 'rev-parse', 'HEAD^{tree}'));
    asked.push(commit);
    return true;
  } });
  assert.deepEqual(asked, [done.commit]);
  assert.equal(work.ready.authorityApproved, done.commit);
  assert.equal(work.approvedTree, done.tree);
  assert.equal(read(work.project, 'other'), 'a newer change\n');
  assert.deepEqual(JSON.parse(read(work.project, file)).ownerGateSessions, []);
});

test('the same question names outstanding steps and the effect of removing the sessions setting', async t => {
  const work = build(t, { ownerGateSessions: [] });
  git(work.root, 'rm', '-q', file);
  const owed = { approvals: ['ship_gate'], steps: ['announce'] };
  const kept = await held(work, { ready: { ...ready, owed } });
  assert.deepEqual(kept.hold.owed, ['ship_gate', 'announce']);
  assert.match(kept.hold.reason, /ownerGateSessions.*no sessions.*default.*ship_gate.*announce/);
  const approved = kept.hold.commit;
  const delivery = await mergeSaved(kept, { recheck: true, approve: approved });
  assert.equal(delivery.commit, approved);
  assert.equal(kept.hold, null);
  assert.equal(kept.ready.settled.commit, delivery.commit);
  assert.equal(kept.ready.authorityApproved, delivery.commit);
  assert.equal(git(work.project, 'ls-files', file), '');
});

test('ledger attribution, formatting and ordinary files still merge automatically', async t => {
  const work = build(t, { ownerGateSessions: ['desk'], decisionWriters: ['first'] }, 'feature', testedProject(t));
  put(work.root, file, '{"decisionWriters":["next"], "ownerGateSessions":["desk"]}');
  put(work.root, 'app/first', 'new code\n');
  const done = await integrateBuild(work, { ready, confirm: () => assert.fail('automatic integration was expected') });
  assert.equal(head(work.project), done.commit);
  assert.deepEqual(JSON.parse(read(work.project, file)).decisionWriters, ['next']);
  assert.equal(read(work.project, 'app/first'), 'new code\n');
  assert.equal(work.ready.authorityApproved, undefined);
});

test('an edit after the question must be reviewed as a new revision', async t => {
  const work = build(t, { ownerGateSessions: ['first'] });
  write(work.root, { ownerGateSessions: ['second'] });
  const kept = await held(work);
  write(work.root, { ownerGateSessions: ['third'] });
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.hold.commit }), error => {
    assert.equal(error.hold.kind, 'approval');
    assert.notEqual(error.hold.commit, work.hold.commit);
    assert.match(error.hold.reason, /ownerGateSessions.*first.*third/);
    return true;
  });
  assert.equal(head(work.project), work.base);
});

test('unfinished commands, insufficient health and failing tests all take precedence', async t => {
  for (const [kind, options] of [
    ['commands', { commandHold: true }],
    ['health', { ready: { ...ready, owed: { health: { limit: 90, score: 10 } } } }],
    ['checks', { ready: { ...ready, testsAttested: 'failed' } }],
  ]) {
    const work = build(t);
    write(work.root, { ownerGateSessions: ['desk'] });
    if (kind === 'health') put(work.project, '.compose/data/settings.json', JSON.stringify({ health: { gate_threshold: 90 } }));
    const kept = await held(work, { ...options, confirm: () => assert.fail('premature approval request') });
    assert.equal(kept.hold.kind, kind);
    assert.equal(head(work.project), work.base);
  }
});

test('a raised health threshold still holds a saved build while its owner change awaits approval', async t => {
  const work = build(t);
  write(work.root, { ownerGateSessions: ['desk'] });
  const threshold = value => put(work.project, '.compose/data/settings.json', JSON.stringify({ health: { gate_threshold: value } }));
  threshold(80);
  const kept = await held(work, { ready: { ...ready, owed: { health: { limit: 80, score: 85 } } } });
  assert.equal(kept.hold.kind, 'approval');
  threshold(90);
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.hold.commit }), { message: /health score.*85.*90/ });
  assert.equal(head(work.project), work.base);
});

test('a saved result with unreadable project settings waits for review without quoting unrelated content', async t => {
  const work = build(t, { ownerGateSessions: ['desk'] });
  put(work.root, file, '{"decisionWriters":["unrelated"],');
  const kept = await held(work);
  assert.equal(kept.hold.kind, 'approval');
  assert.match(kept.hold.reason, /ownerGateSessions.*desk.*unreadable/);
  assert.doesNotMatch(kept.hold.reason, /unrelated/);
  assert.equal(head(work.project), work.base);
});

test('a guided build needs a person for a newly declared owner list and finishes a saved merge just once', async t => {
  const work = build(t, { decisionWriters: ['desk'] }, 'gsd');
  write(work.root, { decisionWriters: ['desk'], ownerGateSessions: ['desk'] });
  const kept = await held(work);
  assert.match(kept.hold.reason, /ownerGateSessions.*default.*desk/);
  const request = { project: work.project, id: kept.id,
    expected: { phase: kept.phase, updatedAt: kept.updatedAt }, approve: kept.hold.commit };
  const result = await integrateSaved(request);
  assert.equal(result.work.delivery.commit, kept.hold.commit);
  assert.equal(result.work.ready.authorityApproved, kept.hold.commit);
  assert.equal(result.work.phase, 'removed');
  assert.equal(head(work.project), kept.hold.commit);
  assert.equal((await integrateSaved(request)).repeated, true);
});
