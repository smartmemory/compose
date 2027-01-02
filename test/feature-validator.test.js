import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateFeature, validateProject } from '../lib/feature-validator.js';
import { reconcileProject } from '../lib/feature-reconciler.js';
import { writeRoadmap as generateRoadmapFile } from '../lib/roadmap-gen.js';

function newFixture() {
  const root = mkdtempSync(join(tmpdir(), 'fv-'));
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  mkdirSync(join(root, 'docs', 'features'), { recursive: true });
  mkdirSync(join(root, 'docs', 'journal'), { recursive: true });
  return root;
}

function writeFeatureFolder(root, code, files = {}, featureJson = null) {
  const dir = join(root, 'docs', 'features', code);
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content);
  }
  if (featureJson) writeFileSync(join(dir, 'feature.json'), JSON.stringify(featureJson, null, 2));
  return dir;
}

function writeRoadmap(root, rows) {
  const lines = [
    '# Roadmap',
    '',
    '## Phase 1',
    '',
    '| # | Feature | Description | Status |',
    '|---|---------|-------------|--------|',
  ];
  rows.forEach((r, i) => {
    lines.push(`| ${i + 1} | ${r.code} | ${r.description || 'desc'} | ${r.status} |`);
  });
  writeFileSync(join(root, 'ROADMAP.md'), lines.join('\n') + '\n');
}

function writeVisionState(root, items) {
  writeFileSync(
    join(root, '.compose', 'data', 'vision-state.json'),
    JSON.stringify({ items, connections: [], gates: [] }, null, 2)
  );
}

// ---------------------------------------------------------------------------
// Per-finding-kind tests
// ---------------------------------------------------------------------------

test('DUPLICATE_PHASE_HEADING: a phase title appearing twice is flagged (BUG-26)', async () => {
  const root = newFixture();
  writeFileSync(join(root, 'ROADMAP.md'), [
    '# Roadmap', '', '## Features — PARTIAL', '',
    '| # | Feature | Description | Status |', '|---|---------|-------------|--------|',
    '| — | FOO | desc | PLANNED |', '',
    '---', '',
    '## Features — PARTIAL', '',
    '| # | Feature | Description | Status |', '|---|---------|-------------|--------|',
    '| — | BAR | desc | PLANNED |', '',
  ].join('\n') + '\n');
  const r = await validateProject(root);
  const dups = r.findings.filter((f) => f.kind === 'DUPLICATE_PHASE_HEADING');
  assert.equal(dups.length, 1, 'exactly one DUPLICATE_PHASE_HEADING finding');
  assert.equal(dups[0].severity, 'warning');
  assert.match(dups[0].detail, /## Features/);
});

test('DUPLICATE_PHASE_HEADING: distinct phase titles do NOT trip the check', async () => {
  const root = newFixture();
  writeFileSync(join(root, 'ROADMAP.md'), [
    '# Roadmap', '', '## Phase 1: Alpha — COMPLETE', '',
    '| # | Feature | Description | Status |', '|---|---------|-------------|--------|',
    '| — | FOO | desc | COMPLETE |', '',
    '---', '',
    '## Phase 2: Beta — PLANNED', '',
    '| # | Feature | Description | Status |', '|---|---------|-------------|--------|',
    '| — | BAR | desc | PLANNED |', '',
  ].join('\n') + '\n');
  const r = await validateProject(root);
  assert.equal(r.findings.filter((f) => f.kind === 'DUPLICATE_PHASE_HEADING').length, 0);
});

test('FEATURE_NOT_FOUND: returns single finding for unknown code', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeVisionState(root, []);
  const result = await validateFeature(root, 'NOTHING-1');
  assert.equal(result.scope, 'feature');
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].kind, 'FEATURE_NOT_FOUND');
  assert.equal(result.findings[0].severity, 'error');
});

test('FEATURE_NOT_FOUND: invalid code throws INVALID_INPUT', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  await assert.rejects(() => validateFeature(root, 'lowercase-bad'), (err) => err.code === 'INVALID_INPUT');
});

test('STATUS_MISMATCH_ROADMAP_VS_FEATUREJSON', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'COMPLETE' }]);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': '# d' }, {
    code: 'FEAT-1', status: 'IN_PROGRESS', description: 'desc',
  });
  writeVisionState(root, []);
  const r = await validateFeature(root, 'FEAT-1');
  assert.ok(r.findings.some((f) => f.kind === 'STATUS_MISMATCH_ROADMAP_VS_FEATUREJSON'));
});

