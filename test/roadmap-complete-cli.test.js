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
  refused(['complete', 'FIX-1', '--commit', 'app=' + git(app, 'rev-parse', 'HEAD'), '--owner-said', 'yes'], /Cannot verify landing/);
  assert.equal(record('FIX-1').status, 'PLANNED');
});

test('set-status COMPLETE points at the complete command', (t) => {
  const { cli } = fixture(t);
  const r = cli(['set-status', 'FIX-1', 'COMPLETE']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /compose roadmap complete FIX-1 --commit/);
});
