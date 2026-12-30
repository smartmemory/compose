import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { prepareEnrollment, enroll } from '../lib/roadmap-enrollment.js';
import { gitRules } from '../lib/roadmap-git.js';
import { durability } from '../lib/roadmap-durability.js';
import { completionReview, roadmapService } from '../lib/roadmap-service.js';
import { getCompletions, recordCompletion } from '../lib/completion-writer.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'compose.js');

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dirname(cwd) } }).trim();
}

// An enrolled, Git-managed roadmap plus one product repository whose origin/main holds the landing.
function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-complete-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'sample');
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
  writeFileSync(join(root, 'docs/ROADMAP.md'), '### FIX-1 — Keep source\n**Status:** PLANNED\n\n### FIX-2 — Other\n**Status:** PLANNED\n');
  const review = { decisions: { sourceRevision: capture(root).data.revision }, work: [] };
  const { receipt, config } = prepareEnrollment(root, review);
  enroll(root, review, receipt.digest);
  const records = config.products[0].projects[0].records;
  writeFileSync(join(root, '.compose/roadmap-changes/.gitignore'), gitRules);
  writeFileSync(join(root, '.gitignore'), '**/evidence.json\n.compose/data/\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Compose Test');
  git(root, 'config', 'user.email', 'compose@example.invalid');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'baseline');

  const origin = join(dir, 'app.git');
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  const app = join(dir, 'app');
  mkdirSync(app);
  git(app, 'init', '-q', '-b', 'main');
  git(app, 'config', 'user.name', 'Compose Test');
  git(app, 'config', 'user.email', 'compose@example.invalid');
  git(app, 'remote', 'add', 'origin', origin);
  const land = (name, message) => {
    writeFileSync(join(app, name), name);
    git(app, 'add', name);
    git(app, 'commit', '-qm', message);
    git(app, 'push', '-q', 'origin', 'main');
    return git(app, 'rev-parse', 'HEAD');
  };
  const policy = (approve = true) => JSON.stringify({
    root, workspace: 'sample', actor: 'test',
    projects: { sample: { records, completion: { approve, repositories: { app: { path: app, origin } } } } },
  });
  const cli = (args, env = policy()) => spawnSync(process.execPath, [BIN, 'roadmap', ...args,
    '--roadmap', join(root, 'docs/ROADMAP.md'), '--features', join(root, 'docs/features')],
  { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, COMPOSE_ROADMAP_POLICY: env } });
  const record = (code) => JSON.parse(readFileSync(join(root, records, code, 'feature.json'), 'utf8'));
  return { root, app, land, cli, policy, record };
}

test('complete records the landed commit and the approver quote; one Git checkpoint', (t) => {
  const { root, land, cli, record } = fixture(t);
  const sha = land('a.txt', 'fix(app): the thing (FIX-1)');
  const before = git(root, 'rev-list', '--count', 'HEAD');
  const dry = cli(['complete', 'FIX-1', '--commit', 'app=' + sha.slice(0, 12), '--owner-said', 'yes ok', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).after.status, 'COMPLETE');
  assert.equal(record('FIX-1').status, 'PLANNED');
  const run = cli(['complete', 'FIX-1', '--commit', 'app=' + sha.slice(0, 12), '--owner-said', 'yes ok', '--by', 'tester']);
  assert.equal(run.status, 0, run.stderr);
  const done = record('FIX-1');
  assert.equal(done.status, 'COMPLETE');
  assert.equal(done.completions.length, 1);
  assert.equal(done.completions[0].commit_sha, sha);
  assert.equal(done.completions[0].repository, 'app');
  assert.equal(done.completions[0].notes, 'Owner approved COMPLETE: "yes ok" (applied by tester)');
  assert.equal(Number(git(root, 'rev-list', '--count', 'HEAD')), Number(before) + 1);
  assert.equal(capture(root).data.features.find((f) => f.code === 'FIX-1').status, 'COMPLETE');
});

