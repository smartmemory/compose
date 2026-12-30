// COMPOSE-GOLDEN-LEAK-1: scrub inherited GIT_* redirection before any git call, even under a bare `node --test`.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';

import { executeShipStep as shipStep } from '../lib/build.js';
import { copyForShip, workAt } from './helpers/build-work.js';
import {
  computeRecordHashes,
  writeManifest,
} from '../lib/judgment-attest.js';
import { regenerateProjections } from '../lib/judgment-gen.js';

/** The ship step of a build whose private copy is `agentCwd`. */
const executeShipStep = (code, agentCwd, cwd, context, ...rest) => shipStep(code, agentCwd, cwd, { work: workAt(agentCwd), ...context }, ...rest);

/** The private copy of a build. `seed` puts files in the project's first commit. */
function makeRepo(t, seed = () => {}, item) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'compose-ship-fields-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execSync('git init -q', { cwd: dir });
  execSync('git config user.email "test@example.com"', { cwd: dir });
  execSync('git config user.name "Test"', { cwd: dir });
  // Initial commit so HEAD exists
  fs.writeFileSync(path.join(dir, 'README.md'), 'init\n');
  seed(dir);
  execSync('git add -A', { cwd: dir });
  execSync('git commit -q -m "init"', { cwd: dir });
  return copyForShip(t, dir, item);
}

function installCleanJudgmentCanon(repo) {
  const record = path.join(repo, 'docs', 'judgment', 'records', 'people', 'ada.json');
  fs.mkdirSync(path.dirname(record), { recursive: true });
  fs.writeFileSync(record, `${JSON.stringify({
    slug: 'ada',
    display_name: 'Ada',
    facts: [],
    edges: [],
    open_fields: [],
    load_links: [],
  })}\n`);
  regenerateProjections(repo);
  writeManifest(repo, computeRecordHashes(repo));
  execSync('git add docs/judgment .compose/judgment-attest.json', { cwd: repo });
  execSync('git commit -q -m "add clean judgment canon"', { cwd: repo });
}

function commitCount(repo) {
  return Number(execSync('git rev-list --count HEAD', { cwd: repo, encoding: 'utf8' }).trim());
}

test('executeShipStep: repo with no judgment canon commits normally', async (t) => {
  const repo = makeRepo(t);
  assert.equal(fs.existsSync(path.join(repo, 'docs', 'judgment')), false);
  // Create a feature dir + file to be staged
  const featureDir = path.join(repo, 'docs/features/TEST-FEAT');
  fs.mkdirSync(featureDir, { recursive: true });
  fs.writeFileSync(path.join(featureDir, 'plan.md'), '# plan\n');
  fs.writeFileSync(path.join(repo, 'lib-foo.js'), 'export const x = 1;\n');

  const before = commitCount(repo);
  const context = { mode: 'feature', filesChanged: ['lib-foo.js'] };
  const result = await executeShipStep(
    'TEST-FEAT',
    repo,
    repo,
    context,
    'Add a thing',
    null
  );

  assert.equal(result.outcome, 'complete');
  assert.equal(result.phase, 'ship');
  assert.ok(typeof result.commit === 'string' && result.commit.length >= 7, `commit set: ${result.commit}`);
  assert.ok(Array.isArray(result.filesChanged), 'filesChanged is an array');
  assert.ok(result.filesChanged.includes('lib-foo.js') || result.filesChanged.some(f => f.endsWith('lib-foo.js')), `filesChanged includes lib-foo.js: ${JSON.stringify(result.filesChanged)}`);
  assert.equal(commitCount(repo), before + 1);
});

test('executeShipStep: the commit of a bug fix is called "fix", of a feature "feat" (A07-X2)', async (t) => {
  const subject = async (mode) => {
    const repo = makeRepo(t, undefined, { code: 'SUM-1', mode });
    fs.writeFileSync(path.join(repo, 'sum.js'), 'export const x = 1;\n');
    await executeShipStep('SUM-1', repo, repo, { mode, filesChanged: ['sum.js'] }, 'Repair the sum', null);
    return execSync('git log -1 --format=%s', { cwd: repo, encoding: 'utf8' }).trim();
  };
  assert.equal(await subject('bug'), 'fix(SUM-1): Repair the sum');
  assert.equal(await subject('feature'), 'feat(SUM-1): Repair the sum');
});

