import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { QueueConflicts } from '../../src/components/roadmap/reader/QueueConflicts.jsx';
afterEach(cleanup);
it('prioritizes duplicate starts and allows inspection of historical lane evidence without any launch action', () => {
  const disputes = Array.from({ length: 11 }, (_, i) => ({
    id: 'UNIT-' + i,
    risk: i ? 'other' : 'prior-work',
    occurrences: [
      { lane: 'ops', state: 'landed', targets: ['PLAN-' + i] },
      { lane: 'docs', state: i ? 'done' : 'ready', targets: [] },
    ],
  }));
  render(<QueueConflicts reading={{ disputed: disputes.length, disputes }} />);
  fireEvent.click(screen.getByText(/1 with ready rows/));
  expect(screen.getByText('UNIT-0')).toBeTruthy();
  expect(screen.queryByText('UNIT-1')).toBeNull();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'all' } });
  fireEvent.click(screen.getByText('Next units'));
  expect(screen.getByText('UNIT-10')).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'plan-3' } });
  expect(screen.getByText('UNIT-3')).toBeTruthy();
  expect(screen.getByText('ops · landed · PLAN-3')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('distinguishes acceptance from unverified nearby work', async () => {
  const { Receipt } = await import('../../src/components/roadmap/reader/LaunchControl.jsx');
  const at = '2026-12-19T14:00:00Z';
  render(
    <Receipt
      receipt={{ at, state: 'accepted', job: 'first', request: 'r1', unit: 'ONE', feature: 'A' }}
      attempts={[{ at, unit: 'ONE', feature: 'A', job: 'second', state: 'running' }]}
    />,
  );
  expect(screen.getByText(/still unverified/)).toBeTruthy();
  expect(screen.queryByText(/second/)).toBeNull();
});
