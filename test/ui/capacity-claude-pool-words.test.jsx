// When only Claude seats were judged, the quota warning says so: it is no statement about Codex or any other provider.
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { capacityFor, capacityReason, slotFacts, startBound } from '../../src/overview/initiativeAvailability.js';
import { Capacity } from '../../src/overview/Capacity.jsx';

const NOW = Date.now();
const at = new Date(NOW - 60_000).toISOString();
const later = new Date(NOW + 3_600_000).toISOString();
const seat = (id, vendor, left) => {
  const window = { left, resetsAt: later, observedAt: at };
  return { id, name: id, vendor, status: 'active', fiveH: window, sevenD: window };
};
const reading = (over = {}) => ({
  active: 1, max: 4, agents: [{ session: 'a' }], slots: [], stale: [], missing: [],
  times: { slots: { at }, seats: { at } }, fleetLoading: {},
  slotScope: 'detached-claude', seats: [seat('seat1', 'claude', 0), seat('codex1', 'codex', 90)], ...over,
});
const said = (data) => [capacityReason(capacityFor(1, data, NOW)), startBound(slotFacts(data, NOW)).why].join(' ');

describe('quota warning names the provider it read', () => {
  afterEach(cleanup);

  it('a Claude-only pool that is spent says "No Claude seat"', () => {
    expect(said(reading())).toContain('No Claude seat has quota left');
    expect(said(reading())).not.toContain('No seat has');
  });

  it('a pool of Claude seats says so without a slot scope too', () => {
    expect(said(reading({ slotScope: undefined, seats: [seat('seat1', 'claude', 0)] }))).toContain('No Claude seat has quota left');
  });

  it('a pool with several providers keeps the general words', () => {
    const mixed = reading({ slotScope: undefined, seats: [seat('seat1', 'claude', 0), seat('codex1', 'codex', 0)] });
    expect(said(mixed)).toContain('No seat has quota left');
  });

  it('the room line under the fit says "No Claude seat is known to have quota left"', () => {
    const unread = { id: 'seat1', name: 'seat1', vendor: 'claude', status: 'active' };
    render(<Capacity data={reading({ seats: [unread, seat('codex1', 'codex', 90)] })} go={() => {}} compact />);
    expect(screen.getByTestId('overview-room').textContent).toContain('No Claude seat is known to have quota left');
  });
});
