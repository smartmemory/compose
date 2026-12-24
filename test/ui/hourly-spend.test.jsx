/** Spend by hour on the Usage page and in the Day card (COMP-ROOM-PROJECT B-UH): ends, states, time zone, and the calls. */
import React from 'react';
import { it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import HourTable from '../../src/components/usage/HourTable.jsx';
import FleetUsage from '../../src/components/usage/FleetUsage.jsx';
import { HourBars } from '../../src/components/ribbon/meter/MeterPopover.jsx';
import { moneyCard } from '../../src/components/ribbon/meter/meterCards.js';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const iso = (h) => `2026-12-24T${String(h).padStart(2, '0')}:00:00+08:00`;
const HOURS = [
  { start: iso(9), end: iso(10), state: 'complete', usd: 0.5, calls: 2 },
  { start: iso(10), end: iso(11), state: 'not_recorded', usd: null, calls: null },
  { start: iso(11), end: iso(12), state: 'complete', usd: 0, calls: 0 },
  { start: iso(12), end: iso(13), state: 'running', usd: null, calls: null },
];
const value = { time_zone: 'Asia/Singapore', buckets: HOURS };
const calls = vi.fn(async () => ({ hour: { ...HOURS[0], sessions: [{ name: 'lead-x', usd: 0.4 }, { name: 's-main', usd: 0.1 }], models: [{ name: 'opus', usd: 0.5 }] } }));

it('each hour shows from, to and its state in the zone of the numbers; a missing hour is not $0', () => {
  render(<HourTable value={value} loadCalls={calls} />);
  expect(screen.getAllByTestId('hour-row').map((r) => r.textContent)).toEqual([
    '09:00 to 10:00Complete$0.502 calls', '10:00 to 11:00Not recordedUnknown', '11:00 to 12:00Complete$0.000 calls', '12:00 to 13:00Still countingNot yet',
  ]);
  expect(screen.getByText(/Asia\/Singapore/)).toBeTruthy();
});

it('an hour opens the calls behind its number', async () => {
  render(<HourTable value={value} loadCalls={calls} />);
  fireEvent.click(screen.getByRole('button', { name: '2 calls, 09:00 to 10:00' }));
  const box = await screen.findByTestId('hour-calls');
  expect(calls).toHaveBeenCalledWith(iso(9));
  expect(within(box).getByText('lead-x')).toBeTruthy();
  expect(box.textContent).toContain('$0.40');
  expect(box.textContent).toContain('opus');
});

it('says when the calls could not be read', async () => {
  render(<HourTable value={value} loadCalls={async () => { throw new Error('down'); }} />);
  fireEvent.click(screen.getByRole('button', { name: '2 calls, 09:00 to 10:00' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Could not read the calls');
});

it('Usage shows the hours', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
  const client = { getSeats: async () => ({ seats: { value: { seats: [] } } }), getCredit: async () => ({ credit: null }), getHourly: async () => ({ hourly: { value, error: null } }), getHourCalls: calls };
  render(<FleetUsage client={client} />);
  expect(await screen.findAllByTestId('hour-row')).toHaveLength(4);
});

it('the Day card draws ended hours only, a missing one as unknown, and names the hour in the zone of the numbers', () => {
  const card = moneyCard({ hourly: { value, error: null } });
  expect(card.bars.hours.map((h) => [h.label, h.usd])).toEqual([['09', 0.5], ['10', null], ['11', 0]]);
  expect(card.rows.find((r) => r.label === 'closed hours').value).toBe('peak $0.50 at 09:00');
  render(<HourBars bars={card.bars} />);
  expect(screen.getByTestId('meter-bar-now')).toBeTruthy();
});

it('before the first hour has ended the Day card says so', () => {
  const card = moneyCard({ hourly: { value: { ...value, buckets: [HOURS[3]] }, error: null } });
  expect(card.bars).toBe(null);
  expect(card.rows.find((r) => r.label === 'hourly').value).toBe('no hour of today is complete yet');
});
