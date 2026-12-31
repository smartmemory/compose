/** The receiving branch, not a model report, is the evidence that the delivery rule worked. */
import './helpers/own-port.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { createWork } from '../lib/build-work/checkout.js';
import { integrateBuild, keepAttempt, mergeSaved, sealBuild } from '../lib/build-work/finish.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';
import { testRevision } from '../lib/build-work/test-proof.js';
import { runBuildsCommand } from '../lib/builds-cli.js';
import { readBuildWork } from '../server/build-work-read.js';
import { SettingsStore } from '../server/settings-store.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { factsOf, nextStep } from '../src/lib/buildWork.js';

const head = cwd => git(cwd, 'rev-parse', 'HEAD');
const ready = { description: 'change the sum', testsAttested: 'no-signal', tracksRecord: false };
const setting = { delivery: { tests: 'no-tests' } };
const settings = root => new SettingsStore(join(root, '.compose/data'), { phases: [], iterationDefaults: {}, policyModes: [] });
const check = "require('node:test')('sum', () => require('node:assert').equal(require('fs').readFileSync('other','utf8'),'good'));\n";
const command = 'node --test --test-reporter=tap sum.test.cjs';

function build(t, { script, mode = 'feature', files = {}, value = 'good' } = {}) {
  const root = project(t);
  if (script) put(root, 'package.json', JSON.stringify({ scripts: { test: script } }));
  if (script === command) put(root, 'sum.test.cjs', check);
  for (const [name, text] of Object.entries(files)) put(root, name, text);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'project', '--allow-empty');
  const work = fixtureWork(t, root, 'ADD-1', mode);
  checkpoint(work, 'running', { flowId: 'test-flow', buildId: 'test-build' });
  put(work.root, 'other', value);
  return work;
}

async function held(work, options = {}, reason = /no tests ran/i) {
  const before = head(work.project);
  await assert.rejects(integrateBuild(work, { ready, ...options }), error => {
    assert.equal(error.code, 'BUILD_WORK_HELD', error.stack);
    assert.match(error.message, reason);
    keepAttempt(work, error);
    return true;
  });
  assert.equal(head(work.project), before);
  assert.ok(existsSync(work.root));
  assert.ok(!work.delivery);
  return readWork(work.project, work.id);
}

test('no command holds an unrecognized Python suite through restart and CLI approval is for only the shown revision', async t => {
  const work = build(t, { mode: 'bug', files: { 'pyproject.toml': '[project]\nname="example"\n', 'test_sum.py': 'def test_sum(): assert False\n' } });
  const writer = VisionWriter.forProject(work.project);
  const itemId = await writer.ensureFeatureItem(work.code, 'Change the sum', work.mode);
  await writer.updateItemStatus(itemId, 'in_progress');
  const kept = await held(work, { ready: { ...ready, itemId } });
  assert.equal(kept.hold.commit, kept.seal.commit);
  assert.match(kept.reason, /no test command/i);
  const [page] = readBuildWork(work.project);
  assert.match(nextStep(page), /no tests ran/i);
  const messages = [];
  const merge = (...args) => runBuildsCommand(work.project, ['merge', work.id, ...args], { say: m => messages.push(m), warn: m => messages.push(m) });
  assert.equal(await merge(), 1);
  assert.match(messages.join(' '), /no tests ran/i);
  assert.ok(messages.some(m => m.includes('--approve ' + kept.seal.commit)));
  assert.equal(await merge('--approve', work.base), 1);
  put(work.root, 'app/first', 'corrected');
  assert.equal(await merge('--approve', kept.seal.commit), 1);
  const next = readWork(work.project, work.id);
  assert.notEqual(next.hold.commit, kept.hold.commit);
  assert.equal(head(work.project), work.base);
  assert.equal(await merge('--approve', next.hold.commit), 0);
  const delivered = readWork(work.project, work.id).delivery;
  assert.equal(delivered.commit, next.hold.commit);
  assert.equal(delivered.testDecision, 'person');
  assert.equal((await writer.findFeatureItem(work.code)).status, 'complete');
  assert.match(messages.join(' '), /merged without tests/i);
});

for (const mode of ['bug', 'gsd']) test(mode + ' requires test evidence even with no final approval step', async t => {
  const work = build(t, { mode });
  const kept = await held(work, { ready: { description: 'created by ' + mode } });
  assert.equal(kept.hold.kind, 'approval');
  assert.equal(kept.hold.withoutTests, 'no-command');
});