test('executeShipStep: clean judgment canon proceeds to commit', async (t) => {
  const repo = makeRepo(t);
  installCleanJudgmentCanon(repo);
  const featureDir = path.join(repo, 'docs', 'features', 'CANON-CLEAN');
  fs.mkdirSync(featureDir, { recursive: true });
  fs.writeFileSync(path.join(featureDir, 'plan.md'), '# plan\n');
  fs.writeFileSync(path.join(repo, 'lib-clean.js'), 'export const clean = true;\n');

  const before = commitCount(repo);
  const result = await executeShipStep(
    'CANON-CLEAN',
    repo,
    repo,
    { mode: 'feature', filesChanged: ['lib-clean.js'] },
    'Ship with clean canon',
    null,
  );

  assert.equal(result.outcome, 'complete', result.summary);
  assert.equal(commitCount(repo), before + 1);
});

test('executeShipStep: pre-staged judgment drift hard-fails before commit', async (t) => {
  const repo = makeRepo(t);
  installCleanJudgmentCanon(repo);
  const projectionRel = 'docs/judgment/REGISTER.md';
  const projection = path.join(repo, projectionRel);
  fs.writeFileSync(projection, `${fs.readFileSync(projection, 'utf8')}\nraw edit\n`);
  execSync(`git add -- ${projectionRel}`, { cwd: repo });

  const featureDir = path.join(repo, 'docs', 'features', 'CANON-DRIFT');
  fs.mkdirSync(featureDir, { recursive: true });
  fs.writeFileSync(path.join(featureDir, 'plan.md'), '# plan\n');
  fs.writeFileSync(path.join(repo, 'lib-drift.js'), 'export const drift = true;\n');

  const before = commitCount(repo);
  const result = await executeShipStep(
    'CANON-DRIFT',
    repo,
    repo,
    { mode: 'feature', filesChanged: ['lib-drift.js'] },
    'Must not ship drift',
    null,
  );

  assert.equal(result.outcome, 'failed');
  assert.equal(result.error_code, 'JUDGMENT_CANON_DRIFT');
  assert.match(result.summary, /Projection drift:/);
  assert.match(result.summary, /docs\/judgment\/REGISTER\.md/);
  assert.equal(commitCount(repo), before, 'drift must not create a commit');
});

// Whole-branch review, HIGH: the verifier reads the WORKING TREE while `git
// commit` ships the INDEX. Staging a forged record and then restoring the
// worktree copy produced a GREEN verdict and committed the forgery — proven by
// probe before this gate existed. The drift here is invisible to
// verifyJudgmentCanon by construction, so this test fails the moment the
// index/worktree comparison is removed.
test('executeShipStep: a staged canon file that differs from the worktree hard-fails', async (t) => {
  const repo = makeRepo(t);
  installCleanJudgmentCanon(repo);
  const recordRel = 'docs/judgment/records/people/ada.json';
  const record = path.join(repo, recordRel);
  const clean = fs.readFileSync(record, 'utf8');

  // Stage a forgery, then put the manifest-matching bytes back in the worktree.
  fs.writeFileSync(record, `${JSON.stringify({
    slug: 'ada', display_name: 'FORGED', facts: [], edges: [], open_fields: [], load_links: [],
  })}\n`);
  execSync(`git add -- ${recordRel}`, { cwd: repo });
  fs.writeFileSync(record, clean);

  // Precondition: the working tree alone is clean, so the verifier sees nothing.
  const { verifyJudgmentCanon } = await import('../lib/judgment-verify.js');
  assert.equal((await verifyJudgmentCanon(repo)).ok, true, 'worktree must verify GREEN for this test to mean anything');

  const featureDir = path.join(repo, 'docs', 'features', 'CANON-STAGED');
  fs.mkdirSync(featureDir, { recursive: true });
  fs.writeFileSync(path.join(featureDir, 'plan.md'), '# plan\n');
  fs.writeFileSync(path.join(repo, 'lib-staged.js'), 'export const staged = true;\n');

  const before = commitCount(repo);
  const result = await executeShipStep(
    'CANON-STAGED',
    repo,
    repo,
    { mode: 'feature', filesChanged: ['lib-staged.js'] },
    'Must not ship staged forgery',
    null,
  );

  assert.equal(result.outcome, 'failed');
  assert.match(result.summary, /different staged and working versions/);
  assert.match(result.summary, /ada\.json/);
  assert.equal(commitCount(repo), before, 'a staged forgery must not create a commit');
});