test('STATUS_MISMATCH_ROADMAP_VS_VISION_STATE', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'COMPLETE' }]);
  writeVisionState(root, [{ id: '00000000-0000-0000-0000-000000000001', type: 'feature', featureCode: 'FEAT-1', status: 'in_progress' }]);
  const r = await validateFeature(root, 'FEAT-1');
  assert.ok(r.findings.some((f) => f.kind === 'STATUS_MISMATCH_ROADMAP_VS_VISION_STATE'));
});

test('STATUS_MISMATCH_FEATUREJSON_VS_VISION_STATE', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': '# d' }, {
    code: 'FEAT-1', status: 'COMPLETE', description: 'd',
  });
  writeVisionState(root, [{ id: '00000000-0000-0000-0000-000000000001', type: 'feature', featureCode: 'FEAT-1', status: 'in_progress' }]);
  const r = await validateFeature(root, 'FEAT-1');
  assert.ok(r.findings.some((f) => f.kind === 'STATUS_MISMATCH_FEATUREJSON_VS_VISION_STATE'));
});

test('FOLDER_WITHOUT_ROADMAP_ROW (warning)', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' }, { code: 'FEAT-1' });
  const r = await validateFeature(root, 'FEAT-1');
  const f = r.findings.find((x) => x.kind === 'FOLDER_WITHOUT_ROADMAP_ROW');
  assert.ok(f);
  assert.equal(f.severity, 'warning');
});

test('ROADMAP_ROW_WITHOUT_FOLDER: PLANNED is warning', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'PLANNED' }]);
  const r = await validateFeature(root, 'FEAT-1');
  const f = r.findings.find((x) => x.kind === 'ROADMAP_ROW_WITHOUT_FOLDER');
  assert.ok(f);
  assert.equal(f.severity, 'warning');
});

test('ROADMAP_ROW_WITHOUT_FOLDER: IN_PROGRESS is error (active work)', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'IN_PROGRESS' }]);
  const r = await validateFeature(root, 'FEAT-1');
  const f = r.findings.find((x) => x.kind === 'ROADMAP_ROW_WITHOUT_FOLDER');
  assert.ok(f);
  assert.equal(f.severity, 'error');
});

test('ROADMAP_ROW_WITHOUT_FOLDER: COMPLETE is warning (legacy baseline)', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'COMPLETE' }]);
  const r = await validateFeature(root, 'FEAT-1');
  const f = r.findings.find((x) => x.kind === 'ROADMAP_ROW_WITHOUT_FOLDER');
  assert.ok(f);
  assert.equal(f.severity, 'warning');
});

test('ROADMAP_ROW_WITHOUT_FOLDER: PARTIAL is warning (sub-tickets may live elsewhere)', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'PARTIAL' }]);
  const r = await validateFeature(root, 'FEAT-1');
  const f = r.findings.find((x) => x.kind === 'ROADMAP_ROW_WITHOUT_FOLDER');
  assert.ok(f);
  assert.equal(f.severity, 'warning');
});

test('ROADMAP_ROW_WITHOUT_FOLDER: external-prefix row is skipped (folder lives in the owning repo)', async () => {
  const root = newFixture();
  // STRAT-* is an external namespace (Stratum repo); its folder is never expected
  // here, so folder-linkage does not apply. A non-external row is the control.
  writeRoadmap(root, [{ code: 'STRAT-99', status: 'COMPLETE' }, { code: 'FEAT-1', status: 'COMPLETE' }]);
  const r = await validateProject(root, { externalPrefixes: ['STRAT-'] });
  assert.ok(
    !r.findings.some((x) => x.kind === 'ROADMAP_ROW_WITHOUT_FOLDER' && x.feature_code === 'STRAT-99'),
    'external-prefix row must not trip ROADMAP_ROW_WITHOUT_FOLDER',
  );
  const ctrl = r.findings.find((x) => x.kind === 'ROADMAP_ROW_WITHOUT_FOLDER' && x.feature_code === 'FEAT-1');
  assert.ok(ctrl, 'a non-external row without a folder is still flagged');
  assert.equal(ctrl.severity, 'warning');
});

test('ROADMAP_ROW_WITHOUT_FOLDER: externalPrefixes read from .compose/compose.json when not in options (CLI path)', async () => {
  const root = newFixture();
  // The `compose validate` CLI calls validateProject WITHOUT options.externalPrefixes,
  // so the config value must be the fallback — otherwise every external row trips.
  writeFileSync(join(root, '.compose', 'compose.json'),
    JSON.stringify({ version: 2, externalPrefixes: ['STRAT-'] }, null, 2));
  writeRoadmap(root, [{ code: 'STRAT-99', status: 'COMPLETE' }]);
  const r = await validateProject(root);
  assert.ok(
    !r.findings.some((x) => x.kind === 'ROADMAP_ROW_WITHOUT_FOLDER' && x.feature_code === 'STRAT-99'),
    'config externalPrefixes must suppress the external row-without-folder finding even without options',
  );
});

