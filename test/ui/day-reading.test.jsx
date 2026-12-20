import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { trendDate, TrendReading, MeterReading, openMeterReading } from '../../src/components/ribbon/dayReading.jsx';
import { useRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';
import { seatCard } from '../../src/components/ribbon/meter/meterCards.js';

afterEach(() => { cleanup(); resetRoomFocus(); });

it('anchors the daily record inside the live window or in the center of a previous window', () => {
  const from = '2026-12-10T18:00:00', to = '2026-12-12T06:00:00';
  expect(trendDate('2026-12-12T01:00:00', from, to)).toBe('2026-12-12');
  expect(trendDate('2026-12-20T10:00:00', from, to)).toBe('2026-12-11');
  expect(trendDate('missing')).toBeNull();
});

it('never borrows a nearby day, a different lane or one of two competing readings', () => {
  const reading = { lane: 'build', date: '2026-12-10' };
  const row = { date: reading.date, waiting_share: 0, review_rounds: 4 };
  const show = (selected, history) => <TrendReading reading={reading} selected={selected} history={history} />;
  const { rerender } = render(show('other', [row]));
  expect(screen.getByText(/Lane unavailable/)).toBeTruthy();
  rerender(show('build', [{ ...row, date: '2026-12-09' }]));
  expect(screen.getByText(/No matching/)).toBeTruthy();
  rerender(show('build', [row,row]));
  expect(screen.getByText(/More than one/)).toBeTruthy();
  rerender(show('build', [row]));
  expect(screen.getByText('0%')).toBeTruthy();
  expect(screen.getAllByText('Unknown')).toHaveLength(3);
});

it('keeps seat identity, source time, quota and reset across a refresh, once per visit', () => {
  const seat = { label: 'Test', id: 's1', five_h: { used_pct: 42, resets_at: '2026-12-11T12:00Z' } };
  const meter = { asOf: '2026-12-11T10:00Z', seats: [seat] };
  let destination;
  openMeterReading(room => { destination = room; }, seatCard(seat), meter);
  expect(destination).toBe('usage');
  seat.five_h.used_pct = 99;
  function Visit() {
    const [reading, update] = React.useState(null);
    useRoomFocus(destination, focus => update(focus.day));
    return <MeterReading reading={reading} />;
  }
  const visit = render(<Visit />);
  expect(screen.getByText(/Test \(s1\)/)).toBeTruthy();
  expect(screen.getByText('42%')).toBeTruthy();
  expect(screen.getByText(new Date(seat.five_h.resets_at).toLocaleString())).toBeTruthy();
  expect(visit.container.querySelector('time').dateTime).toBe(meter.asOf);
  visit.unmount();
  expect(render(<Visit />).container.textContent).toBe('');
});
