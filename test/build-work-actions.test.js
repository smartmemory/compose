/** What a person does with a kept build: merge it again, or discard it. Real Git, no agent, no model. */
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { fixtureWork, git, project, put, read, testedProject } from './helpers/build-work.js';
import { claimBuildStart } from '../lib/build-start-claim.js';
import { ageWords, runBuildsCommand, sizeWords } from '../lib/builds-cli.js';
import { discardSaved, integrateSaved, workActions } from '../lib/build-work/actions.js';
import { settleEarlier } from '../lib/build-work/earlier.js';
import { integrateBuild } from '../lib/build-work/finish.js';
import { keepAttempt } from '../lib/build-work/held.js';
import { checkpoint, listWork, readWork } from '../lib/build-work/record.js';
import { recoverWorkspaces } from '../lib/build-work/recovery.js';
import { attachBuildWorkActions } from '../server/build-work-actions.js';
import { readBuildWork } from '../server/build-work-read.js';

delete process.env.NODE_TEST_CONTEXT; // the project's own test run is not a part of this one
const ready = { description: 'the work', testsAttested: 'passed', tracksRecord: false, itemId: 'item-1' };
const board = () => { const calls = []; return { calls, updateItemStatus: async (...args) => { calls.push(args.slice(0, 2)); } }; };
const run = work => ({ flowId: 'flow-1', buildId: 'build-1', featureDir: join(work.cwd, 'docs/features', work.code), roadmap: join(work.cwd, 'ROADMAP.md') });
const seen = work => ({ phase: work.phase, updatedAt: work.updatedAt });

/** A finished build whose merge the person's own draft held up. */
async function heldByDraft(t, extra = {}) {
  const root = testedProject(t);
  const work = fixtureWork(t, root);
  checkpoint(work, 'running', { ...run(work) });
  put(work.root, 'app/first', 'built\n');
  put(root, 'app/first', 'my draft\n');
  await assert.rejects(integrateBuild(work, { ready: { ...ready, ...extra } }).catch(error => { keepAttempt(work, error); throw error; }));
  return { root, work: readWork(root, work.id) };
}

test('a build held by a draft is merged later without an agent, completes its item once and answers a second request the same way', async t => {
  const { root, work } = await heldByDraft(t);
  assert.equal(work.phase, 'retained');
  assert.match(work.reason, /app\/first/);
  assert.equal(read(root, 'app/first'), 'my draft\n');
  put(root, 'app/first', 'base\n');
  const visionWriter = board();
  const ask = { project: root, id: work.id, expected: seen(work), visionWriter };
  const done = await integrateSaved(ask);
  assert.equal(read(root, 'app/first'), 'built\n');
  assert.equal(git(root, 'rev-parse', 'HEAD'), done.work.delivery.commit);
  assert.equal(done.work.phase, 'removed');
  assert.equal(existsSync(work.root), false);
  assert.deepEqual(visionWriter.calls, [['item-1', 'complete']]);
  const again = await integrateSaved(ask);
  assert.equal(again.repeated, true);
  assert.equal(visionWriter.calls.length, 1);
});

const formats = `#!/bin/sh
tr a-z A-Z < app/first > app/new && mv app/new app/first && git add app/first
`;