test('external-prefix codes skip ALL local-correspondence checks (completion/artifact/status/folder); non-external control still flagged', async () => {
  const root = newFixture();
  // External feature lives in another repo: its changelog/journal/design/report and
  // its authoritative status all live there, so compose must not flag their absence.
  writeFileSync(join(root, '.compose', 'compose.json'),
    JSON.stringify({ version: 2, externalPrefixes: ['STRAT-'] }, null, 2));
  writeRoadmap(root, [{ code: 'STRAT-FOO-1', status: 'COMPLETE' }, { code: 'COMP-CTRL-1', status: 'COMPLETE' }]);
  // A CHANGELOG must EXIST for COMPLETION_WITHOUT_CHANGELOG to fire (it flags a
  // missing entry, not a missing file); it references neither code.
  writeFileSync(join(root, 'CHANGELOG.md'), '# Changelog\n\n### OTHER-1 — unrelated\n');
  // vision-state disagrees with the external row — must NOT raise a status mismatch for it.
  writeVisionState(root, [
    { id: '00000000-0000-0000-0000-000000000001', type: 'feature', featureCode: 'STRAT-FOO-1', status: 'in_progress' },
  ]);
  const r = await validateProject(root);

  const LOCAL_KINDS = new Set([
    'ROADMAP_ROW_WITHOUT_FOLDER', 'FOLDER_WITHOUT_ROADMAP_ROW', 'EMPTY_FEATURE_FOLDER',
    'MISSING_DESIGN_ARTIFACT', 'MISSING_COMPLETION_REPORT', 'COMPLETION_WITHOUT_CHANGELOG',
    'MISSING_COMPLETION_JOURNAL', 'STATUS_MISMATCH_ROADMAP_VS_VISION_STATE', 'ROADMAP_ROW_SCHEMA_VIOLATION',
  ]);
  const leaked = r.findings.filter((f) => f.feature_code === 'STRAT-FOO-1' && LOCAL_KINDS.has(f.kind));
  assert.deepEqual(leaked.map((f) => f.kind), [],
    'external code must skip local-correspondence checks');

  // Control: a non-external COMPLETE code with no changelog still trips the warning.
  assert.ok(
    r.findings.some((f) => f.feature_code === 'COMP-CTRL-1' && f.kind === 'COMPLETION_WITHOUT_CHANGELOG'),
    'non-external COMPLETE code is still flagged for the missing changelog entry',
  );
});

test('FOLDER_WITHOUT_FEATURE_JSON (info)', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'IN_PROGRESS' }]);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' });
  const r = await validateFeature(root, 'FEAT-1');
  const f = r.findings.find((x) => x.kind === 'FOLDER_WITHOUT_FEATURE_JSON');
  assert.ok(f);
  assert.equal(f.severity, 'info');
});

test('MISSING_DESIGN_ARTIFACT (error, IN_PROGRESS)', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'IN_PROGRESS' }]);
  writeFeatureFolder(root, 'FEAT-1', { 'plan.md': 'x' }, {
    code: 'FEAT-1', status: 'IN_PROGRESS',
  });
  const r = await validateFeature(root, 'FEAT-1');
  const f = r.findings.find((x) => x.kind === 'MISSING_DESIGN_ARTIFACT');
  assert.ok(f);
  assert.equal(f.severity, 'error');
});

// One item with an old folder; returns its findings of one kind.
async function docFindings(kind, { status, level, files = {}, lifecycle, source }) {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status }]);
  writeVisionState(root, lifecycle ? [{ id: 'v1', lifecycle: { featureCode: 'FEAT-1', ...lifecycle } }] : []);
  const dir = writeFeatureFolder(root, 'FEAT-1', files, { code: 'FEAT-1', description: 'x', status, ...(level ? { level } : {}), ...(source ? { source } : {}) });
  const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
  utimesSync(dir, old, old);
  const r = await validateFeature(root, 'FEAT-1');
  return r.findings.filter((x) => x.kind === kind);
}
const severities = (found) => found.map((x) => x.severity);

test('EMPTY_FEATURE_FOLDER: a planned record with its notes is not empty', async () => {
  for (const status of ['PLANNED', 'PARKED', 'SUPERSEDED']) {
    assert.deepEqual(await docFindings('EMPTY_FEATURE_FOLDER', { status, files: { 'notes.md': 'n' } }), [], status);
  }
});