test('executeShipStep: a guarded file modified but NOT staged does not trip the staged-divergence gate', async (t) => {
  const repo = makeRepo(t);
  installCleanJudgmentCanon(repo);
  // A legitimate judgment write leaves records+manifest changed in the worktree
  // and unstaged. That is worktree drift the verifier owns — it must not be
  // reported as staged divergence, or every legit build would blame the wrong
  // tier. (Here the manifest is refreshed with it, so the canon stays GREEN.)
  const record = path.join(repo, 'docs', 'judgment', 'records', 'people', 'ada.json');
  fs.writeFileSync(record, `${JSON.stringify({
    slug: 'ada', display_name: 'Ada Lovelace', facts: [], edges: [], open_fields: [], load_links: [],
  })}\n`);
  regenerateProjections(repo);
  writeManifest(repo, computeRecordHashes(repo));

  fs.writeFileSync(path.join(repo, 'lib-unstaged.js'), 'export const u = true;\n');
  const before = commitCount(repo);
  const result = await executeShipStep(
    'CANON-UNSTAGED',
    repo,
    repo,
    { mode: 'feature', filesChanged: ['lib-unstaged.js'] },
    'Legit unstaged canon write',
    null,
  );

  assert.equal(result.outcome, 'complete', result.summary);
  assert.equal(commitCount(repo), before + 1);
});

test('executeShipStep: a commit that Git refuses fails the ship, and the work stays in the copy', async (t) => {
  const repo = makeRepo(t);
  fs.writeFileSync(path.join(repo, 'lib-meta.js'), 'export const m = 1;\n');
  fs.writeFileSync(path.join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\necho "the hook says no" >&2\nexit 1\n', { mode: 0o755 });
  const before = commitCount(repo);
  const { recorded, context } = evidenceContext({ filesChanged: ['lib-meta.js'] });
  const result = await executeShipStep('META-FAIL', repo, repo, context, 'add meta', null);
  assert.equal(result.outcome, 'failed');
  assert.match(result.summary, /the hook says no/);
  assert.equal(commitCount(repo), before);
  assert.equal(recorded.at(-1).commitSha, undefined, 'no commit is claimed');
  assert.equal(recorded.at(-1).testsAttested, 'no-signal', 'there is no saved revision to test');
  assert.equal(fs.readFileSync(path.join(repo, 'lib-meta.js'), 'utf8'), 'export const m = 1;\n');
});

test('executeShipStep: a ship without a private copy is refused and leaves the project as it was', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-ship-shared-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execSync('git init -q', { cwd: dir });
  fs.writeFileSync(path.join(dir, 'draft.js'), 'export const mine = 1;\n');
  await assert.rejects(shipStep('X', dir, dir, { mode: 'feature', filesChanged: ['draft.js'] }, 'no-op', null), /private copy/);
  assert.equal(execSync('git status --porcelain', { cwd: dir, encoding: 'utf8' }).trim(), '?? draft.js');
});


// ===========================================================================
// COMP-COMPLETION-GATE slice 2 — the ship step collects evidence and stops.
//
// Before slice 2 the ship step COMPLETED the feature: it called recordCompletion
// on both branches, swallowed any failure, and returned success anyway — while
// the terminal block wrote COMPLETE a second time and the health gate that can
// FAIL the build ran after both. Ship now records evidence only; the single
// completion happens at terminalization, through the gate, after health.
//
// Nothing to save is a reason to skip the commit, never a reason to skip the tests.
// ===========================================================================

/**
 * A dir whose test framework is pytest, with `pytest` shimmed onto PATH to emit
 * a real, parseable summary. Keeps the attestation path exercised end-to-end
 * (detect → run → parse → derive) without a network install.
 */
async function withPytestShim(summaryLine, fn) {
  const shimDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pytest-shim-'));
  const shim = path.join(shimDir, 'pytest');
  fs.writeFileSync(shim, `#!/bin/sh\necho "${summaryLine}"\n`);
  fs.chmodSync(shim, 0o755);
  const origPath = process.env.PATH;
  process.env.PATH = `${shimDir}:${origPath}`;
  try {
    return await fn(); // The test command runs after the asynchronous save.
  } finally {
    process.env.PATH = origPath;
    fs.rmSync(shimDir, { recursive: true, force: true });
  }
}

function makeFeature(root, code, status = 'PLANNED') {
  const dir = path.join(root, 'docs', 'features', code);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'feature.json'),
    JSON.stringify({ code, description: 'ship fixture', phase: 'Phase 1', status }, null, 2),
  );
  return dir;
}

function readFeature(root, code) {
  return JSON.parse(fs.readFileSync(path.join(root, 'docs', 'features', code, 'feature.json'), 'utf8'));
}