/** A finished build in a project whose hook formats and stages, as lint-staged does. The project's test accepts one text only. */
function withFormattingHook(t, accepted) {
  const root = project(t);
  put(root, 'package.json', JSON.stringify({ scripts: { test: 'node --test --test-reporter=tap check.test.js' } }));
  put(root, 'check.test.js', "require('node:test')('text', () => { require('node:assert').equal(require('fs').readFileSync('app/first', 'utf8'), " + JSON.stringify(accepted) + '); });\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'tests');
  const work = fixtureWork(t, root);
  checkpoint(work, 'running', { ...run(work) });
  put(work.root, 'app/first', 'built\n');
  put(work.root, '.git/hooks/pre-commit', formats);
  chmodSync(join(work.root, '.git/hooks/pre-commit'), 0o755);
  return { root, work };
}

test('the version a formatting commit hook saved is merged after its tests ran again', async t => {
  const { root, work } = withFormattingHook(t, 'BUILT\n');
  await integrateBuild(work, { ready });
  assert.equal(read(root, 'app/first'), 'BUILT\n');
  assert.equal(work.hookChanged, null);
  assert.deepEqual(readWork(root, work.id).seal.hookFiles, ['app/first'], 'the receipt still says it after the merge');
  assert.ok(work.history.some(row => row.phase === 'checked'), 'its tests ran on what the hook saved');
});

test('a commit hook that breaks the tests holds the merge, although they had passed before it', async t => {
  const { root, work } = withFormattingHook(t, 'built\n');
  await assert.rejects(integrateBuild(work, { ready }), /check|tests failed/i);
  assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
  assert.deepEqual(work.hookChanged, ['app/first']);
  assert.equal(git(work.root, 'show', 'HEAD:app/first'), 'BUILT');
});

test('a build that changes the roadmap is refused at the save, also when a commit hook did it', async t => {
  for (const hook of [false, true]) {
    const root = project(t);
    put(root, 'ROADMAP.md', 'the plan\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'roadmap');
    const work = fixtureWork(t, root);
    checkpoint(work, 'running', { ...run(work) });
    put(work.root, 'app/first', 'built\n');
    if (hook) {
      put(work.root, '.git/hooks/pre-commit', '#!/bin/sh\necho changed > ROADMAP.md && git add ROADMAP.md\n');
      chmodSync(join(work.root, '.git/hooks/pre-commit'), 0o755);
    } else put(work.root, 'ROADMAP.md', 'changed\n');
    await assert.rejects(integrateBuild(work, { ready }), /Compose maintains these project records.*ROADMAP\.md/);
    assert.equal(read(root, 'ROADMAP.md'), 'the plan\n');
    assert.equal(read(root, 'app/first'), 'base\n');
    assert.equal(readWork(root, work.id).delivery ?? null, null);
    assert.equal(read(work.root, 'app/first'), 'built\n');
  }
});

test('nothing happens on an old view, a wrong confirmation or while a run holds the item', async t => {
  const { root, work } = await heldByDraft(t);
  const ask = { project: root, id: work.id, expected: seen(work) };
  await assert.rejects(integrateSaved({ ...ask, expected: { ...ask.expected, updatedAt: 'earlier' } }), { status: 409, message: /changed since you looked/ });
  await assert.rejects(discardSaved({ ...ask, confirm: 'another' }), { status: 409, message: /Nothing was deleted/ });
  const release = claimBuildStart(root, work.code, 'build');
  try { await assert.rejects(discardSaved({ ...ask, confirm: work.id }), { status: 409 }); } finally { release(); }
  assert.equal(read(work.root, 'app/first'), 'built\n');
  await assert.rejects(integrateSaved({ ...ask, id: 'nonsense' }), { status: 400 });
  await assert.rejects(integrateSaved({ ...ask, id: '00000000-0000-4000-8000-000000000000' }), { status: 404 });
});

test('a discarded build is gone, says so and leaves the draft of the person alone', async t => {
  const { root, work } = await heldByDraft(t);
  const ask = { project: root, id: work.id, expected: seen(work), confirm: work.id };
  assert.equal((await discardSaved(ask)).work.phase, 'removed');
  assert.equal(existsSync(work.root), false);
  assert.equal(read(root, 'app/first'), 'my draft\n');
  assert.equal((await discardSaved(ask)).repeated, true);
  const after = readWork(root, work.id);
  assert.ok(after.discarded);
  assert.match(workActions(after).integrate, /discarded/);
});

test('failed tests hold the merge, and asking again runs them again', async t => {
  const root = project(t);
  put(root, 'package.json', JSON.stringify({ scripts: { test: 'node --test check.test.mjs' } }));
  put(root, 'check.test.mjs', "import test from 'node:test'; import { readFileSync } from 'node:fs';\ntest('good', () => { if (readFileSync('other', 'utf8').includes('bad')) throw new Error('bad'); });\n");
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'tests');
  const work = fixtureWork(t, root);
  checkpoint(work, 'running', { ...run(work) });
  put(work.root, 'other', 'bad\n');
  await assert.rejects(integrateBuild(work, { ready: { ...ready, testsAttested: 'failed' } }).catch(error => { keepAttempt(work, error); throw error; }), /Tests failed/);
  const kept = readWork(root, work.id);
  assert.equal(kept.hold.kind, 'checks');
  await assert.rejects(integrateSaved({ project: root, id: work.id, expected: seen(kept), visionWriter: board() }), { status: 409, message: /Nothing was merged/ });
  assert.equal(readWork(root, work.id).delivery, undefined);
  assert.equal(read(root, 'other'), 'also tracked\n');
});

test('a combination of reviewed work with a newer branch waits for a yes to exactly that combination', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  checkpoint(work, 'running', { ...run(work), reviewed: true });
  put(work.root, 'app/first', 'built\n');
  put(root, 'other', 'moved on\n');
  git(root, 'commit', '-qam', 'newer');
  await assert.rejects(integrateBuild(work, { ready }).catch(error => { keepAttempt(work, error); throw error; }), /approve it/);
  const kept = readWork(root, work.id);
  assert.equal(kept.hold.kind, 'approval');
  assert.match(kept.reason, /is not merged yet, and no test confirms it\./, 'this project has no test command');
  assert.equal(readBuildWork(root)[0].checks, 'no-signal');
  await assert.rejects(integrateSaved({ project: root, id: work.id, expected: seen(kept), approve: kept.base, visionWriter: board() }), { status: 409 });
  const now = readWork(root, work.id);
  const { work: done } = await integrateSaved({ project: root, id: work.id, expected: seen(now), approve: now.hold.commit, visionWriter: board() });
  assert.equal(done.delivery.commit, kept.hold.commit);
  assert.equal(read(root, 'other') + read(root, 'app/first'), 'moved on\nbuilt\n');
});