test('EMPTY_FEATURE_FOLDER: finished work and tasks with only a record are info', async () => {
  assert.deepEqual(severities(await docFindings('EMPTY_FEATURE_FOLDER', { status: 'COMPLETE' })), ['info']);
  assert.deepEqual(severities(await docFindings('EMPTY_FEATURE_FOLDER', { status: 'IN_PROGRESS', level: 'task' })), ['info']);
});

test('EMPTY_FEATURE_FOLDER: an active feature with only a record still warns', async () => {
  assert.deepEqual(severities(await docFindings('EMPTY_FEATURE_FOLDER', { status: 'IN_PROGRESS', level: 'feature' })), ['warning']);
});

const converted = { code: 'FEAT-1', docs_sha: 'abc', roadmap: 'ROADMAP.md', lines: '1-2' };

test('MISSING_DESIGN_ARTIFACT: a converted record with a written plan is a warning', async () => {
  const found = await docFindings('MISSING_DESIGN_ARTIFACT', { status: 'PARTIAL', files: { 'plan.md': 'p' }, source: converted });
  assert.deepEqual(severities(found), ['warning']);
  assert.match(found[0].detail, /plan\.md but no design\.md/);
});

test('MISSING_DESIGN_ARTIFACT: a converted feature with only its record and notes is still an error', async () => {
  const found = await docFindings('MISSING_DESIGN_ARTIFACT', { status: 'IN_PROGRESS', level: 'feature', files: { 'notes.md': 'n' }, source: converted });
  assert.deepEqual(severities(found), ['error']);
});

test('MISSING_DESIGN_ARTIFACT: a task with nothing written is info', async () => {
  assert.deepEqual(severities(await docFindings('MISSING_DESIGN_ARTIFACT', { status: 'IN_PROGRESS', level: 'task' })), ['info']);
});

test('MISSING_DESIGN_ARTIFACT: a lifecycle past the design step is an error, task or not', async () => {
  const found = await docFindings('MISSING_DESIGN_ARTIFACT', {
    status: 'IN_PROGRESS', level: 'task', files: { 'plan.md': 'p' }, lifecycle: { currentPhase: 'execute', mode: 'build' },
  });
  assert.deepEqual(severities(found), ['error']);
});

test('MISSING_DESIGN_ARTIFACT: the bug-fix lifecycle asks for no design', async () => {
  const found = await docFindings('MISSING_DESIGN_ARTIFACT', {
    status: 'IN_PROGRESS', lifecycle: { currentPhase: 'fix', mode: 'bug' },
  });
  assert.deepEqual(found, []);
});

test('MISSING_COMPLETION_REPORT (info, COMPLETE) — report.md is optional, not warning-level', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'COMPLETE' }]);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' }, {
    code: 'FEAT-1', status: 'COMPLETE',
  });
  const r = await validateFeature(root, 'FEAT-1');
  const f = r.findings.find((x) => x.kind === 'MISSING_COMPLETION_REPORT');
  assert.ok(f);
  assert.equal(f.severity, 'info');
});

test('DANGLING_ARTIFACT_LINK (error)', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' }, {
    code: 'FEAT-1',
    status: 'IN_PROGRESS',
    artifacts: [{ type: 'snapshot', path: 'docs/snapshots/missing.md' }],
  });
  const r = await validateFeature(root, 'FEAT-1');
  assert.ok(r.findings.some((f) => f.kind === 'DANGLING_ARTIFACT_LINK'));
});

test('ARTIFACT_OUTSIDE_FEATURE_FOLDER (error)', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  // Create an unrelated path inside the project but outside the feature folder.
  mkdirSync(join(root, 'docs', 'other'), { recursive: true });
  writeFileSync(join(root, 'docs', 'other', 'plan.md'), 'x');
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' }, {
    code: 'FEAT-1',
    status: 'IN_PROGRESS',
    artifacts: [{ type: 'plan', path: 'docs/other/plan.md' }],
  });
  const r = await validateFeature(root, 'FEAT-1');
  assert.ok(r.findings.some((f) => f.kind === 'ARTIFACT_OUTSIDE_FEATURE_FOLDER'));
});

test('ARTIFACT_OUTSIDE_FEATURE_FOLDER detects .. escape (boundary-aware normalize)', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' });
  writeFeatureFolder(root, 'FEAT-2', { 'plan.md': 'x' });
  // Write feature.json for FEAT-1 with an artifact path that uses .. to escape.
  writeFileSync(join(root, 'docs', 'features', 'FEAT-1', 'feature.json'), JSON.stringify({
    code: 'FEAT-1',
    status: 'IN_PROGRESS',
    artifacts: [{ type: 'plan', path: 'docs/features/FEAT-1/../FEAT-2/plan.md' }],
  }));
  const r = await validateFeature(root, 'FEAT-1');
  assert.ok(
    r.findings.some((f) => f.kind === 'ARTIFACT_OUTSIDE_FEATURE_FOLDER'),
    `path with .. escape must be flagged; findings: ${JSON.stringify(r.findings.map((f) => f.kind))}`
  );
});

