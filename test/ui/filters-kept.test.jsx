/** Search and filters are still there after Back, per project (COMP-V2-ACCEPTANCE-FIXES-1, report-r open point 8). */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../src/lib/fleetPoller.js', async (real) => ({ ...(await real()), useFleet: () => ({ data: null, loading: false }) }));

import { setWorkspaceId } from '../../src/lib/wsFetch.js';
import GraphView from '../../src/components/vision/GraphView.jsx';
import JournalView from '../../src/components/vision/JournalView.jsx';
import PastBuildsView from '../../src/components/vision/PastBuildsView.jsx';
import SessionsView from '../../src/components/vision/SessionsView.jsx';
import TreeView from '../../src/components/vision/TreeView.jsx';
import ValidateView from '../../src/components/vision/ValidateView.jsx';

const findings = [{ severity: 'error', kind: 'LOST_LINK', detail: 'a link leads nowhere' }];
beforeEach(() => {
  sessionStorage.clear();
  setWorkspaceId('one');
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(
    { scope: 'project', findings, bySeverity: { error: 1 }, entries: [] }), { status: 200 }));
});
afterEach(() => { cleanup(); setWorkspaceId(null); vi.restoreAllMocks(); });

const box = (name) => (root) => root.querySelector(`input[placeholder^="${name}"]`);
const VIEWS = [
  ['past builds', <PastBuildsView builds={[]} />, box('Search feature')],
  ['sessions', <SessionsView confirmed sessions={[]} />, box('Search')],
  ['validate', <ValidateView />, box('Search')],
  ['journal', <JournalView />, box('Filter by feature')],
  ['the item list', <TreeView items={[]} connections={[]} />, box('Search items')],
];

it.each(VIEWS)('%s keeps its search after Back, and only for its project', async (_name, view, find) => {
  const first = render(view);
  await vi.waitFor(() => expect(find(first.container)).toBeTruthy());
  fireEvent.change(find(first.container), { target: { value: 'totals' } });
  expect(find(first.container).value).toBe('totals');
  first.unmount();

  const back = render(view);
  await vi.waitFor(() => expect(find(back.container).value).toBe('totals'));
  back.unmount();

  setWorkspaceId('two');
  const other = render(view);
  await vi.waitFor(() => expect(find(other.container)).toBeTruthy());
  expect(find(other.container).value).toBe('');
});

it('the choices beside the search are kept too', () => {
  const first = render(<PastBuildsView builds={[]} />);
  fireEvent.change(screen.getByLabelText('Build status'), { target: { value: 'failed' } });
  first.unmount();
  render(<PastBuildsView builds={[]} />);
  expect(screen.getByLabelText('Build status').value).toBe('failed');
});

it('the status chosen on the graph is kept', () => {
  const pressed = (name) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
  const first = render(<GraphView items={[]} connections={[]} />);
  expect(pressed('Active')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  first.unmount();
  render(<GraphView items={[]} connections={[]} />);
  expect(pressed('All')).toBe('true');
  expect(pressed('Active')).toBe('false');
});

it('a focused feature fills the search of past builds, and leaves nothing behind when it is gone', () => {
  const view = render(<PastBuildsView builds={[]} featureFilter="PAY-1" />);
  const search = () => screen.getByLabelText('Search build history');
  expect(search().value).toBe('PAY-1');
  fireEvent.change(search(), { target: { value: 'PAY' } });
  view.rerender(<PastBuildsView builds={[]} featureFilter={null} />);
  expect(search().value).toBe('');
});

it('a damaged entry reads as nothing kept', () => {
  const first = render(<PastBuildsView builds={[]} />);
  fireEvent.change(screen.getByLabelText('Search build history'), { target: { value: 'x' } });
  first.unmount();
  for (const key of Object.keys(sessionStorage)) sessionStorage.setItem(key, '{');
  render(<PastBuildsView builds={[]} />);
  expect(screen.getByLabelText('Search build history').value).toBe('');
});
