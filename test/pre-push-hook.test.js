// COMPOSE-GOLDEN-LEAK-1: scrub inherited GIT_* redirection before any git call, even under a bare `node --test`.
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, statSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

import { computeRecordHashes, writeManifest } from '../lib/judgment-attest.js';
import { regenerateProjections } from '../lib/judgment-gen.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const COMPOSE_BIN = resolve(__dirname, '..', 'bin', 'compose.js');
// The results of this test, never those of this computer. Every fixture has the name fx, so each one gets its own folder.
const STORE = mkdtempSync(join(tmpdir(), 'fv-hook-store-'));
after(() => rmSync(STORE, { recursive: true, force: true }));

function setupGitFixture() {
  const root = mkdtempSync(join(tmpdir(), 'fv-hook-'));
  // git init
  spawnSync('git', ['init', '--initial-branch=main'], { cwd: root });
  // .compose/ required by workspace-aware hooks install (COMP-WORKSPACE-ID)
  mkdirSync(join(root, '.compose'), { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ version: 1, workspaceId: 'fixture-ws' }));
  return root;
}

function runHooks(args, cwd) {
  return new Promise((res) => {
    const child = spawn(process.execPath, [COMPOSE_BIN, 'hooks', ...args], {
      cwd, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('exit', (code) => res({ code, stdout, stderr }));
  });
}

test('pre-push template exists with marker and placeholders', () => {
  const tplPath = resolve(__dirname, '..', 'bin', 'git-hooks', 'pre-push.template');
  assert.ok(existsSync(tplPath));
  const content = readFileSync(tplPath, 'utf-8');
  assert.match(content, /^#!\/usr\/bin\/env bash/);
  assert.match(content, /# Compose pre-push hook —/);
  assert.match(content, /__COMPOSE_NODE__/);
  assert.match(content, /__COMPOSE_BIN__/);
  assert.match(content, /validate --scope=project --block-on=error/);
});

test('pre-push template runs the touched-test selector, and the full suite only on request (COMP-PREPUSH-TOUCHED-TESTS-1)', () => {
  const tpl = readFileSync(resolve(__dirname, '..', 'bin', 'git-hooks', 'pre-push.template'), 'utf-8');
  assert.match(tpl, /prepush-select\.js/);
  assert.match(tpl, /running \$PLAN_N test files for \$PLAN_M changed files \(touched mode\)/);
  assert.match(tpl, /running full test suite \(npm test\)/);
  assert.match(tpl, /"\$RAN_FULL" -eq 1 \] && \[ -n "\$PLAN_FILE" \]; then\n\s+"\$COMPOSE_NODE" "\$SELECT" --whole/); // only a full run vouches for the whole content
});

test('compose hooks install --pre-push installs the hook', async () => {
  const root = setupGitFixture();
  const r = await runHooks(['install', '--pre-push'], root);
  assert.equal(r.code, 0, `stderr: ${r.stderr}`);
  const hookPath = join(root, '.git', 'hooks', 'pre-push');
  assert.ok(existsSync(hookPath));
  const content = readFileSync(hookPath, 'utf-8');
  assert.match(content, /# Compose pre-push hook —/);
  // Placeholders substituted
  assert.ok(!content.includes('__COMPOSE_NODE__'));
  assert.ok(!content.includes('__COMPOSE_BIN__'));
  // Executable bit
  const mode = statSync(hookPath).mode;
  assert.ok(mode & 0o111, 'hook must be executable');
});

test('hook script syntax-checks via bash -n', async () => {
  const root = setupGitFixture();
  await runHooks(['install', '--pre-push'], root);
  const hookPath = join(root, '.git', 'hooks', 'pre-push');
  const r = spawnSync('bash', ['-n', hookPath]);
  assert.equal(r.status, 0, `bash -n failed: ${r.stderr.toString()}`);
});

test('compose hooks status reports both hook types', async () => {
  const root = setupGitFixture();
  const r = await runHooks(['status'], root);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /post-commit:/);
  assert.match(r.stdout, /pre-push:/);
});

test('compose hooks status: pre-push is "installed (current)" after install', async () => {
  const root = setupGitFixture();
  await runHooks(['install', '--pre-push'], root);
  const r = await runHooks(['status'], root);
  assert.match(r.stdout, /pre-push:\s*installed \(current\)/);
});

test('compose hooks uninstall --pre-push removes only pre-push', async () => {
  const root = setupGitFixture();
  // Install both
  await runHooks(['install', '--post-commit'], root);
  await runHooks(['install', '--pre-push'], root);
  const ppPath = join(root, '.git', 'hooks', 'pre-push');
  const pcPath = join(root, '.git', 'hooks', 'post-commit');
  assert.ok(existsSync(ppPath));
  assert.ok(existsSync(pcPath));
  // Uninstall just pre-push
  await runHooks(['uninstall', '--pre-push'], root);
  assert.ok(!existsSync(ppPath));
  assert.ok(existsSync(pcPath), 'post-commit must remain');
});

test('compose hooks install with no flag defaults to post-commit (back-compat)', async () => {
  const root = setupGitFixture();
  const r = await runHooks(['install'], root);
  assert.equal(r.code, 0);
  assert.ok(existsSync(join(root, '.git', 'hooks', 'post-commit')));
  assert.ok(!existsSync(join(root, '.git', 'hooks', 'pre-push')));
});

// ── Docs-only test-gate skip ────────────────────────────────────────────────
// Run the installed hook directly, feeding ref lines on stdin the way git does.
// The fixture's `npm test` is `exit 1`, so the hook exits non-zero IFF the test
// gate actually ran — letting us assert skip vs run from the exit code alone.
function setupDocsOnlyFixture() {
  const root = setupGitFixture();
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fx', scripts: { test: 'exit 1' } }));
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'base'], { cwd: root });
  return root;
}

function commitFile(root, rel, message) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), 'x\n');
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', message], { cwd: root });
}

