/**
 * COMP-OVERVIEW-1 (plan section 4, seat windows): Capacity shows 5h and 7d remaining separately per seat, by seat id.
 * The rows come through the real chain: usage_watch-shaped accounts -> server/usage-routes.js seatRows -> lib/efforts-sources.js
 * seatOf -> the efforts payload's bars (lib/efforts.js seatsOf's fields) -> src/overview/model.js -> Capacity. The first
 * case's accounts are today's reading's shape (ids, labels, statuses, used shares; no addresses).
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import { seatRows as serverRows } from '../../server/usage-routes.js';
import { seatOf } from '../../lib/efforts-sources.js';
import { model } from '../../src/overview/model.js';
import { Capacity } from '../../src/overview/Capacity.jsx';

const acct = (id, label, status, h5, d7, extra = {}) => ({
  id, label, vendor: 'claude', status,
  windows: { '5h': h5 == null ? {} : { used_pct: h5 }, '7d': d7 == null ? { status: 'missing' } : { used_pct: d7, status: 'ok' } },
  ...extra,
});
/** The efforts payload's seats, built the way lib/efforts.js seatsOf builds its bars. */
const payload = (accounts) => ({
  efforts: [], waiting: [],
  seats: { line: '', bars: serverRows({ accounts }).map(seatOf).map((s) => ({ name: s.label, room: s.room, id: s.id, fiveH: s.fiveH, sevenD: s.sevenD, status: s.status, ...(s.statusWhy ? { statusWhy: s.statusWhy } : {}) })) },
});
const show = (a, compact = false) => render(<Capacity data={model('W', a, null)} go={() => {}} compact={compact} />);
const seat = (id) => screen.getAllByTestId('overview-seat').find((r) => r.getAttribute('data-seat') === id);
const win = (id, tag) => within(seat(id)).getByTestId('seat-' + tag).getAttribute('aria-label');

afterEach(cleanup);

describe('COMP-OVERVIEW-1 Capacity: seat windows', () => {
  it("today's reading: both windows per seat, a missing window unavailable, the retired Max seat left out of active capacity", () => {
    show(payload([
      acct('max', 'Claude Max 20x', 'missing', 0, null, { retired: true, retire_state: 'retired' }),
      { ...acct('codex', 'Codex prolite', 'ok', null, 84), vendor: 'codex' },
      acct('seat1', 'Claude Team seat 1', 'ok', 11, 34, { retired: false, retire_state: '' }),
      acct('seat4', 'Claude Team seat 4', 'ok', 36, 7, { retired: false, retire_state: '' }),
    ]));
    expect(screen.getAllByTestId('overview-seat').map((r) => r.getAttribute('data-seat'))).toEqual(['codex', 'seat1', 'seat4']);
    expect(win('seat1', '5h')).toBe('seat1 5h remaining 89%');
    expect(win('seat1', '7d')).toBe('seat1 7d remaining 66%');
    expect(win('seat4', '5h')).toBe('seat4 5h remaining 64%');
    expect(win('seat4', '7d')).toBe('seat4 7d remaining 93%');
    expect(win('codex', '5h')).toBe('codex 5h remaining unavailable');
    expect(win('codex', '7d')).toBe('codex 7d remaining 16%');
    expect(screen.getByTestId('overview-seats-retired').textContent).toBe('Retired, not counted: max (Claude Max 20x)');
    expect(screen.queryByText(/100%/)).toBeNull();
  });

  it('two rows with one "Claude Max 20x" label stay two seats by id; an uncertain one is flagged with the reader\'s reason', () => {
    show(payload([
      acct('max-a', 'Claude Max 20x', 'ok', 20, 30, { retired: false, retire_state: '' }),
      acct('max-b', 'Claude Max 20x', 'ok', 50, 60, { retired: false, retire_state: 'retiring' }),
    ]));
    expect(seat('max-a').getAttribute('data-status')).toBe('active');
    expect(seat('max-a').textContent).toMatch(/max-a Claude Max 20x/);
    expect(within(seat('max-a')).queryByTestId('overview-seat-uncertain')).toBeNull();
    expect(seat('max-b').getAttribute('data-status')).toBe('uncertain');
    expect(within(seat('max-b')).getByTestId('overview-seat-uncertain').textContent).toMatch(/the usage reader says retire state retiring/);
    expect(win('max-b', '7d')).toBe('max-b 7d remaining 40%');
    expect(screen.queryByTestId('overview-seats-retired')).toBeNull();
  });

  it('a bar with no status and no windows (an older reader) is flagged, both windows unavailable, never a full allowance', () => {
    show({ efforts: [], waiting: [], seats: { line: '', bars: [{ name: 'Claude Max 20x', room: 100 }] } });
    const row = screen.getByTestId('overview-seat');
    expect(row.getAttribute('data-status')).toBe('uncertain');
    expect(within(row).getByTestId('overview-seat-uncertain').textContent).toMatch(/gave no status/);
    expect(within(row).getByTestId('seat-5h').textContent).toBe('unavailable');
    expect(within(row).getByTestId('seat-7d').textContent).toBe('unavailable');
    expect(screen.queryByText(/100%/)).toBeNull();
  });

  it('the seat reader down is "Seat data unavailable", and Home (compact) shows both windows too', () => {
    show({ efforts: [], waiting: [], sources: { seats: { ok: false } } });
    expect(screen.getByTestId('overview-seats-unavailable')).toBeTruthy();
    cleanup();
    show(payload([acct('seat2', 'Claude Team seat 2', 'ok', 10, 14, { retired: false, retire_state: '' })]), true);
    expect(win('seat2', '5h')).toBe('seat2 5h remaining 90%');
    expect(win('seat2', '7d')).toBe('seat2 7d remaining 86%');
  });
});
