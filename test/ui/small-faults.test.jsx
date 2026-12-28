/** Small faults of the acceptance run (COMP-ROOM-SETTINGS, A13 F11): each one as a person meets it. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NetworkCanvas } from '../../src/components/roadmap/reader/NetworkCanvas.jsx';
import TreeView from '../../src/components/vision/TreeView.jsx';
import PopoutView from '../../src/components/PopoutView.jsx';

vi.mock('../../src/contexts/WorkspaceContext.jsx', async (real) => ({ ...(await real()),
  useWorkspace: () => ({ workspace: { id: 'w1', root: '/home/me/report-desk' }, loading: false, error: null }) }));

const answer = (body) => new Response(JSON.stringify(body), { status: 200 });
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  globalThis.fetch = vi.fn(async () => answer({}));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function openApp(address) {
  window.history.replaceState(null, '', address);
  const { default: App } = await import('../../src/App.jsx');
  render(<App />);
  await screen.findByTestId('first-screen');
}

it('a link to a page that does not exist says so, until it is dismissed', async () => {
  await openApp('/?view=nowhere');
  expect(screen.getByTestId('unknown-link').textContent).toContain('a page Compose does not have');
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByTestId('unknown-link')).toBeNull();
  cleanup();
  await openApp('/?view=first');
  expect(screen.queryByTestId('unknown-link')).toBeNull();
}, 30000);

it('Find work does not open over the open create form', async () => {
  await openApp('/');
  fireEvent.keyDown(window, { key: 'n', metaKey: true });
  await screen.findByRole('dialog');
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  expect(screen.queryByRole('dialog', { name: 'Compose search' })).toBeNull();
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  expect(await screen.findByRole('dialog', { name: 'Compose search' })).toBeTruthy();
}, 30000);

it('the arrows of the list say what they show, and its filters which one is on', () => {
  const items = [{ id: 'a', title: 'Totals', type: 'feature', status: 'planned' }, { id: 'b', title: 'Rounding', type: 'task', status: 'planned', parentId: 'a' }];
  render(<TreeView items={items} connections={[{ id: 'c', type: 'implements', fromId: 'b', toId: 'a' }]} />);
  const arrow = screen.getByRole('button', { name: /what is inside Totals/ });
  const before = arrow.getAttribute('aria-expanded');
  fireEvent.click(arrow);
  expect(screen.getByRole('button', { name: /what is inside Totals/ }).getAttribute('aria-expanded')).not.toBe(before);
  expect(screen.getAllByRole('button', { name: 'All' })[0].getAttribute('aria-pressed')).toBe('true');
});

it('the button for the other drawing keeps the focus on the new drawing', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  const plot = { nodes: [{ id: 'A', title: 'Totals', status: 'PLANNED', x: 50, y: 50 }], edges: [], width: 100, height: 100 };
  function Room() {
    const [layered, setLayered] = React.useState(false);
    return <NetworkCanvas key={String(layered)} {...{ plot, layered }} matches={new Set()} heading="Work" toggleLayout={() => setLayered(v => !v)} />;
  }
  render(<Room />);
  const first = screen.getByRole('button', { name: 'Layered layout' });
  expect(document.activeElement).not.toBe(first);
  first.focus();
  fireEvent.click(first);
  const second = screen.getByRole('button', { name: 'Layered layout' });
  expect(second).not.toBe(first);
  expect(document.activeElement).toBe(second);
});

it('a window of a file that is not followed says so and can read it again', async () => {
  vi.stubGlobal('BroadcastChannel', class { postMessage() {} close() {} });
  vi.stubGlobal('WebSocket', class { close() {} });
  let text = 'First text';
  let followed = false;
  globalThis.fetch = vi.fn(async () => answer({ path: 'README.md', content: text, followed }));
  render(<PopoutView path="README.md" />);
  await screen.findByText('First text');
  expect(screen.getByRole('status').textContent).toContain('do not show here by themselves');
  text = 'Second text';
  followed = true;
  fireEvent.click(screen.getByRole('button', { name: 'Read it again' }));
  await screen.findByText('Second text');
  expect(screen.queryByRole('status')).toBeNull();
});