function gitSha(root, ref) {
  return spawnSync('git', ['rev-parse', ref], { cwd: root }).stdout.toString().trim();
}

// Existing cases pin the full-suite gate, so they run with COMPOSE_PREPUSH_FULL=1;
// the touched-mode cases below pass { COMPOSE_PREPUSH_FULL: undefined }.
function runHookWithStdin(root, stdinLine, extraEnv = { COMPOSE_PREPUSH_FULL: '1' }) {
  const env = { ...process.env, COMPOSE_PREPUSH_STORE: join(STORE, basename(root)), ...extraEnv };
  delete env.NODE_TEST_CONTEXT; // a child `node --test` under this runner would otherwise not really run
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const hookPath = join(root, '.git', 'hooks', 'pre-push');
  const startedAt = Date.now();
  const r = spawnSync('bash', [hookPath, 'origin', 'file:///dev/null'], {
    cwd: root, input: stdinLine, timeout: 60_000, env,
  });
  return {
    code: r.status,
    stdout: r.stdout.toString(),
    stderr: r.stderr.toString(),
    durationMs: Date.now() - startedAt,
  };
}

function setupPassingTestGateFixture({ delayMs = 0 } = {}) {
  const root = setupGitFixture();
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name: 'fx',
    scripts: { test: 'node test-gate-probe.cjs' },
  }));
  writeFileSync(join(root, '.gitignore'), '.test-suite-runs\n.compose/data/\n');
  writeFileSync(join(root, 'test-gate-probe.cjs'), [
    "const { appendFileSync } = require('node:fs');",
    "appendFileSync('.test-suite-runs', 'run\\n');",
    `setTimeout(() => {}, ${delayMs});`,
    '',
  ].join('\n'));
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'base'], { cwd: root });
  const base = gitSha(root, 'HEAD');
  commitSpecificFile(root, 'lib/code.js', 'code change');
  return { root, base, head: gitSha(root, 'HEAD') };
}

function commitSpecificFile(root, rel, message) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), 'x\n');
  spawnSync('git', ['add', '--', rel], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', message], { cwd: root });
}

function testSuiteRunCount(root) {
  const path = join(root, '.test-suite-runs');
  if (!existsSync(path)) return 0;
  return readFileSync(path, 'utf-8').trim().split('\n').filter(Boolean).length;
}

