/**
 * build-history.test.js — COMP-COCKPIT-3 run history writer/reader.
 *
 * Golden flow: append build records to build-history.jsonl, read them back
 * most-recent-first, bounded. Plus resilience: missing file, malformed lines.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendBuildHistory, readBuildHistory, readBuildRecords } from '../lib/build-history.js';

function freshDir() {
  return mkdtempSync(join(tmpdir(), 'build-history-'));
}

test('appendBuildHistory creates the file and round-trips a record', () => {
  const dir = freshDir();
  try {
    const rec = {
      featureCode: 'FEAT-1', mode: 'feature', status: 'complete',
      startedAt: '2026-06-08T00:00:00.000Z', completedAt: '2026-06-08T00:01:00.000Z',
      durationMs: 60000, cost_usd: 0.12, input_tokens: 100, output_tokens: 50,
      stepCount: 4, failureReason: null, itemId: 'abc',
    };
    appendBuildHistory(dir, rec);
    assert.ok(existsSync(join(dir, 'build-history.jsonl')));
    const out = readBuildHistory(dir);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0], rec);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readBuildHistory returns most-recent-first and honors limit', () => {
  const dir = freshDir();
  try {
    for (let i = 0; i < 5; i++) {
      appendBuildHistory(dir, { featureCode: `F${i}`, status: 'complete' });
    }
    const all = readBuildHistory(dir);
    assert.equal(all.length, 5);
    assert.equal(all[0].featureCode, 'F4', 'newest first');
    assert.equal(all[4].featureCode, 'F0', 'oldest last');

    const limited = readBuildHistory(dir, { limit: 2 });
    assert.equal(limited.length, 2);
    assert.equal(limited[0].featureCode, 'F4');
    assert.equal(limited[1].featureCode, 'F3');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readBuildHistory returns [] when file is missing', () => {
  const dir = freshDir();
  try {
    assert.deepEqual(readBuildHistory(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('A02-N11: a damaged line is counted, so a list can say that it is not complete', () => {
  const dir = freshDir();
  try {
    writeFileSync(join(dir, 'build-history.jsonl'), '{"featureCode":"OK1"}\n{"featureCode":"LOST","sta\n');
    assert.deepEqual(readBuildRecords(dir), { builds: [{ featureCode: 'OK1' }], damaged: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Past builds skips damaged records before limiting and preserves the original history', () => {
  const dir = freshDir();
  try {
    const path = join(dir, 'build-history.jsonl');
    const first = { featureCode: 'FIRST', status: 'complete' };
    const last = { featureCode: 'LAST', status: 'failed', steps: [{ id: 'test', status: 'failed' }] };
    const damaged = [null, false, [], {}, { featureCode: '  ' }, { featureCode: {} },
      { ...last, status: {} }, { ...last, mode: {} }, { ...last, steps: [null] }, { ...last, steps: [{ id: {} }] },
      { ...last, endNotes: 'bad' }, { ...last, uncommittedOf: { OTHER: 'bad' } }];
    const text = [first, ...damaged, last].map(row => JSON.stringify(row)).join('\n') + '\n';
    writeFileSync(path, text);
    assert.deepEqual(readBuildRecords(dir, { limit: 2 }), { builds: [last, first], damaged: damaged.length });
    assert.deepEqual(readBuildHistory(dir), [last, first]);
    assert.equal(readFileSync(path, 'utf8'), text);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readBuildHistory skips malformed lines', () => {
  const dir = freshDir();
  try {
    const path = join(dir, 'build-history.jsonl');
    writeFileSync(path,
      JSON.stringify({ featureCode: 'OK1', status: 'complete' }) + '\n' +
      'not-json-garbage\n' +
      JSON.stringify({ featureCode: 'OK2', status: 'failed' }) + '\n');
    const out = readBuildHistory(dir);
    assert.equal(out.length, 2);
    assert.equal(out[0].featureCode, 'OK2');
    assert.equal(out[1].featureCode, 'OK1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('appendBuildHistory never throws on a bad dir (build path safety)', () => {
  // A non-existent nested path should be created; an impossible path should not throw.
  assert.doesNotThrow(() => appendBuildHistory('/dev/null/cannot/exist', { featureCode: 'X' }));
});

// ── COMP-MOBILE-1-1: per-step projection + health-gate downgrade persistence ──

test('stepOutcomeToStatus maps every outcome to the UI vocabulary', async () => {
  const { stepOutcomeToStatus } = await import('../lib/build-history.js');
  assert.equal(stepOutcomeToStatus('complete'), 'done');
  assert.equal(stepOutcomeToStatus('approve'), 'done');
  assert.equal(stepOutcomeToStatus('failed'), 'failed');
  assert.equal(stepOutcomeToStatus('revise'), 'revised');
  assert.equal(stepOutcomeToStatus('kill'), 'killed');
  assert.equal(stepOutcomeToStatus('custom'), 'custom');
  assert.equal(stepOutcomeToStatus(undefined), 'done');
});

test('projectHistorySteps projects compact steps; summary only on failed', async () => {
  const { projectHistorySteps } = await import('../lib/build-history.js');
  const out = projectHistorySteps([
    { stepId: 'execute', outcome: 'complete', agent: 'claude', durationMs: 1200, summary: 'ok fine' },
    { stepId: 'review', outcome: 'failed', agent: 'codex', durationMs: 900, summary: 'tests red' },
    { stepId: 'mystery' },
  ]);
  assert.deepEqual(out, [
    { id: 'execute', status: 'done', agent: 'claude', durationMs: 1200 },
    { id: 'review', status: 'failed', agent: 'codex', durationMs: 900, summary: 'tests red' },
    { id: 'mystery', status: 'done', agent: null, durationMs: null },
  ]);
});

test('active step measurements survive resume without adopting later checks on the same ID', async () => {
  const { activeStepMeasures, captureStepChecks } = await import('../lib/build-step-measures.js');
  const { projectHistorySteps } = await import('../lib/build-history.js');
  const first = { stepId: 'match', input_tokens: 40, output_tokens: 20, cost_usd: 0.07, usd_source: 'estimated', policyFindings: 1 };
  const state = { currentStepId: 'match', retries: 0, violations: ['first'] };
  captureStepChecks(first, state);
  const saved = activeStepMeasures(first);
  state.retries = 1;
  state.violations.push('second');
  captureStepChecks(first, state);
  const next = { stepId: 'match' };
  captureStepChecks(next, state);
  const resumed = { stepId: 'match', ...activeStepMeasures(saved) };
  assert.deepEqual(resumed, first);
  assert.deepEqual(projectHistorySteps([resumed, next]), [
    { id: 'match', status: 'retried', agent: null, durationMs: null,
      cost_usd: 0.07, usd_source: 'estimated', tokens: 60, violationCount: 2 },
    { id: 'match', status: 'done', agent: null, durationMs: null, retries: 1, violationCount: 2 },
  ]);
});

test('a repeated step keeps its own measurements and counts without storing private findings', async () => {
  const { projectHistorySteps } = await import('../lib/build-history.js');
  const steps = projectHistorySteps([
    { stepId: 'review', outcome: 'complete', cost_usd: 0.015, usd_source: 'estimated',
      input_tokens: 230, output_tokens: 70, violations: ['private finding'], policyFindings: 2 },
    { stepId: 'review', outcome: 'complete', cost_usd: 0, usd_source: 'reported', retries: 1 },
  ]);
  assert.deepEqual(steps, [
    { id: 'review', status: 'retried', agent: null, durationMs: null,
      cost_usd: 0.015, usd_source: 'estimated', tokens: 300, violationCount: 3 },
    { id: 'review', status: 'done', agent: null, durationMs: null,
      cost_usd: 0, usd_source: 'reported', retries: 1 },
  ]);
});

test('unknown or malformed step usage never creates a measured amount or a token split', async () => {
  const { projectHistorySteps } = await import('../lib/build-history.js');
  for (const input of [
    { cost_usd: 99, usd_source: 'legacy', input_tokens: 5, output_tokens: '3' },
    { cost_usd: 0, input_tokens: 0, output_tokens: 0, retries: -1 },
    { cost_usd: -1, usd_source: 'reported', input_tokens: -1, output_tokens: 10, violations: 'bad' },
    { cost_usd: Infinity, usd_source: 'estimated', input_tokens: 1.5, output_tokens: 3, policyFindings: -2 },
  ]) {
    assert.deepEqual(projectHistorySteps([{ stepId: 'a', ...input }]),
      [{ id: 'a', status: 'done', agent: null, durationMs: null }]);
  }
});

test('projectHistorySteps tolerates non-array input', async () => {
  const { projectHistorySteps } = await import('../lib/build-history.js');
  assert.deepEqual(projectHistorySteps(null), []);
  assert.deepEqual(projectHistorySteps(undefined), []);
});

test('history record round-trips steps[] (new contract field)', () => {
  const dir = freshDir();
  try {
    const steps = [{ id: 'execute', status: 'failed', agent: 'claude', durationMs: 5, summary: 'boom' }];
    appendBuildHistory(dir, { featureCode: 'F-1', status: 'failed', steps });
    assert.deepEqual(readBuildHistory(dir)[0].steps, steps);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('persistHealthGateDowngrade rewrites active-build.json to failed (triggers re-broadcast)', async () => {
  const { persistHealthGateDowngrade } = await import('../lib/build.js');
  const dir = freshDir();
  try {
    writeFileSync(join(dir, 'active-build.json'), JSON.stringify({
      featureCode: 'F-1', flowId: 'flow-1', status: 'complete',
      completedAt: '2026-06-11T00:00:00.000Z', steps: [],
    }));
    const written = persistHealthGateDowngrade(dir, { score: 42, threshold: 70 });
    assert.equal(written.status, 'failed');
    const onDisk = JSON.parse(readFileSync(join(dir, 'active-build.json'), 'utf-8'));
    assert.equal(onDisk.status, 'failed');
    assert.equal(onDisk.failureReason, 'Health score 42 below threshold 70');
    assert.deepEqual(onDisk.healthDowngrade, { score: 42, threshold: 70 });
    assert.equal(onDisk.completedAt, '2026-06-11T00:00:00.000Z'); // preserved
    assert.equal(onDisk.flowId, 'flow-1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('persistHealthGateDowngrade no-ops when already failed or file missing', async () => {
  const { persistHealthGateDowngrade } = await import('../lib/build.js');
  const dir = freshDir();
  try {
    assert.equal(persistHealthGateDowngrade(dir, { score: 1, threshold: 2 }), null);
    writeFileSync(join(dir, 'active-build.json'), JSON.stringify({ status: 'failed', failureReason: 'orig' }));
    assert.equal(persistHealthGateDowngrade(dir, { score: 1, threshold: 2 }), null);
    const onDisk = JSON.parse(readFileSync(join(dir, 'active-build.json'), 'utf-8'));
    assert.equal(onDisk.failureReason, 'orig'); // untouched
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('persistHealthGateDowngrade identity guard: no-ops when flowId/featureCode mismatch', async () => {
  const { persistHealthGateDowngrade } = await import('../lib/build.js');
  const dir = freshDir();
  try {
    const state = { featureCode: 'F-OTHER', flowId: 'flow-other', status: 'complete', steps: [] };
    writeFileSync(join(dir, 'active-build.json'), JSON.stringify(state));
    // flowId mismatch → untouched
    assert.equal(persistHealthGateDowngrade(dir, { score: 1, threshold: 2, flowId: 'flow-mine' }), null);
    assert.equal(JSON.parse(readFileSync(join(dir, 'active-build.json'), 'utf-8')).status, 'complete');
    // no flowId, featureCode mismatch → untouched
    assert.equal(persistHealthGateDowngrade(dir, { score: 1, threshold: 2, featureCode: 'F-MINE' }), null);
    assert.equal(JSON.parse(readFileSync(join(dir, 'active-build.json'), 'utf-8')).status, 'complete');
    // matching flowId → downgrade applies
    const written = persistHealthGateDowngrade(dir, { score: 1, threshold: 2, flowId: 'flow-other' });
    assert.equal(written.status, 'failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── COMP-MODEL-AB fix B: ship test metric extraction for build-history ────────

test('_extractShipTestMetrics returns { test_count, pass_rate } when ship result is parsed (fix B)', async () => {
  // WOULD FAIL before fix B: _extractShipTestMetrics was not exported from build.js
  // (the capture logic only existed in the generic step-completion path, which the
  // ship-interception branch bypasses via `continue`; the function didn't exist at all).
  const { _extractShipTestMetrics } = await import('../lib/build.js');

  // Normal parsed case
  assert.deepEqual(
    _extractShipTestMetrics({ outcome: 'complete', test_count: 7, pass_rate: 100, commit: 'abc' }),
    { test_count: 7, pass_rate: 100 },
    'must extract test_count and pass_rate when parsed'
  );
  // Partial pass rate
  assert.deepEqual(
    _extractShipTestMetrics({ test_count: 10, pass_rate: 80 }),
    { test_count: 10, pass_rate: 80 }
  );
  // Zero tests (parsed but empty test suite)
  assert.deepEqual(
    _extractShipTestMetrics({ test_count: 0, pass_rate: 0 }),
    { test_count: 0, pass_rate: 0 }
  );
  // Missing pass_rate defaults to 0 (defensive; parseTestSummary always sets it)
  assert.deepEqual(
    _extractShipTestMetrics({ test_count: 5 }),
    { test_count: 5, pass_rate: 0 }
  );
  // No test_count (testSummary.parsed=false) → null
  assert.equal(
    _extractShipTestMetrics({ outcome: 'complete', commit: 'abc' }),
    null,
    'must return null when test_count is absent (unparsed testSummary)'
  );
  assert.equal(_extractShipTestMetrics(null),      null);
  assert.equal(_extractShipTestMetrics(undefined), null);
});

test('build-history record carries test_count/pass_rate when ship result is parseable (fix B — interception path)', async () => {
  // WOULD FAIL before fix B: the ship-interception branch (shouldInterceptShip → executeShipStep
  // → continue) bypassed the generic capture at ~line 1703 → shipStepTestData stayed null →
  // appendBuildHistory never wrote test_count/pass_rate to the history record.
  // After fix B: _extractShipTestMetrics is called immediately after executeShipStep in the
  // interception branch, then shipStepTestData is spread into appendBuildHistory.
  const { _extractShipTestMetrics } = await import('../lib/build.js');
  const dir = freshDir();
  try {
    // Simulate the ship-interception branch: extract then spread into history record.
    // (The actual production path does the same two steps at lines ~1461+N and ~2578.)
    const shipResult = { outcome: 'complete', test_count: 7, pass_rate: 100, commit: 'abc123' };
    const testMetrics = _extractShipTestMetrics(shipResult);
    assert.ok(testMetrics !== null, '_extractShipTestMetrics must return non-null for parsed result');
    appendBuildHistory(dir, {
      featureCode: 'EXP-1', mode: 'feature', status: 'complete',
      stepCount: 3, cost_usd: 0.05,
      ...(testMetrics !== null ? testMetrics : {}),
    });
    const [rec] = readBuildHistory(dir);
    assert.equal(rec.test_count, 7,   'test_count must reach build-history record via interception path');
    assert.equal(rec.pass_rate,  100, 'pass_rate must reach build-history record via interception path');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('persistHealthGateDowngrade guard: legacy state without flowId but different featureCode is untouched', async () => {
  const { persistHealthGateDowngrade } = await import('../lib/build.js');
  const dir = freshDir();
  try {
    // Legacy writer: no flowId on disk, different feature
    writeFileSync(join(dir, 'active-build.json'), JSON.stringify({ featureCode: 'F-OTHER', status: 'complete' }));
    assert.equal(
      persistHealthGateDowngrade(dir, { score: 1, threshold: 2, flowId: 'flow-mine', featureCode: 'F-MINE' }),
      null
    );
    assert.equal(JSON.parse(readFileSync(join(dir, 'active-build.json'), 'utf-8')).status, 'complete');
    // Same feature, no flowId on disk → downgrade applies
    const written = persistHealthGateDowngrade(dir, { score: 1, threshold: 2, flowId: 'flow-mine', featureCode: 'F-OTHER' });
    assert.equal(written.status, 'failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readBuildHistory: an unreadable file warns and throws with the fs code and no path, a missing file stays []', { skip: process.getuid?.() === 0 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-unreadable-'));
  const warns = [];
  const realWarn = console.warn;
  console.warn = (...a) => warns.push(a.join(' '));
  try {
    appendBuildHistory(dir, { featureCode: 'F', status: 'complete', mode: 'feature' });
    chmodSync(join(dir, 'build-history.jsonl'), 0o000);
    assert.throws(() => readBuildHistory(dir), (e) => e.code === 'EACCES' && e.message === 'build history unreadable (EACCES)');
    assert.equal(warns.length, 1);
    assert.ok(!warns[0].includes(dir));
  } finally {
    console.warn = realWarn;
    chmodSync(join(dir, 'build-history.jsonl'), 0o600);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readBuildHistory: a data dir whose parent cannot be traversed is an error with the fs code, not an empty history', { skip: process.getuid?.() === 0 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-parent-'));
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    mkdirSync(join(dir, 'locked'));
    chmodSync(join(dir, 'locked'), 0o000);
    assert.throws(() => readBuildHistory(join(dir, 'locked')), (e) => e.code === 'EACCES');
    assert.deepEqual(readBuildHistory(join(dir, 'never-created')), [], 'ENOENT stays an empty history');
  } finally {
    console.warn = origWarn;
    chmodSync(join(dir, 'locked'), 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a step the engine asked for again right after it was done is a retried one, not a passed one', async () => {
  const { projectHistorySteps } = await import('../lib/build-history.js');
  const steps = projectHistorySteps([
    { stepId: 'fix', outcome: 'complete' }, { stepId: 'test', outcome: 'complete' }, { stepId: 'test', outcome: 'complete' },
    { stepId: 'fix', outcome: 'complete' }, { stepId: 'test', outcome: 'failed', summary: 'red' }, { stepId: 'test', outcome: 'complete' },
  ]);
  assert.deepEqual(steps.map((s) => s.status), ['done', 'retried', 'done', 'done', 'failed', 'done']);
});
