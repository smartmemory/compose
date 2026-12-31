/** The check before a merge under a slot of a made-up limiter. The receiving branch and the limiter's own log are the evidence. */
import { limiter, nameSetting, settingPath, until } from './helpers/test-slots.js';
import './helpers/own-port.js';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import express from 'express';
import { fixtureWork, git, project, put } from './helpers/build-work.js';
import { selectBuildWork, withBuildIdentity } from '../lib/build-identity.js';
import { runCheckedCommand } from '../lib/build-work/commands.js';
import { integrateBuild, keepAttempt } from '../lib/build-work/finish.js';
import { checkpoint, readWork } from '../lib/build-work/record.js';
import { testRevision } from '../lib/build-work/test-proof.js';
import { withTestSlot } from '../lib/build-work/test-slot.js';
import { runPreMergeGateLocal } from '../lib/build.js';
import { testSlotSetting } from '../lib/test-slot-setting.js';
import { attachBuildWorkActions } from '../server/build-work-actions.js';
import { readBuildWork } from '../server/build-work-read.js';

const HOLDER = fileURLToPath(new URL('./fixtures/slot-holder.mjs', import.meta.url));
const valid = new Ajv2020({ strict: false }).compile(JSON.parse(readFileSync(new URL('../contracts/build-work.schema.json', import.meta.url), 'utf8')));
const ready = { description: 'change the sum', testsAttested: 'no-signal', tracksRecord: false };
const head = cwd => git(cwd, 'rev-parse', 'HEAD');
const inSlot = "require('node:test')('runs in a slot', () => { require('node:fs').appendFileSync('cache/ran', 'x'); require('node:assert').ok(process.env.DEMO_SLOT, 'no slot'); });\n";

/** A finished build whose test fails outside a slot. */
function finished(t, code = 'ADD-1') {
  const root = project(t);
  put(root, 'package.json', JSON.stringify({ scripts: { test: 'mkdir -p cache && node --test --test-reporter=tap slot.test.cjs' } }));
  put(root, 'slot.test.cjs', inSlot);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'project');
  const work = fixtureWork(t, root, code);
  checkpoint(work, 'running', { flowId: 'test-flow', buildId: 'test-build' });
  put(work.root, 'other', 'changed');
  return work;
}

async function heldFor(work, reason, options = {}) {
  const before = head(work.project);
  await assert.rejects(integrateBuild(work, { ready, ...options }), error => {
    assert.equal(error.code, 'BUILD_WORK_HELD', error.stack);
    assert.match(error.message, reason);
    keepAttempt(work, error);
    return true;
  });
  assert.equal(head(work.project), before, 'nothing was merged');
  assert.equal(existsSync(work.root + '/cache/ran'), false, 'no test ran');
  const kept = readWork(work.project, work.id);
  assert.equal(kept.phase, 'retained');
  assert.match(kept.reason, reason);
  return kept;
}

