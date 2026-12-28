/**
 * A04-N4: how many can start at once is an upper bound from what is known: the free slots and the pieces clear of holds. What is
 * not known (which seat a slot is on) stands beside the number. It is unknown only when the slots or the holds were not read.
 */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

const net = {};
vi.mock('../../src/lib/wsFetch.js', async (actual) => ({ ...(await actual()), wsFetch: async () => ({ ok: true, status: 200, json: async () => net.reading }) }));
vi.mock('../../src/lib/fleetPoller.js', () => ({ useFleet: () => net.fleet, refreshFleet: () => {} }));
vi.mock('../../src/components/first/useEfforts.js', () => ({ EFFORTS_POLL_MS: 60000, useEfforts: () => net.efforts }));
vi.mock('../../src/components/roadmap/reader/WaveSeats.jsx', () => ({ WaveSeats: () => null }));
const { Execution } = await import('../../src/components/roadmap/reader/Execution.jsx');
const { WorkViews } = await import('../../src/components/roadmap/reader/WorkViews.jsx');
const { catalog } = await import('../../src/components/roadmap/reader/model.js');

const now = () => new Date().toISOString();
const later = () => new Date(Date.now() + 3_600_000).toISOString();
const row = (code, extra = {}) => ({
  id: 'desk:' + code, code, project: 'desk', title: 'Item ' + code, status: 'PLANNED', commitment: 'active', depends_on: [], ...extra,
});
const entry = (code, extra = {}) => ({ id: 'U-' + code, kind: 'unit', roadmapId: 'desk:' + code, launchable: true, workKind: 'fix-round', ...extra });
const seat = (id, left) => ({ id, name: id, status: 'active', fiveH: { left, observedAt: now(), resetsAt: later() }, sevenD: { left, observedAt: now(), resetsAt: later() } });
const HANDOFFS = { items: [], records: [], stale: false, asOf: now(), workspace: 'desk', refresh() {} };

/** `used` of 4 slots, three pieces of which C has no filed unit, so two are clear of holds. */
function show({ used, max = 4, entries = [entry('A'), entry('B')], rows = [row('A'), row('B'), row('C')], reading = {}, handoffs = HANDOFFS, width = '3', busy = [] }) {
  const jobs = Array.from({ length: used ?? 0 }, (_, i) => ({ session: busy[i] ?? 's' + i, label: 'job ' + i }));
  net.reading = { workspace: 'desk', at: now(), complete: true, entries, disputes: [], waveLimit: { max: 3, running: 0, source: 'default' }, ...reading };
  const stratum = used == null ? { value: null, error: 'down', ts: Date.now() } : { value: { count: used, max, jobs }, error: null, ts: Date.now() };
  net.fleet = { data: { generated: now(), sources: { stratum } }, error: null, stale: false, fetchedAt: Date.now() };
  render(<Execution data={{ workspace: 'desk', project: 'desk', features: rows }} index={catalog(rows)} route={{ selection: 'active', width }} go={() => {}}
    observations={{ rows: [], last: { coverage: 'complete' }, refresh() {} }} handoffs={handoffs} />);
}
const says = async (text) => {
  await screen.findByText('Available').catch(() => screen.findByText('Incomplete'));
  const line = screen.getByTestId('start-bound').textContent;
  expect(line).toMatch(text);
  return line;
};
beforeEach(() => { net.efforts = { data: { asOf: now(), seats: { line: '', bars: [seat('s1', 60)] } }, error: null, refresh() {} }; });
afterEach(cleanup);

it.each([
  [2, /^At most 2 of the first wave can start now, maybe fewer\. 2 of 4 slots free, 2 of 3 clear of holds\./],
  [3, /^At most 1 of the first wave can start now, maybe fewer\. 1 of 4 slots free, 2 of 3 clear of holds\./],
  [4, /^0 of the first wave can start now\. All 4 slots are in use\./],
  [0, /^At most 2 of the first wave/],
])('with %i of 4 slots in use the number is the bound, not unknown', async (used, text) => {
  show({ used });
  const line = await says(text);
  if (used < 4) expect(line).toMatch(/not known which seat each free slot is on.*checked when a job starts/);
});

it('one free slot does not repack the wave: the piece clear of holds still counts', async () => {
  show({ used: 3, entries: [entry('C')] });
  await says(/^At most 1 of the first wave .*1 of 4 slots free, 1 of 3 clear of holds/);
});