/** A context that records what ship handed to the completion evidence sink. */
function evidenceContext(extra = {}) {
  const recorded = [];
  return {
    recorded,
    context: {
      mode: 'feature',
      filesChanged: [],
      recordCompletionEvidence: (e) => recorded.push(e),
      ...extra,
    },
  };
}

test('slice 2: a ship with nothing to save runs the tests and attests them', async (t) => {
  const dir = makeRepo(t, (root) => {
    fs.writeFileSync(path.join(root, 'pytest.ini'), '[pytest]\n');
    makeFeature(root, 'NOGIT-1');
  });
  const { recorded, context } = evidenceContext();

  const result = await withPytestShim(
    '===================== 4 passed in 0.02s =====================',
    () => executeShipStep('NOGIT-1', dir, dir, context, 'no-op', null),
  );

  assert.equal(result.outcome, 'complete');
  assert.equal(result.commit, null, 'nothing to save, so no commit');
  assert.equal(result.testsAttested, 'passed', 'the test run actually happened with nothing to save');
  assert.ok(recorded.every((row) => row.testsAttested === 'passed'));
  assert.equal(recorded.at(-1).commitSha, null);
  assert.equal(recorded[0].testSummary.test_count, 4);

  // The behavior change: ship writes NO completion. It used to record one here
  // with a null SHA and a hard-coded tests_pass:true.
  const feature = readFeature(dir, 'NOGIT-1');
  assert.equal(feature.status, 'PLANNED', 'ship must not flip status');
  assert.equal(feature.completions, undefined, 'ship must not write a completion record');
  assert.equal('completionWarning' in result, false, 'the completionWarning channel is gone');

});

test("slice 2: an unreadable test run attests 'no-signal', not a pass", async (t) => {
  const dir = makeRepo(t);
  makeFeature(dir, 'NOSIG-1');
  // No framework at all → nothing detected, `npm test` in an empty dir fails,
  // output does not parse. The old code called this `true`.
  const { recorded, context } = evidenceContext();

  const result = await executeShipStep('NOSIG-1', dir, dir, context, 'no-op', null);

  assert.equal(result.testsAttested, 'no-signal');
  assert.equal(recorded[0].testsAttested, 'no-signal');
  assert.equal(readFeature(dir, 'NOSIG-1').status, 'PLANNED');

});

test('slice 2: a COMMITTING ship hands over evidence and completes nothing', async (t) => {
  const repo = makeRepo(t);
  fs.writeFileSync(path.join(repo, 'pytest.ini'), '[pytest]\n');
  makeFeature(repo, 'SHIPEV-1');
  fs.writeFileSync(path.join(repo, 'lib-ev.js'), 'export const e = 1;\n');
  const { recorded, context } = evidenceContext({ filesChanged: ['lib-ev.js'] });

  const result = await withPytestShim(
    '===================== 7 passed in 0.02s =====================',
    () => executeShipStep('SHIPEV-1', repo, repo, context, 'add ev', null),
  );

  assert.equal(result.outcome, 'complete');
  assert.ok(typeof result.commit === 'string' && result.commit.length >= 7, 'the commit still happens');
  assert.equal(result.testsAttested, 'passed');

  const evidence = recorded.at(-1);
  assert.equal(evidence.commitSha, result.commit, 'the SHA rides along as evidence');
  assert.equal(evidence.testsAttested, 'passed');
  assert.ok(Array.isArray(evidence.filesChanged));
  assert.equal(evidence.notes, 'add ev');

  // The commit is durable; the completion is not ship's to write.
  const feature = readFeature(repo, 'SHIPEV-1');
  assert.equal(feature.status, 'PLANNED');
  assert.equal(feature.completions, undefined);

});

test('slice 2: a failing suite attests failure — the commit still stands', async (t) => {
  const repo = makeRepo(t);
  fs.writeFileSync(path.join(repo, 'pytest.ini'), '[pytest]\n');
  makeFeature(repo, 'SHIPFAIL-1');
  fs.writeFileSync(path.join(repo, 'lib-fail.js'), 'export const f = 1;\n');
  const { recorded, context } = evidenceContext({ filesChanged: ['lib-fail.js'] });

  const result = await withPytestShim(
    '========== 2 failed, 5 passed in 0.10s ==========',
    () => executeShipStep('SHIPFAIL-1', repo, repo, context, 'add fail', null),
  );

  // Ship does not block on a red suite — that judgement belongs to the gate,
  // which refuses a completion whose evidence says the tests failed.
  assert.equal(result.testsAttested, 'failed');
  assert.equal(recorded.at(-1).testsAttested, 'failed');
  assert.equal(readFeature(repo, 'SHIPFAIL-1').status, 'PLANNED');

});
