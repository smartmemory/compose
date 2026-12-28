/** launch-retry.test.jsx: the filed-work picker offers a new try only for the start the server proved dead. A stub api, no launcher. */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LaunchUnitsPanel from '../../src/components/cockpit/LaunchUnitsPanel.jsx';
import { getWorkspaceId, setWorkspaceId } from '../../src/lib/wsFetch.js';

const FIRST = 'request-1';
const RETRY = { of: FIRST, attempt: 2, end: 'never started', at: '2026-12-24T01:00:00Z', handedIn: false };
const unit = (extra) => ({ id: 'UNIT-1', kind: 'unit', lane: 'print', model: 'sonnet', workKind: 'fix-round', launchable: true, ...extra });
const PLAN = { planHash: 'f'.repeat(64), workspace: 'desk', feature: 'app:A', request: 'request-2', entry: { id: 'UNIT-1' }, words: { unit: 'UNIT-1', retry: RETRY } };
const previous = getWorkspaceId();
const real = globalThis.fetch;
it('shows the scheduler reading and any newer local check beside the start', async () => {
  const evaluatedAt = '2026-02-14T08:00:00.000Z';
  const nextEvaluationAt = new Date(Date.now() + 600000).toISOString();
  panel(unit({ retry: RETRY, cadence: { evaluatedAt, nextEvaluationAt, rechecked: true } }), [FIRST]);
  const row = await screen.findByTestId('launch-entry-UNIT-1');
  expect(row.textContent).toContain('Rechecked against current work');
  expect([...row.querySelectorAll('time')].map(e => e.dateTime)).toEqual([evaluatedAt, nextEvaluationAt]);
});
afterEach(() => { cleanup(); sessionStorage.clear(); setWorkspaceId(previous); globalThis.fetch = real; });

function panel(entry, settled = []) {
  setWorkspaceId('desk');
  // This tab still remembers the first request, whose receipt never got an answer.
  sessionStorage.setItem('compose.launch.check.v1.' + JSON.stringify(['desk', FIRST]),
    JSON.stringify({ workspace: 'desk', request: FIRST, unit: 'UNIT-1', feature: 'app:A' }));
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ workspace: 'desk', request: FIRST, state: 'pending',
    receipt: { request: FIRST, state: 'pending', unit: 'UNIT-1', feature: 'app:A', at: RETRY.at } }), { status: 200, headers: { 'content-type': 'application/json' } }));
  const api = { fetchLaunchables: vi.fn(async () => ({ sources: {}, entries: [entry], settled })), fetchPlan: vi.fn(async () => PLAN),
    launchPlanned: vi.fn(async () => ({ ok: true, job: { label: 'unit-1-try2' } })) };
  render(<LaunchUnitsPanel api={api} />);
  return api;
}

it('offers "Try again" for a start proven not to run, says which try it is, and starts it once', async () => {
  const api = panel(unit({ retry: RETRY }), [FIRST]);
  const button = await screen.findByTestId('launch-choose-UNIT-1');
  expect(button.textContent).toBe('Try again');
  expect(screen.getByTestId('launch-retry-UNIT-1').textContent).toMatch(/^Try 2\. .*does not run any more: the launcher gave no answer and nothing runs/);
  expect(await screen.findByText(/You can try the unit again/)).toBeTruthy();
  expect(screen.queryByText(/Do not start again/)).toBeNull();
  fireEvent.click(button);
  expect((await screen.findByTestId('launch-confirm-retry')).textContent).toMatch(/The old one and its report stay/);
  expect(api.launchPlanned).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('launch-confirm-go'));
  await waitFor(() => expect(api.launchPlanned).toHaveBeenCalledTimes(1));
});

it('keeps the first request in front when the server did not prove anything', async () => {
  panel(unit());
  expect(await screen.findByText(/Do not start again/)).toBeTruthy();
  await screen.findByTestId('launch-units-none');
  expect(screen.queryByTestId('launch-choose-UNIT-1')).toBeNull();
});