it('is unknown when the slots, the launch checks or the assignments were not read, but full slots stay a certain 0', async () => {
  show({ used: null });
  await says(/^How many of the first wave can start now is not known\. Slot reading unavailable\./);
  cleanup();
  show({ used: 2, reading: { complete: false } });
  await says(/^How many of the first wave can start now is not known\. The holds could not be read\./);
  cleanup();
  show({ used: 2, handoffs: { ...HANDOFFS, asOf: undefined, stale: true } });
  await says(/The holds could not be read\./);
  cleanup();
  show({ used: 4, reading: { complete: false } });
  await says(/^0 of the first wave can start now\. All 4 slots are in use\./);
});

it('the wave limit counts only for steps of a wave', async () => {
  const waveLimit = { max: 3, running: 3, source: 'default' };
  show({ used: 1, reading: { waveLimit } });
  await says(/^At most 2 of the first wave/);
  cleanup();
  show({ used: 1, reading: { waveLimit }, entries: [entry('A', { kind: 'wave' }), entry('B')] });
  await says(/^At most 1 of the first wave .*No wave place left/);
  cleanup();
  show({ used: 1, reading: { waveLimit: { max: 3, source: 'default' } }, entries: [entry('A', { kind: 'wave' }), entry('B', { kind: 'wave' })] });
  await says(/^At most 2 of the first wave .*could not be read how many wave places are taken/);
});

it('a piece with a second way to start on a free lane is not held by the busy lane of the first', async () => {
  show({ used: 1, busy: ['north'], entries: [entry('A', { lane: 'north' }), entry('A', { id: 'U-A2', lane: 'south' }), entry('B', { lane: 'north' })] });
  await says(/^At most 1 of the first wave .*1 of 2 clear of holds/); // B shares a lane with A, so it stands in the next wave
  expect(screen.getByText('Item A').closest('button').textContent).toMatch(/Review launch.*south/);
  expect(screen.getByText('Item B').closest('button').textContent).toContain('Lane occupied');
});

it('spent seats are said beside the number', async () => {
  net.efforts.data.seats.bars = [seat('s1', 0)];
  show({ used: 2 });
  await says(/^At most 2 .*No seat has quota left/);
});

it('a seat reading that failed, is old or names no current number is said with the number, and full slots need no seat', async () => {
  const old = new Date(Date.now() - 5 * 3_600_000).toISOString();
  const window = { left: 60, observedAt: old, resetsAt: later() };
  const good = net.efforts;
  for (const [efforts, text] of [
    [{ data: { asOf: now(), seats: { line: '', bars: null } }, error: null }, 'Seat reading unavailable'],
    [{ data: null, error: 'down' }, 'Seat reading unavailable'],
    [{ data: { asOf: old, seats: good.data.seats }, error: null }, 'Seat reading is out of date'],
    [{ data: { asOf: now(), seats: { line: '', bars: [{ ...seat('s1', 60), fiveH: window, sevenD: window }] } }, error: null }, 'No seat has a current allowance reading'],
  ]) {
    net.efforts = { ...efforts, refresh() {} };
    show({ used: 2 });
    await says(new RegExp('^At most 2 of the first wave .*' + text + ', so it is not known whether any seat has room\\.'));
    cleanup();
  }
  show({ used: 4 });
  expect(await says(/^0 of the first wave/)).not.toMatch(/seat/i);
  cleanup();
  net.efforts = good;
  show({ used: 2 });
  expect(await says(/^At most 2/)).not.toMatch(/whether any seat has room/);
});

it.each(['monitor', 'control', 'waves'])('the %s page opens where work control is off, with no item chosen', async (mode) => {
  const rows = [row('A')];
  net.reading = { configured: false };
  net.fleet = { data: { generated: now(), sources: {} }, error: null, stale: false, fetchedAt: Date.now() };
  render(<WorkViews data={{ workspace: 'desk', project: 'desk', projects: ['desk'], features: rows }} index={catalog(rows)} route={{ mode }} go={() => {}} open={() => {}}
    observations={{ rows: [], last: { coverage: 'complete', unverified: [], invalid: 0 }, refresh() {} }} />);
  await act(() => new Promise((done) => setTimeout(done, 50))); // the reading of work control has arrived
  expect(screen.getByLabelText('Work views')).toBeTruthy();
});
