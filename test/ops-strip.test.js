import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deriveEntries, filterRecentErrors } from '../src/components/cockpit/opsStripLogic.js';

describe('OpsStrip: deriveEntries', () => {
  it('returns empty array when no data', () => {
    const entries = deriveEntries({ activeBuild: null, gates: [], recentErrors: [] });
    assert.deepStrictEqual(entries, []);
  });

  it('creates build entry from activeBuild', () => {
    const entries = deriveEntries({
      activeBuild: {
        featureCode: 'FEAT-1',
        currentStep: 'execute',
        stepNum: 3,
        totalSteps: 10,
      },
      gates: [],
      recentErrors: [],
    });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].type, 'build');
    assert.ok(entries[0].label.includes('FEAT-1'));
    assert.ok(entries[0].label.includes('execute'));
    assert.ok(entries[0].label.includes('3/10'));
    assert.equal(entries[0].featureCode, 'FEAT-1');
  });

  it('C9-G07-3: a build whose step has no known number says no number', () => {
    const [entry] = deriveEntries({ activeBuild: { featureCode: 'FEAT-1', status: 'running', totalSteps: 6 }, gates: [], recentErrors: [] });
    assert.equal(entry.label, 'FEAT-1 \u00B7 building');
  });

  it('marks completed build as done type', () => {
    const entries = deriveEntries({
      activeBuild: { featureCode: 'FEAT-1', currentStep: 'ship', status: 'complete' },
      gates: [],
      recentErrors: [],
    });
    assert.equal(entries[0].type, 'done');
  });

  // COMP-TEST-STATE-LEAK-1: BUG-27's build was cancelled 2026-09-19 (active-build.json status 'aborted') and the rail still
  // read "BUG-27 · building · $11.45" on 2026-10-31. A build that ended without finishing is not on the rail.
  it('a build that ended without finishing gets no rail entry; running and finished builds keep theirs', () => {
    const ROWS = [
      ['aborted', 0, null], ['failed', 0, null], ['killed', 0, null], ['interrupted', 0, null],
      [undefined, 1, 'build'], ['running', 1, 'build'], ['complete', 1, 'done'],
    ];
    for (const [status, count, type] of ROWS) {
      const entries = deriveEntries({ activeBuild: { featureCode: 'BUG-27', status, cumulative_cost_usd: 11.45 }, gates: [], recentErrors: [] });
      assert.equal(entries.length, count, `status ${status}`);
      if (type) assert.equal(entries[0].type, type, `status ${status}`);
    }
  });

  it('a build whose end is not seen yet reads "stopping", not "building" (G8)', () => {
    const label = (currentStep) => deriveEntries({ activeBuild: { featureCode: 'F-1', status: 'stopping', currentStep }, gates: [], recentErrors: [] })[0].label;
    assert.deepEqual([label(undefined), label('ship')], ['F-1 \u00B7 stopping', 'F-1 \u00B7 stopping']);
  });

  it('a finished build says "finished", one at an approval says so, neither reads "building" (A07-X2, A12 E-3)', () => {
    const label = (status) => deriveEntries({ activeBuild: { featureCode: 'BUG-SUM-1', status, currentStepId: 'ship', cumulative_cost_usd: 0.08 }, gates: [], recentErrors: [] })[0].label;
    assert.equal(label('complete'), 'BUG-SUM-1 \u00B7 finished \u00B7 $0.08');
    assert.equal(label('completed'), 'BUG-SUM-1 \u00B7 finished \u00B7 $0.08');
    assert.equal(label('waiting_gate'), 'BUG-SUM-1 \u00B7 waiting for approval \u00B7 $0.08');
    assert.equal(label('running'), 'BUG-SUM-1 \u00B7 building \u00B7 $0.08');
  });

  it('a sum with a call that had no price reads "at least"', () => {
    const label = (usd_unknown_count) => deriveEntries({ activeBuild: { featureCode: 'F-1', status: 'running', cumulative_cost_usd: 4.3, usd_unknown_count }, gates: [], recentErrors: [] })[0].label;
    assert.match(label(1), /at least \$4\.30/);
    assert.doesNotMatch(label(0), /at least/);
  });

  it('states missing prices for unpriced runs and for partly priced zero sums', () => {
    const label = (usd_source) => deriveEntries({ activeBuild: { featureCode: 'F-1', status: 'running',
      cumulative_cost_usd: 0, usd_unknown_count: 2, usd_source }, gates: [], recentErrors: [] })[0].label;
    assert.match(label(null), /Cost unknown/);
    assert.doesNotMatch(label(null), /\$0.00/);
    assert.match(label('reported'), /at least \$0\.00/);
  });

  it('creates gate entries for pending gates', () => {
    const entries = deriveEntries({
      activeBuild: null,
      gates: [
        { id: 'g1', status: 'pending', featureCode: 'FEAT-2', toPhase: 'blueprint' },
        { id: 'g2', status: 'resolved', featureCode: 'FEAT-3', toPhase: 'execute' },
      ],
      recentErrors: [],
    });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].type, 'gate');
    assert.equal(entries[0].gateId, 'g1');
    assert.ok(entries[0].label.includes('FEAT-2'));
    assert.ok(entries[0].label.includes('blueprint'));
  });

  it('creates error entries from recentErrors', () => {
    const entries = deriveEntries({
      activeBuild: null,
      gates: [],
      recentErrors: [
        { message: 'Build failed: syntax error', featureCode: 'FEAT-4', timestamp: new Date().toISOString() },
      ],
    });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].type, 'error');
    assert.ok(entries[0].label.includes('FEAT-4'));
    assert.ok(entries[0].label.includes('Build failed'));
  });

  it('truncates error messages to 60 chars', () => {
    const longMsg = 'A'.repeat(100);
    const entries = deriveEntries({
      activeBuild: null,
      gates: [],
      recentErrors: [{ message: longMsg, featureCode: 'X', timestamp: new Date().toISOString() }],
    });
    // The summary part should be truncated
    const summary = entries[0].label.split('\u00B7')[1].trim();
    assert.ok(summary.length <= 60);
  });

  it('generates unique build keys per flowId to avoid dismissal collision', () => {
    const build1 = deriveEntries({
      activeBuild: { featureCode: 'FEAT-1', currentStep: 'execute', flowId: 'flow-aaa' },
      gates: [], recentErrors: [],
    });
    const build2 = deriveEntries({
      activeBuild: { featureCode: 'FEAT-1', currentStep: 'execute', flowId: 'flow-bbb' },
      gates: [], recentErrors: [],
    });
    assert.notEqual(build1[0].key, build2[0].key);
  });

  it('combines all entry types', () => {
    const entries = deriveEntries({
      activeBuild: { featureCode: 'F1', currentStep: 'execute' },
      gates: [{ id: 'g1', status: 'pending', featureCode: 'F2', toPhase: 'plan' }],
      recentErrors: [{ message: 'err', featureCode: 'F3', timestamp: new Date().toISOString() }],
    });
    assert.equal(entries.length, 3);
    assert.equal(entries[0].type, 'build');
    assert.equal(entries[1].type, 'gate');
    assert.equal(entries[2].type, 'error');
  });
});