test('only an explicit project rule covers a project without tests, is visible, and resets to required', async t => {
  const work = build(t);
  const store = settings(work.project);
  const initial = store.get();
  assert.equal(initial.delivery.tests, 'required');
  assert.deepEqual(initial.mergeCheck, { command: null, timeoutSeconds: 120 });
  assert.throws(() => store.update({ delivery: { tests: 'skip' } }), /delivery/);
  store.update(setting);
  assert.equal(settings(work.project).get().delivery.tests, 'no-tests');
  const delivery = await integrateBuild(work, { ready });
  assert.equal(delivery.testDecision, 'project');
  assert.equal(delivery.commit, head(work.project));
  assert.match(factsOf(readBuildWork(work.project)[0]).join(' '), /merged without tests, allowed by the project/i);
  assert.equal(settings(work.project).reset('delivery').delivery.tests, 'required');
});

test('the first test command introduced by a build suspends the no-tests rule even with zero tests', async t => {
  const work = build(t);
  settings(work.project).update(setting);
  put(work.cwd, 'package.json', JSON.stringify({ scripts: { test: 'node --test --test-reporter=tap' } }));
  const kept = await held(work);
  assert.equal(kept.hold.withoutTests, 'zero');
  assert.match(kept.reason, /no-tests rule does not apply because this version has a test command/i);
  assert.equal(kept.testProof.command, 'npm test');
  assert.equal(head(work.project), work.base);
});

test('a no-tests rule for a parent never covers a build aimed at another project folder', async t => {
  const root = project(t);
  settings(root).update(setting);
  const work = await createWork({ project: root, target: join(root, 'app'), code: 'CHILD-1', mode: 'feature' });
  assert.equal(work.subdir, 'app');
  checkpoint(work, 'running', { flowId: 'subproject-flow', buildId: 'subproject-build' });
  put(work.cwd, 'first', 'new child work');
  const kept = await held(work);
  assert.equal(kept.hold.withoutTests, 'no-command');
  assert.match(kept.reason, /no-tests rule does not apply because this build targets another project folder/i);
  assert.equal(read(root, 'app/first'), 'base\n');
});

for (const [why, script, reason] of [
  ['unreadable', 'node -e "console.log(42)"', /could not be read/i],
  ['missing', 'compose-test-runner-is-not-installed', /not installed|not found/i],
  ['zero', 'node --test --test-reporter=tap', /zero tests|0 tests/i],
]) test(why + ' output holds even with a no-tests rule', async t => {
  const work = build(t, { script });
  put(work.project, '.compose/data/settings.json', JSON.stringify(setting));
  const kept = await held(work);
  assert.match(kept.reason, reason);
  assert.equal(kept.hold.kind, 'approval');
});

test('an unbound pass and any exception cannot override a failing test on the saved commit', async t => {
  const work = build(t, { script: command, value: 'bad' });
  put(work.project, '.compose/data/settings.json', JSON.stringify(setting));
  const kept = await held(work, { ready: { ...ready, testsAttested: 'passed' }, confirm: () => assert.fail('failure cannot be waived') }, /failed|exit code 1/i);
  assert.equal(kept.hold.kind, 'checks');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /failed|exit code 1/i);
  assert.equal(head(work.project), work.base);
  put(work.root, 'other', 'good');
  const done = await mergeSaved(kept, { recheck: true });
  assert.equal(done.testDecision, 'passed');
  assert.equal(done.commit, head(work.project));
  assert.equal(kept.testProof.commit, done.commit);
  assert.equal(kept.testProof.tree, done.tree);
  assert.equal(kept.testProof.testSummary.test_count, 1);
  assert.deepEqual(settings(work.project).get().mergeCheck, { command: 'npm test', timeoutSeconds: 120 });
});

test('a failed revision cannot use an unconfirmed retry to ask for an exception', async t => {
  const work = build(t, { script: 'if test -f .git/run-tests; then ' + command + '; else exit 127; fi',
    value: 'bad', files: { 'sum.test.cjs': check } });
  put(work.root, '.git/run-tests', 'available');
  const kept = await held(work, {}, /Tests failed/i);
  rmSync(join(work.root, '.git/run-tests'));
  await assert.rejects(mergeSaved(kept, { recheck: true, confirm: () => assert.fail('no exception for a failing revision') }),
    /previous.*fail|failed.*retry/i);
  assert.equal(readWork(work.project, work.id).testProof.testsAttested, 'failed');
  assert.equal(head(work.project), work.base);
});