function hookRefLine(base, head) {
  return `refs/heads/main ${head} refs/heads/main ${base}\n`;
}

test('docs-only push skips the test gate', async () => {
  const root = setupDocsOnlyFixture();
  await runHooks(['install', '--pre-push'], root);
  const base = gitSha(root, 'HEAD');
  commitFile(root, 'docs/features/X-1/design.md', 'docs change');
  commitFile(root, 'docs/a b.png', 'picture');
  commitFile(root, 'ROADMAP.md', 'roadmap change');
  const head = gitSha(root, 'HEAD');
  const r = runHookWithStdin(root, `refs/heads/main ${head} refs/heads/main ${base}\n`);
  assert.equal(r.code, 0, `expected skip (exit 0), stderr: ${r.stderr}`);
  assert.match(r.stderr, /docs-only push .* skipping test gate/);
});

test('data and code under docs/, a text beside code, and code renamed to a document run the test gate', async () => {
  const root = setupDocsOnlyFixture();
  await runHooks(['install', '--pre-push'], root);
  commitFile(root, 'lib/moved.js', 'code');
  spawnSync('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], { cwd: root });
  const refused = (what) => {
    const r = runHookWithStdin(root, hookRefLine(gitSha(root, 'HEAD~1'), gitSha(root, 'HEAD')));
    assert.notEqual(r.code, 0, what); assert.doesNotMatch(r.stderr, /skipping test gate/, what);
  };
  for (const f of ['docs/features/X-1/feature.json', 'docs/flow.yaml', 'docs/site/menu.js', 'test/fixtures/note.md']) { commitFile(root, f, f); refused(f); }
  spawnSync('git', ['mv', 'lib/moved.js', 'docs/moved.md'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'renamed'], { cwd: root });
  refused('renamed');
});

test('code push still runs the test gate (fails on red suite)', async () => {
  const root = setupDocsOnlyFixture();
  await runHooks(['install', '--pre-push'], root);
  const base = gitSha(root, 'HEAD');
  commitFile(root, 'docs/notes.md', 'docs change');
  commitFile(root, 'lib/code.js', 'code change');
  const head = gitSha(root, 'HEAD');
  const r = runHookWithStdin(root, `refs/heads/main ${head} refs/heads/main ${base}\n`);
  assert.notEqual(r.code, 0, 'mixed docs+code push must run the (red) test gate');
  assert.doesNotMatch(r.stderr, /skipping test gate/);
});

test('new-branch push (zero remote sha) on request of the full suite runs the gate', async () => {
  const root = setupDocsOnlyFixture();
  await runHooks(['install', '--pre-push'], root);
  commitFile(root, 'docs/notes.md', 'docs change');
  const head = gitSha(root, 'HEAD');
  const zero = '0'.repeat(40);
  const r = runHookWithStdin(root, `refs/heads/feat ${head} refs/heads/feat ${zero}\n`);
  assert.notEqual(r.code, 0, 'the full suite was asked for');
});

test('empty stdin on request of the full suite runs the gate', async () => {
  const root = setupDocsOnlyFixture();
  await runHooks(['install', '--pre-push'], root);
  const r = runHookWithStdin(root, '');
  assert.notEqual(r.code, 0, 'the full suite was asked for');
});

// ── A full green run counts for its content ─────────────────────────────────
test('a full green run is not repeated for the same content, also under another commit, and a code change runs it again', async () => {
  const { root, base, head } = setupPassingTestGateFixture();
  await runHooks(['install', '--pre-push'], root);
  const first = runHookWithStdin(root, hookRefLine(base, head));
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stderr, /running full test suite[^]*test suite green/);
  assert.equal(testSuiteRunCount(root), 1);

  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--amend', '-m', 'another message'], { cwd: root });
  const amended = gitSha(root, 'HEAD');
  assert.notEqual(amended, head);
  const second = runHookWithStdin(root, hookRefLine(base, amended));
  assert.equal(second.code, 0, second.stderr);
  assert.match(second.stderr, new RegExp('no tests run: every test is known green: full run of ' + head.slice(0, 12) + ' on this computer, '));
  assert.doesNotMatch(second.stderr, /test suite green/, 'nothing ran');
  assert.equal(testSuiteRunCount(root), 1, 'the same content must not run npm test again');

  commitSpecificFile(root, 'lib/next.js', 'next code change');
  const third = runHookWithStdin(root, hookRefLine(amended, gitSha(root, 'HEAD')));
  assert.equal(third.code, 0, third.stderr);
  assert.match(third.stderr, /running full test suite/);
  assert.equal(testSuiteRunCount(root), 2);
});