describe('OpsStrip: filterRecentErrors', () => {
  it('filters out errors older than 60s', () => {
    const now = Date.now();
    const errors = [
      { message: 'old', timestamp: new Date(now - 120_000).toISOString() },
      { message: 'recent', timestamp: new Date(now - 30_000).toISOString() },
    ];
    const result = filterRecentErrors(errors, now);
    assert.equal(result.length, 1);
    assert.equal(result[0].message, 'recent');
  });

  it('caps at 5 errors', () => {
    const now = Date.now();
    const errors = Array.from({ length: 10 }, (_, i) => ({
      message: `error-${i}`,
      timestamp: new Date(now - 10_000 + i * 100).toISOString(),
    }));
    const result = filterRecentErrors(errors, now);
    assert.equal(result.length, 5);
    // Should be the last 5
    assert.equal(result[0].message, 'error-5');
  });

  it('returns empty for no errors', () => {
    assert.deepStrictEqual(filterRecentErrors([]), []);
  });

  it('returns empty when all errors are stale', () => {
    const now = Date.now();
    const errors = [
      { message: 'old1', timestamp: new Date(now - 120_000).toISOString() },
      { message: 'old2', timestamp: new Date(now - 90_000).toISOString() },
    ];
    assert.deepStrictEqual(filterRecentErrors(errors, now), []);
  });
});

describe('OpsStrip: visibility rules', () => {
  it('deriveEntries returns empty when no active data (strip will hide)', () => {
    const entries = deriveEntries({ activeBuild: null, gates: [], recentErrors: [] });
    assert.equal(entries.length, 0);
  });

  // activeView === 'docs' hiding is handled in the component (returns null)
  // We test the pure logic here: when there are no entries, strip should not render
});