test('ARTIFACT_OUTSIDE_FEATURE_FOLDER does not false-positive on FEAT-1 vs FEAT-10 prefix', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' });
  writeFeatureFolder(root, 'FEAT-10', { 'plan.md': 'x' });
  // FEAT-10 has artifact correctly under its own folder
  writeFileSync(join(root, 'docs', 'features', 'FEAT-10', 'feature.json'), JSON.stringify({
    code: 'FEAT-10',
    status: 'IN_PROGRESS',
    artifacts: [{ type: 'plan', path: 'docs/features/FEAT-10/plan.md' }],
  }));
  const r = await validateFeature(root, 'FEAT-10');
  assert.ok(
    !r.findings.some((f) => f.kind === 'ARTIFACT_OUTSIDE_FEATURE_FOLDER'),
    `FEAT-10 artifact in own folder must not be flagged; findings: ${JSON.stringify(r.findings)}`
  );
});

test('DANGLING_LINK_FEATURES_TARGET (error)', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' }, {
    code: 'FEAT-1', status: 'IN_PROGRESS',
    links: [{ kind: 'depends_on', to_code: 'NONEXISTENT-9' }],
  });
  const r = await validateFeature(root, 'FEAT-1');
  assert.ok(r.findings.some((f) => f.kind === 'DANGLING_LINK_FEATURES_TARGET'));
});

test('CHANGELOG_MENTIONS_MISSING_FEATURE (project, error)', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeFileSync(join(root, 'CHANGELOG.md'),
    `# Changelog\n\n## 2026-05-04\n\n### NOT-A-FEATURE — header for a code that doesn't exist\n\nbody\n`);
  const r = await validateProject(root);
  assert.ok(r.findings.some((f) => f.kind === 'CHANGELOG_MENTIONS_MISSING_FEATURE' && f.feature_code === 'NOT-A-FEATURE'));
});

test('JOURNAL_INDEX_VS_FILES_DRIFT (project, error)', async () => {
  const root = newFixture();
  writeFileSync(join(root, 'docs', 'journal', 'README.md'),
    `# Journal\n\n| Date | Entry | Summary |\n|---|---|---|\n| 2026-05-04 | [Session 1](2026-05-04-session-1-missing.md) | x |\n`);
  // file referenced in index does not exist
  writeRoadmap(root, []);
  const r = await validateProject(root);
  assert.ok(r.findings.some((f) => f.kind === 'JOURNAL_INDEX_VS_FILES_DRIFT'));
});

test('ORPHAN_FOLDER (project, warning)', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeVisionState(root, []);
  writeFeatureFolder(root, 'ORPHAN-1', { 'design.md': 'x' });
  const r = await validateProject(root);
  const f = r.findings.find((x) => x.kind === 'ORPHAN_FOLDER' && x.feature_code === 'ORPHAN-1');
  assert.ok(f);
  assert.equal(f.severity, 'warning');
});

test('ORPHAN_FOLDER downgrades to info for externalPrefixes', async () => {
  const root = newFixture();
  writeRoadmap(root, []);
  writeFeatureFolder(root, 'STRAT-99', { 'design.md': 'x' });
  const r = await validateProject(root, { externalPrefixes: ['STRAT-'] });
  const f = r.findings.find((x) => x.kind === 'ORPHAN_FOLDER' && x.feature_code === 'STRAT-99');
  assert.ok(f);
  assert.equal(f.severity, 'info');
});

// Killed-mode tests

test('killed mode: skips most checks, runs only terminal-invariant ones', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'KILL-1', status: 'KILLED' }]);
  writeFeatureFolder(root, 'KILL-1', {
    'killed.md': '**KILLED (2026-04-01):** superseded by NEWER-1',
    // Deliberately no design.md, no report.md — these would normally trigger findings
  }, { code: 'KILL-1', status: 'KILLED' });
  const r = await validateFeature(root, 'KILL-1');
  // Should NOT have MISSING_DESIGN_ARTIFACT etc.
  assert.ok(!r.findings.some((f) => f.kind === 'MISSING_DESIGN_ARTIFACT'));
  // SHOULD have KILLED_SUCCESSOR_NOT_LINKED (mentions NEWER-1, no supersedes link)
  assert.ok(r.findings.some((f) => f.kind === 'KILLED_SUCCESSOR_NOT_LINKED'));
});

