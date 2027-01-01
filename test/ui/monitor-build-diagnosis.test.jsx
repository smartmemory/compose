import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AttemptSteps } from '../../src/components/build/AttemptSteps.jsx';
import { eligibleAttempt, retryTarget, selectedAttempt } from '../../src/components/build/retryAttempt.js';
import { readablePreview } from '../../src/overview/RetryReading.jsx';

afterEach(cleanup);

const failed = { featureCode: 'DATA-1', flowId: 'abc', status: 'failed', mode: 'feature', completedAt: '2026-03-04T00:00:00Z' };
const ready = {
  state: 'ready', digest: 'a'.repeat(64), goesOn: true, why: 'Previous results were kept.',
  kept: [{ label: 'Check dates' }], runAgain: [{ label: 'Export' }], conditional: [], notRun: [],
  invalidated: null, notes: ['One note'], joins: [{ label: 'Ship', has: [], needs: ['Export'], without: [] }],
  reopens: [{ label: 'Decision', steps: ['Check dates'] }],
};

it('only the latest unique attempt in the original reading can be inspected for a retry', () => {
  expect(eligibleAttempt([failed], 0)).toBe(true);
  expect(eligibleAttempt([{ ...failed, mode: 'bug', status: 'aborted', flowId: null }], 0)).toBe(true);
  expect(eligibleAttempt([{ ...failed, featureCode: 'OTHER' }, failed], 1)).toBe(true);
  expect(eligibleAttempt([{ ...failed, flowId: 'new' }, failed], 0)).toBe(true);
  expect(eligibleAttempt([{ ...failed, status: 'complete', flowId: 'new' }, failed], 1)).toBe(false);
  expect(eligibleAttempt([failed, { ...failed }], 0)).toBe(false);
  expect(eligibleAttempt([failed], 0, 1)).toBe(false);
  for (const bad of [{ mode: 'all' }, { featureCode: ' ' }, { completedAt: null }, { flowId: '' }, { status: 'killed' }]) {
    expect(eligibleAttempt([{ ...failed, ...bad }], 0)).toBe(false);
  }
});

it('carries only the attempt identity to Builds and refuses a different project, mode or run', () => {
  const target = retryTarget('local', { ...failed, task: 'private text', cost_usd: 3, digest: 'prior' });
  expect(Object.keys(target).sort()).toEqual(['completedAt', 'featureCode', 'flowId', 'kind', 'mode', 'workspaceId']);
  const data = { builds: [failed] };
  expect(selectedAttempt('local', target, data)).toBe(failed);
  for (const change of [{ workspaceId: 'elsewhere' }, { mode: 'bug' }, { flowId: null }, { completedAt: null },
    { featureCode: 'OTHER' }, { kind: 'feature' }]) expect(selectedAttempt('local', { ...target, ...change }, data)).toBeNull();
  for (const read of [null, { builds: [] }, { builds: [failed, failed] }, { ...data, damaged: 1 }]) {
    expect(selectedAttempt('local', target, read)).toBeNull();
  }
});

it('a partial answer cannot be read as a ready retry or a list of zero steps', () => {
  expect(readablePreview(ready)).toBe(true);
  expect(readablePreview({ state: 'blocked', why: 'New work exists' })).toBe(true);
  expect(readablePreview({ state: 'unavailable', why: 'Unavailable' })).toBe(true);
  for (const malformed of [null, {}, { state: 'blocked' }, { ...ready, digest: null }, { ...ready, invalidated: {} },
    { ...ready, joins: [{ label: 'a', has: [] }] }, { ...ready, reopens: [null] }, { ...ready, notes: [{}] },
    { ...ready, runAgain: [{ label: 'run', note: {} }] }, { ...ready, kept: [null] }]) {
    expect(readablePreview(malformed)).toBe(false);
  }
});

it('compares positive measured costs only, with numbers for readers who cannot see the bars', () => {
  const { container } = render(<AttemptSteps steps={[
    { id: 'Read', status: 'done', cost_usd: 0, usd_source: 'reported', tokens: 100, agent: 'Codex' },
    { id: 'Convert', status: 'retried', cost_usd: 0.02, usd_source: 'estimated', tokens: 2500, violationCount: 2 },
    { id: 'Convert', status: 'done', cost_usd: 0.08, usd_source: 'reported', retries: 1, durationMs: 2000 },
    { id: 'Save', status: 'failed', cost_usd: 77, tokens: -1, retries: '3' },
  ]} />);
  const rows = screen.getAllByRole('listitem').map(row => row.textContent);
  expect(rows[0]).toContain('$0.00 reported');
  expect(rows[0]).toContain('100 tokens');
  expect(rows[1]).toContain('$0.0200 estimated');
  expect(rows[1]).toContain('2,500 tokens');
  expect(rows[1]).toContain('2 violations');
  expect(rows[2]).toContain('1 retry');
  expect(rows[2]).toContain('2s');
  expect(rows[3]).toContain('Cost unknown');
  expect(rows[3]).not.toMatch(/77|tokens|retr/);
  expect([...container.querySelectorAll('.attempt-price-bar')].map(bar => bar.style.width)).toEqual(['25%', '100%']);
});

it('an older attempt with no prices explains that once, with no false zeros or copied failure', () => {
  const steps = [{ id: 'Step A', status: 'failed', summary: 'Missing file', cost_usd: 0 }, { id: 'Step B', status: 'done' }];
  const { container, rerender } = render(<AttemptSteps steps={steps} />);
  expect(screen.getAllByText('Step costs unavailable.')).toHaveLength(1);
  expect(container.textContent).not.toMatch(/\$|Missing file|tokens/);
  rerender(<AttemptSteps steps={steps} summaries />);
  expect(screen.getByText('Missing file')).toBeTruthy();
});