test('C5-A11-3: a completion kept in the enrolled roadmap is found by every reader of completions', (t) => {
  const { root, land, cli } = fixture(t);
  assert.deepEqual(getCompletions(root, { feature_code: 'FIX-1' }), { completions: [], count: 0 });
  const sha = land('a.txt', 'fix(app): the thing (FIX-1)');
  const run = cli(['complete', 'FIX-1', '--commit', 'app=' + sha, '--owner-said', 'yes ok']);
  assert.equal(run.status, 0, run.stderr);
  // A folder of the same code that the roadmap no longer keeps is not counted beside it.
  mkdirSync(join(root, 'docs/features/FIX-1'), { recursive: true });
  writeFileSync(join(root, 'docs/features/FIX-1/feature.json'), JSON.stringify({ code: 'FIX-1', status: 'PLANNED', description: 'old', completions: [{ feature_code: 'FIX-1', commit_sha: 'a'.repeat(40), recorded_at: '2020-01-01T00:00:00Z' }] }));
  for (const filter of [{ feature_code: 'FIX-1' }, { feature_code: 'sample:FIX-1' }, {}, { commit_sha: sha.slice(0, 8) }, { since: '1d' }]) {
    const { completions, count } = getCompletions(root, filter);
    assert.equal(count, 1, JSON.stringify(filter));
    assert.deepEqual([completions[0].feature_code, completions[0].commit_sha], ['FIX-1', sha]);
    assert.ok(Date.parse(completions[0].recorded_at) > 0, 'it has a time, that of its landing');
  }
  assert.equal(getCompletions(root, { feature_code: 'FIX-2' }).count, 0);
});

test('the gate still refuses: no quote, no approval, a commit not naming the feature, off main, unknown repository', (t) => {
  const { app, land, cli, policy, record } = fixture(t);
  const sha = land('a.txt', 'fix(app): names FIX-1');
  const other = land('b.txt', 'fix(app): names nothing');
  const refused = (args, pattern, env) => {
    const r = cli(args, env);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, pattern);
  };
  refused(['complete', 'FIX-1', '--commit', 'app=' + sha], /--owner-said/);
  refused(['complete', 'FIX-1', '--owner-said', 'yes'], /--commit/);
  refused(['complete', 'FIX-1', '--commit', 'app=' + sha, '--owner-said', 'yes'], /approval authority/, policy(false));
  refused(['complete', 'FIX-2', '--commit', 'app=' + other, '--owner-said', 'yes'], /must name this feature/);
  refused(['complete', 'FIX-1', '--commit', 'web=' + sha, '--owner-said', 'yes'], /not in the host binding/);
  git(app, 'checkout', '-q', '-b', 'side');
  writeFileSync(join(app, 'c.txt'), 'c');
  git(app, 'add', 'c.txt');
  git(app, 'commit', '-qm', 'side work FIX-1');
  refused(['complete', 'FIX-1', '--commit', 'app=' + git(app, 'rev-parse', 'HEAD'), '--owner-said', 'yes'], /Cannot verify landing: as last fetched, main in app does not hold commit [0-9a-f]{12}\. Run git fetch/);
  assert.equal(record('FIX-1').status, 'PLANNED');
});

test('a roadmap that is not kept in Git says so at the preview, with the way to turn it on (A11 F3)', async (t) => {
  const { root, land, cli, policy } = fixture(t);
  const sha = land('a.txt', 'fix(app): names FIX-1');
  const rules = join(root, '.compose/roadmap-changes/.gitignore');
  writeFileSync(rules, '*\n');
  git(root, 'commit', '-qam', 'local only');
  // The marker must never have been in this branch's current state: that would be a damaged baseline.
  const said = /does not keep its changes in Git.*compose roadmap durability status/;
  const dry = cli(['complete', 'FIX-1', '--commit', 'app=' + sha, '--owner-said', 'yes', '--dry-run']);
  assert.equal(dry.status, 1, dry.stdout);
  assert.match(dry.stderr, said);
  process.env.COMPOSE_ROADMAP_POLICY = policy();
  t.after(() => delete process.env.COMPOSE_ROADMAP_POLICY);
  assert.match(completionReview(root, capture(root).data).missing, said);
  const off = durability(root);
  assert.equal(off.managed, false);
  assert.deepEqual([off.turnOn.file, off.turnOn.contents], ['.compose/roadmap-changes/.gitignore', gitRules]);
  // Doing what it says turns it on.
  writeFileSync(join(root, off.turnOn.file), off.turnOn.contents);
  git(root, 'commit', '-qam', 'keep in git');
  assert.equal(completionReview(root, capture(root).data).missing, undefined);
  assert.deepEqual([durability(root).managed, durability(root).turnOn], [true, undefined]);
  assert.equal(cli(['complete', 'FIX-1', '--commit', 'app=' + sha, '--owner-said', 'yes', '--dry-run']).status, 0);
});