test('KILLED_STATUS_NOT_TERMINAL (error)', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'KILL-1', status: 'IN_PROGRESS' }]); // not terminal
  writeFeatureFolder(root, 'KILL-1', { 'killed.md': '**KILLED:** x' });
  const r = await validateFeature(root, 'KILL-1');
  assert.ok(r.findings.some((f) => f.kind === 'KILLED_STATUS_NOT_TERMINAL'));
});

// False-positive guardrails

test('false positive: PLANNED feature without folder is not error', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'PLANNED' }]);
  const r = await validateFeature(root, 'FEAT-1');
  // Has the warning but should NOT have any error-severity findings
  assert.ok(!r.findings.some((f) => f.severity === 'error'));
});

test('false positive: clean feature produces only baseline findings', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'IN_PROGRESS', description: 'd' }]);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': '# d', 'plan.md': '# p' }, {
    code: 'FEAT-1', status: 'IN_PROGRESS', description: 'd',
  });
  writeVisionState(root, [{ id: '00000000-0000-0000-0000-000000000001', type: 'feature', featureCode: 'FEAT-1', status: 'in_progress' }]);
  const r = await validateFeature(root, 'FEAT-1');
  // No error findings
  assert.deepEqual(r.findings.filter((f) => f.severity === 'error'), [],
    `unexpected errors: ${JSON.stringify(r.findings.filter((f) => f.severity === 'error'))}`);
});

test('false positive: anonymous _anon_* rows are filtered before validation', async () => {
  const root = newFixture();
  // Write a malformed row that the parser will tag _anon_*
  writeFileSync(join(root, 'ROADMAP.md'),
    `# R\n\n## Phase 1\n\n| # | Feature | Description | Status |\n|---|---|---|---|\n| 1 | (no code) | x | PLANNED |\n`);
  writeVisionState(root, []);
  const r = await validateProject(root);
  // The _anon_* code must not appear in any finding
  assert.ok(!r.findings.some((f) => f.feature_code && f.feature_code.startsWith('_anon')));
});

test('false positive: vision-state with top-level featureCode emits no legacy-key finding', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'IN_PROGRESS' }]);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' }, { code: 'FEAT-1', status: 'IN_PROGRESS' });
  writeVisionState(root, [{ id: '00000000-0000-0000-0000-000000000001', type: 'feature', featureCode: 'FEAT-1', status: 'in_progress' }]);
  const r = await validateFeature(root, 'FEAT-1');
  assert.ok(!r.findings.some((f) => f.kind === 'VISION_STATE_LEGACY_KEY'));
});

test('false positive: legacy mode skips feature.json checks', async () => {
  const root = newFixture();
  writeRoadmap(root, [{ code: 'FEAT-1', status: 'IN_PROGRESS' }]);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': 'x' }); // no feature.json
  const r = await validateFeature(root, 'FEAT-1', { featureJsonMode: false });
  assert.ok(!r.findings.some((f) => f.kind === 'FOLDER_WITHOUT_FEATURE_JSON'));
});

// ---------------------------------------------------------------------------
// COMP-ROADMAP-RT: roundtrip + hierarchy findings
// ---------------------------------------------------------------------------