test('only a combination that a test looked at is called checked', async t => {
  const root = project(t);
  const bin = join(root, 'tools');
  put(root, 'tools/pytest', '#!/bin/sh\necho "3 passed in 0.10s"\n');
  chmodSync(join(bin, 'pytest'), 0o755);
  put(root, 'pytest.ini', '[pytest]\n');
  const path = process.env.PATH;
  process.env.PATH = bin + ':' + path;
  t.after(() => { process.env.PATH = path; });
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'tests');
  const work = fixtureWork(t, root);
  checkpoint(work, 'running', { ...run(work), reviewed: true });
  put(work.root, 'app/first', 'built\n');
  put(root, 'other', 'moved on\n');
  git(root, 'commit', '-qam', 'newer');
  const asked = [];
  const confirm = async ({ words }) => { asked.push(words); return false; };
  await assert.rejects(integrateBuild(work, { ready, confirm }).catch(error => { keepAttempt(work, error); throw error; }), / passed its checks and is not merged yet\./);
  assert.match(asked.join(), /^Your branch moved since this build was reviewed\. The combination \w{10} passed its checks and is not merged yet\.$/, 'the terminal asks with the same words');
  assert.equal(readBuildWork(root)[0].checks, 'passed');
});

test('a merge whose program ended before the completion is completed at the next start, and that start says so', async t => {
  const root = testedProject(t);
  const work = fixtureWork(t, root);
  checkpoint(work, 'running', { ...run(work) });
  put(work.root, 'app/first', 'built\n');
  await integrateBuild(work, { ready: { ...ready, itemId: null } });
  assert.equal(readWork(root, work.id).phase, 'delivered');
  await assert.rejects(settleEarlier({ project: root, code: work.code, flowId: 'flow-1' }), { code: 'BUILD_WORK_WAITING', message: /already merged/ });
  const after = readWork(root, work.id);
  assert.ok(after.completion);
  assert.equal(after.phase, 'removed');
  assert.equal((await recoverWorkspaces(root)).length, 0);
});

test('a finished build that waits is named instead of built twice. A fresh start leaves it alone', async t => {
  const { root, work } = await heldByDraft(t);
  const ask = { project: root, code: work.code, flowId: 'flow-1' };
  await assert.rejects(settleEarlier(ask), { code: 'BUILD_WORK_WAITING', message: new RegExp('compose builds merge ' + work.id) });
  assert.deepEqual(await settleEarlier({ ...ask, fresh: true }), {});
  assert.equal(read(work.root, 'app/first'), 'built\n');
});

