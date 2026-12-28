/** Failures in the rooms are said and can be tried again (COMP-V2-ACCEPTANCE-FIXES-1, report-A09 H6, H8, H9). */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../src/contexts/WorkspaceContext.jsx', async (real) => ({ ...(await real()),
  useWorkspace: () => ({ workspace: { id: 'w1', root: '/home/me/report-desk' }, loading: false, error: null }) }));
vi.mock('../../src/components/AgentStream.jsx', () => ({ default: () => null }));

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  globalThis.fetch = vi.fn(async () => answer({}));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('H6: the page says that it is not connected, and stops when the connection is back', async () => {
  const { default: App } = await import('../../src/App.jsx');
  const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
  render(<App />);
  await screen.findByTestId('room-frame', {}, { timeout: 10000 });
  act(() => useVisionStore.setState({ connected: true }));
  vi.useFakeTimers();
  act(() => useVisionStore.setState({ connected: false }));
  expect(screen.queryByTestId('not-connected')).toBeNull();
  act(() => { vi.advanceTimersByTime(6000); });
  expect(screen.getByTestId('not-connected').textContent).toMatch(/Not connected to Compose.*may be old/);
  act(() => useVisionStore.setState({ connected: true }));
  expect(screen.queryByTestId('not-connected')).toBeNull();
}, 30000);

it('H8: ideas that cannot be read are counted, the others are shown', async () => {
  const { useIdeaboxStore } = await import('../../src/components/vision/useIdeaboxStore.js');
  const { default: IdeaboxView } = await import('../../src/components/vision/IdeaboxView.jsx');
  const good = { id: 'IDEA-1', title: 'Totals by month', status: 'NEW', priority: 'P1', tags: [] };
  globalThis.fetch = vi.fn(async () => answer({ ideas: [null, good, { title: 'no id' }], killed: ['x'], clusters: [] }));
  render(<IdeaboxView />);
  await act(async () => { await useIdeaboxStore.getState().hydrate(); });
  expect(useIdeaboxStore.getState().ideas).toEqual([good]);
  expect(useIdeaboxStore.getState().killed).toEqual([]);
  expect(screen.getByTestId('ideas-unreadable').textContent).toBe('3 ideas could not be read and are not shown.');
  globalThis.fetch = vi.fn(async () => answer({ error: "ENOENT: open '/Users/x/ideas.json'" }, 500));
  await act(async () => { await useIdeaboxStore.getState().hydrate(); });
  expect(document.body.textContent).toContain('Could not load the ideas.');
  expect(document.body.textContent).not.toContain('ENOENT');
});

it('H8: a page that broke names the project, keeps the raw text to the console and has two ways on', async () => {
  const { SafeModeBoundary } = await import('../../src/App.jsx');
  const Broken = () => { throw new TypeError("Cannot read properties of null (reading 'id')"); };
  render(<SafeModeBoundary><Broken /></SafeModeBoundary>);
  const said = screen.getByRole('alert').textContent;
  expect(said).toContain('report-desk');
  expect(said).toContain('This page stopped working');
  expect(said).not.toMatch(/null|crashed|safe mode/i);
  expect(screen.getByRole('button', { name: 'Load the page again' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Go to Overview' }).getAttribute('href')).toBe('/?view=first');
  expect(console.error).toHaveBeenCalled();
});

it('H9: Past builds and Decisions can be read again after a failure', async () => {
  const { default: PastBuildsView } = await import('../../src/components/vision/PastBuildsView.jsx');
  const { default: DecisionsPane } = await import('../../src/components/cockpit/DecisionsPane.jsx');
  const again = vi.fn();
  render(<PastBuildsView error="HTTP 500" onRefresh={again} />);
  again.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(again).toHaveBeenCalledTimes(1);
  cleanup();
  const page = { rows: [], counts: { projects: {}, decider: {} }, projects: [], blame: { state: 'off' }, total: 0, nextCursor: null };
  let broken = true;
  globalThis.fetch = vi.fn(async (url) => (String(url).includes('decisions') && broken ? answer({ error: 'x' }, 500) : answer(page)));
  render(<DecisionsPane projectRoot="/p" />);
  await screen.findByTestId('decisions-error');
  await act(async () => {});
  broken = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByTestId('decisions-empty');
  expect(screen.queryByTestId('decisions-error')).toBeNull();
});
