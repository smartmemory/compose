/**
 * Named views on the real App (COMP-ROOM-PROJECT, R01): two views with their own filters and selection, leave, return, remove one,
 * reload, reopen the other; another project has its own; a record that is gone is said and nothing else opens.
 */
import React from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ workspace: 'ws-a' }));
class StubSocket { constructor() { this.readyState = 0; } close() {} send() {} addEventListener() {} removeEventListener() {} }
vi.stubGlobal('WebSocket', StubSocket);
globalThis.fetch = vi.fn(async (url) => {
  const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
  if (String(url).includes('/api/workspace')) return ok({ id: h.workspace, root: `/w/${h.workspace}` });
  if (String(url).endsWith('/api/project')) return ok({ name: h.workspace, targetRoot: `/w/${h.workspace}` });
  return ok({});
});
const { default: App } = await import('../../src/App.jsx');
const { WorkspaceProvider } = await import('../../src/contexts/WorkspaceContext.jsx');
const show = () => render(<WorkspaceProvider><App /></WorkspaceProvider>);
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');

const item = (id, title, code) => ({ id, title, type: 'feature', status: 'planned', phase: 'planning', description: '', lifecycle: { featureCode: code } });
const PAY = item('i-1', 'Pay by card', 'PAY-1');
const SHIP = item('i-2', 'Ship abroad', 'SHIP-2');
const records = (items, workspace = h.workspace) => act(() => useVisionStore.setState({ connected: true, items, snapshotWorkspace: workspace }));

beforeAll(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
beforeEach(() => { h.workspace = 'ws-a'; localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/?view=build-history'); });
afterEach(() => { cleanup(); useVisionStore.setState({ connected: false, items: [], snapshotWorkspace: null, selectedPhase: null }); });

const search = () => screen.getByLabelText('Search build history');
const status = () => screen.getByLabelText('Build status');
const start = async (items = [PAY, SHIP]) => {
  show();
  await screen.findByRole('button', { name: 'Saved views' }, { timeout: 10000 });
  await records(items);
  await waitFor(() => { expect(search()).toBeTruthy(); expect(screen.getByRole('button', { name: 'Saved views' }).disabled).toBe(false); });
};
const drawer = () => { fireEvent.click(screen.getByRole('button', { name: 'Saved views' })); return within(screen.getByTestId('saved-views')); };
const save = (name) => {
  const d = drawer();
  fireEvent.change(d.getByLabelText('Save this view'), { target: { value: name } });
  fireEvent.click(d.getByRole('button', { name: 'Save view' }));
  fireEvent.click(d.getByRole('button', { name: 'Close' }));
};
const open = (name) => fireEvent.click(drawer().getByRole('button', { name: new RegExp('^' + name) }));
const pick = (code) => act(() => { window.dispatchEvent(new CustomEvent('compose:select-feature', { detail: { featureCode: code } })); });
const chip = () => document.querySelector('.room-place')?.textContent ?? '';
const go = (view) => act(() => { window.history.pushState(null, '', '/?view=' + view); window.dispatchEvent(new PopStateEvent('popstate', { state: null })); });

async function saveTwo() {
  fireEvent.change(search(), { target: { value: 'card' } });
  fireEvent.change(status(), { target: { value: 'failed' } });
  await pick('PAY-1');
  save('Cards that failed');
  fireEvent.change(search(), { target: { value: 'abroad' } });
  fireEvent.change(status(), { target: { value: 'complete' } });
  await pick('SHIP-2');
  save('Shipping done');
}

it('two views: leave, return, remove one, reload, reopen the other', async () => {
  await start();
  await saveTwo();
  await go('sessions');
  expect(screen.queryByLabelText('Search build history')).toBeNull();
  open('Cards that failed');
  await waitFor(() => expect(search().value).toBe('card'));
  expect(status().value).toBe('failed');
  expect(chip()).toContain('PAY-1');
  // the same room: its filters follow too
  open('Shipping done');
  await waitFor(() => expect(search().value).toBe('abroad'));
  expect(chip()).toContain('SHIP-2');

  fireEvent.click(drawer().getByRole('button', { name: 'Remove Shipping done' }));
  cleanup();
  window.history.replaceState(null, '', '/?view=sessions');
  show(); // the reloaded tab
  await records([PAY, SHIP]);
  await screen.findByRole('button', { name: 'Saved views' }, { timeout: 10000 });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Saved views' }).disabled).toBe(false));
  expect(within(screen.getByRole('main') ?? document.body).queryByText('Shipping done')).toBeNull();
  open('Cards that failed');
  await waitFor(() => expect(search().value).toBe('card'));
  await waitFor(() => expect(chip()).toContain('PAY-1'));
  expect(new URLSearchParams(window.location.search).get('view')).toBe('build-history');
}, 60000);

it('a selection that is gone is said, and nothing else is opened', async () => {
  await start();
  await saveTwo();
  await records([SHIP]);
  open('Cards that failed');
  const said = await screen.findByTestId('saved-view-notice');
  expect(said.textContent).toMatch(/PAY-1.*no longer in this project/);
  expect(said.textContent).toMatch(/Nothing else was opened/);
  expect(search().value).toBe('card');
  expect(chip()).not.toContain('SHIP-2');
  expect(chip()).not.toContain('PAY-1');
  fireEvent.click(within(said).getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByTestId('saved-view-notice')).toBeNull();
}, 60000);

it('another project has its own list, and the first one its own again', async () => {
  await start();
  await saveTwo();
  cleanup();
  h.workspace = 'ws-b';
  await start([]);
  const d = drawer();
  expect(d.getByText('No saved views yet.')).toBeTruthy();
  fireEvent.click(d.getByRole('button', { name: 'Close' }));
  cleanup();
  h.workspace = 'ws-a';
  await start();
  expect(drawer().getAllByRole('button', { name: /^Remove / })).toHaveLength(2);
}, 60000);