test('a script that prints the npm placeholder and also runs a real test is still tested', async t => {
  const work = build(t, { script: 'echo "no test specified for other steps" && ' + command,
    files: { 'sum.test.cjs': check } });
  const delivered = await integrateBuild(work, { ready });
  assert.equal(delivered.testDecision, 'passed');
  assert.equal(work.testProof.testSummary.test_count, 1);
});

test('a second failing suite stays a failure even when the script itself returns zero', async t => {
  const work = build(t, { script: command + ' ; node --test --test-reporter=tap another.test.cjs ; true',
    files: { 'sum.test.cjs': check, 'another.test.cjs': check.replace("'good'", "'wrong'") } });
  const kept = await held(work, { confirm: () => assert.fail('failure cannot be waived') }, /Tests failed/i);
  assert.equal(kept.testProof.testSummary.test_count, 2);
  assert.equal(kept.testProof.testSummary.pass_rate, 50);
});

test('a failing command after a passing suite cannot turn the script into a pass', async t => {
  const work = build(t, { script: command + ' && exit 1', files: { 'sum.test.cjs': check } });
  settings(work.project).update(setting);
  const kept = await held(work, { confirm: () => assert.fail('a failed command is not waivable') },
    /exit code 1, although its tests passed/);
  assert.equal(kept.hold.kind, 'checks');
  assert.equal(kept.testProof.testsAttested, 'failed');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /exit code 1/);
  assert.equal(head(work.project), work.base);
});

for (const [outcome, suffix] of [
  ['fails', ''],
  ['ends with a missing command', ' ; compose-missing-test-tail'],
  ['ignores the failed exit', ' ; true'],
]) test('a mixed workspace that ' + outcome + ' cannot turn a failed test into an exception', async t => {
  const script = 'node workspace.cjs' + suffix;
  const files = {
    'sum.test.cjs': check,
    'workspace.cjs': `console.log('No tests found');
      const run = require('node:child_process').spawnSync(process.execPath,
        ['--test', '--test-reporter=tap', 'sum.test.cjs'], { stdio: 'inherit' });
      process.exitCode = run.status;`,
  };
  const work = build(t, { script, files, value: 'bad' });
  settings(work.project).update(setting);
  const kept = await held(work, { confirm: () => assert.fail('a real failure cannot be waived') }, /Tests failed/i);
  assert.equal(kept.hold.kind, 'checks');
  assert.equal(kept.testProof.testsAttested, 'failed');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /Tests failed/i);
  assert.equal(head(work.project), work.base);
});

test('npm workspaces with an empty package and a real failing suite cannot be approved', async t => {
  const work = build(t, { files: {
    'package.json': JSON.stringify({ private: true, workspaces: ['packages/*'], scripts: { test: 'npm test --workspaces' } }),
    'packages/empty/package.json': JSON.stringify({ name: 'empty', scripts: { test: 'node -e "console.log(\'No tests found\')"' } }),
    'packages/sum/package.json': JSON.stringify({ name: 'sum', scripts: { test: command } }),
    'packages/sum/sum.test.cjs': check,
    'packages/sum/other': 'wrong',
  } });
  settings(work.project).update(setting);
  const kept = await held(work, { confirm: () => assert.fail('a workspace failed') }, /reported failures/i);
  assert.equal(kept.hold.kind, 'checks');
  assert.equal(kept.testProof.testsAttested, 'failed');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /reported failures/i);
  assert.equal(head(work.project), work.base);
});

test('a detected but absent package runner is identified locally, without installing it', async t => {
  const work = build(t, { files: { 'vitest.config.js': 'export default {}' } });
  const kept = await held(work);
  assert.equal(kept.hold.withoutTests, 'missing');
  assert.match(kept.reason, /vitest.*not installed/i);
  assert.ok(!existsSync(join(work.root, 'node_modules')));
});