test('a full run with changes that are not committed vouches for nothing', async () => {
  const { root, base, head } = setupPassingTestGateFixture();
  await runHooks(['install', '--pre-push'], root);
  writeFileSync(join(root, 'lib/loose.js'), '');
  for (const n of [1, 2]) {
    const r = runHookWithStdin(root, hookRefLine(base, head));
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /WARNING: this full run is not recorded: there were changes that are not committed/);
    assert.equal(testSuiteRunCount(root), n);
  }
});

// ── Judgment drift gate (COMP-CANON-GUARD S5 Task 6) ───────────────────────
// EXECUTION-level, not text-level. The static template tests assert lexical
// placement, which the Task 6 review proved does not discriminate: the hook
// ignoring the verifier's exit code, the abort `exit` being deleted, and the
// guard being wrapped inside the docs-only skip ALL left those tests green.
// These run the real installed hook against a real drifted canon instead.
//
// The fixture's `npm test` is `exit 1`, so a docs-only push is the sharp probe:
// the test gate is skipped, and a nonzero exit can only have come from the
// judgment gate.
function seedJudgmentCanon(root) {
  const recordPath = join(root, 'docs', 'judgment', 'records', 'people', 'ada.json');
  mkdirSync(dirname(recordPath), { recursive: true });
  writeFileSync(recordPath, `${JSON.stringify({
    slug: 'ada', display_name: 'Ada', facts: [], edges: [], open_fields: [], load_links: [],
  })}\n`);
  regenerateProjections(root);
  writeManifest(root, computeRecordHashes(root));
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'canon'], { cwd: root });
  return recordPath;
}

test('docs-only push STILL runs the judgment gate and aborts on drift', async () => {
  const root = setupDocsOnlyFixture();
  const recordPath = seedJudgmentCanon(root);
  await runHooks(['install', '--pre-push'], root);
  const base = gitSha(root, 'HEAD');

  // A raw hand-edit to a record — precisely the careless drift S5 detects.
  const record = JSON.parse(readFileSync(recordPath, 'utf-8'));
  record.display_name = 'Ada L.';
  writeFileSync(recordPath, `${JSON.stringify(record)}\n`);
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'raw edit'], { cwd: root });
  const head = gitSha(root, 'HEAD');

  const r = runHookWithStdin(root, `refs/heads/main ${head} refs/heads/main ${base}\n`);
  assert.notEqual(r.code, 0, `judgment drift must abort the push, stderr: ${r.stderr}`);
  assert.match(r.stderr, /judgment drift detected/);
  // Proves the abort came from the guard and not the test gate: this push took
  // the docs-only path, where the suite never runs.
  assert.match(r.stderr, /checking judgment canon for drift/);
});

test('docs-only push with a clean canon passes the judgment gate', async () => {
  const root = setupDocsOnlyFixture();
  seedJudgmentCanon(root);
  await runHooks(['install', '--pre-push'], root);
  const base = gitSha(root, 'HEAD');
  commitFile(root, 'docs/notes.md', 'docs change');
  const head = gitSha(root, 'HEAD');

  const r = runHookWithStdin(root, `refs/heads/main ${head} refs/heads/main ${base}\n`);
  assert.equal(r.code, 0, `clean canon must not block, stderr: ${r.stderr}`);
  assert.match(r.stderr, /judgment canon drift check green/);
});

