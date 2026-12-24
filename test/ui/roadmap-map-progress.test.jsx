import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MapRow } from '../../src/components/roadmap/RoadmapMapView.jsx';

afterEach(cleanup);

it('shows a phase once with a readable completion count and an accessible status distribution', () => {
  const title = 'Delivery / release';
  const node = {
    level: 'block',
    id: title,
    title,
    status: null,
    children: 4,
    by_status: { COMPLETE: 2, BLOCKED: 1, PLANNED: 1 },
    taskEvidenceUnavailable: true,
  };
  render(<MapRow node={node} depth={0} onBlock={() => {}} />);
  expect(screen.getAllByText(title)).toHaveLength(1);
  expect(screen.getByRole('img', { name: '1 blocked, 2 complete, 1 not started' }).textContent).toContain('2/4 complete');
  expect(screen.getByText('1 blocked · 1 not started')).toBeTruthy();
});

it('preserves a recorded block status and never calls an empty group complete', () => {
  const row = { level: 'block', id: 'B', title: 'Empty', children: 0, by_status: {}, taskEvidenceUnavailable: true };
  const { rerender } = render(<MapRow node={{ ...row, status: 'IN_PROGRESS' }} onBlock={() => {}} depth={0} />);
  expect(screen.getByText('in progress')).toBeTruthy();
  rerender(<MapRow node={row} onBlock={() => {}} depth={0} />);
  expect(screen.getByText('No features')).toBeTruthy();
  expect(screen.queryByText('All complete')).toBeNull();
});

it('keeps missing task evidence unknown in details, independently of feature counts', async () => {
  const { BlockPanelView } = await import('../../src/components/roadmap/BlockPanel.jsx');
  const node = {
    level: 'block',
    id: 'review',
    title: 'Review',
    status: null,
    children: 2,
    by_status: { PLANNED: 2 },
    open_tasks: null,
    taskEvidenceUnavailable: true,
  };
  render(<BlockPanelView id="review" node={node} />);
  expect(screen.getByTestId('block-open').textContent).toMatch(/unavailable/i);
  expect(screen.getByTestId('block-drift-section').textContent).toMatch(/unavailable/i);
  expect(screen.getByTestId('block-feature-count').textContent).toBe('2 features');
});
