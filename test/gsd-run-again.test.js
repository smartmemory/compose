/** test/gsd-run-again.test.js: a second guided run of an item starts without the task results of the one before (COMP-V2-ACCEPTANCE-FIXES-1, H3). */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { recoverTaskResults } from '../lib/build-work/guided.js';
import { SPEC, guidedProject, runGuided } from './helpers/guided-case.js';
import { OPTS, git, put, read } from './helpers/private-build.js';

const CODE = 'FE-1';
const HOME = `.compose/gsd/${CODE}`;
const task = (id) => ({ id, description: `write ${id}.js`, files_owned: [`${id}.js`], files_read: [], depends_on: [] });
const answer = (summary) => JSON.stringify({ status: 'passed', files_changed: [], summary, produces: {}, gates: [], attempts: 1 });
const works = (ids, summary) => ({ tasks: ids.map(task), lane: Object.fromEntries(ids.map((id) => [id, (dir) => {
  put(dir, `${id}.js`, summary + '\n');
  put(dir, `${HOME}/results/${id}.json`, answer(summary));
}])) });
// The step name of the shipped pipeline. Only under this name does Compose keep the results of the tasks.
const PLANNED = SPEC.replace('- id: plan', '- id: decompose_gsd').replace('after: [plan]', 'after: [decompose_gsd]').replace('plan.output.tasks', 'decompose_gsd.output.tasks');
const PLAN = 'docs/features/FE-1/blueprint.md';
const blueprint = (ids) => ['# Guided work', '## File Plan', '| File | Action | Purpose |\n|------|--------|---------|\n' + ids.map((id) => `| \`${id}.js\` | new | It |`).join('\n'),
  '## Boundary Map', ...ids.map((id, i) => `### S0${i + 1}: ${id}\n\nFile Plan: \`${id}.js\` (new)\n\nProduces:\n  ${id}.js → ${id} (function)\n\nConsumes: nothing`)].join('\n\n') + '\n';
const guided = (t) => guidedProject(t, { codes: [CODE], files: { 'pipelines/gsd.stratum.yaml': PLANNED, [PLAN]: blueprint(['one', 'two']) } });
const summaries = (p) => Object.fromEntries(Object.entries(JSON.parse(read(p.dir, `${HOME}/blackboard.json`))).map(([id, row]) => [id, row.summary]));

test('a second run whose agent words the summary differently ends, is merged, and counts only its own tasks', OPTS, async (t) => {
  const p = guided(t);
  const first = await runGuided(p, CODE, works(['one', 'two'], 'the first wording'));
  assert.equal(first.result?.status, 'complete', first.why());
  assert.deepEqual(summaries(p), { one: 'the first wording', two: 'the first wording' });

  put(p.dir, PLAN, blueprint(['one', 'three']));
  git(p.dir, 'commit', '-q', '--no-verify', '-m', 'another plan', '--', PLAN);
  let doneAtStart = null;
  const second = await runGuided(p, CODE, { ...works(['one', 'three'], 'another wording'), beside: (id) => {
    if (id === 'plan') doneAtStart = JSON.parse(read(p.dir, `${HOME}/state.json`)).completedTaskIds;
  } });
  assert.equal(second.result?.status, 'complete', second.why());
  assert.deepEqual(doneAtStart, []);
  assert.deepEqual(second.visits.map(({ id }) => id).sort(), ['one', 'plan', 'three']);
  assert.equal(git(p.dir, 'show', 'HEAD:one.js'), 'another wording');
  assert.deepEqual(summaries(p), { one: 'another wording', three: 'another wording' });

  const [place, ...more] = readdirSync(join(p.dir, HOME, 'earlier'));
  assert.deepEqual(more, []);
  assert.equal(JSON.parse(read(p.dir, `${HOME}/earlier/${place}/results/two.json`)).summary, 'the first wording');
  assert.equal(existsSync(join(p.dir, HOME, 'results/two.json')), false);
});

test('results of an earlier run that are committed with the project: refused before an agent is asked, with the way on', OPTS, async (t) => {
  const p = guided(t);
  const first = await runGuided(p, CODE, works(['one', 'two'], 'the first wording'));
  assert.equal(first.result?.status, 'complete', first.why());
  git(p.dir, 'add', '-f', `${HOME}/results`);
  git(p.dir, 'commit', '-q', '--no-verify', '-m', 'keep the results');

  const second = await runGuided(p, CODE, works(['one', 'two'], 'another wording'));
  assert.match(second.error?.message ?? '', /results\/one\.json.*git rm -r --cached \.compose\/gsd\/FE-1/s, second.why());
  assert.deepEqual(second.visits, []);
  assert.equal(p.receipts(CODE).length, 1);

  git(p.dir, 'rm', '-r', '-q', '--cached', HOME);
  git(p.dir, 'commit', '-q', '--no-verify', '-m', 'results stay out of Git');
  const third = await runGuided(p, CODE, works(['one', 'two'], 'another wording'));
  assert.equal(third.result?.status, 'complete', third.why());
});

test('two results for one task inside a run that goes on: the message names both files', () => {
  const root = mkdtempSync(join(tmpdir(), 'two-results-'));
  try {
    const work = { project: join(root, 'project'), cwd: join(root, 'copy'), code: CODE };
    put(work.cwd, 'a.txt', 'a\n');
    git(work.cwd, 'init', '-q');
    git(work.cwd, 'add', 'a.txt');
    git(work.cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'start');
    put(work.cwd, `${HOME}/results/one.json`, answer('from the copy'));
    put(work.project, `${HOME}/results/one.json`, answer('from the project'));
    assert.throws(() => recoverTaskResults(work, [{ id: 'one' }]), (error) => [work.project, work.cwd].every((dir) => error.message.includes(join(dir, HOME, 'results/one.json'))));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
