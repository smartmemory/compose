/**
 * test/build-while-you-work.test.js: a person works in the project while one build runs in its copy
 * (COMP-V2-ACCEPTANCE-FIXES-1, C5-A09-6; before in build-between-tries and build-tool-results).
 *
 * The build never sees a draft, so it cannot commit, copy, move or stage one. It is held only by a draft in a file it changed itself.
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { integrateSaved } from '../lib/build-work/actions.js';
import { VisionWriter } from '../lib/vision-writer.js';
import { deadPortSync } from './helpers/dead-port.js';
import { pollUntil } from './helpers/poll-until.js';
import { OPTS, PERSONS, assertKept, assertMerged, draftsOf, git, isRecord, personWorks, project, put, read, sh } from './helpers/private-build.js';

const theWork = (dir) => { put(dir, 'sum.js', 'repaired\n'); put(dir, 'sum.test.js', '// adds\n'); };
const THE_WORK = ['sum.js', 'sum.test.js'];
const own = (p, code) => p.commitOf(code).filter((file) => !isRecord(file));
const seen = ({ phase, updatedAt }) => ({ phase, updatedAt });

// 1. Whenever the person works, their files stay as they are

for (const [kind, code] of [['a bug fix', 'BUG-RUN-1'], ['a feature', 'RUN-2']]) {
  test(`${kind}: what the person does while the build runs is in no commit and stays as it is`, OPTS, async (t) => {
    const p = project(t, { codes: [code] });
    let before;
    const run = await p.completed(code, {
      make: (dir) => { theWork(dir); personWorks(p.dir); before = draftsOf(p.dir); },
      check: (dir) => { put(dir, 'later.js', 'later\n'); assert.equal(existsSync(join(dir, 'mine.txt')), false, 'the build does not see the draft'); },
    });
    assertMerged(p, run);
    assert.deepEqual(own(p, code), ['later.js', ...THE_WORK]);
    assert.deepEqual(Object.keys(before), PERSONS);
    assert.deepEqual(draftsOf(p.dir), before);
  });
}

test('while the tests of the last step run: what the person saves is not in the commit', OPTS, async (t) => {
  const p = project(t, { codes: ['BUG-RUN-5'] });
  // The tests wait until the person, another program, has saved in the project.
  put(p.dir, 'bin/pytest', '#!/bin/sh\ntouch .compose/data/testing\ni=0\nwhile [ ! -f .compose/data/saved ] && [ $i -lt 100 ]; do i=$((i+1)); sleep 0.1; done\necho "3 passed in 0.10s"\n');
  chmodSync(join(p.dir, 'bin/pytest'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${join(p.dir, 'bin')}:${path}`;
  t.after(() => { process.env.PATH = path; });
  git(p.dir, 'add', '-A');
  git(p.dir, 'commit', '-qm', 'the tests');
  const saves = 'i=0; while [ ! -f "$1/testing" ] && [ $i -lt 200 ]; do i=$((i+1)); sleep 0.1; done; echo "my line" >> old.txt; echo mine > README.md; touch "$1/saved"';
  let person;
  const run = await p.completed('BUG-RUN-5', { make: theWork, check: (dir) => {
    put(dir, '.compose/data/here', '');
    person = spawn('sh', ['-c', saves, 'sh', join(dir, '.compose/data')], { cwd: p.dir, stdio: 'ignore' });
  } });
  assert.equal(person.exitCode, 0);
  assertMerged(p, run);
  assert.deepEqual(own(p, 'BUG-RUN-5'), THE_WORK);
  assert.equal(read(p.dir, 'old.txt'), 'old.txt: first\nmy line\n');
  assert.deepEqual(Object.keys(draftsOf(p.dir)), ['README.md', 'old.txt']);
});

test('while the build waits for an approval: what the person changes is not in the commit', OPTS, async (t) => {
  const p = project(t, { codes: ['TRY-11'], steps: ['make', 'look_gate', 'check', 'ship'] });
  const port = process.env.COMPOSE_PORT;
  process.env.COMPOSE_PORT = String(deadPortSync());
  t.after(() => { if (port === undefined) delete process.env.COMPOSE_PORT; else process.env.COMPOSE_PORT = port; });
  const data = join(p.dir, '.compose/data');
  put(p.dir, '.compose/data/settings.json', JSON.stringify({ policies: { look_gate: 'gate' } }));
  const running = p.completed('TRY-11', { make: theWork }, { gateOpts: {}, startRequest: 'r-1' });
  running.catch(() => {});
  const gate = await pollUntil(() => {
    try { return JSON.parse(read(data, 'vision-state.json')).gates.find((item) => item.status === 'pending'); } catch { return null; }
  }, 'the approval');
  personWorks(p.dir);
  const before = draftsOf(p.dir);
  await new VisionWriter(data, { workspaceId: 'private-build' }).resolveGate(gate.id, 'approve');
  const run = await running;
  assertMerged(p, run);
  assert.deepEqual(own(p, 'TRY-11'), THE_WORK);
  assert.deepEqual(draftsOf(p.dir), before);
});

// 2. A draft is not in the folder of the build

test('a draft is not in the folder of the build: no command, edit or patch can read, change, stage or claim it', OPTS, async (t) => {
  const p = project(t, { codes: ['CHAIN-5'] });
  personWorks(p.dir);
  put(p.dir, 'sum.test.js', 'a draft of a new file\n');
  const before = draftsOf(p.dir);
  let found;
  const run = await p.completed('CHAIN-5', {
    make: (dir, tell) => {
      found = { old: read(dir, 'old.txt'), pack: read(dir, 'package.json'), test: existsSync(join(dir, 'sum.test.js')) };
      put(dir, 'sum.js', 'mine\n');
      for (const file of ['old.txt', 'package.json', 'sum.test.js']) tell('Edit', { file_path: join(dir, file) });
      tell('Bash', { command: 'git add -A && node scripts/check.js name.txt' });
      git(dir, 'add', '-A');
    },
  });
  assert.deepEqual(found, { old: 'old.txt: first\n', pack: '{}\n', test: false });
  assertMerged(p, run);
  assert.deepEqual(own(p, 'CHAIN-5'), ['sum.js']);
  assert.deepEqual(draftsOf(p.dir), before);
  assert.equal(p.status('CHAIN-5'), 'COMPLETE');
});

for (const [name, command, files] of [['copying', 'cp package.json output.txt', ['output.txt', 'sum.js']], ['moving', 'git mv package.json output.txt && echo more >> output.txt', null]]) {
  test(`${name} a file never takes the draft of it`, OPTS, async (t) => {
    const p = project(t, { codes: ['DRAFT-1'] });
    put(p.dir, 'package.json', '{"name":"unpublished"}\n'); // valid: a Node with a preload in NODE_OPTIONS does not start beside a broken one
    const before = draftsOf(p.dir);
    const run = await p.build('DRAFT-1', { make: (dir) => { put(dir, 'sum.js', 'mine\n'); sh(dir, command); git(dir, 'add', '-A'); } });
    assert.deepEqual(draftsOf(p.dir), before);
    assert.equal(git(p.dir, 'log', '--all', '-S', 'unpublished', '--format=%h'), '', 'the draft is in no commit');
    if (files) { assertMerged(p, run); assert.deepEqual(own(p, 'DRAFT-1'), files); } else {
      assertKept(p, run, /package\.json/);
      assert.notEqual(p.status('DRAFT-1'), 'COMPLETE');
    }
  });
}

// 3. What holds the merge, and what does not

for (const [name, code, change] of [
  ['an edit', 'HELD-1', (dir) => put(dir, 'old.txt', 'required by the implementation\n')],
  ['a command', 'WRITE-1', (dir) => sh(dir, 'echo generated >> old.txt')],
  ['a removal', 'WRITE-3', (dir) => sh(dir, 'rm old.txt')],
]) {
  for (const during of [false, true]) {
    test(`a draft in a file the build changed (${name}, the draft saved ${during ? 'while it runs' : 'before it'}) holds the merge until it is settled`, OPTS, async (t) => {
      const p = project(t, { codes: [code] });
      const draft = () => put(p.dir, 'old.txt', 'my draft\n');
      if (!during) draft();
      const base = p.head();
      const run = await p.build(code, { make: (dir) => { put(dir, 'sum.js', 'needs the helper\n'); change(dir); }, check: () => { if (during) draft(); } });
      assertKept(p, run, /old\.txt/);
      assert.equal(p.head(), base);
      assert.equal(read(p.dir, 'old.txt'), 'my draft\n');
      assert.notEqual(run.status, 'complete');
      assert.notEqual(p.status(code), 'COMPLETE');

      const again = await p.build(code, {});
      assert.notEqual(again.status, 'complete', 'another run cannot certify the work that is left out');
      assert.deepEqual(again.visits, [], 'no second agent runs');
      assert.match(again.why(), new RegExp(`merge|${run.receipt.id}`));

      git(p.dir, 'checkout', '-q', '--', 'old.txt');
      const now = p.receipts(code).find(({ id }) => id === run.receipt.id);
      const { work } = await integrateSaved({ project: p.dir, id: now.id, expected: seen(now) });
      assert.equal(work.phase, 'removed');
      assert.equal(existsSync(work.root), false);
      assert.deepEqual(own(p, code), ['old.txt', 'sum.js']);
      assert.equal(p.status(code), 'COMPLETE');
      assert.deepEqual(draftsOf(p.dir), {});
    });
  }
}

for (const [name, code, make] of [['only read', 'WRITE-4', (dir) => read(dir, 'old.txt')], ['staged without a change', 'WRITE-5', (dir) => git(dir, 'add', 'old.txt')], ['did not touch', 'HELD-2', () => {}]]) {
  test(`a draft in a file that the build ${name} holds nothing`, OPTS, async (t) => {
    const p = project(t, { codes: [code] });
    put(p.dir, 'old.txt', 'my draft\n');
    const run = await p.completed(code, { make: (dir) => { put(dir, 'sum.js', 'implementation\n'); make(dir); } });
    assertMerged(p, run);
    assert.deepEqual(own(p, code), ['sum.js']);
    assert.equal(p.status(code), 'COMPLETE');
    assert.equal(read(p.dir, 'old.txt'), 'my draft\n');
  });
}