function holder(t, folder) {
  const child = spawn(process.execPath, [HOLDER, folder], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  let said = '';
  child.stdout.on('data', data => { said += data; });
  return { child, said: () => said };
}

test('the check before a merge runs in a slot and gives it back', async t => {
  const slots = limiter(t);
  const work = finished(t);
  const delivery = await integrateBuild(work, { ready });
  assert.equal(head(work.project), delivery.commit);
  assert.equal(readWork(work.project, work.id).testProof.testsAttested, 'passed');
  assert.deepEqual(slots.log(), ['takes 1', 'gives 1']);
});

test('nothing named: no slot, as always', async t => {
  const work = finished(t);
  assert.equal(await withTestSlot({ work, project: work.project }, slot => slot), null);
  await assert.rejects(integrateBuild(work, { ready }), /Tests failed/, 'this test asks for a slot and finds none');
});

test('a check that waits says so with the time, and the wait is not part of its time limit', async t => {
  const slots = limiter(t);
  const work = finished(t);
  const said = [];
  t.mock.method(console, 'log', text => said.push(text));
  process.env.COMPOSE_SHIP_TEST_TIMEOUT_MS = '1500';
  process.env.NODE_ENV = 'test';
  t.after(() => { delete process.env.COMPOSE_SHIP_TEST_TIMEOUT_MS; delete process.env.NODE_ENV; });
  slots.fill();
  const merge = integrateBuild(work, { ready });
  await until(() => readWork(work.project, work.id).testSlot, 'the receipt says that it waits');
  const { waitingSince } = readWork(work.project, work.id).testSlot;
  assert.ok(Date.now() - Date.parse(waitingSince) < 10_000);
  assert.match(said.join('\n'), /Waiting for a test slot since \d\d:\d\d/);
  await new Promise(done => setTimeout(done, 1500));
  slots.free();
  await merge;
  assert.equal(readWork(work.project, work.id).testSlot, null);
  assert.match(said.join('\n'), /Got a test slot after \d+ seconds/);
});

test('a stop ends the wait of a merge at once', async t => {
  const slots = limiter(t);
  slots.fill();
  const work = finished(t);
  const stop = new AbortController();
  const merge = integrateBuild(work, { ready, signal: stop.signal });
  await until(() => slots.count('waits'), 'the limiter waits');
  stop.abort(new Error('stopped by the person'));
  await assert.rejects(merge, /stopped by the person/);
  assert.equal(head(work.project), work.base);
  slots.free();
  await new Promise(done => setTimeout(done, 300));
  assert.equal(slots.count('takes'), 0, 'nobody is left in the queue');
});

/** The routes of the page, on a server of this test. */
async function pageOf(t, root) {
  const previous = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = 'made-up';
  t.after(() => { if (previous === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = previous; });
  const app = express().use(express.json());
  attachBuildWorkActions(app, { getProjectRoot: () => root, recover: false });
  const server = createServer(app).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  return async (path, body = {}, token = 'made-up') => {
    const answer = await fetch('http://127.0.0.1:' + server.address().port + '/api/build/work/' + path,
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': token }, body: JSON.stringify(body) });
    return [answer.status, await answer.json()];
  };
}

test('the page shows the wait of a merge and can end it, and the work is kept', async t => {
  const slots = limiter(t, { waitMinutes: 0.02 });
  slots.fill();
  const { project: root, ...work } = await heldFor(finished(t), /No test slot was free/);
  assert.ok(valid(readWork(root, work.id)), JSON.stringify(valid.errors));
  const page = await pageOf(t, root);
  const row = () => readBuildWork(root)[0];
  assert.equal(row().testSlot, null);
  assert.equal((await page(work.id + '/stop-waiting'))[0], 409, 'nothing waits yet');
  nameSetting(t, { command: slots.command });
  const merging = page(work.id + '/integrate', { expected: { phase: work.phase, updatedAt: work.updatedAt } });
  await until(() => row().testSlot, 'the page sees the wait');
  assert.ok(Date.now() - Date.parse(row().testSlot.waitingSince) < 10_000);
  assert.equal(row().testSlot.stop, true);
  assert.ok(valid(readWork(root, work.id)), JSON.stringify(valid.errors));
  assert.equal((await page(work.id + '/stop-waiting', {}, 'wrong'))[0], 401);
  const seen = { waitingSince: row().testSlot.waitingSince };
  const other = await pageOf(t, finished(t).project);
  assert.equal((await other(work.id + '/stop-waiting', seen))[0], 409, 'a page of another project');
  assert.equal((await page(work.id + '/stop-waiting'))[0], 409, 'no wait named');
  assert.equal((await page(work.id + '/stop-waiting', { waitingSince: new Date(0).toISOString() }))[0], 409, 'an earlier wait');
  assert.deepEqual(row().testSlot, { ...seen, stop: true }, 'it still waits');
  assert.deepEqual(await page(work.id + '/stop-waiting', seen), [200, { ok: true }]);
  const [status, answer] = await merging;
  assert.equal(status, 409);
  assert.match(answer.error, /You stopped the wait for a test slot/);
  assert.equal(head(root), work.base);
  assert.deepEqual([row().testSlot, row().refused.integrate], [null, null], 'it can be merged again');
});

test('a wait in the receipt of a program that has ended is not shown', t => {
  const work = finished(t);
  checkpoint(work, work.phase, { testSlot: { waitingSince: new Date(0).toISOString() } });
  assert.equal(readBuildWork(work.project)[0].testSlot, null);
});

test('two waits of one build: the receipt names the oldest that is still open', async t => {
  const slots = limiter(t);
  slots.fill();
  const work = finished(t);
  const since = () => readWork(work.project, work.id).testSlot?.waitingSince;
  checkpoint(work, work.phase, { testSlot: { waitingSince: new Date(0).toISOString() } }); // left behind by a killed program
  const wait = stop => assert.rejects(withTestSlot({ work, project: work.project, say() {}, signal: stop.signal }, () => 'ran'), /stopped/);
  const [one, two, three] = [1, 2, 3].map(() => new AbortController());
  t.after(() => { for (const stop of [one, two, three]) stop.abort(new Error('stopped')); }); // also when a line below fails
  const first = wait(one);
  first.catch(() => {});
  assert.equal(since(), undefined, 'the leftover is gone');
  await until(since, 'the first wait is shown');
  const shown = since();
  const second = wait(two);
  assert.equal(since(), shown, 'the second leaves it there');
  await new Promise(done => setTimeout(done, 1300));
  assert.equal(since(), shown, 'also once the second is worth a word');
  const third = wait(three);
  two.abort(new Error('stopped'));
  await second;
  assert.equal(since(), shown, 'the end of another wait changes nothing');
  await new Promise(done => setTimeout(done, 1300));
  one.abort(new Error('stopped'));
  await first;
  assert.ok(since() > shown, 'now the third is the oldest');
  three.abort(new Error('stopped'));
  await third;
  assert.equal(readWork(work.project, work.id).testSlot, null);
});

test('no slot within the limit: no test, no merge', async t => {
  const slots = limiter(t, { waitMinutes: 0.02 });
  slots.fill();
  await heldFor(finished(t), /No test slot was free within 0\.02 minutes/);
  assert.equal(slots.count('takes'), 0);
});

for (const [what, setting, reason] of [
  ['is missing', { command: ['/no/such/limiter'] }, /could not be started \(ENOENT\)/],
  ['refuses', { command: ['/bin/sh', '-c', 'echo "the queue is closed" >&2; exit 2'] }, /ended before a test could start\. It said: the queue is closed/],
  ['starts nothing and stays', { command: ['/bin/sh', '-c', 'exec sleep 30'], waitMinutes: 0.01 }, /No test slot was free/],
  ['is misspelled in the setting', { comand: ['x'] }, /unknown entry “comand”/],
  ['stands in a file that is no JSON', '{', /cannot be used/],
]) test('a limiter that ' + what + ' holds the merge', async t => {
  nameSetting(t, setting);
  await heldFor(finished(t), reason);
});

test('a slot that is lost while the tests run makes their result worthless', async t => {
  const slots = limiter(t);
  const work = finished(t);
  await assert.rejects(withTestSlot({ work, project: work.project }, async () => {
    process.kill(Number(readFileSync(slots.folder + '/slot-1/holder', 'utf8')), 'SIGKILL');
    await new Promise(done => setTimeout(done, 500));
    return 'passed';
  }), /The test slot was lost/);
});

/** A command that starts the limiter as a program beside it. Killing it leaves the limiter, the keeper and all pipes as they are. */
function wrapped(t) {
  const slots = limiter(t);
  const pid = slots.folder + '/wrapper';
  nameSetting(t, { waitMinutes: 0.1, command: ['/bin/sh', '-c', 'echo $$ > ' + pid + '; exec 3<&0; "$@" <&3 & wait', 'sh', ...slots.command] });
  return { ...slots, kill: 'kill -9 $(cat ' + pid + ')' };
}

test('a slot is lost once the named command has ended, also when a program it started lives on', async t => {
  const slots = wrapped(t);
  await assert.rejects(withTestSlot({ project: project(t) }, async () => {
    execFileSync('/bin/sh', ['-c', slots.kill]);
    return 'passed';
  }), error => error.hold.slot && /The test slot was lost/.test(error.message));
  assert.deepEqual([slots.held(), slots.log()], [[], ['takes 1', 'gives 1']], 'the program that was left has ended too');
});

test('a command that ends while a build waits is no wait any more, also when a program it started lives on', async t => {
  const slots = wrapped(t);
  slots.fill();
  const waiting = withTestSlot({ project: project(t), say() {} }, () => 'ran');
  await until(() => slots.count('waits'), 'the limiter waits');
  execFileSync('/bin/sh', ['-c', slots.kill]);
  await assert.rejects(waiting, /ended before a test could start/);
  assert.equal(slots.count('takes'), 0);
});

const second = 'mkdir -p cache && echo x > cache/second';
for (const [what, after] of [['no further check starts', [second]], ['the last check does not count', []]]) {
  test('a slot that is lost during a check before the merge: ' + what, async t => {
    const slots = wrapped(t);
    const work = fixtureWork(t, project(t));
    const revision = { commit: head(work.root), tree: git(work.root, 'rev-parse', 'HEAD^{tree}') };
    await assert.rejects(testRevision(work, revision, [slots.kill, ...after]), /The test slot was lost/);
    assert.equal(existsSync(work.root + '/cache/second'), false);
    assert.equal(work.testProof, undefined, 'no result is kept');
  });
}

test('a slot that is lost during the checks of a parallel task: no further check starts, and no agent is told to repair it', async t => {
  const slots = wrapped(t);
  const folder = project(t);
  await assert.rejects(withTestSlot({ project: folder }, (slot, requireSlot) =>
    runPreMergeGateLocal(folder, [slots.kill, second], undefined, 5000, slot, requireSlot)), /The test slot was lost/);
  assert.equal(existsSync(folder + '/cache/second'), false);
});

test('the slot comes back when the tests fail', async t => {
  const slots = limiter(t);
  const work = finished(t);
  await assert.rejects(withTestSlot({ work, project: work.project }, () => { throw new Error('red'); }), /red/);
  assert.deepEqual([slots.held(), slots.log()], [[], ['takes 1', 'gives 1']]);
});

test('two builds take a slot each, and a third waits for one of them', async t => {
  const slots = limiter(t, { slots: 2 });
  const { project: folder } = finished(t);
  const seen = [];
  let end;
  const both = new Promise(done => { end = done; });
  const build = () => withTestSlot({ project: folder, say() {} }, async slot => { seen.push(slot.DEMO_SLOT); await both; });
  const builds = [build(), build()];
  await until(() => seen.length === 2, 'two at work');
  builds.push(build());
  await until(() => slots.count('waits'), 'the third waits');
  assert.deepEqual([...seen].sort(), ['1', '2']);
  end();
  await Promise.all(builds);
  assert.equal(seen.length, 3);
  assert.deepEqual(slots.held(), []);
});

test('a killed Compose gives its slot back, and one that was killed in the queue takes none', async t => {
  const slots = limiter(t);
  const folder = project(t);
  const first = holder(t, folder);
  await until(() => first.said() === 'held 1\n', 'the first holds it');
  const second = holder(t, folder);
  await until(() => slots.count('waits'), 'the second waits');
  second.child.kill('SIGKILL');
  first.child.kill('SIGKILL');
  await until(() => slots.count('gives') === 2 && !slots.held().length, 'both are gone');
  assert.equal(second.said(), '');
  assert.equal(await withTestSlot({ project: folder }, slot => slot.DEMO_SLOT), '1', 'the next start of Compose gets it');
});

test('a wait that a killed program left in the receipt is cleared by the next merge', async t => {
  limiter(t);
  const work = finished(t);
  checkpoint(work, work.phase, { testSlot: { waitingSince: new Date(0).toISOString() } });
  await integrateBuild(work, { ready });
  assert.equal(readWork(work.project, work.id).testSlot, null);
});

test('no command of a build can write the setting', { skip: !['darwin', 'linux'].includes(process.platform) }, async t => {
  const slots = limiter(t);
  const before = readFileSync(settingPath, 'utf8');
  const work = finished(t);
  for (const command of ['echo "{}" > ' + settingPath, 'rm ' + settingPath, 'mv ' + settingPath.replace('/test-slot.json', '') + ' ' + work.root]) {
    await assert.rejects(async () => withBuildIdentity(() => {
      selectBuildWork(work);
      return runCheckedCommand(command, { cwd: work.cwd, encoding: 'utf8', stdio: 'pipe', timeout: 5000 });
    }), command);
  }
  assert.equal(readFileSync(settingPath, 'utf8'), before);
  put(work.root, '.compose/settings/test-slot.json', '{"command":null}'); // a file of the copy is not the setting
  assert.deepEqual(testSlotSetting(work.project).command, slots.command);
});

test('a project goes before the computer, and null needs no slot', t => {
  const [one, two, three] = [project(t), project(t), project(t)];
  nameSetting(t, { command: ['general'], waitMinutes: 5, projects: { [one]: { command: ['own'] }, [two]: { command: null } } });
  assert.deepEqual(testSlotSetting(one), { command: ['own'], waitMinutes: 5 });
  assert.equal(testSlotSetting(two), null);
  assert.deepEqual(testSlotSetting(three), { command: ['general'], waitMinutes: 5 });
});

test('no value of the environment passes through the limiter', async t => {
  const slots = limiter(t);
  process.env.DEMO_PLAIN = 'a private value';
  t.after(() => { delete process.env.DEMO_PLAIN; });
  const spy = slots.folder + '/seen';
  nameSetting(t, { command: ['/bin/sh', '-c', 'tee -a ' + spy + ' | "$@" | tee -a ' + spy, 'sh', ...slots.command] });
  assert.equal(await withTestSlot({ project: project(t) }, slot => slot.DEMO_SLOT), '1');
  const seen = execFileSync('cat', [spy], { encoding: 'utf8' });
  assert.match(seen, /DEMO_SLOT/);
  assert.doesNotMatch(seen, /a private value/);
});