test('foreign pre-push hook is preserved without --force', async () => {
  const root = setupGitFixture();
  // Write a foreign hook
  const ppPath = join(root, '.git', 'hooks', 'pre-push');
  writeFileSync(ppPath, '#!/bin/sh\n# user-written hook\nexit 0\n');
  chmodSync(ppPath, 0o755);
  const r = await runHooks(['install', '--pre-push'], root);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /foreign pre-push hook/);
  // Foreign hook content preserved
  assert.match(readFileSync(ppPath, 'utf-8'), /user-written/);
});

test('foreign pre-push hook can be overwritten with --force', async () => {
  const root = setupGitFixture();
  const ppPath = join(root, '.git', 'hooks', 'pre-push');
  writeFileSync(ppPath, '#!/bin/sh\n# user-written hook\nexit 0\n');
  chmodSync(ppPath, 0o755);
  const r = await runHooks(['install', '--pre-push', '--force'], root);
  assert.equal(r.code, 0);
  assert.match(readFileSync(ppPath, 'utf-8'), /Compose pre-push hook —/);
});

const TOUCHED = { COMPOSE_PREPUSH_FULL: undefined };

function setupTouchedFixture(testBody) {
  const root = setupGitFixture();
  mkdirSync(join(root, 'lib'), { recursive: true }); mkdirSync(join(root, 'test'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fx', scripts: { test: 'node test-gate-probe.cjs' } }));
  writeFileSync(join(root, 'test-gate-probe.cjs'), "require('node:fs').appendFileSync('.test-suite-runs', 'run\\n');\n");
  writeFileSync(join(root, '.gitignore'), '.compose/data/\n');
  writeFileSync(join(root, 'test/suppress-expected-drift.js'), '\n');
  writeFileSync(join(root, 'lib/status-source.js'), 'export const a = 1\n');
  writeFileSync(join(root, 'lib/other.js'), 'export const b = 1\n');
  writeFileSync(join(root, 'test/status-source.test.js'), testBody);
  writeFileSync(join(root, 'test/other.test.js'), "import { b } from '../lib/other.js'; throw new Error('must not run')\n");
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'base'], { cwd: root });
  return root;
}

test('touched mode: a code push runs only the touched test files, not npm test', async () => {
  const root = setupTouchedFixture("import { a } from '../lib/status-source.js'; if (a < 1) throw new Error('red')\n");
  await runHooks(['install', '--pre-push'], root);
  const base = gitSha(root, 'HEAD');
  writeFileSync(join(root, 'lib/status-source.js'), 'export const a = 2\n');
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-am', 'edit'], { cwd: root });
  const r = runHookWithStdin(root, hookRefLine(base, gitSha(root, 'HEAD')), TOUCHED);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /pre-push: running 1 test files for 1 changed files \(touched mode\)/);
  assert.equal(testSuiteRunCount(root), 0, 'npm test must not run');
});

test('touched mode: a green push names the test it leaves to the full run', async () => {
  const root = setupTouchedFixture("import { a } from '../lib/status-source.js'; if (a < 1) throw new Error('red')\n");
  writeFileSync(join(root, 'test/slow.test.js'), "// tree-wide, full run only: made up\nthrow new Error('must not run')\n");
  spawnSync('git', ['add', '-A'], { cwd: root });
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'slow'], { cwd: root });
  await runHooks(['install', '--pre-push'], root);
  const base = gitSha(root, 'HEAD');
  writeFileSync(join(root, 'lib/status-source.js'), 'export const a = 2\n');
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-am', 'edit'], { cwd: root });
  const r = runHookWithStdin(root, hookRefLine(base, gitSha(root, 'HEAD')), TOUCHED);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /pre-push: running 1 \(left to the full run: test\/slow\.test\.js\) test files for 1 changed files \(touched mode\)/);
  assert.match(r.stderr, /pre-push: test suite green\./);
});

test('touched mode: a red selected test blocks the push', async () => {
  const root = setupTouchedFixture("import { a } from '../lib/status-source.js'; if (a > 1) throw new Error('red')\n");
  await runHooks(['install', '--pre-push'], root);
  const base = gitSha(root, 'HEAD');
  writeFileSync(join(root, 'lib/status-source.js'), 'export const a = 2\n');
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-am', 'edit'], { cwd: root });
  const r = runHookWithStdin(root, hookRefLine(base, gitSha(root, 'HEAD')), TOUCHED);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /push aborted/);
});