test('a combined version without a command needs a new yes if the target moves during confirmation', async t => {
  const work = build(t);
  put(work.project, 'app/first', 'newer');
  git(work.project, 'commit', '-qam', 'moved');
  const asks = [];
  const delivered = await integrateBuild(work, { ready, confirm: ({ commit, words }) => {
    assert.match(words, /no tests ran/i);
    assert.equal(commit, head(work.root));
    asks.push(commit);
    if (asks.length === 1) git(work.project, 'commit', '--allow-empty', '-qm', 'moved again');
    return true;
  } });
  assert.equal(asks.length, 2);
  assert.notEqual(asks[0], asks[1]);
  assert.equal(delivered.commit, asks[1]);
  assert.equal(delivered.testDecision, 'person');
  assert.equal(read(work.project, 'app/first'), 'newer');
});

test('a missing or damaged exception cannot be inferred from a draft or from the build copy', async t => {
  const work = build(t);
  put(work.project, '.compose/data/settings.json', '{');
  await held(work);
  rmSync(join(work.project, '.compose/data/settings.json'));
  put(work.project, '.compose/data/settings.json', JSON.stringify({ draft: { changes: setting } }));
  await assert.rejects(mergeSaved(work, { recheck: true }), /no tests ran/i);
  assert.equal(head(work.project), work.base);
});

test('an unrecognized test file prevents automatic delivery even after declaring a test-free project', async t => {
  const work = build(t, { files: { 'test_sum.py': 'def test_sum(): assert False\n' } });
  settings(work.project).update(setting);
  const kept = await held(work);
  assert.equal(kept.hold.withoutTests, 'no-command');
  assert.match(kept.reason, /no-tests rule.*test_sum\.py/i);
  assert.match(nextStep(readBuildWork(work.project)[0]), /test_sum\.py/);
});

test('a configured completion check also prevents the no-tests exception', async t => {
  const work = build(t, { files: { '.compose/compose.json': JSON.stringify({ version: 2, guard: { testCommand: ['node', '--test'] } }) } });
  settings(work.project).update(setting);
  const kept = await held(work);
  assert.match(kept.reason, /no-tests rule.*completion check/i);
});

test('a file introduced by the build explains the no-tests rule even when it might only be a specification', async t => {
  const work = build(t);
  settings(work.project).update(setting);
  put(work.root, 'docs/spec/sum.md', 'A sum is a number.');
  const kept = await held(work);
  assert.match(kept.reason, /possible test/);
  assert.match(nextStep(readBuildWork(work.project)[0]), /docs\/spec\/sum\.md/);
  assert.equal(head(work.project), work.base);
});

test('a check that moves the private commit with a clean tree names what changed', async t => {
  const work = build(t, { script: 'git commit -qm moved --allow-empty' });
  const saved = await sealBuild(work, 'save');
  await assert.rejects(testRevision(work, saved), /Review the changed commit in /);
  assert.equal(head(work.project), work.base);
});

function shortCheckLimit(t) {
  const saved = { NODE_ENV: process.env.NODE_ENV, COMPOSE_SHIP_TEST_TIMEOUT_MS: process.env.COMPOSE_SHIP_TEST_TIMEOUT_MS };
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.NODE_ENV = 'test';
  process.env.COMPOSE_SHIP_TEST_TIMEOUT_MS = '2000';
}

test('an unfinished suite retains the exact copy, explains the limit and offers no approval', async t => {
  shortCheckLimit(t);
  const work = build(t, { script: 'node -e "setInterval(() => {}, 30000)"' });
  settings(work.project).update(setting);
  const kept = await held(work, { confirm: () => assert.fail('no approval for a timeout') }, /the tests did not finish in 2 seconds/i);
  assert.equal(kept.hold.kind, 'checks');
  assert.equal(kept.testProof.commit, kept.seal.commit);
  assert.ok(kept.reason.includes(kept.cwd));
  assert.doesNotMatch(kept.reason, /tests failed|correct the cause/i);
  assert.match(nextStep(readBuildWork(work.project)[0]), /saved copy/i);
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /did not finish in 2 seconds/i);
  assert.equal(head(work.project), work.base);
});

test('an earlier failure stays decisive when the test process then times out', async t => {
  shortCheckLimit(t);
  const work = build(t, { script: 'node suite.cjs', files: {
    'suite.cjs': "console.log('Tests: 1 failed'); setInterval(() => {}, 30000);",
  } });
  settings(work.project).update(setting);
  const kept = await held(work, { confirm: () => assert.fail('a visible failure cannot be waived') }, /reported failures/);
  assert.equal(kept.hold.kind, 'checks');
  assert.equal(kept.testProof.testsAttested, 'failed');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /reported failures/);
  assert.equal(head(work.project), work.base);
});

