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
  expect(screen.getByRole('img', { name: '1 blocked, 2 complete, 1 planned' }).textContent).toContain('2/4 complete');
  expect(screen.getByText('1 blocked · 1 planned')).toBeTruthy();
});

it('preserves a recorded block status and never calls an empty group complete', () => {
  const row = { level: 'block', id: 'B', title: 'Empty', children: 0, by_status: {}, taskEvidenceUnavailable: true };
  const { rerender } = render(<MapRow node={{ ...row, status: 'IN_PROGRESS' }} onBlock={() => {}} depth={0} />);
  expect(screen.getByText('in progress')).toBeTruthy();
  rerender(<MapRow node={row} onBlock={() => {}} depth={0} />);
  expect(screen.getByText('No features')).toBeTruthy();
  expect(screen.queryByText('All complete')).toBeNull();
});