describe('COMP-ROADMAP-RT validator findings', () => {
  test('HIERARCHY_DEPTH_INVALID for a feature with no phase', async () => {
    const root = newFixture();
    writeFeatureFolder(root, 'FOO-1', { 'design.md': 'x' },
      { code: 'FOO-1', description: 'x', status: 'PLANNED' }); // no phase
    writeFileSync(join(root, 'ROADMAP.md'), [
      '# X Roadmap', '',
      '| # | Feature | Description | Status |',
      '|---|---------|-------------|--------|',
      '| 1 | FOO-1 | x | PLANNED |', '',
    ].join('\n'));
    const { findings } = await validateProject(root);
    assert.ok(findings.some((f) => f.kind === 'HIERARCHY_DEPTH_INVALID' && f.feature_code === 'FOO-1'),
      JSON.stringify(findings.map((f) => f.kind)));
  });

  test('ORPHAN_PHASE for a heading with no features and no preserved block', async () => {
    const root = newFixture();
    writeFeatureFolder(root, 'FOO-1', { 'design.md': 'x' },
      { code: 'FOO-1', description: 'x', status: 'PLANNED', phase: 'Phase 1', position: 1 });
    writeFileSync(join(root, 'ROADMAP.md'), [
      '# X Roadmap', '',
      '## Phase 1 — PLANNED', '',
      '| # | Feature | Description | Status |',
      '|---|---------|-------------|--------|',
      '| 1 | FOO-1 | x | PLANNED |', '',
      '## Phase 99 — PLANNED', '',
    ].join('\n'));
    const { findings } = await validateProject(root);
    assert.ok(findings.some((f) => f.kind === 'ORPHAN_PHASE'),
      JSON.stringify(findings.map((f) => f.kind)));
  });

  test('ROADMAP_LOSSY when ROADMAP has a typed code absent from feature.json', async () => {
    const root = newFixture();
    writeFeatureFolder(root, 'FOO-1', { 'design.md': 'x' },
      { code: 'FOO-1', description: 'x', status: 'PLANNED', phase: 'Phase 1', position: 1 });
    writeFileSync(join(root, 'ROADMAP.md'), [
      '# X Roadmap', '',
      '## Phase 9 — PLANNED', '',
      '| # | Feature | Description | Status |',
      '|---|---------|-------------|--------|',
      '| 1 | GHOST-1 | not in feature.json | PLANNED |', '',
    ].join('\n'));
    const { findings } = await validateProject(root);
    assert.ok(findings.some((f) => f.kind === 'ROADMAP_LOSSY'),
      JSON.stringify(findings.map((f) => f.kind)));
  });

  test('ORPHAN_PHASE escalates to error when the dead heading carries an active status', async () => {
    const root = newFixture();
    writeFeatureFolder(root, 'FOO-1', { 'design.md': 'x' },
      { code: 'FOO-1', description: 'x', status: 'PLANNED', phase: 'Phase 1', position: 1 });
    writeFileSync(join(root, 'ROADMAP.md'), [
      '# X Roadmap', '',
      '## Phase 1 — PLANNED', '',
      '| # | Feature | Description | Status |',
      '|---|---------|-------------|--------|',
      '| 1 | FOO-1 | x | PLANNED |', '',
      '## Phase 99 — IN_PROGRESS', '',
    ].join('\n'));
    const { findings } = await validateProject(root);
    assert.ok(findings.some((f) => f.kind === 'ORPHAN_PHASE' && f.severity === 'error'),
      JSON.stringify(findings.map((f) => `${f.kind}:${f.severity}`)));
  });

  test('clean project (generated fixed-point ROADMAP) fires none of the new findings', async () => {
    const root = newFixture();
    writeFeatureFolder(root, 'FOO-1', { 'design.md': 'x' },
      { code: 'FOO-1', description: 'x', status: 'PLANNED', phase: 'Phase 1', position: 1 });
    // Generate ROADMAP.md from feature.json so it is a guaranteed fixed point.
    generateRoadmapFile(root);
    const { findings } = await validateProject(root);
    const newKinds = ['HIERARCHY_DEPTH_INVALID', 'ROUNDTRIP_NOT_FIXED_POINT', 'ROADMAP_LOSSY', 'ORPHAN_PHASE'];
    assert.ok(!findings.some((f) => newKinds.includes(f.kind)),
      JSON.stringify(findings.map((f) => f.kind)));
  });
});

// BUG-COMPOSE-CHECK-SOURCE-SCHEMA-1 round 3: after enrollment the roadmap record decides; feature.json is the earlier copy.
/** Turns root into an enrolled roadmap that holds one record. */
function enroll(root, code, status) {
  const records = '.compose/roadmaps/cut/records';
  const sha = 'a'.repeat(64);
  mkdirSync(join(root, records, code), { recursive: true });
  writeFileSync(join(root, '.compose', 'compose.json'), JSON.stringify({ workspaceId: 'desk' }));
  writeFileSync(join(root, '.compose', 'roadmap-portfolio.json'), JSON.stringify({
    version: 1,
    enrollment: { workspace: 'desk', project: 'app', digest: sha, revision: sha, catalog: sha, evidence: sha },
    products: [{ id: 'app', root: '.', projects: [{ id: 'app', records, resources: [{ kind: 'folder', path: '.' }] }] }],
  }));
  writeFileSync(join(root, records, code, 'feature.json'),
    JSON.stringify({ code, description: 'desc', status, level: 'feature', links: [] }));
}

function enrolledFixture({ record, fileStatus, vision, rows = [], killed = false }) {
  const root = newFixture();
  writeRoadmap(root, rows);
  writeFeatureFolder(root, 'FEAT-1', { 'design.md': '# d', ...(killed && { 'killed.md': 'stopped' }) },
    { code: 'FEAT-1', status: fileStatus, description: 'desc' });
  writeVisionState(root, [{ id: '00000000-0000-0000-0000-000000000001', type: 'feature', featureCode: 'FEAT-1', status: vision }]);
  if (record) enroll(root, 'FEAT-1', record);
  return root;
}

