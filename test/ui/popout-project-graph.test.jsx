/** The graph window draws the project's own items, never a built-in picture of another product (A13 E-10). */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

const h = vi.hoisted(() => ({ store: {} }));
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: 'w1', root: '/home/me/report-desk' }, loading: false, error: null }) }));
vi.mock('../../src/components/vision/useVisionStore.js', () => ({ useVisionStore: () => h.store }));
vi.mock('../../src/components/vision/VisionTracker.jsx', () => ({ default: () => null }));
// Both drawing parts as text: what a graph is given is what the person sees in it.
const drawn = (list, title) => <div data-testid="graph">{title}{list.map((n) => <p key={n.id}>{n.label ?? n.title}</p>)}</div>;
vi.mock('../../src/components/GraphRenderer.jsx', () => ({ default: ({ nodes, title }) => drawn(nodes, title) }));
vi.mock('../../src/components/vision/GraphView.jsx', () => ({ default: ({ items, onSelect, readOnly }) => <div>{drawn(items, '')}{readOnly && 'read-only'}<button onClick={() => onSelect('i2')}>pick</button></div> }));
const { default: PopoutView } = await import('../../src/components/PopoutView.jsx');

const open = (over = {}, more = '') => {
  window.history.replaceState(null, '', '?popout=graph%3A%2F%2Fproduct&workspace=w1' + more);
  h.store = { items: [{ id: 'i1', title: 'Totals' }, { id: 'i2', title: 'Export' }], connections: [], connected: true, snapshotWorkspace: 'w1', ...over };
  return render(<PopoutView path="graph://product" />).container;
};
beforeEach(() => { vi.stubGlobal('BroadcastChannel', class { postMessage() {} close() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('the graph window', () => {
  it('draws the items of its project and nothing built in; the pick stays in the address', () => {
    const page = open();
    expect(screen.getByTestId('graph').textContent).toBe('TotalsExport');
    expect(page.textContent).not.toMatch(/Ontology|Discovery/);
    expect(page.textContent).toContain('read-only');
    expect(document.title).toBe('Project graph — report-desk — Compose');
    fireEvent.click(screen.getByText('pick'));
    expect(new URLSearchParams(location.search).get('node')).toBe('i2');
    expect(screen.getByLabelText('Selected node').value).toBe('i2');
  });

  // GraphView fills its parent only when that is a column of boxes (flex-1). In a plain box it is as low as its bar (C5-A13-1).
  it('gives the graph the height of the window', () => {
    const page = open();
    const holder = screen.getByTestId('graph').parentElement.parentElement;
    expect(holder.className.split(' ')).toEqual(expect.arrayContaining(['flex', 'flex-col', 'flex-1', 'min-h-0']));
    expect(page).toBeTruthy();
  });

  it('says that there is nothing to draw, with a way on', () => {
    open({ items: [] });
    expect(screen.queryByTestId('graph')).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/nothing to draw: report-desk has no items yet/);
    expect(screen.getByRole('link', { name: "Open the project's list" })).toBeTruthy();
  });

  it('never draws records that are not known to be this project\'s', () => {
    open({ snapshotWorkspace: 'other' });
    expect(screen.queryByTestId('graph')).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/Reading the items of report-desk/);
    cleanup();
    open({ connected: false, snapshotWorkspace: null });
    expect(screen.queryByTestId('graph')).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/no connection to Compose/);
  });

  it('says when the picked node is not in the project', () => {
    open({}, '&node=gone');
    expect(screen.getByText('Requested node unavailable')).toBeTruthy();
  });
});
