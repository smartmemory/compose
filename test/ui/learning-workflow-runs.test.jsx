/** A12 F3: the Learning page counted Cadence jobs only and said "Failed 0" beside a failed workflow run of the project. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { NavigationContext } from '../../src/lib/navigation.jsx';

const listRuns = vi.fn();
vi.mock('../../src/lib/clients/stratum.js', () => ({ createStratumDataClient: () => ({ listRuns }) }));
const { Learning } = await import('../../src/components/roadmap/reader/Execution.jsx');

const run = (id, displayStatus, project = { name: 'desk' }) => ({
  id, displayStatus, project, label: 'Plan ' + id, flowName: 'plan', updatedAt: '2026-12-20T10:00:00Z',
});
const page = (route = {}, nav = null) =>
  render(
    <NavigationContext.Provider value={nav}><Learning
      data={{ workspace: 'desk', features: [] }} route={route} go={() => {}} index={{ byId: new Map() }}
      observations={{ status: 'ok', last: { coverage: 'partial' }, rows: [] }}
      summary={{ rows: [{ id: 'j1', state: 'ended', project: 'desk', at: '2026-12-20T10:00:00Z' }], items: [] }}
    /></NavigationContext.Provider>,
  );
const tile = (name) => within(screen.getByText(name).parentElement).getByText((_, el) => el.tagName === 'B').textContent;

beforeEach(() => { listRuns.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('counts the project\'s own runs and names the failed one', async () => {
  listRuns.mockResolvedValue([run('one', 'failed'), run('two', 'awaiting_gate'), run('three', 'complete'), run('four', 'failed', { name: 'side' })]);
  page();
  await screen.findByText('Failed runs');
  expect(tile('Failed runs')).toBe('1');
  expect(tile('Ended runs')).toBe('2');
  expect(tile('Not ended yet')).toBe('1');
  expect(screen.getByText(/Plan one · failed/)).toBeTruthy();
  expect(screen.queryByText(/Plan four/)).toBeNull();
});

it('says of the job tiles that they are jobs, so no bare "Failed 0" stands there', async () => {
  listRuns.mockResolvedValue([run('one', 'failed')]);
  page();
  await screen.findByText('Failed runs');
  expect(screen.queryByText('Failed')).toBeNull();
  expect(tile('Failed jobs')).toBe('0');
});

it('a run that names no project makes the count unknown, never 0', async () => {
  listRuns.mockResolvedValue([run('one', 'failed', null), run('two', 'complete')]);
  page();
  await screen.findByText('Failed runs');
  expect(tile('Failed runs')).toBe('Unknown');
  expect(tile('Ended runs')).toBe('1 or more');
  expect(tile('Stopped runs')).toBe('0');
  expect(screen.getByText(/not say which project/)).toBeTruthy();
});

it('says plainly that runs are not counted when they cannot be read', async () => {
  listRuns.mockRejectedValue(new Error('HTTP 404'));
  page();
  expect(await screen.findByText(/not counted on this page/)).toBeTruthy();
  expect(screen.queryByText('Failed runs')).toBeNull();
});

it('says that a chosen project does not narrow the runs', async () => {
  listRuns.mockResolvedValue([]);
  page({ project: 'part' });
  expect(await screen.findByText(/whole workspace/)).toBeTruthy();
});

it('A12 E-7: a failed run opens in Stratum, and has no button where there is no Stratum', async () => {
  listRuns.mockResolvedValue([run('one', 'failed')]);
  const openRoom = vi.fn();
  page({}, { openRoom, canNavigate: () => true });
  fireEvent.click(await screen.findByRole('button', { name: 'Open run Plan one' }));
  expect(openRoom).toHaveBeenCalledWith('stratum', { kind: 'run', id: 'one' });
  cleanup();
  page({}, { openRoom, canNavigate: () => false });
  await screen.findByText(/Plan one · failed/);
  expect(screen.queryByRole('button', { name: /Open run/ })).toBeNull();
});