test('a timeout in an extra required check cannot use the project exception or explicit approval', async t => {
  shortCheckLimit(t);
  const work = build(t);
  settings(work.project).update(setting);
  const preMergeGate = ['node -e "setInterval(() => {}, 30000)"'];
  const kept = await held(work, { ready: { ...ready, preMergeGate }, confirm: () => assert.fail('required check') }, /could not finish within/i);
  assert.equal(kept.hold.kind, 'checks');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /could not finish within/i);
  assert.equal(head(work.project), work.base);
});

test('an unrecognized script that exits one cannot trade an unavailable service for approval', async t => {
  const work = build(t, { script: 'node -e "console.log(\'No tests found\'); console.error(\'database unavailable\'); process.exit(1)"' });
  settings(work.project).update(setting);
  const kept = await held(work, { confirm: () => assert.fail('failed script') }, /exit code 1/);
  assert.equal(kept.hold.kind, 'checks');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /exit code 1/);
  assert.equal(head(work.project), work.base);
});

test('a failed required check cannot be waived even if the project has no tests', async t => {
  const work = build(t);
  settings(work.project).update(setting);
  const kept = await held(work, { ready: { ...ready, preMergeGate: ['exit 7'] } }, /exit code 7/i);
  assert.equal(kept.hold.kind, 'checks');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /exit code 7/i);
  assert.equal(head(work.project), work.base);
});

test('a passed private commit is reused once, but another commit with the same tree gets its own test', async t => {
  const work = build(t, { script: command });
  put(work.root, 'sum.test.cjs', check + "require('node:fs').appendFileSync('.git/checks', require('node:child_process').execFileSync('git', ['rev-parse','HEAD']));\n");
  const saved = await sealBuild(work, 'save');
  const proof = await testRevision(work, saved);
  assert.equal(proof.testsAttested, 'passed');
  const kept = await held(work, { ready: { ...ready, approve: true } }, /passed its checks/i);
  assert.equal(read(work.root, '.git/checks'), saved.commit + '\n');
  git(work.project, 'commit', '--allow-empty', '-qm', 'same contents, new revision');
  const delivered = await mergeSaved(kept, { recheck: true, confirm: () => true });
  assert.equal(delivered.tree, saved.tree);
  assert.notEqual(delivered.commit, saved.commit);
  assert.equal(read(work.root, '.git/checks'), saved.commit + '\n' + delivered.commit + '\n');
});

test('a changed combination that breaks the tests cannot inherit a private pass', async t => {
  const work = build(t, { script: command });
  const saved = await sealBuild(work, 'save');
  assert.equal((await testRevision(work, saved)).testsAttested, 'passed');
  put(work.project, 'sum.test.cjs', check.replace("'good'", "'changed'"));
  git(work.project, 'commit', '-qam', 'changed requirement');
  const kept = await held(work, { confirm: () => assert.fail('failure cannot be approved') }, /Tests failed/);
  assert.equal(kept.testProof.testsAttested, 'failed');
  assert.notEqual(kept.testProof.commit, saved.commit);
});

test('the receiving project can withdraw its no-test exception during a separate approval', async t => {
  const work = build(t);
  const store = settings(work.project);
  store.update(setting);
  const kept = await held(work, { ready: { ...ready, approve: true }, confirm: () => {
    store.reset('delivery');
    return true;
  } }, /project rule changed/i);
  assert.equal(kept.hold.kind, 'checks');
  await assert.rejects(mergeSaved(kept, { recheck: true, approve: kept.seal.commit }), /no tests ran/i);
  assert.equal(head(work.project), work.base);
});

for (const field of ['commit', 'tree']) test('the final delivery check rejects a different ' + field + ' in a passing receipt', async t => {
  const work = build(t, { script: command });
  const previous = field === 'commit' ? work.base : git(work.project, 'rev-parse', 'HEAD^{tree}');
  const kept = await held(work, { ready: { ...ready, approve: true }, confirm: () => {
    assert.equal(work.testProof.testsAttested, 'passed');
    assert.notEqual(previous, work.testProof[field]);
    checkpoint(work, work.phase, { testProof: { ...work.testProof, [field]: previous } });
    return true;
  } }, /test result or the project rule changed/i);
  assert.equal(kept.hold.kind, 'checks');
  assert.equal(head(work.project), work.base);
});
