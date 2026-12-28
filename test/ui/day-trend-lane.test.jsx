// A08 F11: coming from a lane of Day, the Process page said "Lane unavailable, check the work area filter" when only the rollup
// file was missing. The filter is named only when the filter hides the lane.
import React from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import ProcessView from '../../src/components/cockpit/ProcessView.jsx';
import { resetProcessPoller } from '../../src/lib/processPoller.js';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { requestRoomFocus, resetRoomFocus } from '../../src/components/cockpit/roomFocus.js';

const FIXTURE = readFileSync('test/fixtures/process/api-process.json', 'utf8');
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetRoomFocus(); });

async function open({ rollup = true, projects = null, lane = 'desk', lanes = {} }) {
  const env = JSON.parse(FIXTURE);
  if (!rollup) env.sources.builder = { value: null, error: 'process.json not found' };
  env.sources.history.value.lanes = lanes;
  env.fleet = { ...env.fleet, projects };
  resetProcessPoller(); resetFleetPoller();
  vi.stubGlobal('fetch', async (url) => ({ ok: true, status: 200, json: async () => (String(url).startsWith('/api/process') ? env : { sources: {} }) }));
  requestRoomFocus('process', { day: { lane, date: '2026-12-24' } });
  const { container } = render(<ProcessView />);
  await waitFor(() => expect(container.querySelector('[aria-label="From Day"]')).toBeTruthy());
  await waitFor(() => expect(container.querySelector('[data-testid="process-view"]')).toBeTruthy());
  return () => container.querySelector('[aria-label="From Day"]').textContent;
}

it('no rollup file: the daily record of the lane is shown, and nothing blames the filter', async () => {
  const text = await open({ rollup: false, lanes: { desk: [{ date: '2026-12-24', waiting_share: 40 }] } });
  await waitFor(() => expect(text()).toContain('40%'));
  expect(text()).not.toContain('filter');
  expect(text()).not.toContain('Trends below');
});
it('no rollup file and no record: says there is no record for that day', async () => {
  const text = await open({ rollup: false });
  await waitFor(() => expect(text()).toContain('No matching daily record'));
});
it('a lane the work area filter hides still names the filter', async () => {
  const text = await open({ projects: ['hub'], lane: 'main' });
  await waitFor(() => expect(text()).toContain('Check the work area filter'));
});
