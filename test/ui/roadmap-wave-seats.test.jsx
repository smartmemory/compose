import React from 'react';
import { expect, it } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { assessWave } from '@cadence/ui';
import { SeatAssessment } from '../../src/components/roadmap/reader/WaveSeats.jsx';

it.skipIf(!__CADENCE_UI__)('shows holds and reservations once, keeps partial evidence apart from launch permission', () => {
  const at = Date.now();
  const now = new Date(at).toISOString();
  const counts = { confirmed: 1, unverified: 0, inactive: 2 };
  const data = {
    source: 'usage_watch', errors: [],
    occupancy: { ...counts, version: 1, observedAt: now, quotaAt: now, processes: true, registry: 'read',
      unmatched: { confirmed: 0, unverified: 0, inactive: 0 } },
    seats: [{ id: 'alpha', label: 'Alpha', reserved: true, occupancy: { ...counts, resourceId: 'alpha' } }],
  };
  const hold = { row: { id: 'same' }, reasons: ['dependency'] };
  const props = {
    workspace: 'Product', live: { reading: { at: now }, limits: { current: null } },
    waves: [{ items: [hold, hold, { row: { id: 'other' }, reasons: [] }] }, { items: [{ conflicts: ['repo'] }] }],
    sample: { data, at, assess: assessWave },
  };
  const node = render(<SeatAssessment {...props} />);
  const summary = node.container.querySelector('summary');
  fireEvent.click(summary);
  expect(summary.textContent).toContain('1 of 2');
  expect(node.container.textContent).toContain('1 moved to later waves');
  expect(node.container.textContent).toContain('1 reserved');
  expect(node.container.textContent).toContain('Launcher capacity unconfirmed');
  node.rerender(<SeatAssessment {...props} waves={[]} sample={{ ...props.sample, data: null }} />);
  expect(summary.textContent).toContain('No first wave');
  expect(node.container.textContent).toContain('Seat evidence unavailable');
  expect(node.container.textContent).not.toContain('Alpha');
  node.unmount();
});
