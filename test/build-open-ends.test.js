/**
 * test/build-open-ends.test.js: what a build says and records when it ends, and what it keeps of its documents
 * (COMP-V2-ACCEPTANCE-FIXES-1, C5-A09-6, A09-9; before in build-between-tries).
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { writeRoadmap } from '../lib/roadmap-gen.js';
import { OPTS, assertKept, assertMerged, draftsOf, git, isRecord, lost, project, put, read } from './helpers/private-build.js';

const FAN = ['lanes', 'fan', 'fan_gate', 'check', 'ship'];
const own = (p, code) => p.commitOf(code).filter((file) => !isRecord(file));

test('a failed build says in the terminal why it failed, in the words of its record', OPTS, async (t) => {
  const p = project(t, { codes: ['TRY-W1'], steps: FAN });
  const run = await p.failed('TRY-W1', { fan: lost });
  assert.ok(run.row.failureReason, JSON.stringify(run.row));
  assert.ok(run.said.some((line) => line.trim() === `Build failed: ${run.row.failureReason}`), run.said.join('\n'));
});

// Live build reads this record, Past builds the history: the failed step stood as "Done" in the first.
for (const [name, code, work] of [['the agent is lost', 'TRY-S1', { check: lost }], ['its test fails', 'TRY-S2', {}]]) {
  test(`the record of a failed build shows the step it failed in as failed (${name})`, OPTS, async (t) => {
    const p = project(t, { codes: [code], steps: ['make', 'check'] });
    if (code === 'TRY-S2') {
      const file = 'pipelines/local-check.stratum.yaml';
      put(p.dir, file, read(p.dir, file).replace(/        agent: claude\n        do: "do check"\n        out: PhaseResult/, (step) => `${step}\n        ensure:\n          - expr: "result.outcome == 'passed'"`));
      assert.match(read(p.dir, file), /outcome == 'passed'/);
      git(p.dir, 'commit', '-qam', 'a check that fails');
    }
    const run = await p.failed(code, work);
    const live = JSON.parse(read(p.dir, '.compose/data/active-build.json'));
    const ends = (steps) => steps.map((step) => [step.id, step.status]);
    assert.equal(live.status, 'failed');
    assert.deepEqual(ends(live.steps).at(-1), ['check', 'failed'], JSON.stringify(live.steps));
    assert.deepEqual(ends(live.steps), ends(run.row.steps));
  });
}

// Every version is tested before its merge. The printed command claims a pass only when this build saw one.
for (const [tested, says] of [[true, 'true'], [false, '<true or false>']]) {
  test(`an item that only the roadmap names: the end says so, how to make its record, and ${tested ? 'gives the result of its tests' : 'claims no passed test'}`, OPTS, async (t) => {
    const p = project(t, { codes: ['TRY-N1'], record: false, steps: ['make', 'check'], files: tested ? {} : { 'pyproject.toml': '[project]\nname="sum"\n' } });
    if (!tested) put(p.dir, '.compose/data/settings.json', JSON.stringify({ delivery: { tests: 'no-tests' } }));
    const run = await p.completed('TRY-N1', { make: (dir) => put(dir, 'sum.js', 'work\n') });
    assert.equal(run.receipt.delivery.testDecision, tested ? 'passed' : 'project');
    const notes = run.row.endNotes.join('\n');
    assert.match(notes, /it has no record of its own: only the roadmap names it/);
    assert.doesNotMatch(notes, /no commit holds the work/);
    const said = run.said.join('\n');
    assert.match(said, /compose roadmap add TRY-N1 --description/);
    assert.equal(/compose record-completion TRY-N1 .*--tests-pass=(.*)/.exec(said)?.[1], says);
  });
}

test('a protected roadmap line holds completion after evidence was saved, without blaming a missing commit', OPTS, async (t) => {
  const code = 'TRY-N2';
  const p = project(t, { codes: [code], steps: ['make', 'check'] });
  put(p.dir, 'docs/features/TRY-N3/feature.json', JSON.stringify({ code: 'TRY-N3', description: 'another feature', phase: 'Phase 1', status: 'PLANNED' }));
  writeRoadmap(p.dir);
  git(p.dir, 'add', '-A');
  git(p.dir, 'commit', '-qm', 'another feature');
  let line;
  const run = await p.completed(code, {
    make: (dir) => put(dir, 'sum.js', 'work\n'),
    check() { // the person writes in their own roadmap
      const lines = read(p.dir, 'ROADMAP.md').split('\n');
      line = lines.findIndex((row) => row.includes('TRY-N3') && row.includes('PLANNED')) + 1;
      assert.ok(line > 0);
      lines[line - 1] = lines[line - 1].replace('PLANNED', 'private comment');
      put(p.dir, 'ROADMAP.md', lines.join('\n'));
    },
  });
  const feature = JSON.parse(read(p.dir, `docs/features/${code}/feature.json`));
  assert.equal(feature.completions.length, 1);
  assert.notEqual(feature.status, 'COMPLETE');
  assert.ok(run.row.completionHeld);
  assert.match(read(p.dir, 'ROADMAP.md').split('\n')[line - 1], /private comment/);
  const notes = run.row.endNotes.join('\n');
  assert.match(notes, /evidence was saved/i);
  assert.ok(notes.includes(`line ${line}`) && notes.includes('ROADMAP.md'), notes);
  assert.doesNotMatch(notes, /private comment|no commit holds|record the completion by hand/);
  assert.doesNotMatch(run.said.join('\n'), /compose record-completion|private comment/);
  const { items } = JSON.parse(read(p.dir, '.compose/data/vision-state.json'));
  assert.ok(items.some((item) => item.lifecycle?.featureCode === code && item.status === 'review'));
});

test('retry after Git refuses the commit keeps the authored documents and their origin lines', OPTS, async (t) => {
  const code = 'TRY-DOC-1';
  const p = project(t, { codes: [code] });
  const docs = ['blueprint', 'design', 'plan'].map((name) => `docs/features/${code}/${name}.md`);
  const stop = join(p.dir, '.git/hooks/pre-commit');
  put(p.dir, '.git/hooks/pre-commit', '#!/bin/sh\necho "test refused the commit" >&2\nexit 1\n');
  chmodSync(stop, 0o755);
  const first = await p.failed(code, { make(dir, tell) {
    for (const file of docs) { put(dir, file, `# ${file}\n`); tell('Write', { file_path: join(dir, file) }); }
  } });
  assertKept(p, first);
  assert.match(first.why(), /test refused the commit|git .*commit/);
  rmSync(stop);
  const run = await p.completed(code);
  assertMerged(p, run);
  assert.equal(run.receipt.id, first.receipt.id);
  assert.deepEqual(own(p, code), docs);
  for (const file of docs) {
    const committed = git(p.dir, 'show', 'HEAD:' + file);
    assert.match(committed, /<!-- wasGeneratedBy:/);
    assert.equal(read(p.dir, file), committed + '\n');
  }
  assert.ok(!run.row.completionHeld, JSON.stringify(run.row.endNotes));
  const pending = git(p.dir, 'status', '--porcelain', '-uall').split('\n').map((row) => row.slice(3)).filter((file) => isRecord(file) || file === 'ROADMAP.md');
  assert.ok(pending.includes(`docs/features/${code}/feature.json`));
  for (const file of pending) {
    assert.ok(run.row.uncommittedRecords?.includes(file), file);
    assert.ok(run.said.some((line) => line.includes(file)), file);
  }
});

for (const [name, prepare, make, why] of [
  ['a refused commit', (dir) => { put(dir, '.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n'); chmodSync(join(dir, '.git/hooks/pre-commit'), 0o755); }, () => {}, /commit/],
  ['two versions of one file', () => {}, (dir) => { git(dir, 'add', '-A'); put(dir, 'sum.js', 'and more\n'); }, /sum\.js/],
]) {
  test(`a kept copy says why it was kept (${name})`, OPTS, async (t) => {
    const p = project(t);
    prepare(p.dir);
    const run = await p.failed('FE-1', { make: (dir) => { put(dir, 'sum.js', 'work\n'); make(dir); } });
    assertKept(p, run, why); // docs/private-builds.md: "the copy stays and says why"
  });
}

test('a personal design draft is never restamped by a build of the same item', OPTS, async (t) => {
  const code = 'TRY-DOC-2';
  const p = project(t, { codes: [code] });
  put(p.dir, `docs/features/${code}/design.md`, '# draft\n');
  const before = draftsOf(p.dir);
  const run = await p.completed(code, { make: (dir) => put(dir, 'sum.js', 'fix\n') });
  assertMerged(p, run);
  assert.deepEqual(own(p, code), ['sum.js']);
  assert.deepEqual(draftsOf(p.dir), before);
});