test('touched mode: a change that can reach any test runs the touched ones and leaves the others to the nightly run', async () => {
  const root = setupTouchedFixture("import { a } from '../lib/status-source.js'; if (a < 1) throw new Error('red')\n");
  await runHooks(['install', '--pre-push'], root);
  const base = gitSha(root, 'HEAD');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fx', version: '2', scripts: { test: 'node test-gate-probe.cjs' } }));
  writeFileSync(join(root, 'lib/status-source.js'), 'export const a = 2\n');
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-am', 'pkg'], { cwd: root });
  const r = runHookWithStdin(root, hookRefLine(base, gitSha(root, 'HEAD')), TOUCHED);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /running 1 \(package\.json can reach any test: the others are left to the nightly run\) test files for 2 changed files/);
  assert.equal(testSuiteRunCount(root), 0, 'npm test must not run');
});

test('touched mode: a new branch counts from where it left main, and without a main the push stops and says why', async () => {
  const root = setupTouchedFixture("import { a } from '../lib/status-source.js'; if (a < 1) throw new Error('red')\n");
  await runHooks(['install', '--pre-push'], root);
  const base = gitSha(root, 'HEAD');
  writeFileSync(join(root, 'lib/status-source.js'), 'export const a = 2\n');
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-am', 'edit'], { cwd: root });
  const push = () => runHookWithStdin(root, `refs/heads/feat ${gitSha(root, 'HEAD')} refs/heads/feat ${'0'.repeat(40)}\n`, TOUCHED);
  const stopped = push();
  assert.equal(stopped.code, 1);
  assert.match(stopped.stderr, /cannot tell what this push changes[^]*could not be chosen — push aborted\. COMPOSE_PREPUSH_FULL=1 git push/);
  spawnSync('git', ['update-ref', 'refs/remotes/origin/main', base], { cwd: root });
  const r = push();
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /running 1 test files for 1 changed files/);
  // The commit on the other side is not in this clone: the same answer, and no wrong word about receipts.
  const unknown = runHookWithStdin(root, hookRefLine('1'.repeat(40), gitSha(root, 'HEAD')), TOUCHED);
  assert.equal(unknown.code, 0, unknown.stderr);
  assert.match(unknown.stderr, /running 1 \(none is known green: [^)]+\) test files for 1 changed files/);
  assert.equal(testSuiteRunCount(root), 0, 'npm test must not run');
});

test('touched mode: after a red push a repaired test does not start the run over, and the hook says what it keeps', async () => {
  const body = (check) => "import { a } from '../lib/status-source.js'; import { test } from 'node:test'; test('one', () => { if (" + check + ") throw new Error('red') })\n";
  const root = setupTouchedFixture(body('a > 1'));
  writeFileSync(join(root, 'test/kept.test.js'), body('a < 1'));
  const commit = () => { spawnSync('git', ['add', 'lib', 'test'], { cwd: root }); spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'edit'], { cwd: root }); return gitSha(root, 'HEAD'); };
  const base = commit();
  await runHooks(['install', '--pre-push'], root);
  writeFileSync(join(root, 'lib/status-source.js'), 'export const a = 2\n');
  const tested = commit();
  const red = runHookWithStdin(root, hookRefLine(base, tested), TOUCHED);
  assert.notEqual(red.code, 0);
  assert.match(red.stderr, /running 2 test files for 1 changed files/);
  writeFileSync(join(root, 'test/status-source.test.js'), body('a < 1'));
  const repaired = commit();
  const r = runHookWithStdin(root, hookRefLine(base, repaired), TOUCHED);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, new RegExp('running 1 \\(1 more are known green: 1 from ' + tested.slice(0, 12) + ' on this computer, [-0-9]+ [0-9:]+ UTC\\) test files for 2 changed files \\(touched mode\\)'));
  assert.equal(testSuiteRunCount(root), 0, 'npm test must not run');
});
