/**
 * test/gsd-private-ship.test.js: the last step of a guided run saves the merged work of its steps and nothing else, while a
 * person and another build write in the same project (COMP-V2-ACCEPTANCE-FIXES-1; before: "GSD ship" in build-commit-beside).
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { integrateSaved } from '../lib/build-work/actions.js';
import { guidedProject, runGuided } from './helpers/guided-case.js';
import { OPTS, draftsOf, git, isRecord, put, read } from './helpers/private-build.js';

const LOG = 'CHANGELOG.md';
const CODE = 'FE-1';
const TASKS = [['one', 'one.js'], ['two', 'shared.js']].map(([id, file]) => ({
  id, description: `write ${file}`, files_owned: [file, ...(id === 'two' ? [LOG] : [])], files_read: [], depends_on: [],
}));

// 1. A guided run: a plan, two steps in folders of their own, their merge, and the ship step

const guided = (t, codes = [CODE], after = '') => guidedProject(t, { codes, after, files: { [LOG]: '# Log\n' } });
const lane = { one: (dir) => put(dir, 'one.js', 'one\n'), two: (dir) => { put(dir, 'shared.js', 'two\n'); put(dir, LOG, '# Log\n- FE-1 is done\n'); } };

/** @param {(id: string) => void} beside what happens in the project while a step works */
const run = (p, beside = () => {}) => runGuided(p, CODE, { tasks: TASKS, lane, beside });
const own = (files) => files.filter((file) => !isRecord(file) && !file.startsWith('.compose/')).sort();
const WORK = [LOG, 'one.js', 'shared.js'];
/** Without what Compose writes in the project itself: its records and the report of a guided run. */
const drafts = (p) => Object.fromEntries(Object.entries(draftsOf(p.dir)).filter(([file]) => !/^(\.compose|docs\/gsd-reports)\//.test(file)));

// 2. The person

test('guided task approvals cannot deliver work automatically without a test result on the saved revision', OPTS, async t => {
  const p = guidedProject(t, { codes: [CODE], files: { [LOG]: '# Log\n', 'pyproject.toml': '[project]\nname="no-tests"\n' } });
  const before = p.head();
  const attempt = await run(p);
  assert.equal(p.head(), before, attempt.why());
  assert.equal(attempt.receipt.hold?.withoutTests, 'no-command', attempt.why());
  assert.match(attempt.receipt.reason, /no tests ran/i);
  assert.equal(git(attempt.receipt.cwd, 'show', 'HEAD:shared.js'), 'two');
  assert.ok(!attempt.receipt.delivery);
});

test('a guided run saves the merged work of its steps; drafts from before and during the run are in no commit', OPTS, async (t) => {
  const p = guided(t);
  put(p.dir, 'mine.js', 'my draft\n');
  put(p.dir, 'sum.js', 'staged draft\n');
  git(p.dir, 'add', 'sum.js');
  put(p.dir, 'sum.js', 'staged, then changed\n');
  let before = null;
  const guidedRun = await run(p, (id) => { if (id === 'two') { put(p.dir, 'package.json', '{ "name": "late" }\n'); before = drafts(p); } });
  assert.equal(guidedRun.result?.status, 'complete', guidedRun.why());
  assert.equal(guidedRun.receipt.phase, 'removed', guidedRun.why());
  assert.equal(existsSync(guidedRun.receipt.root), false);
  assert.deepEqual(own(guidedRun.receipt.delivery.files), WORK);
  assert.deepEqual(own(p.commitOf(CODE)), WORK);
  assert.deepEqual(drafts(p), before);
  assert.equal(git(p.dir, 'show', 'HEAD:shared.js'), 'two');
});

for (const file of ['shared.js', LOG]) {
  test(`a draft in ${file}, which the guided run changed too: nothing is merged, the draft stays, and a later merge asks no agent`, OPTS, async (t) => {
    const p = guided(t);
    const head = p.head();
    let before = null;
    const guidedRun = await run(p, (id) => { if (id === 'one') { put(p.dir, file, 'my draft\n'); before = drafts(p); } });
    assert.notEqual(guidedRun.result?.status, 'complete', guidedRun.why());
    assert.equal(p.head(), head);
    assert.deepEqual(drafts(p), before);
    const { receipt } = guidedRun;
    assert.equal(receipt.phase, 'retained', guidedRun.why());
    assert.ok(receipt.reason.includes(file), receipt.reason);
    assert.deepEqual(own(receipt.seal.files), WORK);

    git(p.dir, 'checkout', '-q', '--', file);
    const { work } = await integrateSaved({ project: p.dir, id: receipt.id, expected: { phase: receipt.phase, updatedAt: receipt.updatedAt } });
    assert.equal(work.phase, 'removed', work.reason);
    assert.deepEqual(own(p.commitOf(CODE)), WORK);
    assert.deepEqual(drafts(p), {});
  });
}

// The ship step says no when its save was refused, as in the pipeline that comes with Compose. Then the run ends there.
const LAST_STEP = `        ensure:
          - expr: "result.outcome == 'complete'"
        attempts: 1
      - id: announce
        after: [ship_gsd]
        agent: claude
        do: "ANNOUNCE"
        out: PhaseResult
`;

test('a guided run whose save was refused names the step it never reached, and only a yes to that merges it', OPTS, async (t) => {
  const p = guided(t, [CODE], LAST_STEP);
  const hook = join(p.dir, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho "the linter says no" >&2\nexit 1\n', { mode: 0o755 });
  const guidedRun = await run(p);
  const head = p.head();
  assert.match(guidedRun.receipt.reason, /the linter says no/, guidedRun.why());
  rmSync(hook);
  const merge = (more) => { const [now] = p.receipts(CODE); return integrateSaved({ project: p.dir, id: now.id, expected: { phase: now.phase, updatedAt: now.updatedAt }, ...more }); };
  await assert.rejects(merge(), { status: 409, message: /announce.*never ran/s });
  assert.equal(p.head(), head);
  const [held] = p.receipts(CODE);
  assert.deepEqual(held.hold.owed, ['announce']);
  const agents = guidedRun.visits.length;
  await merge({ approve: held.seal.commit });
  assert.deepEqual(own(p.commitOf(CODE)), WORK);
  assert.deepEqual(p.receipts(CODE)[0].ready.settled.steps, ['announce']);
  assert.equal(guidedRun.visits.length, agents, 'an agent ran for the merge');
});

// 3. Another build

test('another build writes in the log and is merged while the guided run works: each commit has its own work, both lines are there', OPTS, async (t) => {
  const p = guided(t, [CODE, 'FE-2']);
  let other = null;
  const guidedRun = await run(p, async (id) => {
    if (id !== 'two') return;
    other = await p.completed('FE-2', { make: (dir) => { put(dir, 'fe-2.js', 'x\n'); put(dir, LOG, '# Log\n- FE-2 is done\n'); } });
  });
  assert.equal(guidedRun.result?.status, 'complete', guidedRun.why());
  assert.deepEqual(own(other.receipt.delivery.files), [LOG, 'fe-2.js']);
  assert.deepEqual(own(guidedRun.receipt.delivery.files), WORK);
  assert.deepEqual(read(p.dir, LOG).trim().split('\n').sort(), ['# Log', '- FE-1 is done', '- FE-2 is done']);
  assert.deepEqual(drafts(p), {});
});

test('a build that broke off with its work in its own copy leaves nothing in the commit of a guided run', OPTS, async (t) => {
  const p = guided(t, [CODE, 'FE-2']);
  const broken = await p.failed('FE-2', { make: (dir) => put(dir, 'fe-2.js', 'half\n'), check: () => { throw new Error('the agent was lost'); } });
  const guidedRun = await run(p);
  assert.equal(guidedRun.result?.status, 'complete', guidedRun.why());
  assert.deepEqual(own(p.commitOf(CODE)), WORK);
  assert.equal(read(broken.receipt.cwd, 'fe-2.js'), 'half\n');
  assert.equal(existsSync(join(p.dir, 'fe-2.js')), false);
});