test('the requests need the token, name what is malformed and return the receipt', async t => {
  process.env.COMPOSE_API_TOKEN = 'actions-secret';
  const { root, work } = await heldByDraft(t);
  const app = express().use(express.json());
  attachBuildWorkActions(app, { getProjectRoot: () => root, visionWriter: board(), recover: false });
  const server = createServer(app).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(done => server.once('listening', done));
  const post = async (path, body, token = 'actions-secret') => {
    const answer = await fetch('http://127.0.0.1:' + server.address().port + '/api/build/work/' + path,
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': token }, body: JSON.stringify(body) });
    return [answer.status, await answer.json()];
  };
  const expected = seen(work);
  assert.equal((await post(work.id + '/discard', { confirm: work.id, expected }, 'wrong'))[0], 401);
  assert.equal((await post(work.id + '/integrate', {}))[0], 400);
  assert.equal((await post(work.id + '/integrate', { expected, approve: '--help' }))[0], 400);
  assert.equal((await post(work.id + '/integrate', { expected, approve: 'a'.repeat(50) }))[0], 400);
  assert.deepEqual(await post(work.id + '/integrate', { expected, force: true }),
    [400, { error: 'The request does not follow the contract: must NOT have additional properties force.' }]);
  assert.equal((await post(work.id + '/integrate', { expected: { ...expected, phase: 'finished' } }))[0], 400);
  assert.equal((await post(work.id + '/discard', { confirm: work.id, expected: { ...expected, all: true } }))[0], 400);
  const [status, held] = await post(work.id + '/integrate', { expected });
  assert.equal(status, 409);
  assert.match(held.error, /app\/first/);
  assert.equal(held.work.id, work.id);
  const [ok, gone] = await post(work.id + '/discard', { confirm: work.id, expected: seen(held.work) });
  assert.deepEqual([ok, gone.ok, gone.work.phase], [200, true, 'removed']);
});

test('a browser retry cannot silently accept the no-test exception, and a stale answer does not merge', async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  checkpoint(work, 'running', { ...run(work) });
  put(work.root, 'app/first', 'new contents');
  await assert.rejects(integrateBuild(work, { ready }).catch(error => { keepAttempt(work, error); throw error; }), /no tests ran/i);
  const app = express().use(express.json());
  attachBuildWorkActions(app, { getProjectRoot: () => root, visionWriter: board(), recover: false });
  const server = createServer(app).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(done => server.once('listening', done));
  const previous = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = 'compose-local-merge-test';
  t.after(() => { if (previous === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = previous; });
  const send = async (expected, approve) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/build/work/' + work.id + '/integrate',
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': process.env.COMPOSE_API_TOKEN },
        body: JSON.stringify({ expected, approve }) });
    return [res.status, await res.json()];
  };
  const [status, retry] = await send(seen(work));
  assert.equal(status, 409);
  assert.match(retry.error, /no tests ran/i);
  assert.equal(retry.work.hold.withoutTests, 'no-command');
  assert.equal((await send(seen(work), work.seal.commit))[0], 409);
  assert.equal(git(root, 'rev-parse', 'HEAD'), work.base);
  const [ok, answer] = await send(seen(retry.work), retry.work.hold.commit);
  assert.equal(ok, 200, answer.error);
  assert.equal(answer.work.delivery.testDecision, 'person');
  assert.equal(git(root, 'rev-parse', 'HEAD'), retry.work.hold.commit);
});

test('the command line lists size, age and next steps, asks before it deletes and merges', async t => {
  const { root, work } = await heldByDraft(t);
  const said = [];
  const words = { say: text => said.push(text), warn: text => said.push(text) };
  assert.equal(await runBuildsCommand(root, [], words), 0);
  assert.match(said.pop(), new RegExp('KB, [\\s\\S]*compose builds merge ' + work.id));
  assert.equal(await runBuildsCommand(root, ['discard', work.id], words), 1);
  assert.match(said.pop(), /cannot be undone/);
  assert.ok(existsSync(join(work.root, '.git')));
  put(root, 'app/first', 'base\n');
  assert.equal(await runBuildsCommand(root, ['merge', work.id], words), 0);
  assert.match(said.join('\n'), /Merged as [0-9a-f]{10} on main/);
  assert.equal(listWork(root)[0].phase, 'removed');
  assert.equal(await runBuildsCommand(root, ['nonsense'], words), 1);
  assert.deepEqual([sizeWords(1536), sizeWords(null), ageWords(3 * 3600000), ageWords(60000)], ['1.5 KB', 'size unknown', '3 hours old', '1 minute old']);
});
