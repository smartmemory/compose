/**
 * COMP-AUDIT-17/18 slice 1: where the app lands (three-valued availability) and the labelled header.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, cleanup, act, fireEvent } from '@testing-library/react';

function mockFetch({ opsPages = null } = {}) {
  global.fetch = vi.fn(async (url) => {
    if (String(url).includes('/api/ops-status/index')) {
      if (opsPages === 'hang') return new Promise(() => {});
      return { ok: true, status: 200, json: async () => ({ pages: opsPages || [] }), text: async () => '' };
    }
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  });
}

async function renderApp() {
  const { default: App } = await import('../../src/App.jsx');
  return render(<App />);
}

describe('App landing (COMP-AUDIT-17)', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/'); /* URL-SYNC-1: the shell now writes ?view=, which would deep-link the next test */ vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());

  it('fresh storage lands on the first screen (COMP-TABS-ROOMS-1)', async () => {
    mockFetch();
    await renderApp();
    expect(await screen.findByTestId('first-screen')).toBeTruthy();
    expect(screen.queryByText(/View not found/i)).toBeNull();
  }, 30000);

  it('invalid stored key falls back to the first screen, never "View not found"', async () => {
    sessionStorage.setItem('compose:activeView', 'bogus');
    mockFetch();
    await renderApp();
    expect(await screen.findByTestId('first-screen')).toBeTruthy();
    expect(screen.queryByText(/View not found/i)).toBeNull();
  }, 30000);

  it('stored ops while the check is unknown keeps Ops (its own state, not Home)', async () => {
    sessionStorage.setItem('compose:activeView', 'ops');
    mockFetch({ opsPages: 'hang' });
    await renderApp();
    await new Promise(r => setTimeout(r, 300));
    expect(screen.queryByTestId('home')).toBeNull();
    expect(screen.queryByText(/View not found/i)).toBeNull();
  }, 30000);

  it('stored ops once the check says no stays on Ops, which says it is unavailable and offers retry and a way back', async () => {
    sessionStorage.setItem('compose:activeView', 'ops');
    mockFetch({ opsPages: [] });
    await renderApp();
    const gate = await screen.findByTestId('tool-unavailable'); // COMP-OVERVIEW-2 (N8): never another room in its place
    await waitFor(() => expect(gate.isConnected && gate.textContent).toMatch(/unavailable|not available/i));
    expect(screen.getByTestId('room-name').textContent).toBe('Fleet tools');
    expect(screen.getByTestId('sub-tab-ops').getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByTestId('first-screen')).toBeNull();
    expect(within(gate).getByRole('button', { name: /retry/i })).toBeTruthy();
    fireEvent.click(within(gate).getByRole('button', { name: 'Back to Monitor' }));
    expect(await screen.findByTestId('first-screen')).toBeTruthy();
  }, 30000);

  it('reads the past builds again when a build ends while the page is open (A09-K1)', async () => {
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    sessionStorage.setItem('compose:activeView', 'dashboard');
    mockFetch();
    await renderApp();
    await screen.findByTestId('room-frame', {}, { timeout: 10000 });
    const reads = () => global.fetch.mock.calls.filter(([url]) => /\/api\/builds$/.test(String(url))).length;
    const build = { featureCode: 'F-1', flowId: 'flow-1', status: 'running', steps: [] };
    await act(async () => useVisionStore.setState({ activeBuild: build }));
    const before = reads();
    await act(async () => useVisionStore.setState({ activeBuild: { ...build, status: 'failed' } }));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    await act(async () => useVisionStore.setState({ activeBuild: null }));
  }, 30000);

  it('stored ops with pages present stays on Ops', async () => {
    sessionStorage.setItem('compose:activeView', 'ops');
    mockFetch({ opsPages: ['status'] });
    await renderApp();
    await new Promise(r => setTimeout(r, 300));
    expect(screen.queryByTestId('home')).toBeNull();
  }, 30000);

  it('a hidden but valid key (qa-scope) is kept', async () => {
    sessionStorage.setItem('compose:activeView', 'qa-scope');
    mockFetch();
    await renderApp();
    await new Promise(r => setTimeout(r, 300));
    expect(screen.queryByTestId('home')).toBeNull();
    expect(screen.queryByText(/View not found/i)).toBeNull();
  }, 30000);

  it('landing by source: tab sessionStorage, shared localStorage, ?view=, settings defaultView (one row table)', async () => {
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    const rows = [
      { name: 'fresh tab, localStorage on ops (another tab): the first screen', local: 'ops', want: 'first' },
      { name: 'reload, sessionStorage on validate: stays on Validate', session: 'validate', want: 'validate' },
      { name: 'reload, sessionStorage on gates: stays on the decided approvals', session: 'gates', want: 'gates' },
      { name: '?view=process wins over sessionStorage', session: 'validate', query: '?view=process', want: 'process' },
      { name: 'settings defaultView honored when nothing else', dv: 'graph', want: 'graph' },
      { name: 'invalid sessionStorage key: the first screen with the WARNING', session: 'bogus', want: 'first', warn: 'bogus' },
    ];
    for (const r of rows) {
      cleanup(); localStorage.clear(); sessionStorage.clear(); window.history.pushState({}, '', `/${r.query || ''}`);
      useVisionStore.setState({ settings: r.dv ? { ui: { defaultView: r.dv } } : {} });
      if (r.local) localStorage.setItem('compose:activeView', r.local);
      if (r.session) sessionStorage.setItem('compose:activeView', r.session);
      console.warn.mockClear();
      mockFetch();
      await renderApp();
      const landed = r.want === 'day' ? 'day-view' : r.want === 'first' ? 'first-screen' : `sub-tab-${r.want}`;
      const el = await screen.findByTestId(landed);
      if (r.want !== 'day' && r.want !== 'first') expect(el.getAttribute('aria-selected'), r.name).toBe('true');
      else expect(screen.queryByTestId('sub-tabs'), r.name).toBeNull();
      if (r.warn) expect(console.warn.mock.calls.filter(c => String(c[0]).includes(r.warn)).length, r.name).toBe(1);
    }
    useVisionStore.setState({ settings: {} });
    window.history.pushState({}, '', '/');
  }, 90000);

  it('a page picked before the settings arrive stays; the default page is only for somebody who picked none', async () => {
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    const settingsArrive = () => act(async () => useVisionStore.setState({ settings: { ui: { defaultView: 'graph' } } }));
    const visits = [
      { name: 'Day picked', pick: 'Day', want: 'day-view' },
      { name: 'Monitor, already shown, picked', pick: 'Monitor', want: 'first-screen' },
      { name: 'nothing picked', want: 'sub-tab-graph' },
    ];
    for (const visit of visits) {
      cleanup(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/');
      useVisionStore.setState({ settings: null });
      mockFetch();
      await renderApp();
      await screen.findByTestId('first-screen');
      if (visit.pick) fireEvent.click(screen.getAllByRole('button', { name: visit.pick, exact: true })[0]);
      await settingsArrive();
      expect(await screen.findByTestId(visit.want), visit.name).toBeTruthy();
      if (visit.pick) expect(screen.queryByTestId('sub-tab-graph'), visit.name).toBeNull();
    }
    useVisionStore.setState({ settings: {} });
  }, 90000);

  it('Cmd+K first row is "Back to Fleet tools › Ops" when another tab left Ops open, and choosing it opens Ops', async () => {
    localStorage.setItem('compose:activeView', 'ops');
    mockFetch({ opsPages: ['status'] });
    await renderApp();
    await screen.findByTestId('first-screen');
    expect(localStorage.getItem('compose:activeView')).toBe('ops'); // the fresh tab's mount did not overwrite it
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })); });
    const row = await screen.findByText('Back to Fleet tools › Ops');
    fireEvent.click(row);
    await waitFor(() => expect(screen.getByTestId('sub-tab-ops').getAttribute('aria-selected')).toBe('true'));
    expect(screen.getByTestId('room-name').textContent).toBe('Fleet tools');
    expect(new URLSearchParams(window.location.search).get('view')).toBe('ops');
  }, 30000);

  it('header is labelled: Run, New and Display menus', async () => {
    mockFetch();
    await renderApp();
    // COMP-OVERVIEW-1 fix r2 (Astra Q4): on the Overview the expert actions sit under More controls, all of them kept
    await screen.findByTestId('overview-find', {}, { timeout: 10000 });
    fireEvent.click(screen.getByTestId('header-overflow-trigger'));
    await screen.findByTestId('header-overflow-panel');
    expect(await screen.findByTestId('new-menu-trigger')).toBeTruthy();
    expect(screen.getByTestId('display-menu-trigger')).toBeTruthy();
    // the "Run" group label belongs to the inline header in a room; under More controls the run actions are listed directly
    expect(screen.queryByTestId('header-run-label')).toBeNull();
    expect(screen.getByTestId('launch-popover-toggle').textContent).toMatch(/Launch/);
  }, 30000);
});
