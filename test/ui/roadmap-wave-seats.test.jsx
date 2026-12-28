import React from 'react';
import { expect, it } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { assessWave } from '@cadence/ui';
import { SeatAssessment } from '../../src/components/roadmap/reader/WaveSeats.jsx';
import { startBound } from '../../src/overview/initiativeAvailability.js';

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
    workspace: 'Product', live: { reading: { at: now }, free: null },
    starts: startBound({ free: null, gap: 'Slot reading unavailable' }, { total: 2, clear: 1, waveSteps: 0 }),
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
  expect(node.container.textContent).toContain('How many of the first wave can start now is not known. Slot reading unavailable.');
  node.rerender(<SeatAssessment {...props} starts={startBound({ free: 1, max: 4 }, { total: 2, clear: 1, waveSteps: 0 })} />);
  expect(node.container.textContent).toContain('At most 1 of the first wave can start now, maybe fewer.');
  expect(node.container.textContent).not.toContain('Launcher capacity unconfirmed');
  node.rerender(<SeatAssessment {...props} waves={[]} sample={{ ...props.sample, data: null }} />);
  expect(summary.textContent).toContain('No first wave');
  expect(node.container.textContent).toContain('Seat evidence unavailable');
  expect(node.container.textContent).not.toContain('Alpha');
  node.unmount();
});

it.skipIf(!__CADENCE_UI__)('excludes a busy lane and keeps unmatched evidence with no identified seats', () => {
  const at = Date.now(), now = new Date(at).toISOString();
  const counts = { confirmed: 2, inactive: 0, unverified: 1 };
  const data = { seats: [], source: 'cadence', occupancy: { version: 1, registry: 'read', processes: true, observedAt: now, ...counts, unmatched: counts } };
  const live = { free: 1, busy: [{ session: 'busy' }], reading: { at: now } };
  const starts = startBound({ free: 1, max: 4 }, { total: 1, clear: 0, waveSteps: 0 });
  const waves = [{ items: [{ row: { id: 'A' }, reasons: [], entries: [{ launchable: true, lane: 'busy' }] }] }];
  const node = render(<SeatAssessment sample={{ data, at, assess: assessWave }} workspace="Product" live={live} waves={waves} starts={starts} />);
  expect(node.container.querySelector('summary').textContent).toContain('0 of 1');
  expect(node.container.querySelector('li').textContent).toContain('2 confirmed · 1 unverified');
  expect(node.container.textContent).toContain('No identified seats');
  expect(node.container.textContent).toContain('0 of the first wave can start now. 0 of 1 clear of holds.');
  node.unmount();
});