const statusFindings = async (root) => (await validateFeature(root, 'FEAT-1')).findings
  .filter((f) => /^(STATUS_MISMATCH|KILLED_STATUS)/.test(f.kind));

test('record COMPLETE and vision complete: a stale feature.json reports nothing', async () => {
  const root = enrolledFixture({ record: 'COMPLETE', fileStatus: 'IN_PROGRESS', vision: 'complete' });
  assert.deepEqual(await statusFindings(root), []);
});

test('record IN_PROGRESS and vision complete still reports, naming the record', async () => {
  const root = enrolledFixture({ record: 'IN_PROGRESS', fileStatus: 'COMPLETE', vision: 'complete' });
  const found = await statusFindings(root);
  assert.deepEqual(found.map((f) => [f.kind, f.severity, f.detail]), [['STATUS_MISMATCH_FEATUREJSON_VS_VISION_STATE', 'error',
    'roadmap record says IN_PROGRESS, vision-state says COMPLETE']]);
});

test('without a record the feature.json status is still compared', async () => {
  const root = enrolledFixture({ fileStatus: 'IN_PROGRESS', vision: 'complete' });
  assert.deepEqual((await statusFindings(root)).map((f) => f.detail), ['feature.json says IN_PROGRESS, vision-state says COMPLETE']);
});

test('the ROADMAP row is compared with the record, not the stale feature.json', async () => {
  const rows = [{ code: 'FEAT-1', status: 'COMPLETE' }];
  assert.deepEqual(await statusFindings(enrolledFixture({ record: 'COMPLETE', fileStatus: 'IN_PROGRESS', vision: 'complete', rows })), []);
});

test('validate --fix plans the board status from the record', async () => {
  const root = enrolledFixture({ record: 'BLOCKED', fileStatus: 'PLANNED', vision: 'complete' });
  const { plan } = await reconcileProject(root, { classes: ['status_fj_vision'] });
  assert.deepEqual(plan.map((p) => p.after), ['blocked']);
});

test('killed.md with a COMPLETE status is information: part of the scope was killed', async () => {
  const found = await statusFindings(enrolledFixture({ fileStatus: 'COMPLETE', vision: 'complete', killed: true }));
  assert.deepEqual([...new Set(found.map((f) => f.severity))], ['info']);
  assert.match(found[0].detail, /complete, with part of its scope killed \(killed\.md\)/);
});

test('killed.md with an IN_PROGRESS status is still an error', async () => {
  const found = await statusFindings(enrolledFixture({ fileStatus: 'KILLED', vision: 'in_progress', killed: true }));
  assert.deepEqual(found.filter((f) => f.kind === 'KILLED_STATUS_NOT_TERMINAL').map((f) => [f.severity, f.source]), [['error', 'vision-state']]);
});

/** Two sibling workspaces: `here` cites `there` through a local external link. */
function xrefFixture({ here, there, expect }) {
  const parent = mkdtempSync(join(tmpdir(), 'validator-xref-'));
  const make = (name, code, { fileStatus, record }, links = []) => {
    const root = join(parent, name);
    mkdirSync(join(root, '.compose', 'data'), { recursive: true });
    writeRoadmap(root, []);
    writeVisionState(root, []);
    writeFeatureFolder(root, code, { 'design.md': '# d' }, { code, status: fileStatus, description: 'desc', links });
    if (record) enroll(root, code, record);
    return root;
  };
  make('there', 'FEAT-2', there);
  return make('here', 'FEAT-1', here, [{ kind: 'external', provider: 'local', repo: 'there', to_code: 'FEAT-2', ...(expect && { expect }) }]);
}

const xrefFindings = async (root) => (await validateProject(root, { external: true })).findings
  .filter((f) => f.kind.startsWith('XREF_'));

test('a local link reads the record of its target, not the stale feature.json', async () => {
  const root = xrefFixture({ here: { fileStatus: 'IN_PROGRESS' }, there: { fileStatus: 'IN_PROGRESS', record: 'COMPLETE' }, expect: 'COMPLETE' });
  assert.deepEqual(await xrefFindings(root), []);
});

test('a local link judges the citing item by its record', async () => {
  const root = xrefFixture({ here: { fileStatus: 'IN_PROGRESS', record: 'COMPLETE' }, there: { fileStatus: 'IN_PROGRESS' } });
  const found = await xrefFindings(root);
  assert.deepEqual(found.map((f) => f.kind), ['XREF_DRIFT']);
  assert.match(found[0].detail, /citing row is COMPLETE but FEAT-2 is still IN_PROGRESS/);
});
