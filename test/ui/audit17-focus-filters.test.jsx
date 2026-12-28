/**
 * COMP-AUDIT-17 slice 2: what the focus chip filters. Props only; no fetch.
 * The filter applies to PastBuildsView; the StatusBand names where its feature came from.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import PastBuildsView from '../../src/components/vision/PastBuildsView.jsx';
import StatusBand from '../../src/components/vision/StatusBand.jsx';

vi.mock('mermaid', () => ({
  default: { initialize: vi.fn(), render: vi.fn().mockResolvedValue({ svg: '<svg></svg>' }) },
}));

const items = [
  { id: 'iA', title: 'Feature A', featureCode: 'FEAT-A' },
  { id: 'iB', title: 'Feature B', featureCode: 'FEAT-B' },
];
describe('PastBuildsView search box follows the focus', () => {
  const builds = [
    { featureCode: 'FEAT-A', status: 'complete', completedAt: '2026-06-08T00:00:00.000Z', durationMs: 1000, cost_usd: 0, stepCount: 1 },
    { featureCode: 'FEAT-B', status: 'complete', completedAt: '2026-06-08T01:00:00.000Z', durationMs: 1000, cost_usd: 0, stepCount: 1 },
  ];
  it('pre-fills with the focused code and follows it; empty shows all', () => {
    const { rerender } = render(<PastBuildsView builds={builds} items={items} featureFilter={null} />);
    expect(screen.queryByText('FEAT-A')).toBeTruthy();
    expect(screen.queryByText('FEAT-B')).toBeTruthy();
    rerender(<PastBuildsView builds={builds} items={items} featureFilter="FEAT-A" />);
    expect(screen.queryByText('FEAT-A')).toBeTruthy();
    expect(screen.queryByText('FEAT-B')).toBeNull();
    rerender(<PastBuildsView builds={builds} items={items} featureFilter={null} />);
    expect(screen.queryByText('FEAT-B')).toBeTruthy();
  });
});

describe('StatusBand names its source', () => {
  it('rows', () => {
    const rows = [
      { source: 'focus', text: 'Focused:' },
      { source: 'session', text: 'Agent session:' },
    ];
    for (const r of rows) {
      render(<StatusBand featureCode="FEAT-A" snapshot={{ sentence: 'All good' }} source={r.source} />);
      expect(document.querySelector('[data-status-source]').textContent, r.source).toBe(r.text);
      cleanup();
    }
    render(<StatusBand featureCode="FEAT-A" snapshot={{ sentence: 'All good' }} />);
    expect(document.querySelector('[data-status-source]')).toBeNull();
    cleanup();
    render(<StatusBand featureCode={null} source={null} />);
    expect(document.querySelector('[data-status-band]')).toBeNull();
  });
});