test('record_completion for an enrolled feature says where to record it, not that it is unknown (A11 F3)', async (t) => {
  const { root, land } = fixture(t);
  await assert.rejects(recordCompletion(root, { feature_code: 'FIX-1', commit_sha: land('a.txt', 'FIX-1'), tests_pass: true, files_changed: ['a.txt'] }),
    /kept in the enrolled roadmap.*Record completed work/);
  await assert.rejects(recordCompletion(root, { feature_code: 'NOPE-1', commit_sha: 'a'.repeat(40), tests_pass: true, files_changed: ['a.txt'] }),
    /"NOPE-1" not found/);
});

test('set-status COMPLETE points at the complete command', (t) => {
  const { cli } = fixture(t);
  const r = cli(['set-status', 'FIX-1', 'COMPLETE']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /compose roadmap complete FIX-1 --commit/);
});

test('an open task is completed on the same proof; its parent and siblings stay as they were', (t) => {
  const { root, land, cli, policy, record } = fixture(t);
  process.env.COMPOSE_ROADMAP_POLICY = policy();
  t.after(() => delete process.env.COMPOSE_ROADMAP_POLICY);
  const add = (code, values) => {
    const command = { workspace: 'sample', project: 'sample', code, operation: 'create', request: 'add-' + code, reason: 'Sample work', values };
    roadmapService(root, 'apply', { ...command, digest: roadmapService(root, 'preview', command).digest });
  };
  add('GOAL-1', { description: 'A goal', level: 'initiative' });
  for (const code of ['STEP-1', 'STEP-2']) add(code, { description: 'A step', level: 'task', parent: 'FIX-2' });
  const others = () => ['FIX-1', 'FIX-2', 'GOAL-1', 'STEP-2'].map(record);
  const before = others();
  const unnamed = land('a.txt', 'fix(app): only its parent FIX-2');
  const complete = (code, sha, env) => cli(['complete', code, '--commit', 'app=' + sha, '--owner-said', 'yes ok'], env);
  assert.match(complete('STEP-1', unnamed).stderr, /must name this task/);
  const sha = land('b.txt', 'fix(app): the step (STEP-1)');
  assert.match(complete('STEP-1', sha, policy(false)).stderr, /approval authority/);
  assert.equal(record('STEP-1').status, 'PLANNED');
  const run = complete('STEP-1', sha);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(record('STEP-1').status, 'COMPLETE');
  assert.equal(record('STEP-1').level, 'task');
  assert.equal(record('STEP-1').parent, 'FIX-2');
  assert.equal(record('STEP-1').completions[0].commit_sha, sha);
  assert.deepEqual(others(), before);
  assert.equal(getCompletions(root, { feature_code: 'STEP-1' }).count, 1);
  assert.equal(capture(root).data.features.find((f) => f.code === 'STEP-1').status, 'COMPLETE');
  // Once is enough, and an initiative is finished by its features, not by a commit.
  assert.match(complete('STEP-1', sha).stderr, /Expected an open feature or task/);
  assert.match(complete('GOAL-1', land('c.txt', 'names GOAL-1')).stderr, /Expected an open feature or task/);
  assert.deepEqual(others(), before);
});
